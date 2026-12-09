import { IconPaperclip, IconSignature, IconX } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../backend";
import { IconButton } from "../components/ui";
import { useStore } from "../store";
import type { Draft, SavedSignature } from "../types";

/**
 * Saves what is being written as a draft, shortly after the user stops typing, and once more
 * when the editor goes away. Shared by the composer and the reply box under a message.
 * `snapshot` gives the draft without its id; the id is kept here.
 */
export function useDraftSaving(initialId: number | undefined, snapshot: () => Draft) {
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

  return { draftId, saved, touch, flush, finish, resume, current, stored };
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
    <button type="button" onClick={onClick} title="Attach a file" aria-label="Attach a file" className="flex flex-none items-center gap-1 rounded-md px-1.5 py-1 text-[13px] text-ink2 hover:bg-hover">
      <IconPaperclip size={16} /> {!compact && "Attach"}
    </button>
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
