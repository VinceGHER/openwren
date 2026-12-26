/** Shapes shared with the Rust core (src-tauri/src/model.rs). */

export type AccountKind = "gmail" | "outlook" | "imap";

/** A mail provider with its own browser sign-in. */
export type Provider = "google" | "microsoft";

export interface Account {
  id: number;
  address: string;
  displayName: string;
  kind: AccountKind;
  /** The mail server whose sender checks this account trusts; null until enough mail has been seen. */
  authServer: string | null;
  /** True when it signs in in the browser, so its address and servers are the provider's. */
  oauth?: boolean;
  /** The servers it uses; the form that edits an account fills itself from them. */
  imap?: ServerSettings;
  smtp?: ServerSettings;
}

export type FolderRole = "inbox" | "drafts" | "sent" | "trash" | "junk" | "archive" | "custom";

export interface Folder {
  id: number;
  accountId: number;
  name: string;
  role: FolderRole;
  favorite: boolean;
  unread: number;
}

export interface MessageSummary {
  id: number;
  accountId: number;
  folderId: number;
  folderName: string;
  accountAddress: string;
  fromName: string;
  fromAddress: string;
  to: string;
  subject: string;
  preview: string;
  /** Unix seconds, UTC. */
  date: number;
  unread: boolean;
  flagged: boolean;
  pinned: boolean;
  focused: boolean;
  hasAttachment: boolean;
  /** Colour categories, by name. */
  categories: string[];
  /** Unix seconds; hidden from its folder until then. */
  snoozedUntil: number | null;
  /** The mail server's sender checks, such as "id=mx.example.com;spf=pass;dkim=pass;dmarc=fail"; null when not read yet. */
  auth: string | null;
}

export interface Attachment {
  name: string;
  mimeType: string;
  /** Bytes. */
  size: number;
}

export interface MessageDetail extends MessageSummary {
  cc: string;
  /** Sanitised HTML, when the message has an HTML part. */
  html: string | null;
  plain: string;
  attachments: Attachment[];
  /** Message-ID and References headers, for replying in the same conversation. */
  messageIdHeader: string | null;
  references: string | null;
  /** Recipients as "Name <address>" lists, for Reply all. */
  toAddresses: string;
  ccAddresses: string;
  /** How this mailing can be unsubscribed from, if it says. */
  unsubscribe: "one-click" | "mail" | "link" | null;
  /** Where the unsubscribe request goes: a mail address or a website name. */
  unsubscribeTo: string | null;
}

export type DateFilter = "any" | "past-year" | "older-1y" | "older-2y" | "custom";

export interface SearchFilters {
  accountId: number | null;
  hasAttachment: boolean;
  date: DateFilter;
  /** Unix seconds, used when `date` is "custom". */
  after: number | null;
  before: number | null;
}

export type Security = "tls" | "starttls" | "none";

export interface ServerSettings {
  host: string;
  port: number;
  security: Security;
  username: string;
}

export interface NewAccount {
  address: string;
  displayName: string;
  password: string;
  imap: ServerSettings | null;
  smtp: ServerSettings | null;
}

/** An account changed in the edit form. An empty password keeps the saved one. */
export interface AccountUpdate {
  displayName: string;
  password: string;
  imap: ServerSettings | null;
  smtp: ServerSettings | null;
}

/** A message being written. */
export interface Draft {
  /** Set once the draft has been saved on this computer. */
  id?: number;
  /** Message-ID of the draft on the server that this one continues and replaces. */
  messageId?: string | null;
  accountId: number;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  /** What the user typed, as HTML. */
  html: string;
  /** The quoted original for replies and forwards, as HTML. */
  quote: string;
  inReplyTo: string | null;
  references: string | null;
  /**
   * When replying: the message answered. Finds the draft again when that message has no Message-ID.
   * The id is the one on this computer, which a later message can get once this one is deleted,
   * so the date and the sender are kept to tell them apart.
   */
  replyTo?: { id: number; date: number; from: string };
  /** Paths of files to attach. */
  attachments: string[];
  /** True for replies and forwards, which may use a different default signature. */
  isReply: boolean;
  /** The signature chosen for this draft (null: none). Unset: the account's default. */
  signatureId?: number | null;
  /** When forwarding: the original message and which of its attachments go along. */
  forwarded?: { messageId: number; items: { index: number; name: string; size: number }[] };
}

/** A draft as the mail engine stores it; `content` is a Draft as JSON. */
export interface LocalDraft {
  id: number;
  accountId: number;
  content: string;
  /** Unix seconds. */
  updatedAt: number;
}

/** A saved draft, ready to open in the composer. */
export type StoredDraft = Draft & { id: number; updatedAt: number };

/** What is handed to the mail engine to send. */
export interface Outgoing {
  accountId: number;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  html: string;
  inReplyTo: string | null;
  references: string | null;
  attachments: string[];
  /** Attachments of a stored message to send along, when forwarding it. */
  forwarded: { messageId: number; indexes: number[] } | null;
  /** Pictures inside the message, referred to as `cid:<cid>` in the HTML. */
  inlineImages: { cid: string; dataUrl: string }[];
  /** Unix seconds. */
  sendAt: number;
}

