import { IconX } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../../components/ui";
import { longTime } from "../../lib/dates";
import { useStore } from "../../store";
import { useBack } from "../../lib/back";
import { DEVICE, isAndroid } from "../../lib/device";

const KINDS: Record<string, string> = { summary: "a summary", reply: "a reply draft", draft: "a new mail", rewrite: "a rewrite", ask: "an answer", search: "a search plan" };

/**
 * The text with its placeholders, such as [EMAIL_1], set off, so it is plain what was hidden.
 * With `hidden`, pointing at one shows what it stands for; that never leaves this computer.
 */
function Masked({ text, hidden = [] }: { text: string; hidden?: { placeholder: string; value: string }[] }) {
  return (
    <>
      {text.split(/(\[[A-Z]+_\d+\])/g).map((part, i) => {
        if (i % 2 === 0) return part;
        const stands = hidden.find((h) => h.placeholder === part)?.value;
        return (
          <mark key={i} className="px-0.5" title={stands ? `Stands for: ${stands}` : undefined}>
            {part}
          </mark>
        );
      })}
    </>
  );
}

/**
 * The exact text of a request to a model. Before sending, the text can be changed and it asks
 * "Cancel" or "Send this text"; for a past request (from "See what was sent") it only shows it.
 */
export function SendPreview() {
  const preview = useStore((s) => s.sendPreview);
  const sent = useStore((s) => s.sentShown);
  const closeSent = useStore((s) => s.closeSent);
  const setSetting = useStore((s) => s.setSetting);
  /** Ticked: sending this text also switches the check off for next time. Settings, AI switches it on again. */
  const [stop, setStop] = useState(false);
  useEffect(() => setStop(false), [preview]);
  // The text is edited in place and read when it is sent, so typing redraws nothing.
  const edited = useRef<HTMLPreElement>(null);
  const close = () => (preview ? preview.answer(null) : closeSent());
  useEffect(() => {
    if (!preview && !sent) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useBack(!!(preview || sent), close);
  if (!preview && !sent) return null;
  const host = preview ? preview.host : sent!.request.host;
  const box = "selectable rounded-[10px] border border-edge bg-canvas px-4 py-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-ink";
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/30 p-6" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-labelledby="send-preview-title" className="flex max-h-full w-[640px] max-w-full flex-col overflow-hidden rounded-[14px] border border-edge bg-card shadow-xl">
        <div className="flex flex-none items-start gap-3 px-6 pt-5">
          <div className="min-w-0 flex-1">
            <h2 id="send-preview-title" className="text-base font-semibold text-ink">
              {preview ? `This text will be sent to ${host}` : `This text was sent to ${host}`}
            </h2>
            <p className="mt-0.5 text-[13px] text-ink2">
              {preview ? "You can change the text or delete parts of it." : `For ${KINDS[sent!.request.kind] ?? "a request"}, ${longTime(new Date(sent!.request.at * 1000), new Date()).replace(/^(Today|Yesterday)/, (word) => word.toLowerCase())}.`}
            </p>
          </div>
          {!preview && (
            <IconButton label="Close" onClick={close}>
              <IconX size={20} />
            </IconButton>
          )}
        </div>
        {preview ? (
          <div className="mx-6 mt-4 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
            <pre
              ref={edited}
              // Plain text only: nothing pasted in can bring markup along.
              contentEditable="plaintext-only"
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="The text to send"
              className={`${box} flex-none outline-none focus:border-line`}
              onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
            >
              <Masked text={preview.text} hidden={preview.hidden} />
            </pre>
          </div>
        ) : (
          <pre className={`${box} mx-6 mt-4 min-h-0 flex-1 overflow-y-auto`}>
            <Masked text={sent!.text} />
          </pre>
        )}
        {preview && (
          <label className="mx-6 mt-3 flex flex-none cursor-pointer items-center gap-2 text-[13px] text-ink2">
            <input type="checkbox" className="size-4 accent-brand" checked={stop} onChange={(e) => setStop(e.target.checked)} />
            From now on, send without showing me the text first
          </label>
        )}
        <div className="flex flex-none items-center gap-2 px-6 py-4">
          <span className="min-w-0 flex-1 text-[13px] text-ink2">Highlighted words stand in for details that stay on this {DEVICE}.{preview ? isAndroid ? "" : " Point at one to see what it stands for." : " The app's fixed instruction to the model, which holds none of your mail, is not shown."}</span>
          {preview && (
            <>
              <Button onClick={() => preview.answer(null)}>Cancel</Button>
              <Button
                variant="primary"
                autoFocus
                onClick={() => {
                  if (stop) void setSetting("ai_preview", "off");
                  preview.answer(edited.current?.innerText ?? preview.text);
                }}
              >
                Send this text
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
