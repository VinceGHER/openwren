import { describe, expect, it } from "vitest";
import type { SavedSignature } from "../types";
import { signatureShows } from "./signature";

const signature = (html: string, image = "", layout: SavedSignature["layout"] = "text"): SavedSignature => ({ id: 1, name: "Work", html, layout, image, rawHtml: false });

describe("signatureShows", () => {
  it("is false for a signature with nothing in it", () => {
    expect(signatureShows(signature(""))).toBe(false);
    expect(signatureShows(signature("<p></p>"))).toBe(false);
    expect(signatureShows(signature("<p>&nbsp; <br></p>"))).toBe(false);
    expect(signatureShows(signature('<p class="x" title="words in a tag"> </p>'))).toBe(false);
  });
  it("is true for text or a picture", () => {
    expect(signatureShows(signature("<p>Katy</p>"))).toBe(true);
    expect(signatureShows(signature("", "data:image/png;base64,AAAA", "left"))).toBe(true);
  });
});
