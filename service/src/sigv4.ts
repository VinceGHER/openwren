// AWS Signature Version 4, for the two AWS services this Worker calls
// (Bedrock for the model, SES for the code mails). Written against Web Crypto,
// with no AWS library.

import { hex, hmac, sha256 } from "./crypto";

export interface Keys {
  accessKeyId: string;
  secretAccessKey: string;
}

/** Percent-encoding as AWS wants it: everything but letters, digits and - _ . ~ */
const encode = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The headers that sign a request. `url` must already be the address that is
 * fetched, with any special characters in its path percent-encoded once; the
 * signature is made over the path encoded a second time, as AWS requires of
 * every service but S3.
 */
export async function signedHeaders(keys: Keys, region: string, service: string, method: string, url: string, headers: Record<string, string>, body: string, now: Date): Promise<Record<string, string>> {
  const { host, pathname, searchParams } = new URL(url);
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ""); // 20260101T120000Z
  const date = stamp.slice(0, 8);
  const all: Record<string, string> = { ...headers, host, "x-amz-date": stamp };
  const names = Object.keys(all)
    .map((name) => name.toLowerCase())
    .sort();
  const lower = Object.fromEntries(Object.entries(all).map(([name, value]) => [name.toLowerCase(), value.trim().replace(/\s+/g, " ")]));
  const path = pathname.split("/").map(encode).join("/");
  const query = [...searchParams.entries()]
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .sort()
    .join("&");
  const request = [method, path, query, ...names.map((name) => `${name}:${lower[name]}`), "", names.join(";"), await sha256(body)].join("\n");
  const scope = `${date}/${region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, await sha256(request)].join("\n");
  let key = await hmac(`AWS4${keys.secretAccessKey}`, date);
  for (const part of [region, service, "aws4_request"]) key = await hmac(key, part);
  const signature = hex(await hmac(key, toSign));
  return {
    ...headers,
    "x-amz-date": stamp,
    Authorization: `AWS4-HMAC-SHA256 Credential=${keys.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
  };
}
