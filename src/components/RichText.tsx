import { IconBold, IconItalic, IconLink, IconList, IconListNumbers, IconUnderline } from "@tabler/icons-react";
import { Editor, EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect } from "react";
import type { ReactNode } from "react";

interface Props {
  /** Starting content. Change `key` on the component to load different content. */
  initial: string;
  onChange: (html: string) => void;
  label: string;
  autoFocus?: boolean;
  className?: string;
  /** Extra controls at the right end of the toolbar. */
  toolbarEnd?: ReactNode;
  /** Hands out the editor once it exists, for a caller that puts text in or reads the selection. */
  onEditor?: (editor: Editor) => void;
}

function Tool({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      // Keep the text selection: do not move focus to the button.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`inline-flex size-7 flex-none touch:size-10 items-center justify-center rounded-md hover:bg-hover ${active ? "bg-sel text-brand" : "text-ink2"}`}
    >
      {children}
    </button>
  );
}

const extensions = [StarterKit.configure({ link: { openOnClick: false } })];

/** HTML as the editor would keep it: what it cannot hold (tables, colours, pictures) is gone. */
export function editorHtml(html: string): string {
  const editor = new Editor({ element: null, extensions, content: html });
  const kept = editor.isEmpty ? "" : editor.getHTML();
  editor.destroy();
  return kept;
}

/** Put the cursor in the rich-text editor inside `container`, if it has one. */
export function focusRichText(container: ParentNode | null | undefined) {
  container?.querySelector<HTMLElement>(".ProseMirror")?.focus();
}

/** Rich-text editor for the composer and the signature editor. */
export function RichText({ initial, onChange, label, autoFocus, className = "", toolbarEnd, onEditor }: Props) {
  const editor = useEditor({
    extensions,
    content: initial,
    autofocus: autoFocus ? "start" : false,
    editorProps: { attributes: { "aria-label": label, class: "selectable outline-none min-h-full" } },
    onUpdate: ({ editor }) => onChange(editor.isEmpty ? "" : editor.getHTML()),
  });
  // The editor does not redraw this component as the text changes, so the buttons would keep
  // the state of the first render. Watch just these flags: a redraw only when one of them changes.
  const active = useEditorState({
    editor,
    selector: ({ editor }) =>
      editor && {
        bold: editor.isActive("bold"),
        italic: editor.isActive("italic"),
        underline: editor.isActive("underline"),
        bulletList: editor.isActive("bulletList"),
        orderedList: editor.isActive("orderedList"),
        link: editor.isActive("link"),
      },
  });
  // The editor that is in use: in development React makes one, discards it and makes another.
  useEffect(() => {
    if (editor) onEditor?.(editor);
  }, [editor]);
  if (!editor || !active) return null;
  const chain = () => editor.chain().focus();

  function link() {
    if (editor!.isActive("link")) return chain().unsetLink().run();
    const url = window.prompt("Link address", "https://");
    if (url && /^(https?:|mailto:)/i.test(url)) chain().setLink({ href: url }).run();
  }

  return (
    <div className={`flex min-h-0 flex-col ${className}`}>
      {/* The text comes first in the page so Tab from the field above goes straight into it,
          as in other mail apps; the toolbar is drawn above it and is the next Tab stop after it. */}
      {/* After each edit, WebKitGTK looks for the start of the text to tell the input method what is
          around the cursor. It searches back from the text for a place that can be selected, one
          character at a time. The rest of the window can't be selected, so without this empty
          selectable line the search goes through every message and folder name shown, on every key. */}
      <div className="selectable -mb-px h-px flex-none" aria-hidden="true" />
      {/* Scrolling to the end of the text stops there: it does not go on to scroll the message behind the box. */}
      <EditorContent editor={editor} className="rich min-h-0 flex-1 overflow-y-auto overscroll-contain leading-relaxed" />
      <div className="order-first mb-2 flex flex-none flex-wrap items-center gap-1 rounded-[10px] bg-canvas px-2 py-1 phone:flex-nowrap phone:gap-0 phone:overflow-x-auto phone:px-1 phone:[scrollbar-width:none]" role="toolbar" aria-label="Formatting">
        <Tool label="Bold" active={active.bold} onClick={() => chain().toggleBold().run()}>
          <IconBold size={17} />
        </Tool>
        <Tool label="Italic" active={active.italic} onClick={() => chain().toggleItalic().run()}>
          <IconItalic size={17} />
        </Tool>
        <Tool label="Underline" active={active.underline} onClick={() => chain().toggleUnderline().run()}>
          <IconUnderline size={17} />
        </Tool>
        <Tool label="Bulleted list" active={active.bulletList} onClick={() => chain().toggleBulletList().run()}>
          <IconList size={17} />
        </Tool>
        <Tool label="Numbered list" active={active.orderedList} onClick={() => chain().toggleOrderedList().run()}>
          <IconListNumbers size={17} />
        </Tool>
        <Tool label="Link" active={active.link} onClick={link}>
          <IconLink size={17} />
        </Tool>
        {toolbarEnd && <div className="ml-auto flex min-w-0 items-center gap-1">{toolbarEnd}</div>}
      </div>
    </div>
  );
}
