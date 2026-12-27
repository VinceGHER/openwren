import { create } from "zustand";
import { backend, errorText } from "./backend";
import type { UpdateAvailable } from "./backend";
import { FORWARD_MARK, quotedTail, tookText } from "./lib/ai";
import { longTime, useTwelveHourClock } from "./lib/dates";
import { parseMailto } from "./lib/mailto";
import { SIGNATURE_CID, hasPicture, signatureHtml } from "./lib/signature";
import { HIGHLIGHTS } from "./lib/highlights";
import { highlightFor, whatsNew } from "./lib/whatsNew";
import type { WhatsNew } from "./lib/whatsNew";
import type {
  AiAnswer,
  AiPreview,
  AiRequestInput,
  AiSent,
  Account,
  Draft,
  Flags,
  Folder,
  MessageDetail,
  MessageSummary,
  MoveTarget,
  Progress,
  SavedSignature,
  SearchFilters,
  SignatureDefaults,
  StoredDraft,
} from "./types";

export type Tab = "focused" | "other";
/** Narrows a folder's list to unread or flagged mail. */
export type Only = "all" | "unread" | "flagged" | "other";
export type SettingsPage = "accounts" | "signatures" | "mail" | "sync" | "appearance" | "privacy" | "ai" | "rules" | "notifications" | "startup" | "about" | "sponsor";

export interface Toast {
  id: number;
  text: string;
  /** Optional button, such as Undo. */
  action?: { label: string; run: () => void };
  /** When set (milliseconds), the text is a countdown to this moment: "Sending in 7 seconds". */
  sendsAt?: number;
}

/** Folder id that stands for the inboxes of every account together. */
export const ALL_INBOXES = -1;

export function allInboxes(folders: Folder[]): Folder {
  const unread = folders.filter((f) => f.role === "inbox").reduce((n, f) => n + f.unread, 0);
  return { id: ALL_INBOXES, accountId: 0, name: "All inboxes", role: "inbox", favorite: true, unread };
}

/** The folder being shown, which may be "All inboxes". */
export function currentFolder(s: { folders: Folder[]; folderId: number | null }): Folder | undefined {
  return s.folderId === ALL_INBOXES ? allInboxes(s.folders) : s.folders.find((f) => f.id === s.folderId);
}

const PAGE = 100;
const TOAST_MS = 7000;

interface State {
  /** False until the first load of accounts and folders has finished. */
  ready: boolean;
  accounts: Account[];
  folders: Folder[];
  folderId: number | null;
  tab: Tab;
  only: Only;
  /** The current list: a folder page or search results. */
  items: MessageSummary[];
  pinned: MessageSummary[];
  hasMore: boolean;
  /** The message shown in the reading pane. */
  messageId: number | null;
  /** Messages ticked for a bulk action (always includes messageId when set by a click). */
  selected: number[];
  detail: MessageDetail | null;
  detailError: string | null;
  /** Other messages in the open message's conversation, oldest first. */
  thread: MessageSummary[];
  query: string;
  filters: SearchFilters;
  /** The open draft, or null when the composer is closed. */
  draft: Draft | null;
  /** Counts the links opened from other programs, so each gets a fresh composer and an open draft is saved. */
  linksOpened: number;
  /** Put the cursor in the composer when it opens. Not when a draft is only selected in the list. */
  composeFocus: boolean;
  /** Discards the draft open in the composer, as its bin button does; set while the composer is open. */
  discardOpenDraft: (() => Promise<void>) | null;
  /** Drafts saved on this computer, newest first. */
  drafts: StoredDraft[];
  dialog: "add-account" | "settings" | null;
  /** The account being changed in the edit form, shown over Settings. */
  editingAccount: Account | null;
  /** True while the first-run welcome screens are showing. */
  welcome: boolean;
  /** The step the welcome screens open on, when it is not the first. */
  welcomeAt: "ai" | null;
  /** The message whose source (headers and raw text) is being inspected, if any. */
  sourceOf: number | null;
  settingsPage: SettingsPage;
  /** Latest sync status per account. */
  progress: Record<number, Progress>;
  toast: Toast | null;
  signatures: SavedSignature[];
  signatureDefaults: SignatureDefaults[];
  /** The desktop's own font, read once at start. */
  systemFont: { family: string; light: boolean };
  /** A newer version of OpenWren, when the daily check found one. */
  update: UpdateAvailable | null;
  /** What changed, shown once after OpenWren was updated, until it is closed. */
  whatsNew: WhatsNew | null;
  /** The text about to go to a model, shown until the user sends it or cancels. */
  sendPreview: (AiPreview & { answer: (text: string | null) => void }) | null;
  /** A past request with the text that was sent, while it is being read. */
  sentShown: AiSent | null;
  /** Messages that carry a warning but which the user let the AI features work on, until the app is closed. */
  aiAllowed: number[];
  /** A question asked of the mailbox, with its answer once that has arrived. The list shows its sources. */
  answer: { question: string; busy: boolean; result: AiAnswer | null } | null;
  /** User preferences, as stored (all strings). */
  settings: Record<string, string>;