export interface SavedSignature {
  /** 0 until saved. */
  id: number;
  name: string;
  html: string;
  /** Text only, or a picture left of, above or below the text. */
  layout: "text" | "left" | "above" | "below";
  /** The picture as a data URL, or empty. */
  image: string;
  /** True when the HTML was written by hand; the editor then shows its source. */
  rawHtml: boolean;
}

export interface SignatureDefaults {
  accountId: number;
  newId: number | null;
  replyId: number | null;
}

export interface Contact {
  name: string;
  address: string;
}

export interface Rule {
  /** 0 until saved. */
  id: number;
  name: string;
  enabled: boolean;
  fromContains: string;
  subjectContains: string;
  action: "move" | "category" | "flag" | "read" | "delete";
  target: string;
}

export interface SendFailed {
  id: number;
  subject: string;
  error: string;
}

/** Where to move messages: a folder, or a role such as "archive". */
export type MoveTarget = { folderId: number } | { role: "archive" | "trash" | "junk" | "inbox" };

export interface Progress {
  accountId: number;
  /** "checked": every folder has been looked at for new mail. "bodies" comes after it, but also before, for the newest mail. */
  phase: "folders" | "headers" | "checked" | "bodies" | "idle" | "error";
  done: number;
  total: number;
  message: string;
}

export interface Flags {
  unread?: boolean;
  flagged?: boolean;
  pinned?: boolean;
}

/** How to search the mailbox for a question, as the model worked it out from the question alone. */
export interface SearchPlan {
  words: string[];
  from: string;
  /** Days as YYYY-MM-DD, or empty. */
  after: string;
  before: string;
}

/** What is asked of a model. The engine builds the text that is sent. */
export type AiRequestInput =
  | { kind: "summary"; messageId: number; warned: boolean; /** "Use AI anyway" was chosen for this message. */ allowed?: boolean }
  | { kind: "reply"; messageId: number; note: string; warned: boolean; allowed?: boolean; signed: boolean }
  | { kind: "draft"; accountId: number; to: string; note: string; signed: boolean }
  | { kind: "rewrite"; text: string; instruction: string; /** The whole mail being written. */ context?: string; /** The message a reply answers, whose conversation goes along. */ messageId?: number; warned?: boolean; allowed?: boolean }
  | { kind: "ask"; question: string; plan?: SearchPlan };

export interface AiAnswer {
  text: string;
  /** The subject of a new mail. */
  subject: string | null;
  /** The entry in the list of requests, for "See what was sent". */
  requestId: number;
  /** Why nothing was sent: a rule held the message back. */
  held: string | null;
  /** The messages an answer is drawn from; "[1]" in the text is the first of them. */
  sources: MessageSummary[];
  /** What a written mail added to the memory: whom it is about (an address, or "you") and the note. */
  remembered?: { about: string; note: string }[];
  /** What a written mail dropped from the memory, because the note for it showed it to be no longer true. */
  forgotten?: { about: string; note: string }[];
  /** How long the model took to answer, in milliseconds. Empty when nothing was sent now. */
  tookMs?: number | null;
}

/** What a request would send, before it is sent. */
export interface AiPreview {
  host: string;
  /** The fixed instruction that goes with every request of this kind. */
  instruction: string;
  /** The text built from mail; it may be changed before it is sent. */
  text: string;
  /** What each placeholder in the text stands for. */
  hidden: { placeholder: string; value: string }[];
  held: string | null;
}

export interface AiStatus {
  /** True once a server and a model are entered. */
  configured: boolean;
  host: string;
  hasKey: boolean;
}

/** The account at OpenWren AI, the paid service. */
/** The two plans of OpenWren AI: the same features, and OpenWren AI Plus has five times the usage. */
export type AiPlan = "ai" | "plus";
/** How a plan is paid. */
export type AiPeriod = "month" | "year";

export interface AiAccount {
  email: string;
  /** True while a trial or a paid subscription is running. */
  paid: boolean;
  /** When the free trial ends (an ISO date and time), while one is running. */
  trialEnds?: string | null;
  /** What the running subscription is for. */
  plan?: AiPlan | null;
  /** How it is paid. */
  period?: AiPeriod | null;
  /** When it renews (an ISO date and time), or ends if it was cancelled. */
  renews?: string | null;
  usedToday: number;
  usedThisWeek: number;
  dailyLimit: number;
  weeklyLimit: number;
}

/** One request to a model, as listed in Settings. */
export interface AiRequestRow {
  id: number;
  /** Unix seconds. */
  at: number;
  kind: "summary" | "reply" | "draft" | "rewrite" | "ask" | "search";
  subject: string;
  host: string;
  result: "sent" | "held";
  reason: string;
  /** How long the model took to answer, in milliseconds. */
  tookMs?: number | null;
  /** The model that answered, when the user chose it; empty for OpenWren AI. */
  model?: string;
}

export interface AiRequests {
  sent: number;
  held: number;
  list: AiRequestRow[];
}

/** A past request with the exact text that left this computer. */
export interface AiSent {
  request: AiRequestRow;
  text: string;
}

/** One entry of the never-send list: mail it covers never goes to a model. */
export type NeverSend = { kind: "sender" | "domain"; value: string } | { kind: "folder" | "account"; value: number };

/** What the user wrote down about one address, for drafts and summaries to take into account. */
export interface ContactNotes {
  address: string;
  /** The name mail from this address carries, when known. */
  name: string;
  notes: string[];
}
