import { IconLock, IconWand } from "@tabler/icons-react";
import type { Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { useEffect, useState } from "react";
import { errorText } from "../../backend";
import { Button } from "../../components/ui";
import { answerHtml, quotedTail } from "../../lib/ai";
import { useStore } from "../../store";
import type { AiRequestInput } from "../../types";
import { SentChip } from "./SentChip";

const REWRITES = ["Shorter", "Friendlier", "More formal", "Fix spelling"];

/** The toolbar button that opens the note box. */
export function WriteButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] ${on ? "bg-soft text-brand" : "text-ink2 hover:bg-hover"}`}>
      <IconWand size={16} /> Write for me
    </button>
  );
}

interface Props {
  /** The editor being written in; null until it exists. */
  editor: Editor | null;
  /** True while the note box is open; the toolbar button switches it. */
  writing: boolean;
  setWriting: (open: boolean) => void;
  /** The request for a draft from the user's note. */
  request: (note: string) => AiRequestInput;
  placeholder: string;
  /** A new mail's subject, when the model wrote one. */
  onSubject?: (subject: string) => void;
  /** True when the user opened the note box with the button: then the cursor goes into it. */
  focusNote?: boolean;
  /** Told whenever a request is running or a note is typed, so a reply box does not fold away under it. */
  onActive?: (active: boolean) => void;
}

/** Text a model wrote, as editor content. It goes in as text nodes, so nothing in it is read as markup. */
function asContent(text: string) {
  const blocks = text.trim().split(/\n{2,}/);
  if (blocks.length === 1) return { type: "text", text: blocks[0] };
  return blocks.map((block) => ({ type: "paragraph", content: [{ type: "text", text: block }] }));
}

/**
 * The model's help while writing, shown above the editor: a draft from a short note, and a
 * rewrite of selected text. A draft replaces the text and can be discarded; a rewrite is
 * shown beside the original and changes the text only when it is kept.
 */
export function Assist({ editor, writing, setWriting, request, placeholder, onSubject, focusNote, onActive }: Props) {
  const runAi = useStore((s) => s.runAi);
  const showToast = useStore((s) => s.showToast);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState("");
  /** The draft now in the editor: the note it came from and the text it replaced. */
  const [drafted, setDrafted] = useState<{ note: string; before: string; requestId: number } | null>(null);
  /** A rewrite waiting for "Keep": where the original text is, and what would replace it. */
  const [suggestion, setSuggestion] = useState<{ from: number; to: number; original: string; text: string; instruction: string; requestId: number } | null>(null);
  const [instruction, setInstruction] = useState("");
  useEffect(() => {
    onActive?.(busy || note.trim() !== "");
  }, [busy, note]);

  async function ask<T>(work: () => Promise<T>) {
    setBusy(true);
    setHeld("");
    try {
      await work();
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const write = (from: string, before?: string) =>
    ask(async () => {
      if (!editor || !from.trim()) return;
      const result = await runAi(request(from.trim()));
      if (!result) return;
      if (result.held) return setHeld(result.held);
      const now = editor.isEmpty ? "" : editor.getHTML();
      const replaced = before ?? now;
      // In a reply the quoted message stays under the draft.
      editor.commands.setContent(answerHtml(result.text) + quotedTail(now), { emitUpdate: true });
      if (result.subject) onSubject?.(result.subject);
      setDrafted({ note: from.trim(), before: replaced, requestId: result.requestId });
      setWriting(false);
      setNote("");
    });

  const rewrite = (how: string, range?: { from: number; to: number }) =>
    ask(async () => {
      if (!editor || !how.trim()) return;
      const { from, to } = range ?? editor.state.selection;
      const original = editor.state.doc.textBetween(from, to, "\n\n");
      if (!original.trim()) return;
      const result = await runAi({ kind: "rewrite", text: original, instruction: how.trim() });
      if (!result) return;
      if (result.held) return setHeld(result.held);
      setSuggestion({ from, to, original, text: result.text, instruction: how.trim(), requestId: result.requestId });
      setInstruction("");
    });

  function keep() {
    if (!editor || !suggestion) return;
    const { from, to, original, text } = suggestion;
    // The text may have been changed while the suggestion was open; never overwrite something else.
    if (to > editor.state.doc.content.size || editor.state.doc.textBetween(from, to, "\n\n") !== original) {
      showToast("The text changed in the meantime. Select it again to rewrite it.");
    } else {
      editor.chain().focus().insertContentAt({ from, to }, asContent(text)).run();
    }
    setSuggestion(null);
  }

  const quiet = "rounded-md px-2 py-0.5 hover:bg-card/60";
  return (
    <>
      {writing && (
        <div className="mb-2 flex-none">
          <div className="flex items-center gap-2 rounded-[12px] border border-line py-1 pr-1 pl-3">
            <IconWand size={16} className="flex-none text-brand" />
            <input
              autoFocus={focusNote}
              value={note}
              // Not disabled while waiting: that would take the focus out of the reply box and close it.
              readOnly={busy}
              placeholder={placeholder}
              aria-label={placeholder}
              className="selectable min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink3"
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation(); // typing keys are not message shortcuts
                if (e.key === "Enter") void write(note);
                if (e.key === "Escape") setWriting(false);
              }}
            />
            <button type="button" className="flex-none rounded-lg bg-ink px-3.5 py-1 text-card hover:opacity-90" onClick={() => void write(note)}>
              {busy ? "Writing…" : "Write"}
            </button>
          </div>
          <p className="mt-1 px-1 text-xs text-ink2">Nothing is sent to a model until you press Write. Personal details are masked first.</p>
        </div>
      )}
      {held && (
        <div className="mb-2 flex flex-none items-center gap-2 rounded-[10px] bg-canvas px-3 py-1.5 text-[13px] text-ink2" role="status">
          <IconLock size={15} className="flex-none" />
          <span className="min-w-0 flex-1">{held}</span>
          <button type="button" className="flex-none rounded-md px-2 py-0.5 hover:bg-hover" onClick={() => setHeld("")}>
            Close
          </button>
        </div>
      )}
      {drafted && (
        <div className="mb-2 flex flex-none items-center gap-1.5 rounded-[10px] bg-soft py-1 pr-1.5 pl-3 text-[13px] text-on-soft">
          <IconWand size={15} className="flex-none" />
          <span className="min-w-0 flex-1 truncate">
            {busy ? "Writing again…" : "Draft from your note: "}
            {!busy && <>“{drafted.note}”</>}
          </span>
          <button type="button" className={quiet} onClick={() => void write(drafted.note, drafted.before)}>
            Try again
          </button>
          <button
            type="button"
            className={quiet}
            onClick={() => {
              editor?.commands.setContent(drafted.before, { emitUpdate: true });
              setDrafted(null);
            }}
          >
            Discard
          </button>
          <button type="button" className={quiet} onClick={() => setDrafted(null)}>
            Keep
          </button>
          <SentChip requestId={drafted.requestId} />
        </div>
      )}
      {suggestion && (
        <div className="mb-2 flex-none rounded-[10px] border border-line px-3 py-2 text-[13px]" aria-label="Suggested change">
          <div className="selectable mb-2 leading-relaxed">
            <del className="text-ink2">{suggestion.original}</del> <ins className="rounded-sm bg-soft px-0.5 whitespace-pre-wrap text-on-soft no-underline">{suggestion.text}</ins>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-ink2">{busy ? "Writing again…" : suggestion.instruction}</span>
            <button type="button" className="rounded-lg bg-ink px-3 py-1 text-card hover:opacity-90" onClick={keep}>
              Keep
            </button>
            <Button className="h-7" onClick={() => setSuggestion(null)}>
              Discard
            </Button>
            <Button className="h-7" onClick={() => void rewrite(suggestion.instruction, suggestion)}>
              Try again
            </Button>
            <SentChip requestId={suggestion.requestId} />
          </div>
        </div>
      )}
      {editor && (
        <BubbleMenu editor={editor} shouldShow={({ state }) => !state.selection.empty && !suggestion} className="z-30 w-[400px] max-w-[90vw] rounded-[12px] border border-edge bg-card p-2 text-[13px] shadow-xl">
          <div className="mb-2 flex flex-wrap gap-1.5">
            {REWRITES.map((how) => (
              // Keep the text selection: do not move the focus to the button.
              <button key={how} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void rewrite(how)} className="h-7 rounded-full border border-edge px-3 text-ink hover:bg-hover">
                {how}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 rounded-lg bg-canvas py-1 pr-1 pl-2.5">
            <IconWand size={15} className="flex-none text-brand" />
            <input
              value={instruction}
              placeholder="Or say what to change"
              aria-label="Or say what to change"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink3"
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") void rewrite(instruction);
              }}
            />
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void rewrite(instruction)} className="flex-none rounded-md bg-ink px-3 py-1 text-card hover:opacity-90">
              {busy ? "Asking…" : "Change"}
            </button>
          </div>
        </BubbleMenu>
      )}
    </>
  );
}