  init: () => Promise<void>;
  /** Re-read folders and the current list after the mail engine reports a change. */
  refresh: () => Promise<void>;
  loadPreferences: () => Promise<void>;
  setSetting: (key: string, value: string) => Promise<void>;
  selectFolder: (id: number) => void;
  setTab: (tab: Tab) => void;
  setOnly: (only: Only) => void;
  loadMore: () => Promise<void>;
  /** Get a message ready (download its text if needed) so it opens at once when clicked. */
  prefetch: (id: number) => void;
  /** Open a message. `mode` extends the selection instead (Ctrl- or Shift-click). */
  selectMessage: (id: number, mode?: "single" | "toggle" | "range") => Promise<void>;
  /** Leave the open message or draft, back to the list. A draft is saved as the composer closes. */
  closeMessage: () => void;
  /** Move to the next (1) or previous (-1) message in the list. */
  step: (direction: 1 | -1) => void;
  setQuery: (query: string) => void;
  setFilters: (patch: Partial<SearchFilters>) => void;
  searchServer: () => Promise<void>;
  setFlags: (id: number, flags: Flags) => Promise<void>;
  /** The messages an action applies to: the ticked ones, or the open one. */
  targets: () => number[];
  moveMessages: (ids: number[], target: MoveTarget) => Promise<void>;
  deleteMessages: (ids: number[]) => Promise<void>;
  sweep: (id: number) => Promise<void>;
  setCategories: (id: number, categories: string[]) => Promise<void>;
  snooze: (id: number, until: number | null) => Promise<void>;
  setSenderFocus: (id: number, focused: boolean) => Promise<void>;
  /** Send this sender's mail (or their whole domain's) to Junk from now on. */
  blockSender: (id: number, wholeDomain: boolean) => Promise<void>;
  compose: (seed?: Partial<Draft>) => void;
  /** Open a link from mail: `mailto:` in the composer, web addresses in the browser. */
  openLink: (url: string) => void;
  /** Write the mail asked for by a `mailto:` link clicked in another program, if one is waiting. */
  openMailLink: () => Promise<void>;
  /** Open the composer on a reply or forward of the open message; `html` is text already typed. */
  /** Open the full composer to forward the open message. */
  forward: () => void;
  /** Send a short reply to the open message straight from the reading pane. */
  /** The latest request to open the reply box above the open message (Reply, Reply all); `n` counts them. */
  replyRequest: { n: number; everyone: boolean };
  openReply: (everyone?: boolean) => void;
  closeCompose: () => void;
  /** Keep a draft on this computer. Returns its id. */
  saveDraft: (draft: Draft) => Promise<number>;
  deleteDraft: (id: number) => Promise<void>;
  /** Show a draft in the composer, without putting the cursor in it. */
  openDraft: (id: number) => void;
  toggleFavorite: (folder: Folder) => Promise<void>;
  markFolderRead: (folder: Folder) => Promise<void>;
  syncNow: () => void;
  /** Queue the draft. `sendAt` (Unix seconds) schedules it; otherwise it leaves after the undo delay. */
  send: (draft: Draft, signature: SavedSignature | undefined, sendAt?: number) => Promise<void>;
  /** Continue writing the open message, which is a draft on the server. */
  editDraft: () => void;
  /** Ask the sender of the open mailing to stop writing. */
  unsubscribe: () => Promise<void>;
  setDialog: (dialog: State["dialog"], page?: SettingsPage) => void;
  /** Open the edit form on an account, or close it with null. */
  editAccount: (account: Account | null) => void;
  /** Ask one account to try again now, after a failed sync. */
  retryAccount: (id: number) => Promise<void>;
  showSource: (id: number | null) => void;
  /** Shows or leaves the welcome screens. With "ai" they open on the step that offers OpenWren AI. */
  setWelcome: (on: boolean, at?: "ai") => void;
  showToast: (text: string, action?: Toast["action"], sendsAt?: number) => void;
  dismissToast: () => void;
  dismissWhatsNew: () => void;
  /** Asks a model, after showing the text when that is switched on. Null when the user cancelled. */
  runAi: (request: AiRequestInput) => Promise<AiAnswer | null>;
  /** Opens the text of a past request. */
  showSent: (requestId: number) => Promise<void>;
  closeSent: () => void;
  /** Lets the AI features work on one message although it carries a warning. */
  allowAi: (messageId: number) => void;
  /** Answers a question from the mail that matches it. */
  ask: (question: string) => Promise<void>;
  /** Back to an ordinary search for the same words. */
  closeAnswer: () => void;
}

export const noFilters: SearchFilters = { accountId: null, hasAttachment: false, date: "any", after: null, before: null };

// Only the latest request of each kind may write its result.
let listRequest = 0;
let detailRequest = 0;
/** Marks the open message read after a pause, when Settings, Mail says so. */
let readTimer: ReturnType<typeof setTimeout> | undefined;
/** Whether the open message was marked unread (true) or read (false) since it was opened. Opening it no longer changes that. */
let unreadChoice: boolean | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
// One refresh at a time; changes reported while one runs are picked up by one more.
let refreshing = false;
let refreshAgain = false;

/** The previous value if the new one is equal, so components reading it do not render again. */
function same<T>(prev: T, next: T): T {
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}

/** The new list, keeping each unchanged entry of the previous one, and the previous list itself if nothing changed. */
function reuse<T extends { id: number }>(prev: T[], next: T[]): T[] {
  const old = new Map(prev.map((m) => [m.id, m]));
  let changed = prev.length !== next.length;
  const merged = next.map((m, i) => {
    const kept = old.get(m.id);
    const result = kept && JSON.stringify(kept) === JSON.stringify(m) ? kept : m;
    if (result !== prev[i]) changed = true;
    return result;
  });
  return changed ? merged : prev;
}
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let toastId = 0;
let started = false;

