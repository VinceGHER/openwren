import {
  IconArrowLeft,
  IconArrowRight,
  IconBrandGoogle,
  IconBrandWindows,
  IconCheck,
  IconCode,
  IconEyeOff,
  IconKey,
  IconList,
  IconLock,
  IconMail,
  IconPaperclip,
  IconPencil,
  IconShieldCheck,
  IconSparkles,
  IconUserHeart,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import logo from "../../src-tauri/icons/128x128@2x.png";
import { backend } from "../backend";
import { PRIVACY_PAGE, REPOSITORY } from "../lib/links";
import { TEXT_SIZES } from "../lib/font";
import { useStore } from "../store";
import { useBack } from "../lib/back";
import { DEVICE, SELLS_PLANS, isAndroid } from "../lib/device";
import { preferAccountKind } from "./AddAccount";
import { AiAddress, AiCode, AiCodeHint } from "./ai/AiSettings";
import { PLAN_NAMES, PeriodSwitch, PlanCards, planPrice } from "./ai/plans";
import { useOpenWrenAi } from "./ai/useOpenWrenAi";
import { MOD } from "../lib/keys";

const STEPS = ["Welcome", "Account", "Look", "AI", "Ready"] as const;
const AI_STEP = 3;

/** The filled accent button used only here: the one obvious next step on each screen. */
function Next({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand px-5 whitespace-nowrap text-card phone:px-3.5 hover:opacity-90 disabled:opacity-40">
      {children}
    </button>
  );
}

function Point({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="flex gap-3.5">
      <div className="flex size-10 flex-none items-center justify-center rounded-xl bg-soft text-brand">{icon}</div>
      <div>
        <div className="text-ink">{title}</div>
        <div className="text-ink2">{text}</div>
      </div>
    </div>
  );
}

/** A question with two answers, neither chosen in advance: each answer is a card that says what it means. */
function Question<T extends string>({ title, text, value, options, onChange }: { title: string; text: string; value: T | ""; options: [T, string, string][]; onChange: (answer: T) => void }) {
  return (
    <div className="mt-6">
      <h2 className="text-[17px] text-ink">{title}</h2>
      <p className="mt-1 text-[14px] text-ink2">{text}</p>
      <div className="mt-3 grid grid-cols-2 gap-3" role="radiogroup" aria-label={title}>
        {options.map(([answer, name, means]) => (
          <button
            key={answer}
            type="button"
            role="radio"
            aria-checked={value === answer}
            onClick={() => onChange(answer)}
            className={`flex flex-col gap-1 rounded-2xl border px-4 py-3 text-left ${value === answer ? "border-line bg-sel" : "border-edge hover:border-line hover:bg-hover"}`}
          >
            <span className="flex items-center gap-2 font-semibold text-ink">
              <span aria-hidden="true" className={`flex size-4 flex-none items-center justify-center rounded-full border ${value === answer ? "border-brand" : "border-ink3"}`}>
                {value === answer && <span className="size-2 rounded-full bg-brand" />}
              </span>
              {name}
            </span>
            {means && <span className="text-[13px] text-ink2">{means}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div>
      <div className="mb-2 text-ink2">{label}</div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {options.map(([v, name]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            onClick={() => onChange(v)}
            className={`h-9 rounded-full px-4 ${value === v ? "bg-soft text-brand" : "border border-edge text-ink2 hover:bg-hover"}`}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A small picture of the app for the right-hand side: three messages, one of them flagged as suspicious. */
function Preview() {
  const row = "flex items-center gap-3 rounded-2xl bg-card px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.06)]";
  const avatar = "flex size-9 flex-none items-center justify-center rounded-full text-xs";
  return (
    <div className="flex w-full max-w-[380px] flex-col gap-3" aria-hidden="true">
      <div className={row}>
        <div className={`${avatar} bg-[#1f1f1e] text-white`}>
          <IconMail size={17} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-ink">
            Mona Kane <span className="size-[7px] rounded-full bg-dot" /> <span className="ml-auto text-xs text-brand">9:41</span>
          </div>
          <div className="truncate text-ink2">Event announcement content</div>
        </div>
      </div>
      <div className={`${row} translate-x-6`}>
        <div className={`${avatar} bg-chip text-ink2`}>PS</div>
        <div className="min-w-0 flex-1">
          <div className="text-ink">PayPal Security</div>
          <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-warn px-2.5 py-0.5 text-xs text-on-warn">
            <IconShieldCheck size={14} /> Sender not confirmed
          </div>
        </div>
      </div>
      <div className={row}>
        <div className={`${avatar} bg-[#1DB954] text-white`}>
          <IconPaperclip size={17} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-ink">Weekly digest</div>
          <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-soft px-2.5 py-0.5 text-xs text-brand">
            <IconEyeOff size={14} /> 2 trackers removed
          </div>
        </div>
      </div>
    </div>
  );
}

/** First-run welcome: what OpenWren is, add an account, pick the look, the optional AI features, start. */
export function Onboarding() {
  const accounts = useStore((s) => s.accounts);
  const settings = useStore((s) => s.settings);
  const { setSetting, setDialog, setWelcome } = useStore.getState();
  // Nothing is chosen in advance: the count is sent only after "Count this copy".
  const counted = settings.usage_stats === "on" ? true : settings.usage_stats === "off" ? false : null;
  // Opened from the notice about OpenWren AI, the screens start on its step.
  const [step, setStep] = useState(() => (useStore.getState().welcomeAt === "ai" ? AI_STEP : 0));
  const [sentShown, setSentShown] = useState(false);
  const had = useState(accounts.length)[0];

  // Adding an account in the dialog moves the welcome on by itself.
  useEffect(() => {
    if (step === 1 && accounts.length > had) setStep(2);
  }, [accounts.length, had, step]);

  // Outlook is offered when this copy can sign in with Microsoft (official packages can).
  // Asked again when a dialog closes: a client ID may have been entered in Settings meanwhile.
  const dialog = useStore((s) => s.dialog);
  const [outlook, setOutlook] = useState(false);
  useEffect(() => {
    if (dialog) return;
    void backend.signInProviders().then((p) => setOutlook(p.includes("microsoft")), () => {});
  }, [dialog]);
  const aiOn = settings.ai_consent === "yes";
  // OpenWren AI is started right here: the address just added is the account, and its code is read from the inbox.
  const ai = useOpenWrenAi();
  const ours = settings.ai_provider !== "own";
  const [typedAddress, setAiAddress] = useState<string | null>(null);
  const aiAddress = typedAddress ?? accounts[0]?.address ?? "";
  const aiConnected = aiOn && ours && ai.signedIn && !!ai.account?.paid && ai.phase === "idle";
  /** True on the screen that offers OpenWren AI, with its examples and plans. */
  const aiOffer = step === AI_STEP && !aiConnected && ai.phase === "idle" && !(aiOn && !ours);
  /** Switches the AI features on with OpenWren AI and mails the code: the one click the offer asks for. */
  const startAi = (why: "trial" | "sign-in") => {
    void setSetting("ai_consent", "yes");
    void setSetting("ai_provider", "openwren");
    // Signed in before, but the card step was left: go straight back to it.
    if (ai.signedIn) SELLS_PLANS ? void ai.subscribe() : ai.checkPlan();
    else void ai.start(aiAddress, why);
  };
  /** Where the model runs: not chosen for the user, so the connected screen asks. */
  const aiRegion = settings.ai_region === "us" || settings.ai_region === "eu" ? settings.ai_region : "";
  /** Whether the text is shown before it is sent: asked too, so "on" here means the user said so. */
  const aiPreview = settings.ai_preview === "on" || settings.ai_preview === "off" ? settings.ai_preview : "";
  const leaveAi = () => {
    // Left before it was connected: the AI features stay off, as they were.
    if (ours && !aiConnected) {
      ai.cancel();
      if (aiOn) void setSetting("ai_consent", "no");
    }
    setStep(4);
  };
  const trialEnd = ai.account?.trialEnds
    ? new Date(ai.account.trialEnds).toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
      })
    : null;

  const add = (kind: "google" | "microsoft" | "imap") => {
    preferAccountKind(kind);
    setDialog("add-account");
  };
  const back = () => (step === AI_STEP && !aiConnected && ai.phase !== "idle" ? ai.cancel() : setStep(step - 1));
  useBack(step > 0, back);
  const finish = () => {
    void setSetting("onboarded", "yes");
    setWelcome(false);
  };
  const card = "flex w-full items-center gap-4 rounded-2xl border border-edge px-5 py-4 text-left hover:border-line hover:bg-hover";

  return (
    <div className="absolute inset-0 z-[5] flex bg-card" role="dialog" aria-modal="true" aria-label="Welcome to OpenWren">
      <div className="flex min-w-0 flex-1 flex-col px-14 py-10 phone:px-5 phone:pt-4 phone:pb-4">
        <div className="flex items-center gap-2.5">
          <img src={logo} alt="" className="size-8" />
          <span className="text-lg text-ink">OpenWren</span>
          <button type="button" onClick={finish} className="ml-auto rounded-lg px-3 py-1.5 text-ink3 hover:bg-hover hover:text-ink">
            Skip
          </button>
        </div>

        {/* In a short window the page scrolls; the buttons below stay in view. */}
        <div className="-mr-4 flex min-h-0 flex-1 flex-col overflow-y-auto py-6 pr-4">
          <div className={`my-auto ${aiOffer ? "max-w-[680px] lg:max-w-[1080px]" : "max-w-[460px]"}`}>
            {step === 0 && (
              <>
                <h1 className="text-[34px] phone:text-[28px] leading-tight text-ink">Mail that stays yours</h1>
                <p className="mt-3 text-[17px] text-ink2">OpenWren is an open-source mail app for Gmail and any other mail account. It keeps your mail on this {DEVICE} and tells no one what you read.</p>
                <div className="mt-8 flex flex-col gap-5">
                  <Point icon={<IconLock size={20} />} title="Private by design" text={`Your mail is stored encrypted on this ${DEVICE}. No tracking, no ads.`} />
                  <Point icon={<IconShieldCheck size={20} />} title="Watches your back" text="Trackers are removed and suspicious messages are flagged before you click." />
                  <Point icon={<IconMail size={20} />} title="All your mail in one place" text="Several accounts, one inbox, and search that reaches back years." />
                  <div className="flex gap-3.5">
                    <div className="flex size-10 flex-none items-center justify-center rounded-xl bg-soft text-brand">
                      <IconCode size={20} />
                    </div>
                    <div>
                      <div className="text-ink">Free and open source</div>
                      <div className="text-ink2">
                        No price, no ads. Every line of code is public, so you can check it yourself.{" "}
                        <button type="button" className="text-brand underline" onClick={() => void backend.openLink(REPOSITORY)}>
                          View the code
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <h1 className="text-[30px] leading-tight text-ink">Add your mail account</h1>
                <p className="mt-3 text-ink2">Your password or sign-in is kept in your system's password store, never in OpenWren's files.</p>
                {accounts.length > 0 && (
                  <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-soft px-3 py-1 text-brand">
                    <IconCheck size={16} /> {accounts.length === 1 ? accounts[0].address : `${accounts.length} accounts`} added
                  </p>
                )}
                <div className="mt-6 flex flex-col gap-3">
                  <button type="button" className={card} onClick={() => add("google")}>
                    <span className="flex size-11 flex-none items-center justify-center rounded-xl bg-soft text-brand">
                      <IconBrandGoogle size={22} />
                    </span>
                    <span>
                      <span className="block text-ink">Gmail</span>
                      <span className="block text-ink2">With an app password from your Google account</span>
                    </span>
                    <IconArrowRight size={18} className="ml-auto text-ink3" />
                  </button>
                  {outlook && (
                    <button type="button" className={card} onClick={() => add("microsoft")}>
                      <span className="flex size-11 flex-none items-center justify-center rounded-xl bg-soft text-brand">
                        <IconBrandWindows size={22} />
                      </span>
                      <span>
                        <span className="block text-ink">Outlook</span>
                        <span className="block text-ink2">Outlook.com, Hotmail, Live and Microsoft 365, with Microsoft's sign-in</span>
                      </span>
                      <IconArrowRight size={18} className="ml-auto text-ink3" />
                    </button>
                  )}
                  <button type="button" className={card} onClick={() => add("imap")}>
                    <span className="flex size-11 flex-none items-center justify-center rounded-xl bg-soft text-brand">
                      <IconMail size={22} />
                    </span>
                    <span>
                      <span className="block text-ink">Other mail account</span>
                      <span className="block text-ink2">Any provider, with your address and password (IMAP)</span>
                    </span>
                    <IconArrowRight size={18} className="ml-auto text-ink3" />
                  </button>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <h1 className="text-[30px] leading-tight text-ink">Make it yours</h1>
                <p className="mt-3 text-ink2">You can change all of this later in Settings.</p>
                <div className="mt-7 flex flex-col gap-6">
                  <Choice
                    label="Theme"
                    value={(settings.theme ?? "system") as "system" | "light" | "dark"}
                    onChange={(v) => void setSetting("theme", v)}
                    options={[
                      ["system", `Match my ${DEVICE}`],
                      ["light", "Light"],
                      ["dark", "Dark"],
                    ]}
                  />
                  <Choice label="Text size" value={settings.text_size ?? "15"} onChange={(v) => void setSetting("text_size", v)} options={TEXT_SIZES} />
                  <Choice
                    label="Time"
                    value={settings.time_format === "12" ? "12" : "24"}
                    onChange={(v) => void setSetting("time_format", v)}
                    options={[
                      ["24", "15:05"],
                      ["12", "3:05 PM"],
                    ]}
                  />
                </div>
                <div className="mt-7 rounded-2xl border border-edge px-4 py-4">
                  <div className="flex items-start gap-3.5">
                    <div className="flex size-10 flex-none items-center justify-center rounded-full bg-soft text-brand">
                      <IconUserHeart size={20} />
                    </div>
                    <div className="min-w-0">
                      <div id="usage-count" className="text-ink">
                        Let me know you're here
                      </div>
                      <div className="mt-1 text-[13px] text-ink2">
                        OpenWren is free, and I build it in my spare time. I can't see who uses it, by design. If you say yes, your copy sends one anonymous signal a day, and I see a number go up by one. That number is what keeps me maintaining it.
                      </div>
                      <div className="mt-1.5 text-[13px] text-ink3">No name, no address, no mail. Vincent, maintainer</div>
                    </div>
                  </div>
                  <div className="mt-3.5 flex flex-wrap items-center gap-2" role="radiogroup" aria-labelledby="usage-count">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={counted === true}
                      onClick={() => void setSetting("usage_stats", "on")}
                      className={`h-9 rounded-lg border px-3.5 text-[14px] ${counted === true ? "border-brand bg-brand/10 text-brand" : "border-edge text-ink hover:bg-hover"}`}
                    >
                      Count me in
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={counted === false}
                      onClick={() => void setSetting("usage_stats", "off")}
                      className={`h-9 rounded-lg border px-3.5 text-[14px] ${counted === false ? "border-brand bg-brand/10 text-brand" : "border-edge text-ink hover:bg-hover"}`}
                    >
                      No, thanks
                    </button>
                    <button type="button" aria-expanded={sentShown} aria-controls="usage-sent" onClick={() => setSentShown(!sentShown)} className="ml-auto rounded-md px-1.5 py-1 text-[13px] text-brand hover:underline">
                      {sentShown ? "Hide what is sent" : "See what is sent"}
                    </button>
                  </div>
                  {sentShown && (
                    <div id="usage-sent" className="mt-3 rounded-xl bg-canvas px-3.5 py-3">
                      <div className="text-xs text-ink3">Everything the request contains</div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {["The app version", "The package type, such as deb", "The system, such as ubuntu-24", "The processor type", "The month of installation", "If it is the first request of the day, week or month, or ever"].map((fact) => (
                          <span key={fact} className="rounded-full border border-edge bg-card px-2.5 py-0.5 text-xs text-ink2">
                            {fact}
                          </span>
                        ))}
                      </div>
                      <div className="mt-2.5 flex items-center gap-1.5 text-xs text-ink3">
                        <IconLock size={14} className="flex-none" />
                        <span>
                          Never your name, address, mail or any identifier.{" "}
                          <button type="button" className="text-brand hover:underline" onClick={() => void backend.openLink(PRIVACY_PAGE)}>
                            Privacy page
                          </button>
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {step === AI_STEP && aiConnected && (
              <>
                <h1 className="text-[30px] leading-tight text-ink">OpenWren AI is on</h1>
                <p className="mt-3 text-ink2">
                  Signed in as <span className="selectable text-ink">{settings.ai_account}</span>.{" "}
                  {trialEnd ? `Free until ${trialEnd}${SELLS_PLANS && ai.account?.plan && ai.account.period ? `, then ${planPrice(ai.account.plan, ai.account.period)}` : ""}.` : ""}
                </p>
                {/* Nothing is picked for the user: where their mail text is handled, and whether they check it first, are theirs to choose. */}
                <Question
                  title="Where should the model run?"
                  text="Your mail text is handled there and is not kept."
                  value={aiRegion}
                  onChange={(where) => void setSetting("ai_region", where)}
                  options={[
                    ["eu", "Europe", ""],
                    ["us", "United States", ""],
                  ]}
                />
                <Question
                  title="See the text before it is sent?"
                  text="You can check what goes to the model each time."
                  value={aiPreview}
                  onChange={(show) => void setSetting("ai_preview", show)}
                  options={[
                    ["on", "Yes, show me first", ""],
                    ["off", "No, just send it", ""],
                  ]}
                />
              </>
            )}

            {step === AI_STEP && !aiConnected && ai.phase === "confirming" && (
              <>
                <h1 className="text-[30px] leading-tight text-ink">Confirming your address</h1>
                <p className="mt-3 text-ink2">
                  OpenWren AI mailed a code to <span className="selectable text-ink">{ai.email}</span> to check the address is yours. OpenWren reads that mail from your inbox here, so there is nothing
                  to type.
                </p>
                <ol role="status" className="mt-7 flex flex-col gap-1.5">
                  <li className="flex items-center gap-3.5 rounded-xl bg-canvas px-4 py-3.5 text-ink">
                    <span aria-hidden="true" className="flex size-7 flex-none items-center justify-center rounded-full bg-soft text-brand">
                      <IconCheck size={15} stroke={2.6} />
                    </span>
                    <span className="flex-1">Code mailed</span>
                    <span className="text-[13px] text-ink2">Done</span>
                  </li>
                  <li className="flex items-center gap-3.5 rounded-xl border border-line bg-sel px-4 py-3.5 text-ink">
                    <span aria-hidden="true" className="size-7 flex-none animate-spin rounded-full border-[3px] border-soft border-t-brand" />
                    <span className="flex-1 font-semibold">Waiting for it to reach your inbox</span>
                    <span className="text-[13px] text-ink2">A few seconds</span>
                  </li>
                  <li className="flex items-center gap-3.5 rounded-xl bg-canvas px-4 py-3.5 text-ink2">
                    <span aria-hidden="true" className="size-7 flex-none rounded-full border-2 border-edge" />
                    <span className="flex-1">{SELLS_PLANS ? "Add your card on Polar's page, in your browser" : "Signed in"}</span>
                  </li>
                </ol>
                <p className="mt-5 text-[14px] text-ink2">
                  Can you already see the mail?{" "}
                  <button type="button" className="text-brand underline" onClick={ai.typeCode}>
                    Type its code yourself
                  </button>
                </p>
              </>
            )}

            {step === AI_STEP && !aiConnected && ai.phase === "code" && (
              <>
                <h1 className="text-[30px] leading-tight text-ink">{ai.readsInbox ? "Still waiting for the code" : "Type the code we mailed you"}</h1>
                <p className="mt-3 mb-6 text-ink2">
                  <AiCodeHint ai={ai} />
                </p>
                <AiCode ai={ai} />
              </>
            )}

            {step === AI_STEP && !aiConnected && ai.phase === "card" && (
              <>
                <h1 className="text-[30px] leading-tight text-ink">Add your card in your browser</h1>
                <p className="mt-3 text-ink2">
                  Polar's payment page is open, with <span className="selectable text-ink">{settings.ai_account}</span> already filled in. When the card is in, OpenWren carries on by itself.
                </p>
                <ul className="mt-7 flex flex-col gap-1.5">
                  {[
                    ["Today", "Nothing is charged. The 3 free days start."],
                    ["After 3 days", `${PLAN_NAMES[ai.plan]}: ${planPrice(ai.plan, ai.period)}, before tax, unless you cancelled.`],
                    ["Sold by", "Polar, which handles the card and the tax. OpenWren never sees your card."],
                  ].map(([name, text]) => (
                    <li key={name} className="flex gap-2.5 rounded-xl bg-canvas px-4 py-3.5">
                      <span className="w-[120px] flex-none font-semibold text-ink">{name}</span>
                      <span className="text-ink2">{text}</span>
                    </li>
                  ))}
                </ul>
                <p role="status" className="mt-5 flex items-center gap-2.5 text-[14px] text-ink2">
                  <span aria-hidden="true" className="size-4 flex-none animate-spin rounded-full border-2 border-soft border-t-brand" />
                  Waiting for the card.
                  <button type="button" className="text-brand underline" disabled={ai.busy} onClick={() => void ai.subscribe()}>
                    Open the payment page again
                  </button>
                </p>
              </>
            )}

            {step === AI_STEP && !aiConnected && ai.phase === "idle" && aiOn && !ours && (
              <>
                <h1 className="text-[30px] leading-tight text-ink">Using your own key</h1>
                <p className="mt-3 text-ink2">The AI features will use your own server and key, for free. Nothing is sent until you have entered them.</p>
                <button
                  type="button"
                  className="mt-6 flex w-full items-center gap-3.5 rounded-[14px] border border-line bg-sel px-4 py-3.5 text-left hover:bg-hover"
                  onClick={() => setDialog("settings", "ai")}
                >
                  <span className="flex size-10 flex-none items-center justify-center rounded-xl bg-soft text-brand">
                    <IconKey size={20} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">Enter your server and key now</span>
                    <span className="block text-[14px] text-ink2">Opens Settings, under AI. You can also do it later.</span>
                  </span>
                  <IconArrowRight size={18} className="flex-none text-ink3" />
                </button>
                <button type="button" className="mt-4 rounded-md py-1 text-[14px] text-ink2 underline hover:text-ink" onClick={() => void setSetting("ai_provider", "openwren")}>
                  Use OpenWren AI instead
                </button>
              </>
            )}

            {aiOffer && (
              <>
                {/* Side by side in a wide window, so the whole offer shows without scrolling: what it does, then what it costs. */}
                <div className="grid gap-x-10 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:items-center">
                  <div>
                    <h1 className="text-[30px] leading-tight text-ink">Let OpenWren do the writing</h1>
                    <p className="mt-2 text-[16px] text-ink2">An AI assistant inside your mail. It is optional: the mail app stays free without it.</p>
                    <div className="mt-5 grid grid-cols-3 gap-2.5 phone:grid-cols-1">
                      {(
                        [
                          [<IconList size={20} />, "Summarise", "A long conversation becomes a few lines.", "14 messages → 3 lines"],
                          [<IconPencil size={20} />, "Write", "A short note becomes a full reply or a new mail.", "“yes, Thursday works”"],
                          [<IconSparkles size={20} />, "Rewrite", "Select text and say what to change.", "“shorter and friendlier”"],
                        ] as const
                      ).map(([icon, name, text, example]) => (
                        <div key={name} className="flex flex-col gap-2 rounded-[14px] border border-edge p-3.5 phone:gap-1">
                          <div className="flex size-9 items-center justify-center rounded-[10px] bg-soft text-brand phone:hidden">{icon}</div>
                          <div className="font-semibold text-ink">{name}</div>
                          <div className="text-[14px] text-ink2">{text}</div>
                          <div className="mt-auto rounded-lg bg-canvas px-2.5 py-1.5 text-[13px] text-ink phone:hidden">{example}</div>
                        </div>
                      ))}
                    </div>
                    <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-[14px] text-ink">
                      {["Sent only when you ask", "Personal information masked", "Nothing is stored", "Runs in the EU or the US"].map((point) => (
                        <span key={point} className="flex gap-1.5">
                          <IconCheck size={15} stroke={2.4} className="mt-[3px] flex-none text-brand" />
                          {point}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="flex flex-col gap-3 rounded-[14px] border border-line bg-sel px-4 py-4">
                      <div className="flex flex-wrap items-center gap-3">
                        {!ai.signedIn && (
                          <label className="flex min-w-[270px] flex-1 items-center gap-3 phone:min-w-full phone:flex-wrap">
                            <span className="flex-none font-semibold text-ink">{SELLS_PLANS ? "Try it with" : "Sign in with"}</span>
                            <AiAddress value={aiAddress} onChange={setAiAddress} />
                          </label>
                        )}
                        {SELLS_PLANS && <PeriodSwitch period={ai.period} onChange={ai.setPeriod} />}
                      </div>
                      {SELLS_PLANS ? (
                        <>
                          <PlanCards plan={ai.plan} period={ai.period} onChange={ai.setPlan} className="grid-cols-2 lg:grid-cols-1" />
                          <p className="text-[14px] text-ink">
                            <strong className="font-semibold">Nothing to pay today.</strong> 3 days free.
                          </p>
                        </>
                      ) : (
                        <p className="text-[14px] text-ink2">
                          {ai.signedIn ? `${settings.ai_account} has no running plan. Plans are not sold in this app.` : "For an OpenWren AI account you already have. Plans are not sold in this app."}
                        </p>
                      )}
                      {ai.result && !ai.result.ok && (
                        <p className="selectable text-[13px] text-danger" role="alert">
                          {ai.result.text}
                        </p>
                      )}
                    </div>
                    {SELLS_PLANS && !ai.signedIn && (
                      <p className="mt-3 text-[14px] text-ink2">
                        Already subscribed?{" "}
                        <button type="button" className="text-brand underline disabled:opacity-60" disabled={ai.busy || !aiAddress.includes("@")} onClick={() => startAi("sign-in")}>
                          Sign in
                        </button>
                      </p>
                    )}
                    {/* The free way in, as visible as the paid one: a card of its own, not a link at the bottom. */}
                    <div className="mt-4 flex items-center gap-2 text-[13px] text-ink3" aria-hidden="true">
                      <span className="h-px flex-1 bg-edge" /> or <span className="h-px flex-1 bg-edge" />
                    </div>
                    <button
                      type="button"
                      className="mt-4 flex w-full items-center gap-3.5 rounded-[14px] border border-edge px-4 py-3.5 text-left hover:border-line hover:bg-hover"
                      onClick={() => {
                        void setSetting("ai_consent", "yes");
                        void setSetting("ai_provider", "own");
                      }}
                    >
                      <span className="flex size-10 flex-none items-center justify-center rounded-xl bg-soft text-brand">
                        <IconKey size={20} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 font-semibold text-ink">
                          Use your own key
                          <span className="rounded-full bg-soft px-2 py-0.5 text-xs font-normal text-brand">Free</span>
                        </span>
                        <span className="block text-[14px] text-ink2">Any server that speaks the OpenAI API, or one you run yourself. Nothing passes through OpenWren.</span>
                      </span>
                      <IconArrowRight size={18} className="flex-none text-ink3" />
                    </button>
                  </div>
                </div>
              </>
            )}

            {step === 4 && (
              <>
                <div className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-soft text-brand">
                  <IconCheck size={30} />
                </div>
                <h1 className="text-[30px] leading-tight text-ink">You're all set</h1>
                <p className="mt-3 text-ink2">
                  {accounts.length > 0 ? "Your mail is downloading in the background. The newest messages appear first; older ones follow." : "Add an account any time from Settings, under Accounts."}
                </p>
                <div className="mt-7 flex flex-col gap-2.5 text-ink2">
                  {(isAndroid
                    ? [
                        ["Swipe right", "Archive a message"],
                        ["Swipe left", "Delete a message"],
                        ["Hold", "Select several, block a sender, snooze or move"],
                      ]
                    : [
                        [`${MOD} K`, "Search all your mail"],
                        [`${MOD} N`, "Write a new message"],
                        ["Right-click", "Block a sender, snooze, move or view the source"],
                      ]
                  ).map(([keys, what]) => (
                    <div key={keys} className="flex items-center gap-3">
                      <kbd className="min-w-[92px] phone:flex-none rounded-lg border border-edge bg-canvas px-2.5 py-1 text-center text-[13px] text-ink">{keys}</kbd>
                      {what}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-none items-center gap-4 phone:gap-2">
          {step > 0 && (
            // From the code and the card steps, Back is the offer again, where the plan can still be changed: not the screen before it.
            <button
              type="button"
              onClick={back}
              className="inline-flex h-11 items-center gap-2 rounded-xl px-3 text-ink2 hover:bg-hover"
            >
              <IconArrowLeft size={18} /> <span className="phone:sr-only">Back</span>
            </button>
          )}
          {step === 0 && (
            <Next onClick={() => setStep(1)}>
              Get started <IconArrowRight size={18} />
            </Next>
          )}
          {step === 1 &&
            (accounts.length > 0 ? (
              <Next onClick={() => setStep(2)}>
                Continue <IconArrowRight size={18} />
              </Next>
            ) : (
              <button type="button" onClick={() => setStep(2)} className="h-11 rounded-xl px-3 text-ink2 hover:bg-hover">
                Do this later
              </button>
            ))}
          {step === 2 && (
            <>
              <Next onClick={() => setStep(AI_STEP)} disabled={counted === null}>
                Continue <IconArrowRight size={18} />
              </Next>
              {counted === null && (
                <span className="whitespace-nowrap text-[13px] text-ink3 phone:min-w-0 phone:whitespace-normal" role="status">
                  Answer above to continue
                </span>
              )}
            </>
          )}
          {step === AI_STEP &&
            (aiConnected || (aiOn && !ours) ? (
              <>
                <Next onClick={() => setStep(4)} disabled={aiConnected && !(aiRegion && aiPreview)}>
                  Continue <IconArrowRight size={18} />
                </Next>
                {aiConnected && !(aiRegion && aiPreview) && (
                  <span className="whitespace-nowrap text-[13px] text-ink3 phone:min-w-0 phone:whitespace-normal" role="status">
                    Answer both to continue
                  </span>
                )}
              </>
            ) : (
              <>
                {ai.phase === "idle" ? (
                  <Next onClick={() => startAi(SELLS_PLANS ? "trial" : "sign-in")} disabled={ai.busy || (!ai.signedIn && !aiAddress.includes("@"))}>
                    {ai.busy ? "One moment…" : !SELLS_PLANS ? (ai.signedIn ? "Check again" : "Sign in") : ai.signedIn ? "Add your card" : "Try it free for 3 days"} <IconArrowRight size={18} />
                  </Next>
                ) : (
                  <Next onClick={() => {}} disabled>
                    {ai.phase === "card" ? "Waiting for the card" : "Checking your address"}
                  </Next>
                )}
                <button type="button" onClick={leaveAi} className="h-11 whitespace-nowrap rounded-xl px-3 phone:px-1.5 text-ink2 hover:bg-hover">
                  Not now
                </button>
              </>
            ))}
          {step === 4 && <Next onClick={finish}>Open my inbox</Next>}
          <div className="ml-auto flex items-center gap-2 phone:hidden" aria-label={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}>
            {STEPS.map((name, i) => (
              <span key={name} className={`h-1.5 rounded-full ${i === step ? "w-6 bg-brand" : "w-1.5 bg-edge"}`} />
            ))}
          </div>
        </div>
      </div>

      {/* The offer needs the window's width: three examples and two plans side by side. */}
      <div className={`hidden w-[44%] max-w-[560px] flex-none items-center justify-center bg-soft px-10 ${aiOffer ? "" : "lg:flex"}`}>
        <Preview />
      </div>
    </div>
  );
}
