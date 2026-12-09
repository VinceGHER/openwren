import { IconBulb, IconLock, IconWand } from "@tabler/icons-react";
import type { Editor } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { BubbleMenu } from "@tiptap/react/menus";
import { useEffect, useRef, useState } from "react";
import { backend, errorText } from "../../backend";
import { FORWARD_MARK, answerHtml, quotedTail } from "../../lib/ai";
import { useStore } from "../../store";
import type { AiRequestInput } from "../../types";
import { SentChip } from "./SentChip";

/** The toolbar button that opens the note box. */
export function WriteButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`flex flex-none items-center gap-1 rounded-md px-1.5 py-1 text-[13px] whitespace-nowrap ${on ? "bg-soft text-brand" : "text-ink2 hover:bg-hover"}`}>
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
  /** In a reply: the message being answered. Its conversation goes along with a rewrite, as it does with a draft. */
  answering?: { messageId: number; warned: boolean; allowed?: boolean };
}

/**
 * A suggested change, drawn inside the mail where the text is: the old words struck through,
 * the new ones after them, then Keep and Discard. It is drawn over the text and is not part
 * of it, so a draft saved meanwhile holds the mail as it was.
 */
const suggested = new PluginKey<DecorationSet>("ai-suggestion");

function suggestionPlugin(actions: { current: { keep: () => void; discard: () => void } }) {
  const button = (label: string, className: string, act: () => void) => {
    const made = document.createElement("button");
    made.type = "button";
    made.textContent = label;
    made.className = className;
    made.onmousedown = (e) => e.preventDefault(); // the cursor stays where it is
    made.onclick = act;
    return made;
  };
  const draw = (text: string) => () => {
    const box = document.createElement("span");
    box.contentEditable = "false";
    box.setAttribute("aria-label", "Suggested change");
    // No new words means the struck-through ones are simply removed.
    const added = document.createElement(text ? "ins" : "span");
    added.textContent = text || "Remove this";
    added.className = text ? "mx-1 rounded-sm bg-soft px-0.5 whitespace-pre-wrap text-on-soft no-underline" : "mx-1 text-[12px] text-ink2";
    // The two buttons stay together when the line breaks.
    const buttons = document.createElement("span");
    buttons.className = "whitespace-nowrap";
    buttons.append(
      button("Keep", "mr-1 rounded-md bg-ink px-2 py-px align-middle text-[12px] text-card hover:opacity-90", () => actions.current.keep()),
      button("Discard", "rounded-md border border-edge bg-card px-2 py-px align-middle text-[12px] text-ink hover:bg-hover", () => actions.current.discard()),
    );
    box.append(added, buttons);
    return box;
  };
  return new Plugin<DecorationSet>({
    key: suggested,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, shown) {
        const change: { from: number; to: number; text: string } | null | undefined = tr.getMeta(suggested);
        if (change === null) return DecorationSet.empty;
        if (change) return DecorationSet.create(tr.doc, [Decoration.inline(change.from, change.to, { class: "text-ink2 line-through" }, { old: true }), Decoration.widget(change.to, draw(change.text), { side: 1 })]);
        // Typing elsewhere moves the suggestion along with its text.
        return shown.map(tr.mapping, tr.doc);
      },
    },
    props: { decorations: (state) => suggested.getState(state) },
  });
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
 * shown inside the mail, beside the words it would replace, and changes them only when it is kept.
 */
