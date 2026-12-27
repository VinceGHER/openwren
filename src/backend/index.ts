import { invoke, isTauri } from "@tauri-apps/api/core";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import type {
  Account,
  AccountUpdate,
  AiAccount,
  AiPeriod,
  AiPlan,
  AiAnswer,
  AiPreview,
  AiRequestInput,
  AiRequests,
  AiSent,
  AiStatus,
  ContactNotes,
  SearchPlan,
  Contact,
  Flags,
  Folder,
  LocalDraft,
  MessageDetail,
  MessageSummary,
  MoveTarget,
  NewAccount,
  Outgoing,
  Progress,
  Rule,
  SavedSignature,
  SearchFilters,
  SendFailed,
  SignatureDefaults,
  Provider,
} from "../types";
import { sampleBackend } from "./sample";

export interface AppInfo {
  version: string;
  schemaVersion: number;
  /** Folder that holds the mail database. */
  dataDir: string;
  /** Version of SQLCipher encrypting the database. */
  cipher: string;
  /** The font this desktop is set to use, or empty when unknown. */
  systemFont: string;
  /** True when the desktop uses the light weight of that font. */
  systemFontLight: boolean;
}

/** A newer version of OpenWren, found by the daily check. */
export interface UpdateAvailable {
  version: string;
  /** One line about the release, or empty. */
  notes: string;
  /** Who installs it: the system's updates, the app itself, or the user from the download page. */
  how: "system" | "install" | "download";
  /** How this copy was installed: "deb", "rpm", "appimage", "dmg", "exe" or "other". */
  package: string;
}

type Unsubscribe = () => void;

/** Everything the interface asks of the mail engine. */
export interface Backend {
  /** True in the desktop app; false for the sample-mail browser preview. */
  real: boolean;
  appInfo(): Promise<AppInfo | null>;

  listAccounts(): Promise<Account[]>;
  addAccount(account: NewAccount): Promise<Account>;
  /** Change an account's name, password, ports or outgoing server. Its address and mail stay. */
  updateAccount(id: number, account: AccountUpdate): Promise<Account>;
  /** Try one account again now, after a failed sync. */
  retryAccount(id: number): Promise<void>;
  /** Opens the system browser to sign in with Google or Microsoft, then adds the account. */
  oauthSignIn(provider: Provider, address: string, displayName: string): Promise<Account>;
  /** The providers whose browser sign-in works now: a client ID is built in or entered in Settings. */
  signInProviders(): Promise<Provider[]>;
  removeAccount(id: number): Promise<void>;
  /** Put the accounts in this order, given as their ids. */
  reorderAccounts(ids: number[]): Promise<void>;
  syncNow(): Promise<void>;

  listFolders(): Promise<Folder[]>;
  setFavorite(folderId: number, favorite: boolean): Promise<void>;
  /** Marks every message of a folder as read; -1 means the inboxes of all accounts. */
  markFolderRead(folderId: number): Promise<void>;
  /** One page of a folder, newest first. `focused` is null outside the inbox. */
  listMessages(folderId: number, focused: boolean | null, limit: number, offset: number, only: "unread" | "flagged" | null): Promise<MessageSummary[]>;
  listPinned(folderId: number, focused: boolean | null): Promise<MessageSummary[]>;
  search(query: string, filters: SearchFilters): Promise<MessageSummary[]>;
  /** Searches message text on the mail servers and downloads matches. Returns how many were fetched. */
  searchServer(query: string, accountId: number | null): Promise<number>;
  /** Fetches the body from the server the first time. */
  getMessage(id: number): Promise<MessageDetail>;
  /** Other messages of the same conversation, oldest first. */
  threadMessages(id: number): Promise<MessageSummary[]>;

  setFlags(id: number, flags: Flags): Promise<void>;
  /** Returns ids that `undoMoves` accepts for a few seconds. */
  moveMessages(ids: number[], target: MoveTarget): Promise<number[]>;
  /** To Deleted items, or permanently when already there. Returns undo ids. */
  deleteMessages(ids: number[]): Promise<number[]>;
  undoMoves(ops: number[]): Promise<number>;
  /** Deletes all mail from this message's sender in its folder. Returns undo ids. */
  sweep(id: number): Promise<number[]>;
  setCategories(id: number, categories: string[]): Promise<void>;
  snooze(id: number, until: number | null): Promise<void>;
  /**
   * Blocks the sender of a message, or everyone at their domain: their inbox mail
   * moves to Junk now and as it arrives. Returns undo ids for the moves.
   */
  blockSender(id: number, wholeDomain: boolean): Promise<number[]>;
  /** Always show this sender in Focused (or Other). */
  setSenderFocus(id: number, focused: boolean): Promise<void>;

