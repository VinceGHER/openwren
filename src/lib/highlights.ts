import ai from "../assets/whats-new-ai.webp";
import { SELLS_PLANS } from "./device";
import type { Highlight } from "./whatsNew";

/** The changes announced with a film after an update, newest first. Most versions have none. */
export const HIGHLIGHTS: Highlight[] = [
  {
    version: "0.2.0",
    title: "OpenWren can now write with you",
    text: `Get a reply from a few words, rewrite the text you select, and sum up a long conversation. It is optional${SELLS_PLANS ? ": 3 days free, then from $9 a month" : ""}. Mail is sent only when you ask, with personal details masked.`,
    film: ai,
    filmSays: "A short note, “looks good, no changes”, becomes a full reply. One sentence of it is selected and made shorter. Then the conversation is summed up in one line.",
    action: "ai-welcome",
    button: SELLS_PLANS ? "Try it free" : "Set it up",
  },
];
