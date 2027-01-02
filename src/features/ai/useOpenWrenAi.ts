import { useEffect, useState } from "react";
import { backend, errorText } from "../../backend";
import { SELLS_PLANS } from "../../lib/device";
import { useStore } from "../../store";
import type { AiAccount, AiPeriod, AiPlan } from "../../types";

/**
 * Where someone is on the way into OpenWren AI:
 * - "idle": nothing is running. Signed out, this is the offer; signed in, the account.
 * - "confirming": a code was mailed and the inbox here is watched for it.
 * - "code": the code is typed by hand, because its mail cannot be read here or is slow.
 * - "card": Polar's payment page is open in the browser and the account is asked until it is paid.
 */
export type AiPhase = "idle" | "confirming" | "code" | "card";

/**
 * Where the way in stands, kept outside the screens that show it: closing Settings to look at
 * the inbox, or moving between the welcome screens and Settings, must not lose a code that is
 * being waited for or a payment page that is open. It lasts while the app runs.
 */
const kept = {
  phase: "idle" as AiPhase,
  email: "",
  /** What the code is for: a trial goes on to the payment page, a sign-in stops at the account. */
  goal: "trial" as "trial" | "sign-in",
  /** When the code was asked for (Unix seconds), a little early: the mail's own date may be behind this computer's clock. */
  asked: 0,
  /** When the code was mailed (Unix ms), for "send again" and for giving up on a code that has run out. */
  sentAt: 0,
  /** Codes already tried, so one mail is used once. */
  tried: new Set<string>(),
  /** What the payment page is opened for. The period stays empty until a screen proposes one or the user picks. */
  plan: "ai" as AiPlan,
  period: null as AiPeriod | null,
};
/** A code works for 10 minutes: after that, waiting for it is over. */
const CODE_MS = 10 * 60 * 1000;

/** Seconds the inbox is watched before the code boxes are offered. The watching goes on after that. */
const WATCH_SECONDS = 20;

/**
 * Starting, signing in to and managing OpenWren AI, all from inside the app: a mailed code proves
 * the address (read from the inbox here when it can be), the card is entered on Polar's page in
 * the browser, and the app notices by itself when that is done. Used by Settings and by the welcome screens.
 */
