import { IconLock, IconWand } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { backend, errorText } from "../../backend";
import { Button } from "../../components/ui";
import { useStore } from "../../store";
import type { AiAnswer } from "../../types";
import { SentChip } from "./SentChip";

/**
 * Under the subject: one or two sentences about the conversation, made when the user asks.
 * A summary made earlier is kept by the engine and shown again without a new request.
 */
export function SummaryBar({ messageId, warned }: { messageId: number; warned: boolean }) {
  const runAi = useStore((s) => s.runAi);
  const showToast = useStore((s) => s.showToast);
  const setDialog = useStore((s) => s.setDialog);
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let current = true;
    void backend
      .aiSummary(messageId)
      .then((kept) => current && setAnswer(kept))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [messageId]);

  async function summarise() {
    setBusy(true);
    try {
      const result = await runAi({ kind: "summary", messageId, warned });
      if (result) {
        setAnswer(result);
        setHidden(false);
      }
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!answer || hidden) {
    // A hidden summary is only shown again: asking for a new one is a new request.
    return (
      <div className="mb-3 flex-none">
        <Button className="h-7 text-[13px]" disabled={busy} onClick={() => (answer ? setHidden(false) : void summarise())}>
          <IconWand size={15} className="text-brand" />
          {busy ? "Summarising…" : answer ? "Show summary" : "Summarise"}
        </Button>
      </div>
    );
  }
  if (answer.held) {
    return (
      <div className="mb-4 flex flex-none items-start gap-2.5 rounded-[10px] bg-canvas px-3.5 py-2.5" role="status">
        <IconLock size={17} className="mt-0.5 flex-none text-ink2" />
        <div className="min-w-0 flex-1">
          <div className="font-medium text-ink">Not summarised</div>
          <div className="text-[13px] text-ink2">{answer.held}</div>
        </div>
        <Button className="h-7 flex-none text-[13px]" onClick={() => setDialog("settings", "ai")}>
          See the rules
        </Button>
      </div>
    );
  }
  return (
    <div className="mb-4 flex-none rounded-[10px] bg-canvas px-3.5 pt-2.5 pb-2.5" aria-label="Summary">
      <div className="mb-1 flex items-center gap-2 text-[13px]">
        <IconWand size={15} className="flex-none text-brand" />
        <span className="font-medium text-ink">Summary</span>
        <SentChip requestId={answer.requestId} className="ml-auto" />
        <button type="button" className="rounded-md px-1.5 py-0.5 text-ink2 hover:bg-hover" onClick={() => setHidden(true)}>
          Hide
        </button>
      </div>
      {/* A model's words are shown as text, never as markup. */}
      <p className="selectable whitespace-pre-wrap text-ink">{answer.text}</p>
    </div>
  );
}
