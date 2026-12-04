// Sign-in tokens that need no table of sessions: the token names the account,
// when it ends and what it is for, and carries a signature only this Worker
// can make. The account's token version is part of what is signed, so raising
// it ("Sign out everywhere") ends every token at once.

import { hex, hmac, same } from "./crypto";

/** `web` lives in the browser's cookie. `app` lives in the mail app's keyring and only reaches the model. */
export type Kind = "web" | "app";

/** 90 days. */
export const TOKEN_SECONDS = 90 * 24 * 60 * 60;

const signature = async (secret: string, kind: Kind, id: string, expires: number, version: number) => hex(await hmac(secret, `token:v1:${kind}:${id}:${expires}:${version}`));

export async function makeToken(secret: string, kind: Kind, id: string, version: number, now: number): Promise<string> {
  const expires = now + TOKEN_SECONDS;
  return `v1.${kind}.${id}.${expires}.${await signature(secret, kind, id, expires, version)}`;
}

/** The parts of a token that looks right and has not run out. The signature is checked by `tokenHolds`, once the account's version is known. */
export function readToken(token: string, now: number): { kind: Kind; id: string; expires: number; signature: string } | null {
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return null;
  const [, kind, id, expiry, sig] = parts;
  if (kind !== "web" && kind !== "app") return null;
  const expires = Number(expiry);
  if (!Number.isSafeInteger(expires) || expires <= now) return null;
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  return { kind, id, expires, signature: sig };
}

export async function tokenHolds(secret: string, token: { kind: Kind; id: string; expires: number; signature: string }, version: number): Promise<boolean> {
  return same(await signature(secret, token.kind, token.id, token.expires, version), token.signature);
}
