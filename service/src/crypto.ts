// Small helpers over Web Crypto, which Workers and Node both have.

const encoder = new TextEncoder();

export const bytes = (text: string) => encoder.encode(text);

export const hex = (data: ArrayBuffer | Uint8Array) => [...new Uint8Array(data)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export const base64 = (data: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(data)));

export async function sha256(data: string | Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? bytes(data) : data));
}

export async function hmac(key: string | Uint8Array | ArrayBuffer, message: string): Promise<ArrayBuffer> {
  const raw = typeof key === "string" ? bytes(key) : key;
  const imported = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", imported, bytes(message));
}

/** Compares two strings without stopping at the first difference, so timing says nothing about where they differ. */
export function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
