import { IconPaperclip, IconSignature, IconX } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { backend, errorText } from "../backend";
import { IconButton } from "../components/ui";
import { isAndroid } from "../lib/device";
import { useStore } from "../store";
import type { Draft, SavedSignature } from "../types";

/** The editors now open, by the draft they write, for files that were still being copied when another one closed. */
const editors = new Set<{ id: () => number | undefined; add: (paths: string[]) => void }>();

/**
 * Saves what is being written as a draft, shortly after the user stops typing, and once more
 * when the editor goes away. Shared by the composer and the reply box under a message.
 * `snapshot` gives the draft without its id; the id is kept here. `addFiles` attaches files.
 */
export function useDraftSaving(initialId: number | undefined, snapshot: () => Draft, addFiles: (paths: string[]) => void) {
  const saveDraft = useStore((s) => s.saveDraft);
  const draftId = useRef(initialId);
  /** Changed since the last save. */
  const dirty = useRef(false);
  /** Sent or discarded: nothing more may be saved. */
  const done = useRef(false);
  /** Saves run one after another, so a new draft is never stored twice. */
  const saving = useRef(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [saved, setSaved] = useState(initialId !== undefined);
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const add = useRef(addFiles);
  add.current = addFiles;
  useEffect(() => {
    const editor = { id: () => draftId.current, add: (paths: string[]) => add.current(paths) };
    editors.add(editor);
    return () => void editors.delete(editor);
  }, []);

  /** Save now, if anything changed. Uses only refs, so it also works while the editor closes. */
  const flush = useRef(() => {
    clearTimeout(timer.current);
    if (!dirty.current || done.current) return;
    dirty.current = false;
    saving.current = saving.current.then(async () => {
      if (done.current) return;
      try {
        draftId.current = await saveDraft({ ...latest.current(), id: draftId.current });
        setSaved(true);
      } catch (e) {
        console.error("save_draft failed", e);
      }
    });
  }).current;

  /** Note a change; the draft is saved shortly after the user stops typing. */
  function touch() {
    dirty.current = true;
    setSaved(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 1500);
  }

  // Opening another message or folder closes the editor: keep what was written.
  useEffect(() => flush, [flush]);

  /**
   * Stop saving, after the save under way. With `save`, unsaved changes are saved first
   * (handing the draft on to another editor); without, they are dropped (sent or discarded).
   */
  async function finish({ save = false } = {}) {
    if (save) flush();
    else done.current = true;
    clearTimeout(timer.current);
    await saving.current;
    done.current = true;
  }

  /** Saving may go on again, after sending failed. */
  function resume() {
    done.current = false;
  }

  /** The draft as it is now, with its id. */
  const current = (): Draft => ({ ...latest.current(), id: draftId.current });

  /** Resolves when the saves started so far are stored, also after the editor has gone away. */
  const stored = () => saving.current;

  /**
   * Attach files that were ready only after this editor had gone away. The draft may be open in
   * another editor by now, or changed by one: only the files are added to it, never the old text.
   */
  async function addLate(paths: string[]) {
    await saving.current;
    if (done.current) return;
    const id = draftId.current;
    const editor = id !== undefined && [...editors].find((e) => e.id() === id);
    if (editor) return editor.add(paths);
    const draft = id === undefined ? latest.current() : useStore.getState().drafts.find((d) => d.id === id);
    if (draft) draftId.current = await saveDraft({ ...draft, attachments: [...draft.attachments, ...paths] });
  }

  return { draftId, saved, touch, flush, finish, resume, current, stored, addLate };
}

/**
 * The signature of a draft: the one chosen for it (`saved`, kept in the draft), or else the
 * account's default for this kind of message. A choice belongs to the account it was made for;
 * switching to another account follows that account's default again.
 */
export function useSignature(accountId: number, isReply: boolean, saved: number | null | undefined) {
  const signatures = useStore((s) => s.signatures);
  const defaults = useStore((s) => s.signatureDefaults);
  const defaultId = useMemo(() => {
    const d = defaults.find((x) => x.accountId === accountId);
    return (isReply ? d?.replyId : d?.newId) ?? null;
  }, [defaults, accountId, isReply]);
  const [choice, setChoice] = useState(saved === undefined ? null : { accountId, id: saved });
  /** What to keep in the draft: undefined while the default applies. */
  const chosenId = choice?.accountId === accountId ? choice.id : undefined;
  const signatureId = chosenId === undefined ? defaultId : chosenId;
  const signature: SavedSignature | undefined = signatures.find((s) => s.id === signatureId);
  const setSignatureId = (id: number | null) => setChoice({ accountId, id });
  return { signatures, signatureId, setSignatureId, chosenId, signature };
}

/** The signature menu in the editor's toolbar. */
export function SignatureSelect({ signatures, value, onChange, compact }: { signatures: SavedSignature[]; value: number | null; onChange: (id: number | null) => void; compact?: boolean }) {
  return (
    <label className="flex min-w-0 items-center gap-1 text-[13px] text-ink2" title="Signature">
      <IconSignature size={16} />
      <span className="sr-only">Signature</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} className={`bg-transparent text-ink outline-none ${compact ? "max-w-[130px] truncate" : ""}`} aria-label="Signature">
        <option value="">No signature</option>
        {signatures.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** "Attach" in the editor's toolbar. In the narrow reply box it is the paperclip alone, so the toolbar stays on one line. */
export function AttachButton({ onClick, compact }: { onClick: () => void; compact?: boolean }) {
  return (
    <button type="button" onClick={onClick} title="Attach a file" aria-label="Attach a file" className="flex flex-none items-center gap-1 rounded-md px-1.5 py-1 touch:px-2.5 touch:py-2.5 text-[13px] text-ink2 hover:bg-hover">
      <IconPaperclip size={16} /> {!compact && "Attach"}
    </button>
  );
}

/** Larger files are read from disk with "Attach" instead of passing through the page. Few mail servers take them anyway. */
const DROP_LIMIT = 50 * 1024 * 1024;

/** The content of a file in base64. A folder cannot be read and fails. */
function base64(file: File): Promise<string> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done((reader.result as string).replace(/^[^,]*,?/, ""));
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Dropping files onto a message being written attaches them. Spread `target` on the element
 * that takes them; `over` is true while files are held above it, and `adding` while they are read.
 * Files ready only after the editor has gone away go to `onLate`; `settled` waits for that too.
 */
export function useFileDrop(onFiles: (paths: string[]) => void, onError: (text: string) => void, onLate: (paths: string[]) => Promise<void>) {
  // The pointer enters an inner element before it leaves the last one: count, to know when it is really gone.
  const inside = useRef(0);
  const [over, setOver] = useState(false);
  /** Drops still being read. They are read one after another. */
  const [batches, setBatches] = useState(0);
  const queue = useRef(Promise.resolve());
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const count = (n: number) => {
    inside.current = Math.max(0, n);
    setOver(inside.current > 0);
  };
  const hasFiles = (e: React.DragEvent) => !isAndroid && e.dataTransfer.types.includes("Files");

  async function add(files: File[]) {
    const paths: string[] = [];
    const failed: string[] = [];
    for (const file of files) {
      if (file.size > DROP_LIMIT) {
        failed.push(`${file.name} is larger than 50 MB. Use the Attach button for it.`);
        continue;
      }
      const data = await base64(file).catch(() => null);
      if (data === null) {
        failed.push(`${file.name} could not be read. A folder cannot be attached.`);
        continue;
      }
      await backend.keepDroppedFile(file.name, data).then(
        (path) => paths.push(path),
        (e) => failed.push(errorText(e)),
      );
    }
    setBatches((n) => n - 1);
    if (paths.length > 0) {
      if (here.current) onFiles(paths);
      else await onLate(paths).catch((e) => failed.push(errorText(e)));
    }
    // An editor that has gone away has no place left to show it.
    if (failed.length > 0) (here.current ? onError : useStore.getState().showToast)(failed.join(" "));
  }

  // Capture: before the text editor, which would take the files for text to put in.
  const target = {
    onDragEnterCapture: (e: React.DragEvent) => void (hasFiles(e) && count(inside.current + 1)),
    onDragLeaveCapture: (e: React.DragEvent) => void (hasFiles(e) && count(inside.current - 1)),
    onDragOverCapture: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
    },
    onDropCapture: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      count(0);
      const files = [...e.dataTransfer.files];
      if (files.length === 0) return;
      setBatches((n) => n + 1);
      queue.current = queue.current.then(() => add(files));
    },
  };
  return { over, adding: batches > 0, target, settled: () => queue.current };
}

/** Covers a message being written while files are held above it. */
export function DropHint() {
  return (
    <div className="pointer-events-none absolute inset-1 z-20 flex items-center justify-center gap-2 rounded-[12px] border-2 border-dashed border-line bg-soft/90 text-on-soft" aria-hidden="true">
      <IconPaperclip size={20} /> Drop to attach
    </div>
  );
}

/** Files chosen to attach: the name opens the file, the cross removes it. */
export function FileChip({ path, onRemove, onError }: { path: string; onRemove: () => void; onError: (e: unknown) => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[10px] border border-edge py-1 pr-1 pl-2.5 text-ink2" title={path}>
      <button
        type="button"
        className="inline-flex items-center gap-1.5 hover:text-ink hover:underline"
        title={`Open ${path}`}
        onClick={() => void backend.openPickedFile(path).catch(onError)}
      >
        <IconPaperclip size={15} />
        {path.split(/[\\/]/).pop()}
      </button>
      <IconButton label="Remove attachment" className="size-6" onClick={onRemove}>
        <IconX size={14} />
      </IconButton>
    </span>
  );
}
