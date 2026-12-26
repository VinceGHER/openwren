import { IconArrowLeft, IconCheck, IconDots, IconExternalLink, IconPlus, IconX } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { backend, errorText } from "../../backend";
import { Button, Chip, IconButton, Menu, fieldBox, fieldCaption } from "../../components/ui";
import { neverSendEntry, neverSendList, tookText, trialDaysLeft, usagePercent } from "../../lib/ai";
import { shortTime } from "../../lib/dates";
import { useStore } from "../../store";
import { DEVICE, SELLS_PLANS, isAndroid } from "../../lib/device";
import { PLAN_NAMES, PeriodSwitch, PlanCards, planPrice } from "./plans";
import { useOpenWrenAi, type OpenWrenAiFlow } from "./useOpenWrenAi";
import type { AiRequests, AiStatus, Contact, ContactNotes, NeverSend } from "../../types";

const note = "mb-4 -mt-2 text-[13px] text-ink2";
const heading = "mb-1 font-semibold";
const KINDS: Record<string, string> = { summary: "Summary", reply: "Reply draft", draft: "New mail", rewrite: "Rewrite", ask: "Answer", search: "Search plan" };

function OnOff({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="mb-4">
      <div className={fieldCaption}>{label}</div>
      <div className="flex gap-2" role="radiogroup" aria-label={label}>
        <Chip on={on} onClick={() => onChange(true)}>
          On
        </Chip>
        <Chip on={!on} onClick={() => onChange(false)}>
          Off
        </Chip>
      </div>
    </div>
  );
}

