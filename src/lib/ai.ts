import type { NeverSend } from "../types";

/** True when a model is set up: a sign-in to OpenWren AI, or the user's own server and model. */
export function aiModelReady(settings: Record<string, string>): boolean {
  if (settings.ai_provider === "openwren") return !!settings.ai_account?.trim();
  return !!settings.ai_server?.trim() && !!settings.ai_model?.trim();
}

/** Whole days of a free trial that are left, counting a started day; 0 when it is over or there is none. */
export function trialDaysLeft(trialEnds: string | null | undefined, now: Date): number {
  const end = trialEnds ? Date.parse(trialEnds) : NaN;
  return Number.isNaN(end) ? 0 : Math.max(0, Math.ceil((end - now.getTime()) / 86_400_000));
}

/** How much of a limit is used, as a whole percentage from 0 to 100. Any use at all shows as at least 1. */
export function usagePercent(used: number, limit: number): number {
  if (!(limit > 0) || !(used > 0)) return 0;
  return Math.min(100, Math.max(1, Math.round((used / limit) * 100)));
}

/** True when the AI features are switched on, a model is set up and this feature is not switched off. */
export function aiOn(settings: Record<string, string>, feature: "summaries" | "write" | "ask"): boolean {
  return settings.ai_consent === "yes" && aiModelReady(settings) && settings[`ai_${feature}`] !== "off";
}

/** The never-send list as stored in the "ai_never_send" setting. Anything unreadable counts as empty. */
export function neverSendList(json: string | undefined): NeverSend[] {
  try {
    const list: unknown = JSON.parse(json ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.filter((n): n is NeverSend => {
      const text = (n?.kind === "sender" || n?.kind === "domain") && typeof n.value === "string";
      const id = (n?.kind === "folder" || n?.kind === "account") && typeof n.value === "number";
      return text || id;
    });
  } catch {
    return [];
  }
}

/** What was typed into "never send", as an entry: a full address, or a domain with or without "@". */
export function neverSendEntry(typed: string): NeverSend | null {
  const text = typed.trim().toLowerCase();
  if (!text || /\s/.test(text)) return null;
  if (text.includes("@") && !text.startsWith("@")) return /^[^@]+@[^@]+\.[^@]+$/.test(text) ? { kind: "sender", value: text } : null;
  const domain = text.replace(/^@/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? { kind: "domain", value: domain } : null;
}

/** The line that starts a forwarded message in the editor. What follows it is the original, not the user's text. */
export const FORWARD_MARK = "---------- Forwarded message ----------";

/**
 * The quoted or forwarded message at the end of a mail's text, with the line that introduces it:
 * what a draft written by a model must leave in place, and what the signature goes above.
 * Empty when the text quotes nothing.
 */
export function quotedTail(html: string): string {
  const forward = html.indexOf(`<p>${FORWARD_MARK}`);
  const quote = html.indexOf("<blockquote");
  if (quote < 0 || (forward >= 0 && forward < quote)) return forward >= 0 ? html.slice(forward) : "";
  const before = html.slice(0, quote);
  const intro = before.lastIndexOf("<p>");
  return html.slice(intro >= 0 && /wrote:<\/p>$/.test(before) ? intro : quote);
}

/** A model's plain-text answer as the HTML the editor holds: one paragraph per block, with line breaks kept. */
export function answerHtml(text: string): string {
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((block) => `<p>${escape(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** How long a model took, for reading at a glance: "850 ms" under a second, "2.4 s" above. */
export function tookText(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}