  /** Queues a message; returns its outbox id. */
  sendMessage(message: Outgoing): Promise<number>;
  /** Takes a queued message back. False when it has already been sent. */
  cancelSend(id: number): Promise<boolean>;
  /** Saves a draft on this computer; `id` is null for a new one. Returns its id. */
  saveDraft(id: number | null, accountId: number, content: string, messageId: string | null): Promise<number>;
  listDrafts(): Promise<LocalDraft[]>;
  deleteDraft(id: number): Promise<void>;
  /**
   * Asks a mailing's sender to stop: "posted" (request sent directly),
   * "mailed" (an unsubscribe message was queued) or "opened" (their web page was opened).
   */
  unsubscribe(id: number): Promise<"posted" | "mailed" | "opened">;
  suggestContacts(typed: string): Promise<Contact[]>;
  /** Lets the user choose files to attach; returns their paths. */
  pickFiles(): Promise<string[]>;
  /** Keeps an encrypted copy of a file dropped onto a message, `data` being its content in base64; returns its path. */
  keepDroppedFile(name: string, data: string): Promise<string>;
  /** Opens a file attached to a message being written, in the program for its type. */
  openPickedFile(path: string): Promise<void>;
  /** Asks where to save, then writes the attachment. False when the user cancelled. */
  saveAttachment(id: number, index: number, name: string): Promise<boolean>;
  /** Opens the attachment in the program this computer uses for its type. */
  openAttachment(id: number, index: number, name: string): Promise<void>;
  saveMessage(id: number, name: string): Promise<boolean>;
  /** The complete message as it arrived, headers included. */
  messageSource(id: number): Promise<string>;

  listSignatures(): Promise<SavedSignature[]>;
  saveSignature(signature: SavedSignature): Promise<number>;
  deleteSignature(id: number): Promise<void>;
  signatureDefaults(): Promise<SignatureDefaults[]>;
  setSignatureDefaults(defaults: SignatureDefaults): Promise<void>;

  listRules(): Promise<Rule[]>;
  saveRule(rule: Rule): Promise<number>;
  deleteRule(id: number): Promise<void>;

  /** The newer version found by the last check, if any. */
  updateStatus(): Promise<UpdateAvailable | null>;
  /** Checks now; null when this version is the newest. */
  checkUpdate(): Promise<UpdateAvailable | null>;
  /** Downloads and installs the update, then restarts OpenWren. */
  installUpdate(): Promise<void>;
  onUpdate(listener: (update: UpdateAvailable | null) => void): Unsubscribe;
  /** Tells the engine the first message list is on screen (used only for start-up timing). */
  markReady(): Promise<void>;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;

  /** Whether a model server is entered, and whether its key is saved. */
  aiStatus(): Promise<AiStatus>;
  /** Keeps the model server's key in the system keyring; an empty key removes it. */
  aiSetKey(key: string): Promise<void>;
  /** Sends one short question that holds no mail, to check the server, the key and the model. */
  aiTest(): Promise<string>;
  /** OpenWren AI: mail a code to the address. It proves a new address and signs a known one in. */
  aiSendCode(email: string): Promise<void>;
  /** OpenWren AI: sign in with the mailed code; a first sign-in creates the account. Returns the account's address. */
  aiSignIn(email: string, code: string): Promise<string>;
  aiSignOut(): Promise<void>;
  /** OpenWren AI: the account, or null when this computer is not signed in. With `check`, an unpaid account is first looked up at Polar. */
  aiAccount(check?: boolean): Promise<AiAccount | null>;
  /** OpenWren AI: the code in a mail from the service dated `since` (Unix seconds) or later, if that mail is in an inbox here. */
  aiCodeFromInbox(since: number): Promise<string | null>;
  /** OpenWren AI: the address of Polar's payment page for this account, or null when it already has a running subscription. */
  aiCheckout(plan: AiPlan, period: AiPeriod): Promise<string | null>;
  /** OpenWren AI: the address of Polar's billing pages for this account, already signed in there. */
  aiPortal(): Promise<string>;
  /** OpenWren AI: end the sign-in on every computer, this one included. */
  aiSignOutEverywhere(): Promise<void>;
  /** OpenWren AI: delete the account, which first ends its subscription. */
  aiDeleteAccount(): Promise<void>;
  /** Sends a question alone, without any mail, and returns what to search the mailbox for. */
  aiPlan(question: string): Promise<SearchPlan>;
  /** What a request would send. Sends nothing. */
  aiPreview(request: AiRequestInput): Promise<AiPreview>;
  /** Sends a request to the model and lists it. `edited` is the text as changed in the preview. */
  aiRun(request: AiRequestInput, edited?: string): Promise<AiAnswer>;
  /** The summary already made for a message, if any. */
  aiSummary(messageId: number): Promise<AiAnswer | null>;
  aiRequests(limit: number): Promise<AiRequests>;
  /** One request with the text that was sent; null once it is older than 30 days. */
  aiRequest(id: number): Promise<AiSent | null>;
  /** Replaces the notes on an address; with none, the address is forgotten. */
  setContactNotes(address: string, notes: string[]): Promise<void>;
  /** Every address the user wrote notes on. */
  contactsWithNotes(): Promise<ContactNotes[]>;