/** A choice between two things, drawn as one control with the chosen half raised. An empty value means nothing is chosen yet. */
export function Switch<T extends string>({ label, value, options, onChange, small }: { label: string; value: T | ""; options: [T, string][]; onChange: (value: T) => void; small?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={`grid gap-1 rounded-xl bg-canvas p-1 ${small ? "flex-none grid-flow-col" : "grid-cols-2"}`}>
      {options.map(([option, name]) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          onClick={() => onChange(option)}
          className={`rounded-lg border ${small ? "h-8 px-3.5 text-[14px]" : "h-[38px] phone:h-auto phone:min-h-11 phone:px-2 phone:text-[14px] phone:leading-tight"} ${value === option ? "border-edge bg-card font-semibold text-ink" : "border-transparent text-ink2 hover:text-ink"}`}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/** The outcome of a test or a sign-in step, beside its button. */
function Outcome({ result }: { result: { ok: boolean; text: string } | null }) {
  if (!result) return null;
  return (
    <span className={`selectable flex min-w-0 items-center gap-1.5 text-[13px] ${result.ok ? "text-ink2" : "text-danger"}`} role="status">
      {result.ok && <IconCheck size={15} className="flex-none text-brand" />}
      {result.text}
    </span>
  );
}

/** Six boxes that behave as one field: typing moves on, Backspace moves back, a pasted code fills them all. */
function CodeBoxes({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const put = (text: string, from: number) => {
    const digits = text.replace(/\D/g, "");
    const next = (value.slice(0, from) + digits).slice(0, 6);
    onChange(next);
    boxes.current[Math.min(next.length, 5)]?.focus();
  };
  return (
    <div role="group" aria-label="The 6-digit code" className="flex gap-2">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <input
          key={i}
          ref={(box) => void (boxes.current[i] = box)}
          value={value[i] ?? ""}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${i + 1}`}
          autoFocus={i === 0}
          className={`h-[54px] w-[46px] rounded-[11px] border border-edge bg-card text-center text-[23px] font-semibold text-ink outline-none focus:border-line focus:ring-[3px] focus:ring-soft ${i === 3 ? "ml-2" : ""}`}
          onChange={(e) => put(e.target.value.replace(value[i] ?? "", ""), Math.min(i, value.length))}
          onPaste={(e) => {
            e.preventDefault();
            put(e.clipboardData.getData("text"), 0);
          }}
          onKeyDown={(e) => {
            e.stopPropagation(); // digits are not message shortcuts
            if (e.key === "Backspace" && value.length > 0 && i >= value.length - 1) {
              e.preventDefault();
              onChange(value.slice(0, -1));
              boxes.current[Math.max(value.length - 1, 0)]?.focus();
            }
          }}
        />
      ))}
    </div>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

/** One of the two limits, as a share of it: token counts mean little to most people. */
function Usage({ label, used, limit, of }: { label: string; used: number; limit: number; of: string }) {
  const percent = usagePercent(used, limit);
  return (
    <div>
      <div className="flex text-[14px]">
        <span className="flex-1">{label}</span>
        <span className="text-ink2">
          {percent}% of the {of} limit
        </span>
      </div>
      <div role="img" aria-label={`${percent} percent of the ${of} limit used`} className="mt-1 h-1.5 overflow-hidden rounded-full bg-edge">
        <span className="block h-full bg-brand" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

const mainButton = "inline-flex h-11 flex-none items-center gap-2 rounded-xl bg-brand px-5 font-semibold text-white hover:opacity-90 disabled:opacity-60";
const quietButton = "inline-flex h-11 flex-none items-center gap-2 rounded-xl border border-edge bg-card px-4 text-ink hover:bg-hover disabled:opacity-60";

/** The address to start or sign in with: one of the mail accounts here, or another one typed in. */
export function AiAddress({ value, onChange }: { value: string; onChange: (address: string) => void }) {
  const accounts = useStore((s) => s.accounts);
  const [typing, setTyping] = useState(accounts.length === 0);
  const box = "h-11 min-w-0 flex-1 phone:flex-none phone:w-full rounded-xl border border-edge bg-card px-2.5 text-ink outline-none focus:border-line";
  if (typing) {
    return (
      <input
        className={box}
        type="email"
        aria-label="Your email address"
        placeholder="you@example.org"
        value={value}
        autoComplete="email"
        spellCheck={false}
        autoFocus={accounts.length > 0}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
    );
  }
  return (
    <select
      className={box}
      aria-label="The mail address to use"
      value={value}
      onChange={(e) => {
        if (e.target.value) return onChange(e.target.value);
        setTyping(true);
        onChange("");
      }}
    >
      {accounts.map((a) => (
        <option key={a.id} value={a.address}>
          {a.address}
        </option>
      ))}
      <option value="">Another address…</option>
    </select>
  );
}

/** Says where the code is and who enters it: OpenWren itself when the address is an account here, the user otherwise. */
export function AiCodeHint({ ai }: { ai: OpenWrenAiFlow }) {
  const address = <span className="selectable font-semibold text-ink">{ai.email}</span>;
  return ai.readsInbox ? (
    <>OpenWren is watching the inbox of {address} and enters the code by itself as soon as the mail arrives. If you can already see the mail, you can type its code here.</>
  ) : (
    <>The code went to {address}. That address is not an account in OpenWren, so open its inbox and type the code here.</>
  );
}

/** Typing the mailed code by hand: for an address that is not an account here, or a mail that is slow. */
export function AiCode({ ai }: { ai: OpenWrenAiFlow }) {
  const [code, setCode] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void ai.signIn(code);
      }}
    >
      <CodeBoxes
        value={code}
        onChange={(typed) => {
          setCode(typed);
          // The sixth digit continues; no need to reach for the button.
          if (typed.length === 6 && !ai.busy) void ai.signIn(typed);
        }}
      />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="submit" className={mainButton} disabled={ai.busy || code.length !== 6}>
          {ai.busy ? "Checking…" : "Continue"}
        </button>
        {ai.wait > 0 ? (
          <span className="text-[13px] text-ink2">No mail? Send again in 0:{String(ai.wait).padStart(2, "0")}</span>
        ) : (
          <button type="button" className="text-[13px] text-ink2 underline hover:text-ink" disabled={ai.busy} onClick={() => void ai.sendAgain()}>
            Send the code again
          </button>
        )}
        <Outcome result={ai.result} />
      </div>
    </form>
  );
}

/** OpenWren AI, the paid service, in Settings: start the trial, sign in, pay on Polar's page, then the account. */
export function OpenWrenAi() {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const accounts = useStore((s) => s.accounts);
  const ai = useOpenWrenAi();
  const [address, setAddress] = useState(accounts[0]?.address ?? "");
  /** The question open in the account panel: signing out, or deleting the account. */
  const [asking, setAsking] = useState<"sign-out" | "delete" | null>(null);
  // A question answered by signing out must not be open again after the next sign-in.
  useEffect(() => setAsking(null), [ai.signedIn]);
  const { account, busy } = ai;
  const panel = "mt-2 rounded-[14px] border border-line bg-sel p-5";
  const back = (
    <IconButton label="Back" onClick={ai.cancel}>
      <IconArrowLeft size={18} />
    </IconButton>
  );

  if (ai.phase === "confirming") {
    return (
      <section className={panel} aria-label="Confirming your address">
        <div className="flex items-start gap-2.5">
          {back}
          <div role="status">
            <h3 className="text-[19px] font-semibold">Confirming your address</h3>
            <p className="text-ink2">
              A code is on its way to <span className="selectable font-semibold text-ink">{ai.email}</span>. OpenWren reads it from your inbox here, so there is nothing to type.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className={quietButton} onClick={ai.typeCode}>
            Type the code yourself
          </button>
          <Outcome result={ai.result} />
        </div>
      </section>
    );
  }

  if (ai.phase === "code") {
    return (
      <section className={panel} aria-label="Type the code">
        <div className="mb-4 flex items-start gap-2.5">
          {back}
          <div>
            <h3 className="text-[19px] font-semibold">{ai.readsInbox ? "Still waiting for the code" : "Type the code we mailed you"}</h3>
            <p className="text-ink2">
              <AiCodeHint ai={ai} />
            </p>
          </div>
        </div>
        <AiCode ai={ai} />
      </section>
    );
  }

  if (ai.phase === "card") {
    return (
      <section className={panel} aria-label="Waiting for the card">
        <h3 className="text-[22px] font-semibold" role="status">
          Finish in your browser
        </h3>
        <p className="mt-2 text-ink2">
          Polar's payment page is open, with <span className="selectable font-semibold text-ink">{settings.ai_account}</span> already filled in. When the card is in, this page changes by itself.
        </p>
        <ul className="mt-4 flex flex-col gap-1.5 text-[14px]">
          {[
            [PLAN_NAMES[ai.plan], `3 days free, then ${planPrice(ai.plan, ai.period)}, before tax`],
            ["Sold by", "Polar, which handles the card and the tax. OpenWren never sees your card."],
          ].map(([name, text]) => (
            <li key={name} className="flex gap-2.5 rounded-[10px] bg-card px-3 py-2.5">
              <span className="w-[120px] flex-none font-semibold phone:w-[84px]">{name}</span>
              <span className="text-ink2">{text}</span>
            </li>
          ))}
        </ul>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button type="button" className={quietButton} disabled={busy} onClick={() => void ai.subscribe()}>
            Open the payment page again
            <IconExternalLink size={15} />
          </button>
          <button type="button" className="h-11 rounded-xl px-3 text-ink2 hover:text-ink" onClick={ai.cancel}>
            Not now
          </button>
          <Outcome result={ai.result} />
        </div>
      </section>
    );
  }

  if (!ai.signedIn) {
    const usable = address.includes("@");
    if (!SELLS_PLANS) {
      return (
        <section className={panel} aria-label="OpenWren AI">
          <h3 className="text-xl font-semibold">Sign in to OpenWren AI</h3>
          <p className="mt-2 text-ink2">Use the address of your OpenWren AI account. A code is mailed to it, so there is no password.</p>
          <form
            className="mt-4 flex flex-wrap items-center gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void ai.start(address, "sign-in");
            }}
          >
            <AiAddress value={address} onChange={setAddress} />
            <button type="submit" className={mainButton} disabled={busy || !usable}>
              {busy ? "Sending the code…" : "Sign in"}
            </button>
          </form>
          <p className="mt-3 text-[13px] text-ink2">Plans are not sold in this app.</p>
          <Outcome result={ai.result} />
        </section>
      );
    }
    return (
      <section className={panel} aria-label="OpenWren AI">
        <span className="rounded-full bg-card px-2.5 py-0.5 text-xs font-medium text-brand">3 days free</span>
        <h3 className="mt-2 text-xl font-semibold">Nothing to set up</h3>
        <div className="mt-4 flex flex-col gap-3">
          <PeriodSwitch period={ai.period} onChange={ai.setPeriod} />
          <PlanCards detail plan={ai.plan} period={ai.period} onChange={ai.setPlan} />
        </div>
        <form
          className="mt-5 flex flex-wrap items-center gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void ai.start(address, "trial");
          }}
        >
          <AiAddress value={address} onChange={setAddress} />
          <button type="submit" className={mainButton} disabled={busy || !usable}>
            {busy ? "Sending the code…" : "Start the free trial"}
          </button>
          <button type="button" className={quietButton} disabled={busy || !usable} onClick={() => void ai.start(address, "sign-in")}>
            Sign in
          </button>
        </form>
        <p className="mt-3 text-[13px] text-ink2">3 days free on both, before tax. Cancel or change plan any time.</p>
        <Outcome result={ai.result} />
      </section>
    );
  }

  const region = settings.ai_region === "us" || settings.ai_region === "eu" ? settings.ai_region : "";
  const daysLeft = trialDaysLeft(account?.trialEnds, new Date());
  const state = !account ? null : !account.paid ? "off" : daysLeft > 0 ? "trial" : "paid";
  /** What the running subscription costs, such as "$199 a year". Empty when the service did not say which plan it is, and where plans are not sold. */
  const bought = SELLS_PLANS && account?.plan && account.period ? planPrice(account.plan, account.period) : "";
  const plus = account?.paid && account.plan === "plus";
  const row = "flex items-center gap-3.5 border-b border-edge px-4 py-3.5 last:border-b-0";
  return (
    <section className="mt-2 rounded-[14px] border border-edge" aria-label="Your OpenWren AI account">
      <div className={row}>
        <span aria-hidden="true" className="flex h-[38px] w-[38px] flex-none items-center justify-center rounded-full bg-soft font-semibold text-on-soft">
          {(settings.ai_account ?? "?").charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="selectable truncate font-semibold">{settings.ai_account}</div>
          <div className="text-[13px] text-ink2">
            {state === "trial" && `Free until ${day(account!.trialEnds!)}${bought ? `, then ${bought}` : ""}`}
            {state === "paid" && [account!.plan ? `${PLAN_NAMES[account!.plan]}${bought ? `, ${bought}` : ""}.` : "Subscribed.", account!.renews ? `Renews ${day(account!.renews)}.` : ""].join(" ")}
            {state === "off" && "No running subscription"}
          </div>
        </div>
        {state && (
          <span className={`flex flex-none items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[13px] font-medium phone:hidden ${state === "off" ? "bg-warn text-on-warn" : "bg-soft text-on-soft"}`}>
            <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-current" />
            {state === "trial" ? `Trial, ${daysLeft} ${daysLeft === 1 ? "day" : "days"} left` : state === "paid" ? (plus ? "Plus" : "Subscribed") : "Off"}
          </span>
        )}
        <Menu
          label="More for this account"
          align="right"
          button={<IconDots size={18} />}
          items={[
            { label: "Sign out…", onSelect: () => setAsking("sign-out") },
            { label: "Delete account…", danger: true, onSelect: () => setAsking("delete") },
          ]}
        />
      </div>
      {!account && ai.result && !ai.result.ok && !asking && (
        <div className={row} role="alert">
          <div className="min-w-0 flex-1">
            <div>OpenWren AI could not be reached</div>
            <div className="selectable text-[13px] text-ink2">{ai.result.text}</div>
          </div>
          <Button onClick={ai.reload}>Try again</Button>
        </div>
      )}
      {account && ai.result && !ai.result.ok && !asking && (
        <div className={row} role="alert">
          <Outcome result={ai.result} />
        </div>
      )}
      {/* A question takes the row's full width, with its answers on a line of their own: beside the text they squeezed it into a narrow column. */}
      {asking === "sign-out" && (
        <div className="border-b border-edge px-4 py-3.5" role="alert">
          <div>Sign out of OpenWren AI?</div>
          <div className="text-[13px] text-ink2">Your subscription keeps running.</div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button disabled={busy} onClick={() => void ai.signOut()}>
              This {DEVICE}
            </Button>
            <Button disabled={busy} onClick={() => void ai.signOutEverywhere()}>
              {isAndroid ? "All my devices" : "All my computers"}
            </Button>
            <Button onClick={() => setAsking(null)}>Cancel</Button>
            <Outcome result={ai.result} />
          </div>
        </div>
      )}
      {asking === "delete" && (
        <div className="border-b border-edge px-4 py-3.5" role="alert">
          <div>Delete this account?</div>
          <div className="text-[13px] text-ink2">It ends the subscription now and removes your address and usage counts from the service.</div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button disabled={busy} className="text-danger" onClick={() => void ai.deleteAccount()}>
              {busy ? "Deleting…" : "Delete"}
            </Button>
            <Button onClick={() => setAsking(null)}>Keep it</Button>
            <Outcome result={ai.result} />
          </div>
        </div>
      )}
      {state === "off" && !SELLS_PLANS && (
        <div className="border-b border-edge px-4 py-4">
          <div>This account has no running plan</div>
          <p className="mt-1 text-[13px] text-ink2">Plans are not sold in this app. Once this account has one, summaries, drafts and answers work here too.</p>
          <Button className="mt-3" disabled={busy} onClick={ai.checkPlan}>
            Check again
          </Button>
        </div>
      )}
      {state === "off" && SELLS_PLANS && (
        <div className="border-b border-edge px-5 py-6">
          <h3 className="text-xl font-semibold">Summaries, drafts and answers are paused</h3>
          <p className="mt-2 text-ink2">Nothing is charged. Your mail and everything else in OpenWren work as before.</p>
          <div className="mt-4 flex flex-col gap-3">
            <PeriodSwitch period={ai.period} onChange={ai.setPeriod} />
            <PlanCards plan={ai.plan} period={ai.period} onChange={ai.setPlan} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" className={mainButton} disabled={busy} onClick={() => void ai.subscribe()}>
              Subscribe
              <IconExternalLink size={15} />
            </button>
            <span className="text-[13px] text-ink2">{planPrice(ai.plan, ai.period)}, before tax. You pay on Polar's page in your browser.</span>
          </div>
        </div>
      )}
      <div className={row}>
        <div className="min-w-0 flex-1">
          <div>Where the model runs</div>
          {!region && <div className="text-[13px] text-ink2">Pick one. Until you do, Europe is used.</div>}
        </div>
        <Switch
          small
          label="Where the model runs"
          value={region}
          options={[
            ["eu", "Europe"],
            ["us", "United States"],
          ]}
          onChange={(where) => void setSetting("ai_region", where)}
        />
      </div>
      {account && state !== "off" && (
        <div className="flex flex-col gap-3 border-b border-edge px-4 py-3.5 last:border-b-0">
          <Usage label="Today" used={account.usedToday} limit={account.dailyLimit} of="daily" />
          <Usage label="Last 7 days" used={account.usedThisWeek} limit={account.weeklyLimit} of="weekly" />
        </div>
      )}
      {SELLS_PLANS && state && state !== "off" && (
        <div className={row}>
          <div className="min-w-0 flex-1">
            <div>Billing</div>
            <div className="text-[13px] text-ink2">{state === "trial" ? `First payment on ${day(account!.trialEnds!)}. Cancel before then and nothing is charged.` : "Change plan or period, card, invoices and cancelling, on Polar's page."}</div>
          </div>
          <Button disabled={busy} onClick={() => void ai.manageBilling()}>
            Manage billing
            <IconExternalLink size={14} />
          </Button>
        </div>
      )}
    </section>
  );
}

/** Where the model comes from, and which features may use it. */
function Model() {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [key, setKey] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => void backend.aiStatus().then(setStatus).catch(() => {});
  useEffect(refresh, []);
  const ours = settings.ai_provider === "openwren";

  /** Saves a key that was typed, then asks the server one short question that holds no mail. */
  async function test() {
    setBusy(true);
    setResult(null);
    try {
      if (key.trim()) {
        await backend.aiSetKey(key);
        setKey("");
      }
      setResult({ ok: true, text: await backend.aiTest() });
    } catch (e) {
      setResult({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
      refresh();
    }
  }

  // Off until the user has read what is sent. This is the consent the privacy text promises before mail is used in a new way.
  if (settings.ai_consent !== "yes") {
    return (
      <>
        <p className="mb-3 text-ink">The AI features are off.</p>
        <p className="mb-2 text-[13px] text-ink2">Switched on, OpenWren can summarise a conversation, draft a reply from a short note and answer a question from your mail. The model is one you bring, with your own server and key, or OpenWren AI, a paid service.</p>
        <ul className="mb-4 list-disc space-y-1 pl-5 text-[13px] text-ink2">
          <li>The text of the mail you ask about is sent to the model. This includes mail of your Google and Microsoft accounts.</li>
          <li>It is sent only when you ask for a result, never on its own, and you are shown the exact text first.</li>
          <li>Personal details such as addresses and phone numbers are masked first, and some mail is never sent. "What may be sent" lists the rules and every request.</li>
          <li>With your own server, what it keeps is between you and its provider, and no server of OpenWren is in between. With OpenWren AI, the text passes through OpenWren's service on its way to the model; the service stores none of it.</li>
        </ul>
        <Button variant="primary" onClick={() => void setSetting("ai_consent", "yes")}>
          Switch the AI features on
        </Button>
      </>
    );
  }

  return (
    <>
      <div className={heading}>Where the model comes from</div>
      <Switch
        label="Where the model comes from"
        value={ours ? "openwren" : "own"}
        options={[
          ["openwren", "OpenWren AI"],
          ["own", "Your own server and key"],
        ]}
        onChange={(provider) => void setSetting("ai_provider", provider)}
      />
      <div className="mb-5">
        {ours ? (
          <OpenWrenAi />
        ) : (
          <div className="mt-2 rounded-[14px] border border-edge p-4">
            <p className="mb-3 text-[13px] text-ink2">Any server that speaks the OpenAI API, including one you run yourself. The key is kept in the system keyring.</p>
            <div className="grid grid-cols-2 gap-3 phone:grid-cols-1">
              <label className="col-span-2 phone:col-span-1">
                <span className={fieldCaption}>Server</span>
                <input className={fieldBox} value={settings.ai_server ?? ""} placeholder="https://api.example.com/v1" autoComplete="off" spellCheck={false} onChange={(e) => void setSetting("ai_server", e.target.value)} />
              </label>
              <label>
                <span className={fieldCaption}>Model</span>
                <input className={fieldBox} value={settings.ai_model ?? ""} placeholder="The model's name at that server" autoComplete="off" spellCheck={false} onChange={(e) => void setSetting("ai_model", e.target.value)} />
              </label>
              <label>
                <span className={fieldCaption}>Key</span>
                <input className={fieldBox} type="password" value={key} placeholder={status?.hasKey ? "Leave empty to keep it" : "Not needed by every server"} autoComplete="off" onChange={(e) => setKey(e.target.value)} />
              </label>
            </div>
            <label className="mt-3 flex items-start gap-2.5">
              <input type="checkbox" className="mt-1 flex-none" checked={settings.ai_thinking === "off"} onChange={(e) => void setSetting("ai_thinking", e.target.checked ? "off" : "on")} />
              <span>
                Answer without thinking first
                <span className="block text-[13px] text-ink2">Faster with models that think before they answer. Works with OpenRouter; another server may refuse the request, so leave it off there.</span>
              </span>
            </label>
            <div className="mt-3 flex items-center gap-3">
              <Button disabled={busy || !settings.ai_server?.trim() || !settings.ai_model?.trim()} onClick={() => void test()}>
                {busy ? "Asking…" : key.trim() ? "Save key and test" : "Test"}
              </Button>
              {status?.hasKey && (
                <button
                  type="button"
                  className="text-[13px] text-ink2 hover:text-ink hover:underline"
                  onClick={() =>
                    void backend
                      .aiSetKey("")
                      .then(refresh)
                      .catch((e) => setResult({ ok: false, text: errorText(e) }))
                  }
                >
                  Remove the saved key
                </button>
              )}
              <Outcome result={result} />
            </div>
          </div>
        )}
      </div>

      <div className={heading}>What it may do</div>
      <OnOff label="Summaries" on={settings.ai_summaries !== "off"} onChange={(on) => void setSetting("ai_summaries", on ? "on" : "off")} />
      <p className={note}>One or two sentences above a conversation, when you {isAndroid ? "tap" : "click"} "Summarise".</p>
      <OnOff label="Write and rewrite" on={settings.ai_write !== "off"} onChange={(on) => void setSetting("ai_write", on ? "on" : "off")} />
      <p className={note}>A draft from a short note with "Write for me", and a change to text you select while writing. You always press Send yourself.</p>
      <OnOff label="Ask your mailbox" on={settings.ai_ask !== "off"} onChange={(on) => void setSetting("ai_ask", on ? "on" : "off")} />
      <OnOff label="Show how long each answer took" on={settings.ai_timing === "on"} onChange={(on) => void setSetting("ai_timing", on ? "on" : "off")} />
      <p className={note}>For comparing models. The time is shown when an answer arrives and in the list of requests under "What may be sent".</p>
      <p className={note}>Three words or more in the search box are read as a question, asked when you {isAndroid ? 'tap "Ask"' : "press Enter"}. First the question alone goes to the model, which says what to search for. The search runs on this {DEVICE}; only the few messages it finds go to the model for the answer.</p>
    </>
  );
}

/** The rules for what leaves this computer, and the list of what did. */
function Rules() {
  const settings = useStore((s) => s.settings);
  /** With the option on, the list also says how long each answer took and which model gave it. */
  const timing = settings.ai_timing === "on";
  const setSetting = useStore((s) => s.setSetting);
  const showSent = useStore((s) => s.showSent);
  const accounts = useStore((s) => s.accounts);
  const folders = useStore((s) => s.folders);
  const never = neverSendList(settings.ai_never_send);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState("");
  const [requests, setRequests] = useState<AiRequests | null>(null);
  useEffect(() => {
    void backend
      .aiRequests(50)
      .then(setRequests)
      .catch(() => {});
  }, []);

  const save = (list: NeverSend[]) => void setSetting("ai_never_send", JSON.stringify(list));
  const add = (entry: NeverSend) => {
    if (!never.some((n) => n.kind === entry.kind && n.value === entry.value)) save([...never, entry]);
  };
  function addTyped() {
    const entry = neverSendEntry(typed);
    if (!entry) return setProblem("Enter an address such as ann@shop.example, or a domain such as shop.example.");
    add(entry);
    setTyped("");
    setProblem("");
  }
  const accountOf = (id: number) => accounts.find((a) => a.id === id)?.address ?? "an account that was removed";
  const shown = (n: NeverSend): [string, string] => {
    if (n.kind === "sender") return [n.value, "Sender"];
    if (n.kind === "domain") return [`Everyone at ${n.value}`, "Domain"];
    if (n.kind === "account") return [accountOf(n.value), "Whole account"];
    const folder = folders.find((f) => f.id === n.value);
    return [folder ? `${folder.name} · ${accountOf(folder.accountId)}` : "A folder that was removed", "Folder"];
  };
  const now = new Date();

  return (
    <>
      <div className={heading}>Show me the text before it is sent</div>
      <div className="mb-5 flex gap-2" role="radiogroup" aria-label="Show me the text before it is sent">
        <Chip on={settings.ai_preview !== "off"} onClick={() => void setSetting("ai_preview", "on")}>
          On
        </Chip>
        <Chip on={settings.ai_preview === "off"} onClick={() => void setSetting("ai_preview", "off")}>
          Off
        </Chip>
      </div>

      <div className={heading}>Never send</div>
      <p className="mb-2 text-[13px] text-ink2">Mail from these senders, in these folders or of these accounts never goes to a model.</p>
      {never.length > 0 && (
        <div className="mb-2 rounded-[10px] border border-edge">
          {never.map((n) => {
            const [what, kind] = shown(n);
            return (
              <div key={`${n.kind}-${n.value}`} className="flex items-center gap-2 border-b border-edge py-1 pr-1.5 pl-3 last:border-b-0">
                <span className="selectable min-w-0 flex-1 truncate">{what}</span>
                <span className="flex-none rounded-full bg-chip px-2 py-px text-xs text-ink2">{kind}</span>
                <IconButton label={`Remove ${what}`} className="size-7" onClick={() => save(never.filter((other) => other !== n))}>
                  <IconX size={15} />
                </IconButton>
              </div>
            );
          })}
        </div>
      )}
      <div className="mb-1 flex items-center gap-2 phone:flex-wrap">
        <input
          className={`${fieldBox} min-w-0 flex-1 phone:min-w-[60%]`}
          value={typed}
          placeholder="An address or a domain"
          aria-label="An address or a domain never to send"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addTyped()}
        />
        <Button className="flex-none" onClick={addTyped}>
          <IconPlus size={16} /> Add
        </Button>
        <select
          className={`${fieldBox.replace("w-full", "w-44")} flex-none`}
          aria-label="A folder or an account never to send"
          value=""
          onChange={(e) => {
            const [kind, id] = e.target.value.split(":");
            if (kind === "folder" || kind === "account") add({ kind, value: Number(id) });
          }}
        >
          <option value="">Folder or account…</option>
          {accounts.map((a) => (
            <optgroup key={a.id} label={a.address}>
              <option value={`account:${a.id}`}>The whole account</option>
              {folders
                .filter((f) => f.accountId === a.id)
                .map((f) => (
                  <option key={f.id} value={`folder:${f.id}`}>
                    {f.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </div>
      {problem && (
        <p className="mb-1 text-[13px] text-danger" role="alert">
          {problem}
        </p>
      )}

      <div className={`${heading} mt-5`}>Always left out or masked</div>
      <ul className="mb-2 grid grid-cols-2 phone:grid-cols-1 gap-x-4 gap-y-1 text-[13px] text-ink2">
        {["Sign-in codes and password resets", "Mail that carries a warning", "Encrypted mail", "Attached files", "Quoted earlier messages and signatures", "Headers other than sender, date and subject", "The part of a link after its question mark"].map((item) => (
          <li key={item} className="flex gap-1.5">
            <IconCheck size={15} className="mt-0.5 flex-none text-brand" />
            {item}
          </li>
        ))}
        <li className="col-span-2 flex gap-1.5 phone:col-span-1">
          <IconCheck size={15} className="mt-0.5 flex-none text-brand" />
          Names, email addresses, phone numbers, bank and card numbers: masked as placeholders such as [NAME_1]
        </li>
      </ul>

      <div className="mb-1 flex items-baseline gap-2">
        <span className="font-semibold">Requests</span>
        <span className="text-[13px] text-ink2">{requests ? `Last 30 days: ${requests.sent} sent, ${requests.held} held back. This list stays on this ${DEVICE}.` : ""}</span>
      </div>
      {!requests || requests.list.length === 0 ? (
        <p className="text-[13px] text-ink3">Nothing has been sent to a model yet.</p>
      ) : (
        <table className="w-full table-fixed border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-ink2">
              <th className="w-[92px] border-b border-edge py-1.5 pr-2 font-normal">When</th>
              <th className="w-[84px] border-b border-edge py-1.5 pr-2 font-normal">For</th>
              <th className="border-b border-edge py-1.5 pr-2 font-normal">About</th>
              <th className="w-[120px] phone:hidden border-b border-edge py-1.5 pr-2 font-normal">Sent to</th>
              {timing && <th className="w-[64px] phone:hidden border-b border-edge py-1.5 pr-2 text-right font-normal">Took</th>}
              <th className="w-[40px] border-b border-edge py-1.5 font-normal">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {requests.list.map((r) => (
              <tr key={r.id} className="align-top">
                <td className="border-b border-edge py-1.5 pr-2 whitespace-nowrap text-ink2">{shortTime(new Date(r.at * 1000), now)}</td>
                <td className="border-b border-edge py-1.5 pr-2">{KINDS[r.kind] ?? r.kind}</td>
                <td className="selectable border-b border-edge py-1.5 pr-2">
                  <div className="truncate">{r.subject || "(no subject)"}</div>
                  {r.result === "held" && <div className="text-ink2">Held back. {r.reason}</div>}
                </td>
                <td className="truncate phone:hidden border-b border-edge py-1.5 pr-2 text-ink2" title={r.model || undefined}>
                  {r.result === "held" ? "Nowhere" : timing && r.model ? r.model : r.host}
                </td>
                {timing && <td className="phone:hidden border-b border-edge py-1.5 pr-2 text-right whitespace-nowrap text-ink2">{r.tookMs != null ? tookText(r.tookMs) : ""}</td>}
                <td className="border-b border-edge py-1.5 text-right">
                  {r.result === "sent" && (
                    <button type="button" className="text-brand hover:underline" aria-label={`See what was sent for ${r.subject}`} onClick={() => void showSent(r.id)}>
                      See
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/** The memory's entry for the user themself, kept among the addresses under this key. */
const YOU = { address: "you", name: "About you" };

/**
 * What the AI remembers: short notes about the user and about the people they write with.
 * It adds them itself while it drafts (they come back with the draft, in the same request),
 * and the user can add, remove or forget any of them here.
 */
function Memory() {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const [list, setList] = useState<ContactNotes[]>([]);
  const [open, setOpen] = useState<{ address: string; name: string } | null>(YOU);
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Contact[]>([]);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const load = () =>
    backend
      .contactsWithNotes()
      .then((all) => {
        setList(all);
        setOpen((now) => now ?? YOU);
      })
      .catch((e) => setProblem(errorText(e)));
  useEffect(() => void load(), []);
  // People already written with, as the composer suggests them.
  useEffect(() => {
    let current = true;
    if (!typed.trim()) return setFound([]);
    void backend
      .suggestContacts(typed.trim())
      .then((contacts) => current && setFound(contacts))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [typed]);

  const notes = list.find((c) => c.address === open?.address)?.notes ?? [];
  const save = (next: string[]) => {
    if (!open) return;
    setProblem("");
    void backend
      .setContactNotes(open.address, next)
      .then(load)
      .catch((e) => setProblem(errorText(e)));
  };
  const choose = (contact: { address: string; name: string }) => {
    setOpen({ address: contact.address.toLowerCase(), name: contact.name });
    setTyped("");
    setNote("");
  };
  const addNote = () => {
    if (!note.trim()) return;
    save([...notes, note.trim()]);
    setNote("");
  };
  const entry = neverSendEntry(typed);
  const row = "flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left";
  const you = open?.address === YOU.address;
  const people = list.filter((c) => c.address !== YOU.address);
  const count = (n: number) => (n === 0 ? "Nothing yet" : n === 1 ? "1 note" : `${n} notes`);
  const forgetAll = () => {
    setProblem("");
    void Promise.all(list.map((c) => backend.setContactNotes(c.address, [])))
      .then(load)
      .catch((e) => setProblem(errorText(e)));
  };

  return (
    <>
      <p className="mb-3 text-[13px] text-ink2">What the AI remembers to write better drafts: how you like to write, and who people are to you. It adds a note when your instruction for a draft tells it something lasting. Memory stays on this {DEVICE}, encrypted.</p>
      <div className="mb-4 flex items-center gap-2 text-[14px] phone:flex-wrap" role="radiogroup" aria-label="Let the AI add to its memory">
        <span className="mr-1 phone:w-full">Let the AI add to its memory</span>
        <Chip on={settings.ai_memory !== "off"} onClick={() => void setSetting("ai_memory", "on")}>
          On
        </Chip>
        <Chip on={settings.ai_memory === "off"} onClick={() => void setSetting("ai_memory", "off")}>
          Off
        </Chip>
        <span className="flex-1" />
        {list.length > 0 && (
          <Button className="h-7 flex-none text-[13px] text-danger" onClick={forgetAll}>
            Forget everything
          </Button>
        )}
      </div>
      <div className="flex min-h-[300px] gap-4 text-[14px] phone:flex-col">
        <div className="w-[150px] flex-none phone:w-full">
          <input className={`${fieldBox} mb-2 text-[14px]`} value={typed} placeholder="Find a person" aria-label="Find a person" autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
          {typed.trim() ? (
            <>
              {found.map((c) => (
                <button key={c.address} type="button" className={`${row} hover:bg-hover`} onClick={() => choose(c)}>
                  <span className="max-w-full truncate">{c.name || c.address}</span>
                  <span className="max-w-full truncate text-[13px] text-ink2">{c.address}</span>
                </button>
              ))}
              {/* Someone not written with yet: a full address is enough. */}
              {entry?.kind === "sender" && !found.some((c) => c.address.toLowerCase() === entry.value) && (
                <button type="button" className={`${row} hover:bg-hover`} onClick={() => choose({ address: entry.value, name: "" })}>
                  <span className="max-w-full truncate">{entry.value}</span>
                  <span className="text-[13px] text-ink2">Remember something about this address</span>
                </button>
              )}
              {found.length === 0 && entry?.kind !== "sender" && <p className="px-2.5 text-[13px] text-ink3">Nobody found. Type the full address to add someone.</p>}
            </>
          ) : (
            <>
              <button type="button" aria-current={you} className={`${row} ${you ? "bg-sel" : "hover:bg-hover"}`} onClick={() => choose(YOU)}>
                <span className="max-w-full truncate">{YOU.name}</span>
                <span className="text-[13px] text-ink2">{count(list.find((c) => c.address === YOU.address)?.notes.length ?? 0)}</span>
              </button>
              {people.map((c) => (
                <button key={c.address} type="button" aria-current={open?.address === c.address} className={`${row} ${open?.address === c.address ? "bg-sel" : "hover:bg-hover"}`} onClick={() => choose(c)}>
                  <span className="max-w-full truncate">{c.name || c.address}</span>
                  <span className="text-[13px] text-ink2">{count(c.notes.length)}</span>
                </button>
              ))}
              {people.length === 0 && <p className="mt-2 px-2.5 text-[13px] text-ink3">Nobody else yet. People appear here as the AI drafts mail to them.</p>}
            </>
          )}
        </div>
        <div className="min-w-0 flex-1 border-l border-edge pl-4 phone:border-t phone:border-l-0 phone:pt-3 phone:pl-0">
          {!open ? (
            <p className="text-[13px] text-ink3">Choose who to see the memory of.</p>
          ) : (
            <>
              <div className="mb-3">
                <div className="selectable truncate font-semibold">{open.name || open.address}</div>
                {you ? <div className="text-[13px] text-ink3">How you like your mail written</div> : open.name && <div className="selectable truncate text-[13px] text-ink3">{open.address}</div>}
              </div>
              <div className="mb-1 text-[13px] text-ink2">Remembered</div>
              <div className="mb-2 rounded-[10px] border border-edge">
                {notes.map((text, i) => (
                  <div key={`${i}-${text}`} className="flex items-center gap-2 border-b border-edge py-1 pr-1.5 pl-3">
                    <span className="selectable min-w-0 flex-1">{text}</span>
                    <IconButton label={`Remove the note "${text}"`} className="size-7" onClick={() => save(notes.filter((_, at) => at !== i))}>
                      <IconX size={15} />
                    </IconButton>
                  </div>
                ))}
                <div className="flex items-center gap-2 py-1 pr-1.5 pl-3">
                  <input
                    className="selectable min-w-0 flex-1 bg-transparent py-1 outline-none placeholder:text-ink3"
                    value={note}
                    placeholder={you ? "Add one yourself, such as: I sign off with my first name" : "Add one yourself, such as: handles expenses"}
                    aria-label={you ? "Add a note about you" : `Add a note about ${open.name || open.address}`}
                    onChange={(e) => setNote(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addNote()}
                  />
                  <Button className="h-7 flex-none" onClick={addNote}>
                    <IconPlus size={15} /> Add
                  </Button>
                </div>
              </div>
              {problem && (
                <p className="mb-2 text-[13px] text-danger" role="alert">
                  {problem}
                </p>
              )}
              <div className="mt-4 flex items-center gap-2">
                <span className="flex-1" />
                {notes.length > 0 && (
                  <Button
                    className="h-7 flex-none text-[13px] text-danger"
                    onClick={() => {
                      save([]);
                      setOpen(YOU);
                    }}
                  >
                    {you ? "Forget all about you" : "Forget this person"}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

const TABS: [string, () => React.ReactNode][] = [
  ["Model and features", Model],
  ["What may be sent", Rules],
  ["Memory", Memory],
];

/** The one switch for all the AI features, beside the page's title. Switching on is the same consent as the button under the list of what is sent. */
export function AiSwitch() {
  const on = useStore((s) => s.settings.ai_consent === "yes");
  const setSetting = useStore((s) => s.setSetting);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="AI features"
      title={on ? `The AI features are on. ${isAndroid ? "Tap" : "Click"} to switch them off.` : `The AI features are off. ${isAndroid ? "Tap" : "Click"} to switch them on.`}
      onClick={() => void setSetting("ai_consent", on ? "no" : "yes")}
      className={`ml-3 flex h-[22px] w-[38px] flex-none items-center rounded-full p-0.5 ${on ? "justify-end bg-brand" : "justify-start bg-ink3"}`}
    >
      <span className="size-[18px] rounded-full bg-white" />
    </button>
  );
}

/** Settings, AI: the model, what it may be used for, what may be sent to it, and what it remembers. */
export function AiSettings() {
  const [tab, setTab] = useState(0);
  const Tab = TABS[tab][1];
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="AI settings">
        {TABS.map(([name], i) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === i}
            onClick={() => setTab(i)}
            className={`h-7 rounded-full px-3 text-[13px] ${tab === i ? "bg-soft text-brand" : "border border-edge text-ink2 hover:bg-hover"}`}
          >
            {name}
          </button>
        ))}
      </div>
      <Tab />
    </>
  );
}