/** How many messages at the top of a list are made ready in advance. */
const PREFETCH_TOP = 12;
const CACHE_SIZE = 300;
/** How long a message stays open before "After 3 seconds" marks it read. */
const READ_DELAY = 3000;

interface Opened {
  detail: MessageDetail;
  thread: MessageSummary[];
}
/** Messages already read from the mail engine. Their text never changes; flags come from the list. */
const opened = new Map<number, Opened>();
const loading = new Map<number, Promise<Opened>>();
/** Prefetching runs one message at a time, so it never competes with a click. */
let prefetching: Promise<unknown> = Promise.resolve();
let prefetchRound = 0;

function load(id: number): Promise<Opened> {
  const running = loading.get(id);
  if (running) return running;
  const request = Promise.all([backend.getMessage(id), backend.threadMessages(id)])
    .then(([detail, thread]) => {
      opened.delete(id);
      opened.set(id, { detail, thread });
      if (opened.size > CACHE_SIZE) opened.delete(opened.keys().next().value!);
      return { detail, thread };
    })
    .finally(() => loading.delete(id));
  loading.set(id, request);
  return request;
}

function prefetch(ids: number[]) {
  const round = ++prefetchRound;
  for (const id of ids) {
    if (opened.has(id)) continue;
    prefetching = prefetching.then(() => (round === prefetchRound && !opened.has(id) ? load(id).catch(() => undefined) : undefined));
  }
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The text of a `mailto:` link as the paragraphs of a new mail. */
const paragraphs = (text: string) =>
  text
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
const nowSeconds = () => Math.floor(Date.now() / 1000);
const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);

