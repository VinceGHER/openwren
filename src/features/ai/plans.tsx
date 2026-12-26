import { IconCheck } from "@tabler/icons-react";
import type { AiPeriod, AiPlan } from "../../types";

/** What each plan costs in US dollars, before tax, by the month and by the year. The service's products at Polar carry the same prices. */
const PRICES: Record<AiPlan, Record<AiPeriod, number>> = { ai: { month: 9, year: 99 }, plus: { month: 20, year: 199 } };
export const PLAN_NAMES: Record<AiPlan, string> = { ai: "OpenWren AI", plus: "OpenWren AI Plus" };

/** What is charged each time, such as "$99". */
export const planAmount = (plan: AiPlan, period: AiPeriod) => `$${PRICES[plan][period]}`;
/** A plan's price as it is charged, such as "$99 a year". */
export const planPrice = (plan: AiPlan, period: AiPeriod) => `${planAmount(plan, period)} a ${period}`;
/** A yearly price spread over its months, such as "$8.25 a month". */
const monthOfYear = (plan: AiPlan) => `$${(PRICES[plan].year / 12).toFixed(2)} a month`;

/** Monthly or yearly: one control with the chosen half raised. */
export function PeriodSwitch({ period, onChange }: { period: AiPeriod; onChange: (period: AiPeriod) => void }) {
  return (
    <div role="radiogroup" aria-label="Billing period" className="flex flex-none gap-1 self-start rounded-[11px] bg-soft p-1">
      {(
        [
          ["month", "Monthly"],
          ["year", "Yearly"],
        ] as const
      ).map(([value, name]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={period === value}
          onClick={() => onChange(value)}
          className={`h-[30px] rounded-lg px-3.5 text-[14px] ${period === value ? "bg-card font-semibold text-ink" : "text-ink2 hover:text-ink"}`}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

const FEATURES = ["Summaries of long conversations", "Replies and new mail from a short note", "Rewrites of the text you select", "Remembers how you like to write", "Runs in Europe or the United States"];

function Tick({ children }: { children: string }) {
  return (
    <span className="flex gap-1.5 text-[13px] text-ink">
      <IconCheck size={14} stroke={2.4} className="mt-[3px] flex-none text-brand" />
      <span>{children}</span>
    </span>
  );
}

/**
 * The two plans as cards, one of them chosen. `detail` lists what each holds, for Settings, and
 * shows a yearly price by the month with the yearly amount under it; without it each card has
 * one line and the price as it is charged, for the welcome screen. `className` sets the columns:
 * two side by side unless said otherwise.
 */
export function PlanCards({ plan, period, onChange, detail, className = "grid-cols-2 phone:grid-cols-1" }: { plan: AiPlan; period: AiPeriod; onChange: (plan: AiPlan) => void; detail?: boolean; className?: string }) {
  return (
    <div role="radiogroup" aria-label="Plan" className={`grid gap-2.5 ${className}`}>
      {(["ai", "plus"] as const).map((option) => {
        const on = plan === option;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(option)}
            className={`flex flex-col gap-1 rounded-xl border px-3.5 py-3 text-left text-ink ${on ? "border-line bg-card" : "border-edge hover:bg-card/60"}`}
          >
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className={`size-4 flex-none rounded-full ${on ? "border-[5px] border-brand" : "border border-ink2"}`} />
              <span className="flex-1 font-semibold">{PLAN_NAMES[option]}</span>
              <span className="font-semibold">{detail && period === "year" ? monthOfYear(option) : planPrice(option, period)}</span>
            </span>
            {detail && period === "year" && <span className="text-right text-xs text-ink2">Billed once a year: {planAmount(option, "year")}</span>}
            {detail && option === "ai" && (
              <span className="mt-1 flex flex-col gap-1">
                {FEATURES.map((feature) => (
                  <Tick key={feature}>{feature}</Tick>
                ))}
              </span>
            )}
            {detail && option === "plus" && (
              <span className="mt-1 flex flex-col gap-1">
                <Tick>Everything in OpenWren AI</Tick>
                <Tick>Five times the weekly usage</Tick>
              </span>
            )}
            {!detail && (
              <span className="text-[13px] text-ink2">{option === "ai" ? "All three, on every mail account you have here." : "Everything in OpenWren AI, with five times the weekly usage."}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