  openLink(url: string): Promise<void>;
  /** Folders or messages of an account changed. */
  onChanged(listener: (accountId: number) => void): Unsubscribe;
  onProgress(listener: (progress: Progress) => void): Unsubscribe;
  onSendFailed(listener: (failure: SendFailed) => void): Unsubscribe;
  /** A message went out, but its copy could not be saved in the Sent folder. */
  onSentCopyFailed(listener: (failure: SendFailed) => void): Unsubscribe;
  /** The `mailto:` link another program last asked OpenWren to open, once; null when there is none. */
  takeMailLink(): Promise<string | null>;
  /** Such a link is waiting. */
  onMailLink(listener: () => void): Unsubscribe;

  /** Android only: give the strips behind the system bars this colour (`#rrggbb`). */
  setBars(color: string, dark: boolean): Promise<void>;
  /** Android only: go to the home screen and keep running. */
  leave(): Promise<void>;
  /** Android only: ask for permission to show notifications. Android asks at most twice. */
  askNotifications(): Promise<void>;
  /** Android only: whether Android shows OpenWren's notifications. */
  notificationsAllowed(): Promise<boolean>;
  /** Android only: Android's own page for them. */
  openNotificationSettings(): Promise<void>;
  /** Android only: the message whose notification was tapped, once; 0 for the inbox, null when there is none. */
  takeOpenedMail(): Promise<number | null>;
  /** One is waiting. */
  onOpenedMail(listener: () => void): Unsubscribe;
  /** Android only: the Back gesture or button. */
  onBack(listener: () => void): Unsubscribe;
}

/** Subscribe to a Tauri event; returns a function that unsubscribes. */
function subscribe<T>(event: string, listener: (payload: T) => void): Unsubscribe {
  const pending = listen<T>(event, (e) => listener(e.payload));
  return () => void pending.then((off) => off());
}

