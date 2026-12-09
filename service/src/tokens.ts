// Sign-in tokens that need no table of sessions: the token names the account,
// when it ends and what it is for, and carries a signature only this Worker
// can make. The account's token version is part of what is signed, so raising
// it ("Sign out everywhere") ends every token at once.

import { hex, hmac, same } from "./crypto";

// A token lives in the mail app, in the system keyring. Its second part is always "app".

/** 90 days. */
export const TOKEN_SECONDS = 90 * 24 * 60 * 60;

const signature = async (secret: string, id: string, expires: number, version: number) => hex(await hmac(secret, `token:v1:app:${id}:${expires}:${version}`));

export async function makeToken(secret: string, id: string, version: number, now: number): Promise<string> {
  const expires = now + TOKEN_SECONDS;
  return `v1.app.${id}.${expires}.${await signature(secret, id, expires, version)}`;
}

/** The parts of a token that looks right and has not run out. The signature is checked by `tokenHolds`, once the account's version is known. */
export function readToken(token: string, now: number): { id: string; expires: number; signature: string } | null {
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return null;
  const [, kind, id, expiry, sig] = parts;
  if (kind !== "app") return null;
  const expires = Number(expiry);
  if (!Number.isSafeInteger(expires) || expires <= now) return null;
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  return { id, expires, signature: sig };
}

export async function tokenHolds(secret: string, token: { id: string; expires: number; signature: string }, version: number): Promise<boolean> {
  return same(await signature(secret, token.id, token.expires, version), token.signature);
}
