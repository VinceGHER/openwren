import { IconArrowLeft, IconCheck, IconExternalLink, IconMail, IconPlus, IconX } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { backend, errorText } from "../../backend";
import { Button, Chip, IconButton, fieldBox, fieldCaption } from "../../components/ui";
import { OPENWREN_AI, neverSendEntry, neverSendList, trialDaysLeft, usagePercent } from "../../lib/ai";
import { shortTime } from "../../lib/dates";
import { useStore } from "../../store";
import type { AiAccount, AiRequests, AiStatus, Contact, ContactNotes, NeverSend } from "../../types";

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

/** A choice between two things, drawn as one control with the chosen half raised. */
function Switch<T extends string>({ label, value, options, onChange, small }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void; small?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={`grid gap-1 rounded-xl bg-canvas p-1 ${small ? "flex-none grid-flow-col" : "grid-cols-2"}`}>
      {options.map(([option, name]) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          onClick={() => onChange(option)}
          className={`rounded-lg border ${small ? "h-8 px-3.5 text-[14px]" : "h-[38px]"} ${value === option ? "border-edge bg-card font-semibold text-ink" : "border-transparent text-ink2 hover:text-ink"}`}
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

/** OpenWren AI, the paid service: start a trial, sign in with a mailed code, then the account. */
function OpenWrenAi() {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const handover = useStore((s) => s.aiHandover);
  const setHandover = useStore((s) => s.setAiHandover);
  const [account, setAccount] = useState<AiAccount | null>(null);
  /** Where a signed-out user is: reading the offer, typing the address, or typing the code. */
  const [step, setStep] = useState<"offer" | "email" | "code">("offer");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  /** The code found in a mail that reached an inbox here. */
  const [found, setFound] = useState<string | null>(null);
  /** Seconds until another code may be asked for. */
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const signedIn = !!settings.ai_account;

  useEffect(() => {
    if (!signedIn) return setAccount(null);
    void backend
      .aiAccount()
      .then((found) => {
        setAccount(found);
        // The service no longer accepts the sign-in, for instance after "Sign out everywhere" on its account page.
        if (!found) void setSetting("ai_account", "");
      })
      .catch((e) => setResult({ ok: false, text: errorText(e) }));
  }, [signedIn]);

  // While the code is awaited, look for its mail in the inboxes here, and count down to "send again".
  useEffect(() => {
    if (step !== "code" || signedIn) return;
    const timer = setInterval(() => {
      setWait((left) => Math.max(0, left - 1));
      void backend
        .aiCodeFromInbox()
        .then(setFound)
        .catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [step, signedIn]);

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

  const sendCode = () =>
    during(async () => {
      await backend.aiSendCode(email);
      setCode("");
      setFound(null);
      setWait(60);
      setStep("code");
    });

  const signIn = (address: string, withCode: string) =>
    during(async () => {
      try {
        await setSetting("ai_account", await backend.aiSignIn(address, withCode));
        setStep("offer");
        setHandover(null);
      } finally {
        setCode("");
      }
    });

  const panel = "mt-2 rounded-[14px] border border-line bg-sel p-5";
  const main = "inline-flex h-11 items-center gap-2 rounded-xl bg-brand px-5 font-semibold text-white hover:opacity-90 disabled:opacity-60";
  const quiet = "inline-flex h-11 items-center rounded-xl border border-edge bg-card px-4 text-ink hover:bg-hover disabled:opacity-60";

  // The welcome page in the browser handed a sign-in over. Any web page could open such a link, so it is only offered.
  if (handover && !signedIn) {
    return (
      <section className={panel} aria-label="Sign in to OpenWren AI">
        <h3 className="text-[19px] font-semibold">Sign in to OpenWren AI?</h3>
        <p className="mt-1 text-ink2">
          Your browser asked OpenWren to sign in as <span className="selectable font-semibold text-ink">{handover.email}</span>. Go on only if you just started a trial or signed in there yourself.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className={main} disabled={busy} onClick={() => void signIn(handover.email, handover.code)}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <button type="button" className={quiet} onClick={() => setHandover(null)}>
            Not now
          </button>
          <Outcome result={result} />
        </div>
      </section>
    );
  }

  if (!signedIn && step === "offer") {
    return (
      <section className={panel} aria-label="OpenWren AI">
        <span className="rounded-full bg-card px-2.5 py-0.5 text-xs font-medium text-brand">3 days free</span>
        <h3 className="mt-2 text-xl font-semibold">Nothing to set up</h3>
        <p className="mt-1 text-ink2">One subscription, and summaries, drafts and answers work. It also pays for OpenWren.</p>
        <ul className="mt-4 grid grid-cols-3 gap-2.5 text-[13px]">
          {[
            ["EU or US", "You choose where the model runs."],
            ["Masked first", "Names and numbers stay on this computer."],
            ["Not stored", "The service keeps none of your text."],
          ].map(([title, text]) => (
            <li key={title} className="rounded-[10px] bg-card px-3 py-2.5">
              <div className="font-semibold">{title}</div>
              <div className="text-ink2">{text}</div>
            </li>
          ))}
        </ul>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button type="button" className={main} onClick={() => void backend.openLink(`${OPENWREN_AI}/sign-up`)}>
            Start the free trial
            <IconExternalLink size={16} />
          </button>
          <button type="button" className={quiet} onClick={() => (setResult(null), setStep("email"))}>
            I already subscribed
          </button>
        </div>
        <p className="mt-3 text-[13px] text-ink2">Then $12 a month, before tax. The trial starts in your browser and takes a minute. Cancel any time.</p>
      </section>
    );
  }

  if (!signedIn) {
    const back = (
      <IconButton label="Back" onClick={() => (setResult(null), setStep(step === "code" ? "email" : "offer"))}>
        <IconArrowLeft size={18} />
      </IconButton>
    );
    if (step === "email") {
      return (
        <section className={panel} aria-label="Sign in to OpenWren AI">
          <div className="flex items-start gap-2.5">
            {back}
            <div>
              <h3 className="text-[19px] font-semibold">Sign in to OpenWren AI</h3>
              <p className="text-ink2">There is no password. We mail you a 6-digit code.</p>
            </div>
          </div>
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void sendCode();
            }}
          >
            <label>
              <span className={fieldCaption}>Email address</span>
              <input className={`${fieldBox} h-11`} type="email" value={email} autoComplete="email" spellCheck={false} autoFocus onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            </label>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="submit" className={main} disabled={busy || !email.includes("@")}>
                {busy ? "Sending…" : "Send me the code"}
              </button>
              <Outcome result={result} />
            </div>
          </form>
        </section>
      );
    }
    return (
      <section className={panel} aria-label="Sign in to OpenWren AI">
        <div className="flex items-start gap-2.5">
          {back}
          <div>
            <h3 className="text-[19px] font-semibold">Enter the code we mailed you</h3>
            <p className="text-ink2">
              If <span className="selectable font-semibold text-ink">{email}</span> has an account, a code is on its way.
            </p>
          </div>
        </div>
        {found && found !== code && (
          <div className="mt-4 flex items-center gap-3 rounded-xl bg-card px-3 py-2.5 text-[14px]">
            <IconMail size={18} className="flex-none text-brand" />
            <span className="min-w-0 flex-1">
              The code just arrived in your inbox here: <strong className="font-semibold">{found}</strong>
            </span>
            <button type="button" className="h-8 flex-none rounded-lg bg-soft px-3.5 font-semibold text-on-soft" disabled={busy} onClick={() => void signIn(email, found)}>
              Use it
            </button>
          </div>
        )}
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void signIn(email, code);
          }}
        >
          <CodeBoxes
            value={code}
            onChange={(typed) => {
              setCode(typed);
              // The sixth digit signs in; no need to reach for the button.
              if (typed.length === 6 && !busy) void signIn(email, typed);
            }}
          />
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="submit" className={main} disabled={busy || code.length !== 6}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
            {wait > 0 ? (
              <span className="text-[13px] text-ink2">
                No mail? Send again in 0:{String(wait).padStart(2, "0")}
              </span>
            ) : (
              <button type="button" className="text-[13px] text-ink2 underline hover:text-ink" disabled={busy} onClick={() => void sendCode()}>
                Send the code again
              </button>
            )}
            <Outcome result={result} />
          </div>
        </form>
      </section>
    );
  }

  const region = settings.ai_region === "us" ? "us" : "eu";
  const daysLeft = trialDaysLeft(account?.trialEnds, new Date());
  const state = !account ? null : !account.paid ? "ended" : daysLeft > 0 ? "trial" : "paid";
  return (
    <section className="mt-2 rounded-[14px] border border-edge" aria-label="Your OpenWren AI account">
      <div className="flex items-center gap-3 border-b border-edge px-4 py-3.5">
        <span aria-hidden="true" className="flex h-[38px] w-[38px] flex-none items-center justify-center rounded-full bg-soft font-semibold text-on-soft">
          {(settings.ai_account ?? "?").charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="selectable truncate font-semibold">{settings.ai_account}</div>
          <div className="text-[13px] text-ink2">
            {state === "trial" && `Free until ${day(account!.trialEnds!)}, then $12 a month`}
            {state === "paid" && "$12 a month, before tax"}
            {state === "ended" && 'The AI features are off for this account. "Manage billing" starts it again.'}
          </div>
        </div>
        {state && (
          <span className={`flex flex-none items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[13px] font-medium ${state === "ended" ? "bg-warn text-on-warn" : "bg-soft text-on-soft"}`}>
            <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-current" />
            {state === "trial" ? `Trial, ${daysLeft} ${daysLeft === 1 ? "day" : "days"} left` : state === "paid" ? "Subscribed" : "Ended"}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3.5 border-b border-edge px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div>Where the model runs</div>
          <div className="text-[13px] text-ink2">Claude Haiku on Amazon Bedrock, inside that region. Your text is not kept.</div>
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
      {account && (
        <div className="flex flex-col gap-3 border-b border-edge px-4 py-3.5">
          <Usage label="Today" used={account.usedToday} limit={account.dailyLimit} of="daily" />
          <Usage label="Last 7 days" used={account.usedThisWeek} limit={account.weeklyLimit} of="weekly" />
          <span className="text-[13px] text-ink2">Reading and answering mail stays far below the limits. The daily one starts again at midnight UTC.</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Button onClick={() => void backend.openLink(`${OPENWREN_AI}/account`)}>
          Manage billing
          <IconExternalLink size={14} />
        </Button>
        <Button disabled={busy} onClick={() => void during(async () => (await backend.aiTest(), setResult({ ok: true, text: "Working" })))}>
          {busy ? "Checking…" : "Check the connection"}
        </Button>
        <Outcome result={result} />
        <span className="flex-1" />
        <button
          type="button"
          className="h-[34px] rounded-full px-3 text-ink2 hover:bg-hover hover:text-ink"
          onClick={() =>
            void during(async () => {
              await backend.aiSignOut();
              await setSetting("ai_account", "");
            })
          }
        >
          Sign out
        </button>
      </div>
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
  const handover = useStore((s) => s.aiHandover);
  // A sign-in handed over from the service's welcome page means the service is what the user wants.
  useEffect(() => {
    if (handover && settings.ai_provider !== "openwren") void setSetting("ai_provider", "openwren");
  }, [handover]);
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
      <p className="mb-4 text-[13px] text-ink2">Nothing is sent until a model is set up, and then only when you ask for a summary, a draft or an answer.</p>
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
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2">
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
      <p className={note}>One or two sentences above a conversation, when you click "Summarise".</p>
      <OnOff label="Write and rewrite" on={settings.ai_write !== "off"} onChange={(on) => void setSetting("ai_write", on ? "on" : "off")} />
      <p className={note}>A draft from a short note with "Write for me", and a change to text you select while writing. You always press Send yourself.</p>
      <OnOff label="Ask your mailbox" on={settings.ai_ask !== "off"} onChange={(on) => void setSetting("ai_ask", on ? "on" : "off")} />
      <p className={note}>Three words or more in the search box are read as a question, asked when you press Enter. First the question alone goes to the model, which says what to search for. The search runs on this computer; only the few messages it finds go to the model for the answer.</p>
      <Button onClick={() => void setSetting("ai_consent", "no")}>Switch the AI features off</Button>
    </>
  );
}

/** The rules for what leaves this computer, and the list of what did. */
function Rules() {
  const settings = useStore((s) => s.settings);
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
      <p className="mb-4 text-[13px] text-ink2">These rules always apply, to every model.</p>
      <OnOff label="Show me the text before it is sent" on={settings.ai_preview !== "off"} onChange={(on) => void setSetting("ai_preview", on ? "on" : "off")} />
      <p className={note}>You see exactly what goes out and can cancel.</p>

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
      <div className="mb-1 flex items-center gap-2">
        <input
          className={`${fieldBox} min-w-0 flex-1`}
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
      <ul className="mb-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] text-ink2">
        {["Sign-in codes and password resets", "Mail that carries a warning", "Encrypted mail", "Attached files", "Quoted earlier messages and signatures", "Headers other than sender, date and subject", "The part of a link after its question mark"].map((item) => (
          <li key={item} className="flex gap-1.5">
            <IconCheck size={15} className="mt-0.5 flex-none text-brand" />
            {item}
          </li>
        ))}
        <li className="col-span-2 flex gap-1.5">
          <IconCheck size={15} className="mt-0.5 flex-none text-brand" />
          Names, email addresses, phone numbers, bank and card numbers: masked as placeholders such as [NAME_1]
        </li>
      </ul>
      <p className="mb-5 text-[13px] text-ink2">All of this is found on this computer, without a model. Addresses, bank and card numbers are found by their shape. Digits are masked as a phone number only when they are a real one. Names are those of the people you have exchanged mail with, so a name nobody wrote to you under is not found, and nothing hides what a message is about. The real values are put back into the answer here.</p>

      <div className="mb-1 flex items-baseline gap-2">
        <span className="font-semibold">Requests</span>
        <span className="text-[13px] text-ink2">{requests ? `Last 30 days: ${requests.sent} sent, ${requests.held} held back. This list stays on this computer.` : ""}</span>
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
              <th className="w-[120px] border-b border-edge py-1.5 pr-2 font-normal">Sent to</th>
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
                <td className="truncate border-b border-edge py-1.5 pr-2 text-ink2">{r.result === "held" ? "Nowhere" : r.host}</td>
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

/** The user's own notes on the people they write with, by address. */
function Contacts() {
  const [list, setList] = useState<ContactNotes[]>([]);
  const [open, setOpen] = useState<{ address: string; name: string } | null>(null);
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Contact[]>([]);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const load = () =>
    backend
      .contactsWithNotes()
      .then((all) => {
        setList(all);
        setOpen((now) => now ?? all[0] ?? null);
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

  return (
    <>
      <p className="mb-4 text-[13px] text-ink2">Notes you keep about an address, so a draft or a summary knows who it is about. They are stored encrypted on this computer, and only you add them.</p>
      <div className="flex min-h-[300px] gap-4">
        <div className="w-[190px] flex-none">
          <input className={`${fieldBox} mb-2`} value={typed} placeholder="Find a contact" aria-label="Find a contact" autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
          {typed.trim() ? (
            <>
              {found.map((c) => (
                <button key={c.address} type="button" className={`${row} hover:bg-hover`} onClick={() => choose(c)}>
                  <span className="max-w-full truncate">{c.name || c.address}</span>
                  <span className="max-w-full truncate text-xs text-ink2">{c.address}</span>
                </button>
              ))}
              {/* Someone not written with yet: a full address is enough. */}
              {entry?.kind === "sender" && !found.some((c) => c.address.toLowerCase() === entry.value) && (
                <button type="button" className={`${row} hover:bg-hover`} onClick={() => choose({ address: entry.value, name: "" })}>
                  <span className="max-w-full truncate">{entry.value}</span>
                  <span className="text-xs text-ink2">Add notes on this address</span>
                </button>
              )}
              {found.length === 0 && entry?.kind !== "sender" && <p className="px-2.5 text-[13px] text-ink3">Nobody found. Type the full address to add someone.</p>}
            </>
          ) : list.length === 0 ? (
            <p className="px-2.5 text-[13px] text-ink3">No notes yet. Find a contact to add the first.</p>
          ) : (
            list.map((c) => (
              <button key={c.address} type="button" aria-current={open?.address === c.address} className={`${row} ${open?.address === c.address ? "bg-sel" : "hover:bg-hover"}`} onClick={() => choose(c)}>
                <span className="max-w-full truncate">{c.name || c.address}</span>
                <span className="text-xs text-ink2">{c.notes.length === 1 ? "1 note" : `${c.notes.length} notes`}</span>
              </button>
            ))
          )}
        </div>
        <div className="min-w-0 flex-1 border-l border-edge pl-4">
          {!open ? (
            <p className="text-[13px] text-ink3">Choose a contact to see or add notes.</p>
          ) : (
            <>
              <div className="mb-3">
                <div className="selectable truncate">{open.name || open.address}</div>
                {open.name && <div className="selectable truncate text-[13px] text-ink3">{open.address}</div>}
              </div>
              <div className={heading}>Notes</div>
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
                    placeholder="Add a note, such as: handles expenses"
                    aria-label={`Add a note on ${open.name || open.address}`}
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
                <span className="min-w-0 flex-1 text-xs text-ink2">Notes go to the model only with a request about a conversation this person is in.</span>
                {notes.length > 0 && (
                  <Button
                    className="h-7 flex-none text-[13px] text-danger"
                    onClick={() => {
                      save([]);
                      setOpen(null);
                    }}
                  >
                    Forget this contact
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
  ["Notes on your contacts", Contacts],
];

/** Settings, AI: the model server, what it may be used for, and what may be sent to it. */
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