export function useOpenWrenAi(proposedPeriod: AiPeriod = "month") {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const accounts = useStore((s) => s.accounts);
  const signedIn = !!settings.ai_account;
  const [account, setAccount] = useState<AiAccount | null>(null);
  // Picked up where it was left, unless the code that was waited for has run out meanwhile.
  if ((kept.phase === "confirming" || kept.phase === "code") && Date.now() - kept.sentAt > CODE_MS) kept.phase = "idle";
  const [phase, showPhase] = useState<AiPhase>(kept.phase);
  const setPhase = (next: AiPhase) => {
    kept.phase = next;
    showPhase(next);
  };
  /** The address a code was mailed to. */
  const [email, showEmail] = useState(kept.email);
  const setEmail = (address: string) => {
    kept.email = address;
    showEmail(address);
  };
  /** Seconds until another code may be asked for. */
  const [wait, setWait] = useState(() => Math.max(0, 60 - Math.floor((Date.now() - kept.sentAt) / 1000)));
  /** The plan and period to buy. Picked on one screen, they are the same on the other. */
  const [plan, showPlan] = useState<AiPlan>(kept.plan);
  const [period, showPeriod] = useState<AiPeriod>(kept.period ?? proposedPeriod);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  /** Asks the service for the account. Opening the panel does this, which is also the check that the service can be reached. */
  const load = (check = false) => {
    setResult(null);
    void backend
      .aiAccount(check)
      .then((found) => {
        setAccount(found);
        // The service no longer accepts the sign-in, for instance after signing out on all computers from another one.
        if (!found) void setSetting("ai_account", "");
      })
      .catch((e) => setResult({ ok: false, text: errorText(e) }));
  };
  useEffect(() => {
    if (!signedIn) return setAccount(null);
    load();
  }, [signedIn]);

  async function during(work: () => Promise<void>) {
    setBusy(true);
    setResult(null);
    try {
      await work();
    } catch (e) {
      setResult({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  /** Opens Polar's payment page, or shows the account when it turns out to be paid already. */
  async function openPayment() {
    if (!SELLS_PLANS) return setPhase("idle");
    const url = await backend.aiCheckout(kept.plan, kept.period ?? period);
    if (!url) {
      setAccount(await backend.aiAccount());
      return setPhase("idle");
    }
    await backend.openLink(url);
    setPhase("card");
  }

  const signIn = (code: string) =>
    during(async () => {
      const email = kept.email;
      kept.tried.add(code);
      await setSetting("ai_account", await backend.aiSignIn(email, code));
      const found = await backend.aiAccount();
      setAccount(found);
      if (kept.goal === "trial" && found && !found.paid) await openPayment();
      else setPhase("idle");
    });

  /** Mails a code to the address and starts watching for it. */
  const start = (address: string, why: "trial" | "sign-in") =>
    during(async () => {
      const to = address.trim().toLowerCase();
      await backend.aiSendCode(to);
      kept.goal = why;
      kept.asked = Math.floor(Date.now() / 1000) - 30;
      kept.sentAt = Date.now();
      kept.tried = new Set();
      setEmail(to);
      setWait(60);
      // An address that is not an account here can only be confirmed by typing the code.
      setPhase(accounts.some((a) => a.address.toLowerCase() === to) ? "confirming" : "code");
      void backend.syncNow().catch(() => {});
    });

  // While a code is awaited: count down to "send again", fetch mail now and then, and use the code as soon as its mail is here.
  useEffect(() => {
    if (phase !== "confirming" && phase !== "code") return;
    let seconds = 0;
    const timer = setInterval(() => {
      seconds += 1;
      setWait((left) => Math.max(0, left - 1));
      if (phase === "confirming" && seconds >= WATCH_SECONDS) setPhase("code");
      if (seconds % 5 === 0) void backend.syncNow().catch(() => {});
      void backend
        .aiCodeFromInbox(kept.asked)
        .then((code) => {
          if (code && !kept.tried.has(code)) void signIn(code);
        })
        .catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [phase]);

  // While the payment page is open: ask the account until it is paid. Every fifth time the service looks at Polar itself.
  useEffect(() => {
    if (phase !== "card") return;
    let asks = 0;
    const timer = setInterval(() => {
      asks += 1;
      void backend
        .aiAccount(asks % 5 === 0)
        .then((found) => {
          if (!found?.paid) return;
          setAccount(found);
          setPhase("idle");
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [phase]);

  /** Ends the sign-in on this computer, in one of three ways, and goes back to the offer. */
  const leave = (how: () => Promise<void>) =>
    during(async () => {
      await how();
      await setSetting("ai_account", "");
      setPhase("idle");
    });

  return {
    signedIn,
    /** True when the address a code went to is a mail account here, so its code is read from the inbox without typing. */
    readsInbox: accounts.some((a) => a.address.toLowerCase() === email),
    account,
    phase,
    email,
    plan,
    period,
    setPlan: (next: AiPlan) => ((kept.plan = next), showPlan(next)),
    setPeriod: (next: AiPeriod) => ((kept.period = next), showPeriod(next)),
    wait,
    busy,
    result,
    start,
    signIn,
    /** Mails a new code to the same address. */
    sendAgain: () => start(kept.email, kept.goal),
    /** Back to the offer, or to the account, from any step. */
    cancel: () => (setResult(null), setPhase("idle")),
    /** Shows the code boxes without waiting for the mail. */
    typeCode: () => setPhase("code"),
    subscribe: () => during(openPayment),
    manageBilling: () => during(async () => backend.openLink(await backend.aiPortal())),
    /** Asks for the account again, after the service could not be reached. */
    reload: () => load(),
    /** Asks again, with the service looking up a plan that was just bought elsewhere. */
    checkPlan: () => load(true),
    signOut: () => leave(backend.aiSignOut),
    signOutEverywhere: () => leave(backend.aiSignOutEverywhere),
    deleteAccount: () => leave(backend.aiDeleteAccount),
  };
}

export type OpenWrenAiFlow = ReturnType<typeof useOpenWrenAi>;