/** A message's text as plain paragraphs the writer can edit. */
function textParagraphs(m: MessageDetail): string {
  // A message with only an HTML part still has its text: the engine derives it.
  const text = m.plain.trim() || new DOMParser().parseFromString(m.html ?? "", "text/html").body.textContent?.trim() || "";
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** The full date: "Today" would be wrong by the time the mail is read. */
const fullDate = (m: MessageDetail) => new Date(m.date * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * The message being answered, quoted as text under the reply: who wrote it and when, then
 * its text. It goes into the editor, so the writer can shorten it, answer between its lines
 * or remove it before sending.
 */
function quotedText(m: MessageDetail): string {
  return `<p>On ${fullDate(m)}, ${escapeHtml(m.fromName || m.fromAddress)} wrote:</p><blockquote>${textParagraphs(m)}</blockquote>`;
}

/**
 * A message as text the writer can edit, for forwarding: who sent it and when,
 * then its text as plain paragraphs. It goes into the editor, so it can be
 * shortened or corrected before it is sent on.
 */
function forwardedText(m: MessageDetail): string {
  const from = m.fromName && m.fromName !== m.fromAddress ? `${escapeHtml(m.fromName)} &lt;${escapeHtml(m.fromAddress)}&gt;` : escapeHtml(m.fromAddress);
  return `<p>${FORWARD_MARK}<br>From: ${from}<br>Date: ${fullDate(m)}<br>Subject: ${escapeHtml(m.subject)}<br>To: ${escapeHtml(m.to)}</p>${textParagraphs(m)}`;
}

const prefixed = (prefix: string, subject: string) => (new RegExp(`^${prefix}:`, "i").test(subject) ? subject : `${prefix}: ${subject}`);

/** Who a reply to `m` goes to: the sender, and with `everyone` also the other recipients, leaving out `own` (the account's address). */
export function replyRecipients(m: MessageDetail, everyone: boolean, own: string): { to: string; cc: string } {
  const sender = m.fromName && m.fromName !== m.fromAddress ? `${m.fromName.replace(/[,;<>"]/g, " ")} <${m.fromAddress}>` : m.fromAddress;
  if (!everyone) return { to: sender, cc: "" };
  const notMe = (list: string) => list.split(",").map((x) => x.trim()).filter((x) => x && !x.toLowerCase().includes(own.toLowerCase())).join(", ");
  return { to: [sender, notMe(m.toAddresses)].filter(Boolean).join(", "), cc: notMe(m.ccAddresses) };
}

/** A reply to the sender of `m`, with nothing typed yet: an empty line, and the message quoted under it. */
export function replyDraft(m: MessageDetail): Draft {
  return {
    accountId: m.accountId,
    ...replyRecipients(m, false, ""),
    bcc: "",
    subject: prefixed("Re", m.subject),
    html: `<p></p>${quotedText(m)}`,
    // Replies saved by earlier versions keep their quote here, apart from the text.
    quote: "",
    inReplyTo: m.messageIdHeader,
    references: [m.references, m.messageIdHeader].filter(Boolean).join(" ") || null,
    replyTo: { id: m.id, date: m.date, from: m.fromAddress },
    attachments: [],
    isReply: true,
  };
}

export const useStore = create<State>((set, get) => {
  /** What the list chips ask for: (Focused / Other split, unread or flagged only). "Other" is the mailings of an inbox. */
  const narrowed = (): [boolean | null, "unread" | "flagged" | null] => {
    const { only } = get();
    return [only === "other" ? false : null, only === "unread" || only === "flagged" ? only : null];
  };

  /** Load the list for the current folder, tab and search. */
  async function loadList(keepLength: boolean) {
    const request = ++listRequest;
    const { query, filters, answer } = get();
    // An answered question lists the messages the answer came from.
    if (answer?.result && answer.question === query.trim()) {
      set({ items: answer.result.sources, pinned: [], hasMore: false });
      return;
    }
    if (query.trim()) {
      const items = await backend.search(query, filters);
      if (request === listRequest) set({ items, pinned: [], hasMore: false });
      return;
    }
    const folder = currentFolder(get());
    if (!folder) {
      set({ items: [], pinned: [], hasMore: false });
      return;
    }
    const [focused, only] = narrowed();
    const limit = keepLength ? Math.max(PAGE, get().items.length) : PAGE;
    const [items, pinned] = await Promise.all([backend.listMessages(folder.id, focused, limit, 0, only), backend.listPinned(folder.id, focused)]);
    if (request !== listRequest) return;
    set((s) => ({ items: reuse(s.items, items), pinned: reuse(s.pinned, pinned), hasMore: items.length === limit }));
    prefetch([...pinned, ...items].slice(0, PREFETCH_TOP).map((m) => m.id));
  }

  /** Apply a change to one message everywhere it is shown. */
  function patch(id: number, change: Partial<MessageSummary>) {
    const apply = <T extends MessageSummary>(m: T): T => (m.id === id ? { ...m, ...change } : m);
    set((s) => ({ items: s.items.map(apply), pinned: s.pinned.map(apply), detail: s.detail && apply(s.detail) }));
  }

  /** Messages in the order they appear on screen. */
  const visible = () => {
    const { items, pinned, query } = get();
    return query.trim() ? items : [...pinned, ...items.filter((m) => !m.pinned)];
  };

  /** After messages leave the list, open the one that followed them. */
  function leave(ids: number[]) {
    const { messageId } = get();
    const order = visible();
    set((s) => ({ selected: s.selected.filter((id) => !ids.includes(id)), items: s.items.filter((m) => !ids.includes(m.id)), pinned: s.pinned.filter((m) => !ids.includes(m.id)) }));
    if (messageId === null || !ids.includes(messageId)) return;
    const from = order.findIndex((m) => m.id === messageId);
    const next = order.slice(from + 1).find((m) => !ids.includes(m.id)) ?? order.slice(0, from).reverse().find((m) => !ids.includes(m.id));
    if (next) void get().selectMessage(next.id);
    else set({ messageId: null, detail: null, thread: [] });
  }

  /** Run a move-like action, then offer Undo. */
  async function moved(ids: number[], what: string, run: () => Promise<number[]>) {
    if (ids.length === 0) return;
    leave(ids);
    try {
      const ops = await run();
      const undo = ops.length
        ? {
            label: "Undo",
            run: () =>
              void backend.undoMoves(ops).then((n) => {
                get().showToast(n === ops.length ? "Undone" : "Too late to undo: the change has already reached the mail server.");
                void get().refresh();
              }),
          }
        : undefined;
      get().showToast(`${plural(ids.length, "message")} ${what}`, undo);
    } catch (e) {
      get().showToast(errorText(e));
      await get().refresh();
    }
  }

  return {
    ready: false,
    accounts: [],
    folders: [],
    folderId: null,
    tab: "focused",
    only: "all",
    items: [],
    pinned: [],
    hasMore: false,
    messageId: null,
    selected: [],
    detail: null,
    detailError: null,
    thread: [],
    query: "",
    filters: noFilters,
    draft: null,
    linksOpened: 0,
    composeFocus: true,
    discardOpenDraft: null,
    drafts: [],
    replyRequest: { n: 0, everyone: false },
    dialog: null,
    editingAccount: null,
    sourceOf: null,
    welcome: false,
    welcomeAt: null,
    settingsPage: "accounts",
    progress: {},
    toast: null,
    signatures: [],
    signatureDefaults: [],
    settings: {},
    systemFont: { family: "", light: false },
    update: null,
    whatsNew: null,
    sendPreview: null,
    sentShown: null,
    aiAllowed: [],
    answer: null,

    init: async () => {
      if (started) return; // React's strict mode runs effects twice in development
      started = true;
      backend.onChanged(() => {
        // Sync reports changes in bursts; re-read at most a few times a second.
        clearTimeout(refreshTimer);
        const run = async () => {
          if (refreshing) {
            refreshAgain = true;
            return;
          }
          refreshing = true;
          try {
            await get().refresh();
          } catch (e) {
            console.error("refresh failed", e);
          } finally {
            refreshing = false;
            if (refreshAgain) {
              refreshAgain = false;
              void run();
            }
          }
        };
        refreshTimer = setTimeout(() => void run(), 250);
      });
      backend.onProgress((p) => set((s) => ({ progress: { ...s.progress, [p.accountId]: p } })));
      backend.onUpdate((update) => set({ update }));
      void backend.updateStatus().then((update) => set({ update })).catch(() => {});
      backend.onSendFailed((f) => get().showToast(`"${f.subject || "(no subject)"}" could not be sent and will be retried. ${f.error}`));
      backend.onSentCopyFailed((f) => get().showToast(`"${f.subject || "(no subject)"}" was sent, but no copy could be saved in Sent. ${f.error}`));
      const info = backend.appInfo().catch((e) => (console.error("app_info failed", e), null));
      void info.then((i) => i && set({ systemFont: { family: i.systemFont, light: i.systemFontLight } }));
      await Promise.all([get().refresh(), get().loadPreferences()]);
      // A first start (no account yet, welcome never finished) opens on the welcome screens.
      // In the browser preview, "?welcome" shows the welcome screens although the sample has accounts.
      const firstStart = (get().accounts.length === 0 && get().settings.onboarded !== "yes") || (!backend.real && location.search.includes("welcome"));
      set({ ready: true, welcome: firstStart });
      // An installation with accounts never sees the welcome screen. Record it as done:
      // the usage count waits for that.
      if (!firstStart && get().settings.onboarded !== "yes") void get().setSetting("onboarded", "yes");
      // After an update, say what is new. The preview has no version: add ?whatsnew to see it.
      const version = (await info)?.version ?? (!backend.real && location.search.includes("whatsnew") ? "0.2.0" : null);
      if (version) {
        const seen = backend.real ? (get().settings.seen_version ?? null) : "0.1.3";
        const news = whatsNew(version, seen, firstStart);
        if (news) set({ whatsNew: { ...news, highlight: highlightFor(version, seen, HIGHLIGHTS) } });
        else if (seen !== version) void get().setSetting("seen_version", version);
      }
      // Two frames later the first list is on screen; the engine may be timing that.
      requestAnimationFrame(() => requestAnimationFrame(() => void backend.markReady().catch(() => undefined)));
    },

    refresh: async () => {
      const [accounts, folders, saved] = await Promise.all([backend.listAccounts(), backend.listFolders(), backend.listDrafts()]);
      const current = get().folderId;
      const kept = current === ALL_INBOXES ? accounts.length > 0 : folders.some((f) => f.id === current);
      const folderId = kept ? current : (folders.find((f) => f.role === "inbox")?.id ?? null);
      const drafts = saved.flatMap((d): StoredDraft[] => {
        try {
          return [{ ...(JSON.parse(d.content) as Draft), id: d.id, accountId: d.accountId, updatedAt: d.updatedAt }];
        } catch {
          return []; // unreadable draft: leave it out instead of breaking the list
        }
      });
      set((s) => ({ accounts: same(s.accounts, accounts), folders: same(s.folders, folders), folderId, drafts: same(s.drafts, drafts) }));
      await loadList(true);
    },

    loadPreferences: async () => {
      const keys = ["theme", "density", "body_days", "notifications", "undo_seconds", "mark_read", "google_client_id", "google_client_secret", "microsoft_client_id", "block_trackers", "phishing_warnings", "brand_logos", "close_to_tray", "start_at_login", "focused_inbox", "custom_folders", "image_senders", "blocked_senders", "font", "text_size", "time_format", "onboarded", "usage_stats", "update_check", "thread_collapsed", "seen_version", "ai_consent", "ai_provider", "ai_region", "ai_account", "ai_trial_notice", "ai_memory", "ai_server", "ai_model", "ai_summaries", "ai_write", "ai_write_open", "ai_ask", "ai_preview", "ai_timing", "ai_thinking", "ai_never_send"];
      const [signatures, signatureDefaults, values] = await Promise.all([
        backend.listSignatures(),
        backend.signatureDefaults(),
        Promise.all(keys.map((k) => backend.getSetting(k))),
      ]);
      const settings: Record<string, string> = {};
      keys.forEach((k, i) => {
        if (values[i] !== null) settings[k] = values[i];
      });
      const split = get().settings.focused_inbox !== settings.focused_inbox;
      useTwelveHourClock(settings.time_format === "12");
      set({ signatures, signatureDefaults, settings });
      if (split) await loadList(false); // the first list was loaded before the preference was known
    },

    setSetting: async (key, value) => {
      set((s) => ({ settings: { ...s.settings, [key]: value } }));
      await backend.setSetting(key, value);
      if (key === "time_format") useTwelveHourClock(value === "12");
      // These change what the list shows: read it again so every row is redrawn.
      if (key === "focused_inbox" || key === "time_format") await loadList(true);
    },

    selectFolder: (folderId) => {
      set({ folderId, only: "all", messageId: null, selected: [], detail: null, detailError: null, thread: [], query: "", filters: noFilters, draft: null, items: [], pinned: [] });
      void loadList(false);
    },

    setOnly: (only) => {
      set({ only, items: [], selected: [] });
      void loadList(false);
    },

    setTab: (tab) => {
      set({ tab, items: [], pinned: [], selected: [] });
      void loadList(false);
    },

    loadMore: async () => {
      const { items, hasMore, query } = get();
      const folder = currentFolder(get());
      if (!folder || !hasMore || query.trim()) return;
      const request = ++listRequest;
      const [focused, only] = narrowed();
      const more = await backend.listMessages(folder.id, focused, PAGE, items.length, only);
      if (request === listRequest) set({ items: [...items, ...more], hasMore: more.length === PAGE });
    },

    prefetch: (id) => prefetch([id]),

    selectMessage: async (id, mode = "single") => {
      if (mode === "toggle") {
        set((s) => ({ selected: s.selected.includes(id) ? s.selected.filter((x) => x !== id) : [...s.selected, id] }));
        return;
      }
      if (mode === "range") {
        const order = visible().map((m) => m.id);
        const anchor = get().messageId ?? id;
        const [a, b] = [order.indexOf(anchor), order.indexOf(id)].sort((x, y) => x - y);
        if (a >= 0) set({ selected: order.slice(a, b + 1) });
        return;
      }
      const request = ++detailRequest;
      clearTimeout(readTimer);
      unreadChoice = null;
      // A message read before (or made ready in advance) shows at once, with the flags the list has now.
      const ready = opened.get(id);
      const order = visible();
      const row = order.find((m) => m.id === id);
      // Moving within a conversation keeps its list on screen while the next message loads.
      const sameThread = get().thread.some((t) => t.id === id) ? get().thread : [];
      set({ messageId: id, selected: [id], detail: ready ? { ...ready.detail, ...row } : null, detailError: null, thread: ready?.thread ?? sameThread, draft: null });
      try {
        const { detail, thread } = await load(id);
        if (request !== detailRequest) return;
        // What was loaded may be older than a choice made while it loaded.
        set({ detail: unreadChoice === null ? detail : { ...detail, unread: unreadChoice }, thread });
        // The reader usually moves on to another message of the conversation, or to a
        // neighbour in the list: have those ready, so they open without a flash.
        const at = order.findIndex((m) => m.id === id);
        const neighbours = [order[at + 1], order[at + 2], order[at - 1]].filter(Boolean).map((m) => m.id);
        prefetch([...thread.map((t) => t.id).filter((other) => other !== id), ...neighbours]);
        const markRead = get().settings.mark_read;
        if (!detail.unread || unreadChoice !== null || markRead === "manual") return;
        if (markRead !== "delay") return await get().setFlags(id, { unread: false });
        // Only if it is still open by then: stepping past a message leaves it unread.
        readTimer = setTimeout(() => {
          if (get().messageId === id && get().settings.mark_read !== "manual") void get().setFlags(id, { unread: false });
        }, READ_DELAY);
      } catch (e) {
        if (request === detailRequest) set({ detailError: errorText(e) });
      }
    },

    closeMessage: () => {
      detailRequest++;
      set({ messageId: null, selected: [], detail: null, detailError: null, thread: [], draft: null });
    },

    step: (direction) => {
      const order = visible();
      const at = order.findIndex((m) => m.id === get().messageId);
      const next = order[at === -1 ? 0 : at + direction];
      if (next) void get().selectMessage(next.id);
    },

    // The search box waits for a pause in typing before it calls this, so the search starts at once.
    setQuery: (query) => {
      const wasSearching = get().query.trim() !== "";
      // Other words are another search: the answer to the earlier question goes.
      set(get().answer?.question === query.trim() ? { query } : { query, answer: null });
      if (!query.trim()) {
        if (wasSearching) {
          set({ filters: noFilters, messageId: null, selected: [], detail: null, thread: [], items: [], pinned: [] });
          void loadList(false);
        }
        return;
      }
      void loadList(false);
    },

    setFilters: (change) => {
      set((s) => ({ filters: { ...s.filters, ...change } }));
      void loadList(false);
    },

    searchServer: async () => {
      const { query, filters } = get();
      get().showToast("Searching the mail server…");
      try {
        const fetched = await backend.searchServer(query, filters.accountId);
        get().showToast(fetched === 0 ? "The server found nothing more." : `${plural(fetched, "more message")} downloaded from the server.`);
        await loadList(false);
      } catch (e) {
        get().showToast(errorText(e));
      }
    },

    setFlags: async (id, flags) => {
      // Marking the open message by hand settles it, also while it still loads: opening it must not undo "Mark as unread".
      if (flags.unread !== undefined && id === get().messageId) {
        clearTimeout(readTimer);
        unreadChoice = flags.unread;
      }
      patch(id, flags); // show the change at once; the engine confirms with a refresh
      try {
        await backend.setFlags(id, flags);
      } catch (e) {
        console.error("set_flags failed", e);
        await get().refresh();
      }
    },

    targets: () => {
      const { selected, messageId } = get();
      return selected.length > 0 ? selected : messageId !== null ? [messageId] : [];
    },

    moveMessages: (ids, target) => moved(ids, "role" in target && target.role === "archive" ? "archived" : "moved", () => backend.moveMessages(ids, target)),
    deleteMessages: (ids) => moved(ids, "deleted", () => backend.deleteMessages(ids)),

    sweep: async (id) => {
      const sender = get().items.find((m) => m.id === id)?.fromAddress ?? get().detail?.fromAddress;
      const ids = visible().filter((m) => m.fromAddress === sender).map((m) => m.id);
      await moved(ids.length ? ids : [id], "deleted", () => backend.sweep(id));
    },

    setCategories: async (id, categories) => {
      patch(id, { categories });
      await backend.setCategories(id, categories);
    },

    snooze: async (id, until) => {
      await backend.snooze(id, until);
      if (until !== null) {
        leave([id]);
        get().showToast("Snoozed. It returns to the top of the folder, unread.", { label: "Undo", run: () => void backend.snooze(id, null).then(() => get().refresh()) });
      }
    },

    blockSender: async (id, wholeDomain) => {
      const m = get().items.find((x) => x.id === id) ?? get().detail;
      if (!m) return;
      const domain = m.fromAddress.split("@").pop() ?? "";
      const who = wholeDomain ? `everyone at ${domain}` : m.fromAddress;
      // Their mail in the list on screen leaves at once; the engine moves the rest.
      const hostOf = (x: MessageSummary) => (x.fromAddress.split("@").pop() ?? "").toLowerCase();
      const covered = (x: MessageSummary) =>
        wholeDomain ? hostOf(x) === domain.toLowerCase() || hostOf(x).endsWith(`.${domain.toLowerCase()}`) : x.fromAddress.toLowerCase() === m.fromAddress.toLowerCase();
      const inInbox = get().folders.find((f) => f.id === m.folderId)?.role === "inbox";
      if (inInbox) leave(visible().filter(covered).map((x) => x.id));
      try {
        const ops = await backend.blockSender(id, wholeDomain);
        await get().loadPreferences();
        await get().refresh();
        const undo = ops.length ? { label: "Undo move", run: () => void backend.undoMoves(ops).then(() => get().refresh()) } : undefined;
        get().showToast(`Blocked ${who}. Their mail now goes to Junk. Unblock in Settings, Privacy.`, undo);
      } catch (e) {
        get().showToast(errorText(e));
        await get().refresh();
      }
    },

    setSenderFocus: async (id, focused) => {
      await backend.setSenderFocus(id, focused);
      get().showToast(`Mail from this sender now goes to ${focused ? "Focused" : "Other"}.`);
      await get().refresh();
    },

    compose: (seed) => {
      const { accounts } = get();
      // "All inboxes" belongs to no account: write from the first one.
      const accountId = currentFolder(get())?.accountId || accounts[0]?.id;
      if (accountId === undefined) {
        get().setDialog("add-account");
        return;
      }
      set({ draft: { accountId, to: "", cc: "", bcc: "", subject: "", html: "", quote: "", inReplyTo: null, references: null, attachments: [], isReply: false, ...seed }, composeFocus: true });
    },

    openLink: (url) => {
      const mail = parseMailto(url);
      if (!mail) {
        void backend.openLink(url).catch((e) => get().showToast(errorText(e)));
        return;
      }
      // Write from the account the link arrived in.
      const accountId = get().detail?.accountId;
      get().compose({ to: mail.to, cc: mail.cc, subject: mail.subject, html: paragraphs(mail.body), ...(accountId === undefined ? {} : { accountId }) });
    },

    openMailLink: async () => {
      const mail = parseMailto((await backend.takeMailLink()) ?? "", { withBcc: true });
      if (!mail) return;
      // Settings would cover the composer. A half-filled account form stays; the composer waits behind it.
      if (get().dialog === "settings") get().setDialog(null);
      set((s) => ({ linksOpened: s.linksOpened + 1 }));
      get().compose({ to: mail.to, cc: mail.cc, bcc: mail.bcc, subject: mail.subject, html: paragraphs(mail.body) });
    },

    openReply: (everyone = false) => set((s) => ({ replyRequest: { n: s.replyRequest.n + 1, everyone } })),

    forward: () => {
      const m = get().detail;
      if (!m) return;
      // The forwarded text is editable, and the original's attachments go along unless removed.
      const items = m.attachments.map((a, index) => ({ index, name: a.name, size: a.size }));
      get().compose({
        accountId: m.accountId,
        isReply: true,
        html: `<p></p>${forwardedText(m)}`,
        subject: prefixed("Fw", m.subject),
        forwarded: items.length ? { messageId: m.id, items } : undefined,
      });
    },

    closeCompose: () => set({ draft: null }),

    saveDraft: async (draft) => {
      const { id, messageId, ...content } = draft;
      const saved = await backend.saveDraft(id ?? null, draft.accountId, JSON.stringify(content), messageId ?? null);
      set((s) => ({ drafts: [{ ...draft, id: saved, updatedAt: nowSeconds() }, ...s.drafts.filter((d) => d.id !== saved)] }));
      return saved;
    },

    deleteDraft: async (id) => {
      set((s) => ({ drafts: s.drafts.filter((d) => d.id !== id) }));
      await backend.deleteDraft(id);
    },

    openDraft: (id) => {
      const draft = get().drafts.find((d) => d.id === id);
      if (draft) set({ draft, composeFocus: false, messageId: null, selected: [], detail: null, detailError: null, thread: [] });
    },

    toggleFavorite: async (folder) => {
      const favorite = !folder.favorite;
      set((s) => ({ folders: s.folders.map((f) => (f.id === folder.id ? { ...f, favorite } : f)) }));
      try {
        await backend.setFavorite(folder.id, favorite);
      } catch (e) {
        get().showToast(errorText(e));
        await get().refresh();
      }
    },

    markFolderRead: async (folder) => {
      try {
        await backend.markFolderRead(folder.id);
        get().showToast(`Everything in ${folder.name} is marked as read.`);
        await get().refresh();
      } catch (e) {
        get().showToast(errorText(e));
      }
    },

    syncNow: () => {
      void backend.syncNow().catch((e) => get().showToast(errorText(e)));
    },

    editDraft: () => {
      const m = get().detail;
      if (!m) return;
      get().compose({
        accountId: m.accountId,
        to: m.toAddresses,
        cc: m.ccAddresses,
        subject: m.subject,
        html: m.html ?? `<p>${escapeHtml(m.plain).replace(/\n/g, "<br>")}</p>`,
        // Saving replaces the copy on the server. One with attachments is kept
        // as it is, because its files cannot be carried over.
        messageId: m.attachments.length === 0 ? m.messageIdHeader : null,
      });
    },

    unsubscribe: async () => {
      const m = get().detail;
      if (!m) return;
      try {
        const done = await backend.unsubscribe(m.id);
        get().showToast(
          done === "posted"
            ? `Unsubscribe request sent to ${m.fromName}.`
            : done === "mailed"
              ? `An unsubscribe message is on its way to ${m.fromName}.`
              : "The sender's unsubscribe page is open in your browser.",
        );
      } catch (e) {
        get().showToast(errorText(e));
      }
    },

    send: async (draft, signature, sendAt) => {
      const delay = Number(get().settings.undo_seconds ?? "10");
      const at = sendAt ?? nowSeconds() + delay;
      // A signature picture travels inside the message, so it shows without "load images".
      const picture = signature && hasPicture(signature);
      const signed = signature && signatureHtml(signature, picture ? `cid:${SIGNATURE_CID}` : undefined);
      // The signature closes the user's own text: above a quoted or forwarded message, not under it.
      const tail = quotedTail(draft.html);
      const own = draft.html.slice(0, draft.html.length - tail.length);
      const html = [own, signed && `<br><div>${signed}</div>`, tail, draft.quote && `<br>${draft.quote}`].filter(Boolean).join("");
      const id = await backend.sendMessage({
        accountId: draft.accountId,
        to: draft.to,
        cc: draft.cc,
        bcc: draft.bcc,
        subject: draft.subject,
        html,
        inReplyTo: draft.inReplyTo,
        references: draft.references,
        attachments: draft.attachments,
        forwarded: draft.forwarded?.items.length ? { messageId: draft.forwarded.messageId, indexes: draft.forwarded.items.map((i) => i.index) } : null,
        inlineImages: picture ? [{ cid: SIGNATURE_CID, dataUrl: signature.image }] : [],
        sendAt: at,
      });
      set({ draft: null });
      if (draft.id !== undefined) await get().deleteDraft(draft.id);
      const undo = {
        label: sendAt ? "Cancel" : "Undo",
        run: () =>
          void backend.cancelSend(id).then((ok) => {
            if (!ok) return get().showToast("Too late: the message has already been sent.");
            // Back to a draft: save it again so it is not lost if the composer is closed.
            const again: Draft = { ...draft, id: undefined };
            void get()
              .saveDraft(again)
              .then((id) => set({ draft: { ...again, id } }));
          }),
      };
      get().showToast(sendAt ? `Scheduled for ${longTime(new Date(sendAt * 1000), new Date())}. OpenWren must be running then.` : delay > 0 ? `Sending in ${delay} seconds` : "Sending…", undo, sendAt || delay <= 0 ? undefined : at * 1000);
    },

    showSource: (sourceOf) => set({ sourceOf }),
    setWelcome: (welcome, at) => set({ welcome, welcomeAt: at ?? null, dialog: null }),

    setDialog: (dialog, page) => set((s) => ({ dialog, settingsPage: page ?? s.settingsPage })),

    editAccount: (editingAccount) => set({ editingAccount }),

    retryAccount: async (id) => {
      // Show that the attempt has started: a server that does not answer takes a while to say so.
      set((s) => ({ progress: { ...s.progress, [id]: { accountId: id, phase: "folders", done: 0, total: 0, message: "" } } }));
      try {
        await backend.retryAccount(id);
      } catch (e) {
        get().showToast(errorText(e));
      }
    },

    showToast: (text, action, sendsAt) => {
      clearTimeout(toastTimer);
      toastId += 1;
      set({ toast: { id: toastId, text, action, sendsAt } });
      const delay = Number(get().settings.undo_seconds ?? "10") * 1000;
      toastTimer = setTimeout(() => set({ toast: null }), action ? Math.max(TOAST_MS, delay) : TOAST_MS);
    },

    dismissToast: () => {
      clearTimeout(toastTimer);
      set({ toast: null });
    },

    runAi: async (request) => {
      /** Sends the request, after showing its text first when the user wants that. */
      const send = async () => {
        if (get().settings.ai_preview !== "off") {
          const preview = await backend.aiPreview(request);
          // A held-back request has nothing to show; the engine lists it and says why.
          if (!preview.held) {
            // The text as it is sent: possibly changed in the preview, or null when cancelled.
            const text = await new Promise<string | null>((answer) => set({ sendPreview: { ...preview, answer } }));
            set({ sendPreview: null });
            if (text === null) return null;
            return backend.aiRun(request, text === preview.text ? undefined : text);
          }
        }
        return backend.aiRun(request);
      };
      const answer = await send();
      // For comparing models: how long this answer took, said as soon as it is here.
      if (answer?.tookMs != null && get().settings.ai_timing === "on") get().showToast(`The model answered in ${tookText(answer.tookMs)}.`);
      return answer;
    },

    showSent: async (requestId) => {
      try {
        const sent = await backend.aiRequest(requestId);
        if (sent) set({ sentShown: sent });
        else get().showToast("That request is older than 30 days, so its text is no longer kept.");
      } catch (e) {
        get().showToast(errorText(e));
      }
    },

    closeSent: () => set({ sentShown: null }),
    allowAi: (messageId) => set({ aiAllowed: [...get().aiAllowed, messageId] }),

    ask: async (question) => {
      const asked = question.trim();
      if (!asked) return;
      get().closeMessage();
      set({ query: asked, answer: { question: asked, busy: true, result: null } });
      let result: AiAnswer | null = null;
      try {
        // First the question alone, so the model can say what to search for; then the search, here.
        const plan = await backend.aiPlan(asked);
        if (get().answer?.question !== asked) return;
        result = await get().runAi({ kind: "ask", question: asked, plan });
      } catch (e) {
        get().showToast(errorText(e));
      }
      // Another question, or a search, may have replaced this one while it was out.
      if (get().answer?.question !== asked) return;
      if (!result) return get().closeAnswer();
      set({ answer: { question: asked, busy: false, result } });
      await loadList(false);
    },

    closeAnswer: () => {
      set({ answer: null });
      void loadList(false);
    },

    dismissWhatsNew: () => {
      const news = get().whatsNew;
      set({ whatsNew: null });
      if (news) void get().setSetting("seen_version", news.version);
    },
  };
});
