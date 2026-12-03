import { useStore } from "../../store";

/** Beside every result a model produced: opens the exact text that was sent for it. */
export function SentChip({ requestId, className = "" }: { requestId: number; className?: string }) {
  const showSent = useStore((s) => s.showSent);
  return (
    <button type="button" onClick={() => void showSent(requestId)} className={`h-6 flex-none rounded-full border border-edge bg-card px-2.5 text-xs whitespace-nowrap text-ink hover:bg-hover ${className}`}>
      See what was sent
    </button>
  );
}