export function Assist({ editor, writing, setWriting, request, placeholder, onSubject, focusNote, onActive, answering }: Props) {
  const runAi = useStore((s) => s.runAi);
  const showToast = useStore((s) => s.showToast);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState("");
  /** The draft now in the editor: the note it came from and the text it replaced. */
  const [drafted, setDrafted] = useState<{ note: string; before: string; requestId: number } | null>(null);
  /** What the last draft added to the memory, shown so it can be taken back. */
  const [remembered, setRemembered] = useState<{ about: string; note: string }[]>([]);
  /** What the last draft dropped from the memory as no longer true, shown so it can be put back. */
  const [forgotten, setForgotten] = useState<{ about: string; note: string }[]>([]);
  /** Puts a dropped note back into the memory. */
  const restore = (item: { about: string; note: string }) =>
    void backend
      .contactsWithNotes()
      .then((all) => backend.setContactNotes(item.about, [...(all.find((c) => c.address === item.about)?.notes ?? []), item.note]))
      .then(() => setForgotten((list) => list.filter((other) => other !== item)))
      .catch((e) => showToast(errorText(e)));
  /** Takes one note out of the memory again. */
  const forget = (item: { about: string; note: string }) =>
    void backend
      .contactsWithNotes()
      .then((all) => backend.setContactNotes(item.about, (all.find((c) => c.address === item.about)?.notes ?? []).filter((note) => note !== item.note)))
      .then(() => setRemembered((list) => list.filter((other) => other !== item)))
      .catch((e) => showToast(errorText(e)));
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
      setRemembered(result.remembered ?? []);
      setForgotten(result.forgotten ?? []);
      setWriting(false);
      setNote("");
    });

  /** A rewrite waiting for Keep or Discard in the mail: the words it would replace, and the new ones. */
  const pending = useRef<{ original: string; text: string } | null>(null);
  const actions = useRef({ keep: () => {}, discard: () => {} });
  useEffect(() => {
    if (!editor) return;
    editor.registerPlugin(suggestionPlugin(actions));
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(suggested);
    };
  }, [editor]);
  // A click anywhere but in the mail's text or in the rewrite box puts the box away, so it never
  // hangs over a dialog or the rest of the window. Selecting text again brings it back.
  const away = useRef(false);
  useEffect(() => {
    if (!editor) return;
    const onDown = (e: MouseEvent) => {
      const at = e.target as Node;
      const inside = editor.view.dom.contains(at) || !!(at instanceof Element && at.closest(".ai-rewrite-box"));
      if (away.current === !inside) return;
      away.current = !inside;
      // An empty step makes the box look again at whether it should show.
      if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta("ai-away", away.current));
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [editor]);
  const clear = () => {
    pending.current = null;
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(suggested, null));
  };

  const rewrite = (how: string) =>
    ask(async () => {
      if (!editor || !how.trim()) return;
      const { from, to } = editor.state.selection;
      const original = editor.state.doc.textBetween(from, to, "\n\n");
      if (!original.trim()) return;
      // The model gets the whole mail, so it knows what the selected words belong to. A quoted
      // message under it is left out here: the conversation goes along by its own rules. So is a
      // forwarded message, which no rule has checked: its text is never sent to be rewritten.
      let end = editor.state.doc.content.size;
      let forwarded = end;
      editor.state.doc.forEach((node, offset) => {
        if (node.type.name === "blockquote") end = Math.min(end, offset);
        if (node.type.name === "paragraph" && node.textContent.startsWith(FORWARD_MARK)) forwarded = Math.min(forwarded, offset);
      });
      if (to > forwarded) return showToast("The forwarded message is not sent to the AI. Select your own text to rewrite it.");
      end = Math.min(end, forwarded);
      const context = editor.state.doc.textBetween(0, Math.max(end, to), "\n\n");
      const result = await runAi({ kind: "rewrite", text: original, instruction: how.trim(), context, ...answering });
      if (!result) return;
      if (result.held) return setHeld(result.held);
      // The text may have changed while the model was working.
      if (to > editor.state.doc.content.size || editor.state.doc.textBetween(from, to, "\n\n") !== original) return showToast("The text changed in the meantime. Select it again to rewrite it.");
      pending.current = { original, text: result.text };
      editor.view.dispatch(editor.state.tr.setMeta(suggested, { from, to, text: result.text }));
      editor.commands.setTextSelection(to);
      setInstruction("");
    });

  actions.current = {
    keep: () => {
      const waiting = pending.current;
      // Where the struck-through words are now: typing above them has moved them.
      const old = editor && suggested.getState(editor.state)?.find(undefined, undefined, (spec) => spec.old)[0];
      if (!editor || !waiting || !old) return clear();
      // Never overwrite something the user changed while the suggestion was open.
      if (editor.state.doc.textBetween(old.from, old.to, "\n\n") !== waiting.original) showToast("The text changed in the meantime. Select it again to rewrite it.");
      else if (!waiting.text) editor.chain().focus().deleteRange({ from: old.from, to: old.to }).run();
      else editor.chain().focus().insertContentAt({ from: old.from, to: old.to }, asContent(waiting.text)).run();
      clear();
    },
    discard: clear,
  };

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
            Draft from your note: “{drafted.note}”
          </span>
          <button
            type="button"
            className={quiet}
            onClick={() => {
              editor?.commands.setContent(drafted.before, { emitUpdate: true });
              // A discarded draft is usually asked for again in other words: the note comes back, ready to change.
              setNote(drafted.note);
              setWriting(true);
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
      {forgotten.map((item) => (
        <div key={`gone-${item.about}-${item.note}`} className="mb-2 flex flex-none items-center gap-1.5 rounded-[10px] bg-canvas py-1 pr-1.5 pl-3 text-[13px] text-ink2" role="status">
          <IconBulb size={15} className="flex-none" />
          <span className="selectable min-w-0 flex-1 truncate" title={item.note}>
            Forgot{item.about === "you" ? " about you" : ` about ${item.about}`}: <del>{item.note}</del>
          </span>
          <button type="button" className="rounded-md px-2 py-0.5 hover:bg-hover" onClick={() => restore(item)}>
            Put back
          </button>
          <button type="button" className="rounded-md px-2 py-0.5 hover:bg-hover" onClick={() => setForgotten((list) => list.filter((other) => other !== item))}>
            OK
          </button>
        </div>
      ))}
      {remembered.map((item) => (
        <div key={`${item.about}-${item.note}`} className="mb-2 flex flex-none items-center gap-1.5 rounded-[10px] bg-canvas py-1 pr-1.5 pl-3 text-[13px] text-ink2" role="status">
          <IconBulb size={15} className="flex-none" />
          <span className="selectable min-w-0 flex-1 truncate" title={item.note}>
            Remembered{item.about === "you" ? " about you" : ` about ${item.about}`}: {item.note}
          </span>
          <button type="button" className="rounded-md px-2 py-0.5 hover:bg-hover" onClick={() => forget(item)}>
            Forget
          </button>
          <button type="button" className="rounded-md px-2 py-0.5 hover:bg-hover" onClick={() => setRemembered((list) => list.filter((other) => other !== item))}>
            OK
          </button>
        </div>
      ))}
      {editor && (
        <BubbleMenu editor={editor} shouldShow={({ state }) => !state.selection.empty && !pending.current && !away.current} className="ai-rewrite-box z-30 flex w-[340px] max-w-[90vw] items-center gap-2 rounded-[12px] border border-edge bg-card py-1 pr-2 pl-2.5 text-[13px] shadow-xl">
          {/* One box: the usual changes are named in the hint, and Enter asks. */}
          <IconWand size={15} className="flex-none text-brand" />
          <input
            value={instruction}
            // Not disabled while waiting, so the selection it works on is kept.
            readOnly={busy}
            placeholder="Say what to change"
            aria-label="How should the selected text change? Press Enter to ask."
            className="h-[30px] min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink3"
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") void rewrite(instruction);
            }}
          />
          <span className="flex-none rounded-[5px] border border-edge px-1.5 text-[11px] text-ink2" aria-hidden="true">
            {busy ? "Asking…" : "Enter"}
          </span>
        </BubbleMenu>
      )}
    </>
  );
}
