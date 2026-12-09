// Sign-in codes: six digits mailed to an address. Only an HMAC of a code is
// stored, so reading the database does not reveal a code that is still waiting.

import { hex, hmac, same } from "./crypto";

/** How long a code can be used, in seconds. */
export const CODE_SECONDS = 600;
/** A new code for the same address is sent only this long after the last one. */
export const RESEND_SECONDS = 60;
/** Code mails one address gets in a day (UTC). */
export const DAILY_CODES = 5;
/** Wrong guesses a code survives. */
export const MAX_TRIES = 5;

/** An address as it is stored and compared, or null when it cannot be one. */
export function cleanEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) return null;
  return email;
}

/** Six digits, each code as likely as any other. */
export function newCode(): string {
  const random = new Uint32Array(1);
  // Throw away the top of the range, where the remainder would favour low codes.
  do crypto.getRandomValues(random);
  while (random[0] >= 4_294_000_000);
  return String(random[0] % 1_000_000).padStart(6, "0");
}

/** What is stored for a code. The address is part of it, so a code is good for one address only. */
export async function codeHash(secret: string, email: string, code: string): Promise<string> {
  return hex(await hmac(secret, `code:${email}:${code}`));
}

export interface Waiting {
  hash: string;
  expires: number;
  tries: number;
}

/** What to do with a guess: accept it, count it as wrong, or drop the code because it ran out. */
export async function judge(secret: string, email: string, guess: unknown, waiting: Waiting | undefined, now: number): Promise<"right" | "wrong" | "dead" | "none"> {
  if (!waiting) return "none";
  if (waiting.expires <= now) return "dead";
  const right = typeof guess === "string" && /^\d{6}$/.test(guess.trim()) && same(await codeHash(secret, email, guess.trim()), waiting.hash);
  if (right) return "right";
  return waiting.tries + 1 >= MAX_TRIES ? "dead" : "wrong";
}
