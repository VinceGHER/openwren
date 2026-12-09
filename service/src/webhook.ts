// Checks that a webhook came from Polar. Polar signs the Standard Webhooks
// way: HMAC-SHA256 over "<id>.<timestamp>.<body>", base64, sent as "v1,<signature>".
// The key is the part of the secret after "whsec_", decoded from base64.

import { base64, hmac, same } from "./crypto";

/** A delivery older or newer than this many seconds is refused, so a captured one cannot be sent again later. */
export const TOLERANCE_SECONDS = 300;

/** The bytes a secret such as "whsec_c2VjcmV0" stands for, or null when it is not one. */
export function signingKey(secret: string): Uint8Array | null {
  if (!secret.startsWith("whsec_")) return null;
  try {
    return Uint8Array.from(atob(secret.slice("whsec_".length)), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function fromPolar(secret: string, headers: Headers, body: string, now: number): Promise<boolean> {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!secret || !id || !timestamp || !signatures) return false;
  const sent = Number(timestamp);
  if (!Number.isSafeInteger(sent) || Math.abs(now - sent) > TOLERANCE_SECONDS) return false;
  const key = signingKey(secret);
  if (!key) return false;
  const expected = base64(await hmac(key, `${id}.${timestamp}.${body}`));
  // The header may hold several signatures while a secret is being replaced.
  return signatures.split(" ").some((entry) => {
    const [version, signature] = entry.split(",");
    return version === "v1" && signature !== undefined && same(signature, expected);
  });
}
