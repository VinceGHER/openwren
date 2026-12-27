import { IconArrowLeft, IconPencil } from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";
import { AddAccount } from "../features/AddAccount";
import { EditAccount } from "../features/EditAccount";
import { Settings } from "../features/Settings";
import { FolderPane } from "../features/FolderPane";
import { MessageList } from "../features/MessageList";
import { Onboarding } from "../features/Onboarding";
import { ReadingPane } from "../features/ReadingPane";
import { messageInFocus, messageKey } from "../features/HtmlBody";
import { SourceView } from "../features/SourceView";
import { SendPreview } from "../features/ai/SendPreview";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Button } from "../components/ui";
import { fontChoice, fontStack } from "../lib/font";
import { useStore } from "../store";
import { isMac, mod } from "../lib/keys";
import { REPOSITORY } from "../lib/links";
import { goBack, useBack } from "../lib/back";
import { isAndroid, usePhone } from "../lib/device";
import { backend } from "../backend";

/** Window widths, in CSS pixels, from which the folder pane and the reading pane get a place of their own. */
const FOLDERS_FROM = 900;
const TWO_PANES_FROM = 640;

function useWindowWidth(): number {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

/** "rgb(27, 30, 36)", as the browser says it, to "#1b1e24", as Android reads it. */
const hexColour = (rgb: string) => `#${(rgb.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Invisible drag strip in the gap between two panes. */
function Resizer({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const startX = e.clientX;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => onChange(clamp(value + ev.clientX - startX, min, max));
      const up = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
    },
    [value, min, max, onChange],
  );
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") onChange(clamp(value - 16, min, max));
        if (e.key === "ArrowRight") onChange(clamp(value + 16, min, max));
      }}
      // A hairline between panes; the wider invisible strip around it is what gets dragged.
      className="relative z-[1] w-px flex-none cursor-col-resize bg-edge after:absolute after:inset-y-0 after:-left-1 after:w-2 after:content-[''] hover:bg-line"
    />
  );
}

/** True while the user is typing somewhere, so single-key shortcuts must not fire. */
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

/** Keyboard shortcuts, following Outlook's (PLAN.md 6.4). */
function onShortcut(e: KeyboardEvent) {
  const s = useStore.getState();
  if (s.dialog || s.welcome || s.whatsNew || s.sendPreview || s.sentShown) return;
  const key = e.key.toLowerCase();
  if (mod(e) && key === "n") return e.preventDefault(), s.compose();
  // F9 as in Outlook, F5 as in most other apps. Neither types anything, so they also work while writing.
  if ((e.key === "F9" || e.key === "F5") && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return e.preventDefault(), s.syncNow();
  if (typing(e.target) || s.draft) return;
  if (mod(e) && messageKey(key)) return e.preventDefault();
  const open = s.detail;
  const ids = s.targets();
  if (mod(e) && e.shiftKey && key === "r") return e.preventDefault(), s.openReply(true);
  // Reply opens the box above the open message.
  if (mod(e) && key === "r") return e.preventDefault(), s.openReply();
  if (mod(e) && key === "f") return e.preventDefault(), s.forward();
  if (mod(e) && key === "z") return e.preventDefault(), s.toast?.action?.run();
  if (mod(e) && ((key === "q" && !isMac) || key === "u")) return e.preventDefault(), ids.forEach((id) => void s.setFlags(id, { unread: key === "u" }));
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === "Delete" && ids.length) return e.preventDefault(), void s.deleteMessages(ids);
  if (e.key === "Backspace" && ids.length) return e.preventDefault(), void s.moveMessages(ids, { role: "archive" });
  if (e.key === "Insert" && open) return e.preventDefault(), void s.setFlags(open.id, { flagged: !open.flagged });
  // After a click into the message, the arrow keys scroll it.
  if (messageInFocus()) return;
  if (e.key === "ArrowDown") return e.preventDefault(), s.step(1);
  if (e.key === "ArrowUp") return e.preventDefault(), s.step(-1);
}

/** Whole seconds left until `at` (milliseconds), counting down while shown. */
function useSecondsLeft(at: number | undefined): number | null {
  const [, tick] = useState(0);
  useEffect(() => {
    if (at === undefined) return;
    const timer = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(timer);
  }, [at]);
  return at === undefined ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

function ToastBar() {
  const toast = useStore((s) => s.toast);
  const dismiss = useStore((s) => s.dismissToast);
  const left = useSecondsLeft(toast?.sendsAt);
  // Once the countdown ends the message is on its way and can no longer be taken back.
  useEffect(() => {
    if (left !== 0) return;
    const timer = setTimeout(dismiss, 1500);
    return () => clearTimeout(timer);
  }, [left, dismiss]);
  if (!toast) return null;
  const text = left === null ? toast.text : left === 0 ? "Sending…" : `Sending in ${left} ${left === 1 ? "second" : "seconds"}`;
  const action = left === 0 ? undefined : toast.action;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 phone:bottom-24 z-20 flex justify-center px-4">
      <div role="status" className="pointer-events-auto flex max-w-xl items-center gap-3 rounded-full border border-edge bg-card py-2 pr-2 pl-4 shadow-lg">
        <span className="selectable tabular-nums">{text}</span>
        {action && (
          <button
            type="button"
            className="rounded-full bg-soft px-3 py-1 touch:px-4 touch:py-2.5 font-semibold text-on-soft"
            onClick={() => {
              const run = action.run;
              dismiss();
              run();
            }}
          >
            {action.label}
          </button>
        )}
        <button type="button" aria-label="Dismiss" className="rounded-full px-2 py-1 touch:px-3.5 touch:py-2.5 text-ink2 hover:bg-hover" onClick={dismiss}>
          ✕
        </button>
      </div>
    </div>
  );
}

/** In front of the window after an update: what is new, until it is closed. */
function WhatsNewDialog() {
  const news = useStore((s) => s.whatsNew);
  const dismiss = useStore((s) => s.dismissWhatsNew);
  useEffect(() => {
    if (!news) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && dismiss();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [news, dismiss]);
  useBack(news !== null, dismiss);
  if (!news) return null;
  const shown = news.highlight;
  // Someone who already has OpenWren AI is not sent to its offer.
  const offered = shown?.action === "ai-welcome" && !useStore.getState().settings.ai_account;
  if (shown) {
    return (
      <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/30 p-6" onMouseDown={(e) => e.target === e.currentTarget && dismiss()}>
        <div role="dialog" aria-modal="true" aria-labelledby="whats-new-title" className="flex max-h-full w-[640px] max-w-full flex-col overflow-hidden rounded-[14px] border border-edge bg-card shadow-xl">
          <img src={shown.film} alt={shown.filmSays} className="block aspect-[16/10] w-full flex-none border-b border-edge bg-canvas object-cover" />
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-4">
            <p className="text-[13px] text-ink3">New in OpenWren {news.version}</p>
            <h2 id="whats-new-title" className="mt-0.5 text-[20px] font-semibold text-ink">
              {shown.title}
            </h2>
            <p className="selectable mt-2 text-ink2">{shown.text}</p>
          </div>
          <div className="flex flex-none items-center gap-3 border-t border-edge px-6 py-3">
            <button type="button" className="text-brand hover:underline" onClick={() => void backend.openLink(`${REPOSITORY}/blob/main/CHANGELOG.md`)}>
              See all changes
            </button>
            <Button className="ml-auto" autoFocus={!offered} onClick={dismiss}>
              {offered ? "Not now" : "Got it"}
            </Button>
            {offered && (
              <Button
                variant="primary"
                autoFocus
                onClick={() => {
                  dismiss();
                  useStore.getState().setWelcome(true, "ai");
                }}
              >
                {shown.button}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/30 p-6" onMouseDown={(e) => e.target === e.currentTarget && dismiss()}>
      <div role="dialog" aria-modal="true" aria-labelledby="whats-new-title" className="flex max-h-full w-[520px] max-w-full flex-col overflow-hidden rounded-[14px] border border-edge bg-card shadow-xl">
        <div className="flex-none px-6 pt-5">
          <h2 id="whats-new-title" className="text-[17px] font-semibold text-ink">
            What is new in OpenWren {news.version}
          </h2>
          <p className="mt-0.5 text-ink3">OpenWren was updated.</p>
        </div>
        <ul className="selectable min-h-0 flex-1 list-disc space-y-1.5 overflow-y-auto py-4 pr-6 pl-11 text-ink2">
          {news.changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
        <div className="flex flex-none items-center gap-3 border-t border-edge px-6 py-3">
          <button type="button" className="text-brand hover:underline" onClick={() => void backend.openLink(`${REPOSITORY}/blob/main/CHANGELOG.md`)}>
            See all changes
          </button>
          <Button variant="primary" autoFocus className="ml-auto" onClick={dismiss}>
            Got it
          </Button>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const dialog = useStore((s) => s.dialog);
  const editingAccount = useStore((s) => s.editingAccount);
  const init = useStore((s) => s.init);
  const messageId = useStore((s) => s.messageId);
  const folderId = useStore((s) => s.folderId);
  const sourceOf = useStore((s) => s.sourceOf);
  const welcome = useStore((s) => s.welcome);

  const theme = useStore((s) => s.settings.theme ?? "system");
  const density = useStore((s) => s.settings.density ?? "cozy");

  useEffect(() => {
    void init();
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [init]);

  // A file dropped where nothing takes it would replace OpenWren's page with the file.
  useEffect(() => {
    const refuse = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, []);

  // A mailto: link clicked in another program. The engine keeps it until the mailbox is on
  // screen and the welcome screens are done.
  const ready = useStore((s) => s.ready);
  const openMailLink = useStore((s) => s.openMailLink);
  useEffect(() => {
    if (!ready || welcome) return;
    const stop = backend.onMailLink(() => void openMailLink());
    void openMailLink(); // after listening, so a link arriving now is not missed
    return stop;
  }, [ready, welcome, openMailLink]);

  // A tapped notification, in the same way.
  useEffect(() => {
    if (!isAndroid || !ready || welcome) return;
    const open = () => void useStore.getState().openNotified();
    const stop = backend.onOpenedMail(open);
    open();
    return stop;
  }, [ready, welcome]);

  // Ask for notifications once there is an account that new mail can come to, and only once.
  const askNow = useStore((s) => isAndroid && s.ready && !s.welcome && s.accounts.length > 0 && s.settings.notify_asked !== "yes" && s.settings.notifications !== "off");
  useEffect(() => {
    if (!askNow) return;
    void useStore.getState().setSetting("notify_asked", "yes");
    backend.askNotifications().catch((e) => console.error("ask_notifications failed", e));
  }, [askNow]);

  const font = useStore((s) => fontChoice(s.settings.font));
  const systemFont = useStore((s) => s.systemFont);
  const textSize = useStore((s) => s.settings.text_size ?? "15");
  // Font and text size are variables the stylesheet reads. Controls sized in rem follow the text size.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--font-sans", fontStack(font, systemFont.family));
    root.style.setProperty("--body-weight", font === "system" && systemFont.light ? "300" : "400");
    root.style.setProperty("--text-size", `${textSize}px`);
    root.style.fontSize = `${Number(textSize) + 2}px`;
  }, [font, systemFont, textSize]);

  // Theme and density are attributes on <html>; the stylesheet does the rest.
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    root.setAttribute("data-density", density);
    if (!isAndroid) return;
    // The strips behind Android's own bars continue the page.
    const match = window.matchMedia("(prefers-color-scheme: dark)");
    const paint = () => void backend.setBars(hexColour(getComputedStyle(document.body).backgroundColor), theme === "dark" || (theme === "system" && match.matches)).catch(() => {});
    paint();
    match.addEventListener("change", paint);
    return () => match.removeEventListener("change", paint);
  }, [theme, density]);
  useEffect(() => (isAndroid ? backend.onBack(() => goBack() || void backend.leave()) : undefined), []);

  const [folderWidth, setFolderWidth] = useState(220);
  const [listWidth, setListWidth] = useState(340);
  // A narrow window (half a laptop screen, say) cannot hold three panes: first the folder
  // pane gives way to a drawer, then the list and the message take turns.
  const windowWidth = useWindowWidth();
  const drawer = windowWidth < FOLDERS_FROM;
  const onePane = windowWidth < TWO_PANES_FROM;
  const reading = useStore((s) => s.messageId !== null || s.draft !== null);
  const closeMessage = useStore((s) => s.closeMessage);
  const [foldersOpen, setFoldersOpen] = useState(false);
  // The drawer is put away by what is chosen in it (see onChoose below), and when the window grows.
  useEffect(() => setFoldersOpen(false), [drawer]);
  useEffect(() => {
    if (!foldersOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFoldersOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [foldersOpen]);
  useBack(onePane && reading, closeMessage);
  useBack(foldersOpen, () => setFoldersOpen(false));
  const phone = usePhone();
  const compose = useStore((s) => s.compose);
  const picked = useStore((s) => s.selected.length > 0);
  const hasAccounts = useStore((s) => s.accounts.length > 0);
  // On a phone an open message or draft has Back in its own row of buttons (see BackButton).
  const ownBack = useStore((s) => phone && (s.draft !== null || (s.detail !== null && s.detailError === null)));
  // The reading pane keeps at least 360 px beside the list.
  const listMax = drawer ? Math.max(260, Math.min(560, windowWidth - 360)) : 560;
  const showFolders = drawer ? () => setFoldersOpen(true) : undefined;
  return (
    <div className="relative flex h-full flex-col">
      <main className="relative flex min-h-0 flex-1 bg-card">
        {!drawer && (
          <>
            <FolderPane width={folderWidth} />
            <Resizer value={folderWidth} min={160} max={360} onChange={setFolderWidth} label="Resize folder pane" />
          </>
        )}
        {drawer && foldersOpen && (
          <div className="absolute inset-0 z-10 flex bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && setFoldersOpen(false)}>
            <div className="flex shadow-xl">
              <FolderPane width={Math.min(isAndroid ? 300 : folderWidth, windowWidth - 56)} onChoose={() => setFoldersOpen(false)} />
            </div>
          </div>
        )}
        {/* Both panes stay mounted at every width, so resizing the window keeps a mail being
            written and the place in the list. With one pane, the other is only hidden. */}
        <ErrorBoundary what="The message list" resetKey={folderId}>
          <MessageList width={onePane ? windowWidth : Math.min(listWidth, listMax)} covered={onePane && reading} onShowFolders={showFolders} />
        </ErrorBoundary>
        {!onePane && <Resizer value={Math.min(listWidth, listMax)} min={260} max={listMax} onChange={setListWidth} label="Resize message list" />}
        <div className={onePane && !reading ? "hidden" : "flex min-w-0 flex-1 flex-col"}>
          {onePane && !ownBack && (
            <div className="flex-none border-b border-edge px-2 py-1.5">
              <button type="button" onClick={closeMessage} className="inline-flex h-8 touch:h-11 items-center gap-1.5 rounded-lg pr-3 pl-2 text-ink2 hover:bg-hover">
                <IconArrowLeft size={18} stroke={1.6} />
                Back
              </button>
            </div>
          )}
          <ErrorBoundary what="This message" resetKey={messageId}>
            <ReadingPane />
          </ErrorBoundary>
        </div>
        {/* The folder drawer has "New mail" too, but on a phone that is two taps away. */}
        {phone && !reading && !picked && !foldersOpen && hasAccounts && (
          <button type="button" onClick={() => compose()} className="absolute right-4 bottom-5 z-[5] inline-flex h-14 items-center gap-2 rounded-2xl bg-soft px-5 text-base text-on-soft shadow-lg">
            <IconPencil size={20} stroke={1.6} />
            New mail
          </button>
        )}
      </main>
      {welcome && <Onboarding />}
      {!welcome && !dialog && <WhatsNewDialog />}
      {dialog === "add-account" && <AddAccount />}
      {dialog === "settings" && <Settings />}
      {editingAccount && <EditAccount account={editingAccount} />}
      {sourceOf !== null && <SourceView key={sourceOf} id={sourceOf} />}
      <SendPreview />
      <ToastBar />
    </div>
  );
}