const tauriBackend: Backend = {
  real: true,
  appInfo: () => invoke("app_info"),

  listAccounts: () => invoke("list_accounts"),
  addAccount: (account) => invoke("add_account", { account }),
  updateAccount: (id, account) => invoke("update_account", { id, account }),
  retryAccount: (id) => invoke("retry_account", { id }),
  oauthSignIn: (provider, address, displayName) => invoke("oauth_sign_in", { provider, address, displayName }),
  signInProviders: () => invoke("sign_in_providers"),
  removeAccount: (id) => invoke("remove_account", { id }),
  reorderAccounts: (ids) => invoke("reorder_accounts", { ids }),
  syncNow: () => invoke("sync_now"),

  listFolders: () => invoke("list_folders"),
  setFavorite: (folderId, favorite) => invoke("set_favorite", { folderId, favorite }),
  markFolderRead: (folderId) => invoke("mark_folder_read", { folderId }),
  listMessages: (folderId, focused, limit, offset, only) => invoke("list_messages", { folderId, focused, limit, offset, only }),
  listPinned: (folderId, focused) => invoke("list_pinned", { folderId, focused }),
  search: (query, filters) => invoke("search_messages", { query, filters }),
  searchServer: (query, accountId) => invoke("search_server", { query, accountId }),
  getMessage: (id) => invoke("get_message", { id }),
  threadMessages: (id) => invoke("thread_messages", { id }),

  setFlags: (id, flags) => invoke("set_flags", { id, unread: flags.unread ?? null, flagged: flags.flagged ?? null, pinned: flags.pinned ?? null }),
  moveMessages: (ids, target) =>
    invoke("move_messages", { ids, folderId: "folderId" in target ? target.folderId : null, role: "role" in target ? target.role : null }),
  deleteMessages: (ids) => invoke("delete_messages", { ids }),
  undoMoves: (ops) => invoke("undo_moves", { ops }),
  sweep: (id) => invoke("sweep", { id }),
  setCategories: (id, categories) => invoke("set_categories", { id, categories }),
  snooze: (id, until) => invoke("snooze", { id, until }),
  blockSender: (id, wholeDomain) => invoke("block_sender", { id, wholeDomain }),
  setSenderFocus: (id, focused) => invoke("set_sender_focus", { id, focused }),

  sendMessage: (draft) => invoke("send_message", { draft }),
  cancelSend: (id) => invoke("cancel_send", { id }),
  saveDraft: (id, accountId, content, messageId) => invoke("save_draft", { id, accountId, content, messageId }),
  unsubscribe: (id) => invoke("unsubscribe", { id }),
  listDrafts: () => invoke("list_drafts"),
  deleteDraft: (id) => invoke("delete_draft", { id }),
  suggestContacts: (typed) => invoke("suggest_contacts", { typed }),
  // File dialogs are shown by the engine, which then accepts only what the user chose there.
  pickFiles: () => invoke("pick_attachments"),
  keepDroppedFile: (name, data) => invoke("keep_dropped_file", { name, data }),
  openPickedFile: (path) => invoke("open_picked_file", { path }),
  saveAttachment: (id, index, name) => invoke("save_attachment", { id, index, name }),
  openAttachment: (id, index, name) => invoke("open_attachment", { id, index, name }),
  saveMessage: (id, name) => invoke("save_message", { id, name }),
  messageSource: (id) => invoke("message_source", { id }),

  listSignatures: () => invoke("list_signatures"),
  saveSignature: (signature) => invoke("save_signature", { signature }),
  deleteSignature: (id) => invoke("delete_signature", { id }),
  signatureDefaults: () => invoke("signature_defaults"),
  setSignatureDefaults: (defaults) => invoke("set_signature_defaults", { defaults }),

  listRules: () => invoke("list_rules"),
  saveRule: (rule) => invoke("save_rule", { rule }),
  deleteRule: (id) => invoke("delete_rule", { id }),

  updateStatus: () => invoke("update_status"),
  checkUpdate: () => invoke("check_update"),
  installUpdate: () => invoke("install_update"),
  onUpdate: (listener) => subscribe("update-available", listener),
  markReady: () => invoke("mark_ready"),
  getSetting: (key) => invoke("get_setting", { key }),
  setSetting: (key, value) => invoke("set_setting", { key, value }),

  aiStatus: () => invoke("ai_status"),
  aiSetKey: (key) => invoke("ai_set_key", { key }),
  aiTest: () => invoke("ai_test"),
  aiSendCode: (email) => invoke("ai_send_code", { email }),
  aiSignIn: (email, code) => invoke("ai_sign_in", { email, code }),
  aiSignOut: () => invoke("ai_sign_out"),
  aiAccount: (check = false) => invoke("ai_account", { check }),
  aiCodeFromInbox: (since) => invoke("ai_code_from_inbox", { since }),
  aiCheckout: (plan, period) => invoke("ai_checkout", { plan, period }),
  aiPortal: () => invoke("ai_portal"),
  aiSignOutEverywhere: () => invoke("ai_sign_out_everywhere"),
  aiDeleteAccount: () => invoke("ai_delete_account"),
  aiPlan: (question) => invoke("ai_plan", { question }),
  aiPreview: (request) => invoke("ai_preview", { request }),
  aiRun: (request, edited) => invoke("ai_run", { request, edited: edited ?? null }),
  aiSummary: (messageId) => invoke("ai_summary", { messageId }),
  aiRequests: (limit) => invoke("ai_requests", { limit }),
  aiRequest: (id) => invoke("ai_request", { id }),
  setContactNotes: (address, notes) => invoke("set_contact_notes", { address, notes }),
  contactsWithNotes: () => invoke("contacts_with_notes"),

  openLink: (url) => invoke("open_link", { url }),
  onChanged: (listener) => subscribe("mail-changed", listener),
  onProgress: (listener) => subscribe("sync-progress", listener),
  onSendFailed: (listener) => subscribe("send-failed", listener),
  onSentCopyFailed: (listener) => subscribe("sent-copy-failed", listener),
  takeMailLink: () => invoke("take_mail_link"),
  onMailLink: (listener) => subscribe("mail-link", listener),

  setBars: (color, dark) => invoke("set_bars", { color, dark }),
  leave: () => invoke("leave"),
  askNotifications: () => invoke("ask_notifications"),
  notificationsAllowed: () => invoke("notifications_allowed"),
  openNotificationSettings: () => invoke("open_notification_settings"),
  takeOpenedMail: () => invoke("take_opened_mail"),
  onOpenedMail: (listener) => subscribe("opened-mail", listener),
  onBack: (listener) => {
    const registered = onBackButtonPress(listener);
    return () => void registered.then((r) => r.unregister());
  },
};

export const backend: Backend = isTauri() ? tauriBackend : sampleBackend;

/** Rust errors arrive as plain strings; browser errors as Error objects. */
export function errorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return "Something went wrong.";
}
