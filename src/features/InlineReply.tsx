import { IconArrowsMaximize, IconCornerUpLeft, IconTrash } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { backend, errorText } from "../backend";
import { RichText, focusRichText } from "../components/RichText";
import { IconButton } from "../components/ui";
import { mod } from "../lib/keys";
import { signatureHtml, signatureShows } from "../lib/signature";
import { replyDraft, replyRecipients, useStore } from "../store";
import type { Draft, MessageDetail } from "../types";
import type { Editor } from "@tiptap/react";
import { aiOn } from "../lib/ai";
import { Assist, WriteButton } from "./ai/Assist";
import { useHeld } from "./ai/useHeld";
import { AttachButton, DropHint, FileChip, SignatureSelect, useDraftSaving, useFileDrop, useSignature } from "./composeParts";

/** A reply to `m` saved earlier from this box or the composer, to carry on with. */
function savedReply(m: MessageDetail): Draft | undefined {
  // Mail without a Message-ID is found by what the draft keeps of it. The id alone is not enough:
  // a later message can get the id of a deleted one.
  const same = (r: Draft["replyTo"]) => r !== undefined && r.id === m.id && r.date === m.date && r.from === m.fromAddress;
  const answers = (d: Draft) => (m.messageIdHeader ? d.inReplyTo === m.messageIdHeader : !d.inReplyTo && same(d.replyTo));
  return useStore
    .getState()
    .drafts.filter((d) => d.isReply && !d.forwarded && d.accountId === m.accountId && answers(d))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

/**
 * Saves of a reply that were still running when its box went away, by the message replied to.
 * A box opened for the same message waits for them, so it starts from what was written last
 * and with the id of the draft, instead of an older text or a second draft.
 */
const leaving = new Map<string, Promise<void>>();
const replyKey = (m: MessageDetail) => `${m.accountId} ${m.messageIdHeader ?? `#${m.id}`}`;

const closedBox = "flex w-full flex-none items-center gap-2 rounded-[14px] border border-edge px-4 py-2.5 text-left text-ink3";

/**
 * The reply box at the bottom of the reading pane, where it stays while the message scrolls. It
 * starts as one line; clicking it, Reply (Ctrl+R) or Reply all (Ctrl+Shift+R) opens the same
 * editor the composer uses, saved as a draft as you type. Left empty, it goes back to one line
 * when you click elsewhere. Bcc and sending later are in the full composer, which carries on
 * with the same draft.
 */
export function InlineReply({ m, warned }: { m: MessageDetail; warned: boolean }) {
  // A new box after sending or discarding, so nothing of the old one is left.
  const [round, setRound] = useState(0);
  const [waiting, setWaiting] = useState(() => leaving.has(replyKey(m)));
  // Reply or Reply all pressed while waiting is not lost: the box counts requests from here on.
  const [since] = useState(() => useStore.getState().replyRequest.n);
  useEffect(() => {
    const save = leaving.get(replyKey(m));
    if (!save) return setWaiting(false);
    let here = true;
    void save.then(() => here && setWaiting(false));
    return () => {
      here = false;
    };
  }, []);
  // The one line of a closed box, for the moment the last save takes.
  if (waiting) {
    return (
      <div className={closedBox} aria-busy="true">
        <IconCornerUpLeft size={17} stroke={1.6} />
        <span className="truncate">Reply to {m.fromName || m.fromAddress}</span>
      </div>
    );
  }
  return <ReplyBox key={round} m={m} warned={warned} since={round === 0 ? since : undefined} onDone={() => setRound((r) => r + 1)} />;
}

/** `since`: the number of reply requests when the message was opened, if the box could only be shown later. */
function ReplyBox({ m, warned, since, onDone }: { m: MessageDetail; warned: boolean; since?: number; onDone: () => void }) {
  const send = useStore((s) => s.send);
  const deleteDraft = useStore((s) => s.deleteDraft);
  const compose = useStore((s) => s.compose);
  const showToast = useStore((s) => s.showToast);
  const replyRequest = useStore((s) => s.replyRequest);
  const own = useStore((s) => s.accounts.find((a) => a.id === m.accountId)?.address ?? "");

  const [start] = useState(() => savedReply(m) ?? replyDraft(m));
  // A saved reply comes back open, but without the cursor: just looking at the message must
  // leave the keyboard with the message list. Opening it yourself puts the cursor in it.
  // Reply pressed before the box could be shown asks for the cursor like any other request.
  const [open, setOpen] = useState<"closed" | "restored" | "asked">(() =>
    start.id === undefined ? "closed" : since !== undefined && since !== useStore.getState().replyRequest.n ? "asked" : "restored",
  );
  const [recipients, setRecipients] = useState({ to: start.to, cc: start.cc });
  const [files, setFiles] = useState(start.attachments);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const html = useRef(start.html);
  // What a new reply holds before anything is typed: the quoted message. The editor writes
  // it in its own way, so this is noted again once the editor exists. A saved reply has none.
  const untouched = useRef<string | null>(start.id === undefined ? start.html : null);
  /** True while nothing has been written: no text, or only the quoted message as it came. */
  const empty = () => !html.current || html.current === untouched.current;
  /** True once the editor has been handed out: what it reports before that is its starting text. */
  const handed = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  // The model's help, when it is switched on: a draft from a note, a rewrite of selected text.
  // A message the rules hold back gets no "Write for me": its text may not go to a model.
  const assistOn = useStore((s) => aiOn(s.settings, "write"));
  const allowed = useStore((s) => s.aiAllowed.includes(m.id));
  const assist = useHeld(m.id, warned, assistOn, allowed) === null && assistOn;
  const [editor, setEditor] = useState<Editor | null>(null);
  // Whether the note box is shown is the user's choice, remembered: the toolbar button switches it.
  // While it is on, an empty reply opens with the note box, and Reply puts the cursor in it.
  const noteWanted = useStore((s) => s.settings.ai_write_open !== "off");
  const setSetting = useStore((s) => s.setSetting);
  const [writing, setWriting] = useState(noteWanted && start.id === undefined);
  const [noteAsked, setNoteAsked] = useState(false);
  const assistActive = useRef(false);

  const { signatures, signatureId, setSignatureId, chosenId, signature } = useSignature(start.accountId, true, start.signatureId);
  const snapshot = (): Draft => ({ ...start, ...recipients, html: html.current, attachments: files, signatureId: chosenId });
  const { draftId, saved, touch, flush, finish, resume, current, stored, addLate } = useDraftSaving(start.id, snapshot, addFiles);

  // Files dropped here that are still being copied belong to what was written.
  const dropped = useRef(() => Promise.resolve());

  // Leaving the message saves what was written; a box opened again before that is stored waits for it.
  useEffect(
    () => () => {
      flush();
      const key = replyKey(m);
      const save = Promise.all([stored(), dropped.current()]).then(() => {});
      leaving.set(key, save);
      void save.then(() => leaving.get(key) === save && leaving.delete(key));
    },
    [],
  );

  // Reply and Reply all open the box; only requests made while this message is open count.
  // Each one also decides who the answer goes to; what is already written stays.
  const seen = useRef(since ?? replyRequest.n);
  useEffect(() => {
    if (replyRequest.n === seen.current) return;
    seen.current = replyRequest.n;
    const wanted = replyRecipients(m, replyRequest.everyone, own);
    if (wanted.to !== recipients.to || wanted.cc !== recipients.cc) {
      setRecipients(wanted);
      if (!empty() || draftId.current !== undefined) touch();
    }
    if (open === "closed") setOpen("asked");
    else focusEditor();
  }, [replyRequest, open]);
  function focusEditor() {
    focusRichText(box.current);
  }

  /** Back to one line when the box is left with nothing in it, so it stops covering the message. */
  function leave(e: React.FocusEvent) {
    // A file dialog or another window taking the focus is not leaving the box.
    if (box.current?.contains(e.relatedTarget) || !document.hasFocus()) return;
    // The text about to be sent to a model is shown in front; the draft it brings belongs in this box.
    if (assistActive.current || useStore.getState().sendPreview) return;
    if (!busy && empty() && files.length === 0 && draftId.current === undefined) setOpen("closed");
  }

  async function submit() {
    if (busy) return;
    if (drop.adding) return setError("A file is still being attached. Send once it is listed.");
    if (empty() && files.length === 0) return focusEditor();
    setError("");
    setBusy(true);
    try {
      await finish();
      await send(current(), signature);
      onDone();
    } catch (e) {
      resume();
      setError(errorText(e));
      setBusy(false);
    }
  }

  async function discard() {
    await finish();
    if (draftId.current !== undefined) await deleteDraft(draftId.current);
    onDone();
  }

  /** Carry on in the full composer, for Cc, Bcc or sending later. */
  async function expand() {
    if (drop.adding) return setError("A file is still being attached. Open the full editor once it is listed.");
    await finish({ save: true });
    compose(current());
  }

  async function attach() {
    try {
      addFiles(await backend.pickFiles());
    } catch (e) {
      showToast(errorText(e));
    }
  }
  function addFiles(paths: string[]) {
    setError("");
    setFiles((f) => [...f, ...paths.filter((p) => !f.includes(p))]);
    touch();
    // Dropped on the one line of a closed box: open it, to show them.
    setOpen((o) => (o === "closed" ? "asked" : o));
  }
  const drop = useFileDrop(addFiles, showToast, addLate);
  dropped.current = drop.settled;

  // A reply saved from the full composer may have copies; they go along, so they are shown.
  const to = [recipients.to, recipients.cc && `cc ${recipients.cc}`, start.bcc && `bcc ${start.bcc}`].filter(Boolean).join(", ");

  if (open === "closed") {
    return (
      <button
        type="button"
        onClick={() => setOpen("asked")}
        className={`${closedBox} relative hover:border-line`}
        {...drop.target}
      >
        {drop.over && <DropHint />}
        <IconCornerUpLeft size={17} stroke={1.6} />
        <span className="truncate">Reply to {m.fromName || m.fromAddress}</span>
      </button>
    );
  }

  return (
    <div
      ref={box}
      className="relative flex flex-none flex-col rounded-[14px] border border-line px-4 pt-3 pb-2.5 phone:px-3"
      onBlur={leave}
      {...drop.target}
      aria-label={`Reply to ${m.fromName || m.fromAddress}`}
      role="group"
      // Capture: send before the editor turns Ctrl+Enter into a line break.
      onKeyDownCapture={(e) => {
        if (mod(e) && e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          void submit();
        }
      }}
    >
      {drop.over && <DropHint />}
      <div className="mb-2 flex items-center gap-2 text-[13px] text-ink3">
        <span className="min-w-0 flex-1 truncate">To {to}</span>
        <span role="status">{drop.adding ? "Attaching…" : saved ? "Draft saved" : ""}</span>
      </div>
      {/* Attachments above the text, as in the reading pane and the composer. */}
      {files.length > 0 && (
        <div className="mb-2.5 flex flex-wrap gap-2">
          {files.map((path) => (
            <FileChip
              key={path}
              path={path}
              onError={(e) => setError(errorText(e))}
              onRemove={() => {
                setFiles((f) => f.filter((p) => p !== path));
                touch();
              }}
            />
          ))}
        </div>
      )}
      {assist && <Assist editor={editor} writing={writing} setWriting={setWriting} placeholder="What should the reply say?" request={(note) => ({ kind: "reply", messageId: m.id, note, warned, allowed, signed: !!signature })} answering={{ messageId: m.id, warned, allowed }} focusNote={noteAsked || open === "asked"} onActive={(active) => (assistActive.current = active)} />}
      <RichText
        className="max-h-[40vh] min-h-28"
        onEditor={(created) => {
          setEditor(created);
          if (untouched.current !== null && html.current === untouched.current) html.current = untouched.current = created.isEmpty ? "" : created.getHTML();
          handed.current = true;
        }}
        label={`Reply to ${m.fromName || m.fromAddress}`}
        initial={start.html}
        // With the note box open, Reply puts the cursor there, not in the text.
        autoFocus={open === "asked" && !(assist && writing)}
        onChange={(value) => {
          if (value === html.current) return; // the editor also reports its starting text
          // The starting text of a new reply, written the editor's way: nothing was typed yet.
          const starting = !handed.current && untouched.current !== null && html.current === untouched.current;
          html.current = value;
          if (starting) untouched.current = value;
          else touch();
        }}
        toolbarEnd={
          <>
            {assist && (
              <WriteButton
                on={writing}
                onClick={() => {
                  setNoteAsked(true);
                  setWriting(!writing);
                  void setSetting("ai_write_open", writing ? "off" : "on");
                }}
              />
            )}
          </>
        }
      />
      {signature && signatureShows(signature) && <div className="rich selectable mt-2 flex-none border-t border-dashed border-edge pt-2.5 text-ink2" dangerouslySetInnerHTML={{ __html: signatureHtml(signature) }} />}
      {error && (
        <p className="selectable mt-2 rounded-[10px] bg-canvas px-3 py-2 text-[13px] text-danger" role="alert">
          {error}
        </p>
      )}
      <div className="mt-2 flex items-center gap-1">
        {/* Only a reply saved by an earlier version keeps its quote apart from the text. */}
        {start.quote && <span className="text-xs text-ink3">The original message is included below your text.</span>}
        {/* Attaching and the signature sit here, beside Send: the row above is narrow, and with them it broke into two lines. */}
        <AttachButton compact onClick={() => void attach()} />
        <SignatureSelect
          compact
          signatures={signatures}
          value={signatureId}
          onChange={(id) => {
            setSignatureId(id);
            touch();
          }}
        />
        <IconButton label="Discard reply" className="ml-auto" onClick={() => void discard()}>
          <IconTrash size={18} />
        </IconButton>
        <IconButton label="Open in the composer (Cc, Bcc, send later)" onClick={() => void expand()}>
          <IconArrowsMaximize size={18} />
        </IconButton>
        <button type="button" className="ml-1 rounded-lg bg-ink px-4 py-1.5 touch:py-2.5 text-card hover:opacity-90" onClick={() => void submit()}>
          {busy ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}
