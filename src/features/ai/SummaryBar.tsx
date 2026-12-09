import { IconLock, IconWand } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { backend, errorText } from "../../backend";
import { Button } from "../../components/ui";
import { useStore } from "../../store";
import type { AiAnswer } from "../../types";
import { SentChip } from "./SentChip";
import { useHeld } from "./useHeld";

/**
 * Under the subject: one or two sentences about the conversation, made when the user asks.
 * A summary made earlier is kept by the engine and shown again without a new request.
 */
export function SummaryBar({ messageId, warned }: { messageId: number; warned: boolean }) {
  const runAi = useStore((s) => s.runAi);
  const allowAi = useStore((s) => s.allowAi);
  const allowed = useStore((s) => s.aiAllowed.includes(messageId));
  const showToast = useStore((s) => s.showToast);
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
      const result = await runAi({ kind: "summary", messageId, warned, allowed });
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

  // A message the rules hold back says so at once, in one small line, instead of offering a button that cannot work.
  const check = useHeld(messageId, warned, !answer, allowed);
  const held = check ?? answer?.held;
  // Until the check has answered, show nothing, so the button does not flash before the notice.
  if (check === undefined && !answer) return null;
  if (held) {
    return (
      <div className="mb-3 flex flex-none items-center gap-1.5 text-xs text-ink2" role="status">
        <IconLock size={13} className="flex-none" />
        {held}
        {/* A warning (the app's, or a failed sender check) can be wrong, so the user may overrule it for this one message. The other reasons stand. */}
        {!allowed && held.includes("carries a warning") && (
          <button type="button" className="rounded-md border border-edge px-1.5 py-px text-ink hover:bg-hover" onClick={() => allowAi(messageId)}>
            Use AI anyway
          </button>
        )}
      </div>
    );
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
