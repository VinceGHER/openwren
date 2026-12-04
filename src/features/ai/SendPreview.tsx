import { IconX } from "@tabler/icons-react";
import { useEffect } from "react";
import { Button, IconButton } from "../../components/ui";
import { longTime } from "../../lib/dates";
import { useStore } from "../../store";

const KINDS: Record<string, string> = { summary: "a summary", reply: "a reply draft", draft: "a new mail", rewrite: "a rewrite", ask: "an answer", search: "a search plan" };

/** The text with its placeholders, such as [EMAIL_1], set off, so it is plain what was hidden. */
function Masked({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\[[A-Z]+_\d+\])/g).map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="px-0.5">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

/**
 * The exact text of a request to a model. Before sending it asks "Cancel" or "Send this text";
 * for a past request (from "See what was sent") it only shows it.
 */
export function SendPreview() {
  const preview = useStore((s) => s.sendPreview);
  const sent = useStore((s) => s.sentShown);
  const closeSent = useStore((s) => s.closeSent);
  const close = () => (preview ? preview.answer(false) : closeSent());
  useEffect(() => {
    if (!preview && !sent) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!preview && !sent) return null;
  const host = preview ? preview.host : sent!.request.host;
  const text = preview ? preview.text : sent!.text;
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/30 p-6" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-labelledby="send-preview-title" className="flex max-h-full w-[640px] max-w-full flex-col overflow-hidden rounded-[14px] border border-edge bg-card shadow-xl">
        <div className="flex flex-none items-start gap-3 px-6 pt-5">
          <div className="min-w-0 flex-1">
            <h2 id="send-preview-title" className="text-base font-semibold text-ink">
              {preview ? `This text will be sent to ${host}` : `This text was sent to ${host}`}
            </h2>
            <p className="mt-0.5 text-[13px] text-ink2">
              {preview ? "Nothing has been sent yet." : `For ${KINDS[sent!.request.kind] ?? "a request"}, ${longTime(new Date(sent!.request.at * 1000), new Date()).replace(/^(Today|Yesterday)/, (word) => word.toLowerCase())}.`}
            </p>
          </div>
          {!preview && (
            <IconButton label="Close" onClick={close}>
              <IconX size={20} />
            </IconButton>
          )}
        </div>
        <pre className="selectable mx-6 mt-4 min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-edge bg-canvas px-4 py-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-ink">
          <Masked text={text} />
        </pre>
        <div className="flex flex-none items-center gap-2 px-6 py-4">
          <span className="min-w-0 flex-1 text-[13px] text-ink2">Highlighted words stand in for details that stay on this computer.</span>
          {preview && (
            <>
              <Button onClick={() => preview.answer(false)}>Cancel</Button>
              <Button variant="primary" autoFocus onClick={() => preview.answer(true)}>
                Send this text
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
