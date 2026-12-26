import { IconLock, IconShieldLock, IconWand } from "@tabler/icons-react";
import { useState } from "react";
import { shortTime } from "../../lib/dates";
import { useStore } from "../../store";
import { DEVICE } from "../../lib/device";
import { SentChip } from "./SentChip";

/**
 * The answer to a question asked in the search box, with the messages it came from.
 * A number in the answer, such as [1], opens that message; the list beside shows the same messages.
 */
export function AnswerPane({ className }: { className: string }) {
  const answer = useStore((s) => s.answer);
  const ask = useStore((s) => s.ask);
  const selectMessage = useStore((s) => s.selectMessage);
  const [next, setNext] = useState("");
  if (!answer) return null;
  const { question, busy, result } = answer;
  const sources = result?.sources ?? [];
  const now = new Date();
  const mark = "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-md bg-soft px-1 text-xs text-on-soft";

  return (
    <section className={`${className} flex flex-col px-7 pt-6 pb-5`} aria-label="Answer">
      <div className="mb-1.5 flex flex-none items-center gap-2 text-[13px] text-ink2">
        <IconWand size={15} className="text-brand" /> Answer from your mail
      </div>
      <h1 className="selectable mb-4 flex-none text-[23px] leading-snug text-ink">{question}</h1>

      {busy && <p className="text-ink2">Looking through your mail…</p>}
      {result?.held && (
        <div className="flex max-w-[680px] flex-none items-start gap-2.5 rounded-[10px] bg-canvas px-3.5 py-2.5" role="status">
          <IconLock size={17} className="mt-0.5 flex-none text-ink2" />
          <div>
            <div className="font-medium text-ink">Not answered</div>
            <div className="text-[13px] text-ink2">{result.held}</div>
          </div>
        </div>
      )}
      {result && !result.held && (
        <div className="max-w-[680px]">
          {/* A model's words are shown as text; only its source numbers become buttons. */}
          <p className="selectable leading-relaxed whitespace-pre-wrap text-ink">
            {result.text.split(/(\[\d+\])/g).map((part, i) => {
              const source = i % 2 === 1 ? sources[Number(part.slice(1, -1)) - 1] : undefined;
              if (!source) return part;
              return (
                <button key={i} type="button" title={source.subject} aria-label={`Source ${part.slice(1, -1)}: ${source.subject}`} className={`${mark} mx-0.5 align-baseline hover:bg-sel`} onClick={() => void selectMessage(source.id)}>
                  {part.slice(1, -1)}
                </button>
              );
            })}
          </p>

          <h2 className="mt-6 mb-2 text-[13px] text-ink2">Sources</h2>
          <div className="flex flex-col gap-1.5">
            {sources.map((source, i) => (
              <button key={source.id} type="button" className="flex items-center gap-2.5 rounded-[10px] border border-edge px-3 py-2 text-left hover:bg-hover" onClick={() => void selectMessage(source.id)}>
                <span className={`${mark} flex-none`}>{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-ink">{source.subject || "(no subject)"}</span>
                <span className="flex-none text-[13px] text-ink3">
                  {source.fromName || source.fromAddress} · {shortTime(new Date(source.date * 1000), now)}
                </span>
              </button>
            ))}
          </div>

          <div className="mt-4 flex items-center gap-2.5 rounded-[10px] bg-canvas px-3 py-2 text-[13px] text-ink2">
            <IconShieldLock size={16} className="flex-none" />
            <span className="min-w-0 flex-1">
              Your question went to the model first, without any mail, to work out what to search for. The search ran on this {DEVICE}, and the text of {sources.length === 1 ? "this message" : `these ${sources.length} messages`} went to the model, with personal details masked.
            </span>
            <SentChip requestId={result.requestId} />
          </div>
        </div>
      )}

      <div className="mt-auto flex-none pt-6">
        <div className="flex items-center gap-2 rounded-[14px] border border-edge py-1.5 pr-1.5 pl-4 focus-within:border-line">
          <input
            value={next}
            placeholder="Ask another question"
            aria-label="Ask another question"
            className="selectable min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink3"
            onChange={(e) => setNext(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation(); // typing keys are not message shortcuts
              if (e.key === "Enter" && next.trim()) void ask(next).then(() => setNext(""));
            }}
          />
          <button type="button" className="rounded-lg bg-ink px-4 py-1.5 text-card hover:opacity-90" onClick={() => next.trim() && void ask(next).then(() => setNext(""))}>
            Ask
          </button>
        </div>
      </div>
    </section>
  );
}
