// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend } from "../backend";
import { useFileDrop } from "./composeParts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
const onFiles = vi.fn();
const onError = vi.fn();
const inner = vi.fn();

function Target() {
  const { over, target } = useFileDrop(onFiles, onError);
  return (
    <div {...target} data-over={over}>
      <p onDrop={inner}>text</p>
    </div>
  );
}
const box = () => host.firstElementChild as HTMLElement;
function drag(type: string, files: File[], types = ["Files"]) {
  const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { types, files, dropEffect: "" } });
  act(() => void box().firstElementChild!.dispatchEvent(e));
  return e;
}

beforeEach(() => {
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<Target />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("keeps a dropped file and hands on its path, before the text editor sees it", async () => {
  const keep = vi.spyOn(backend, "keepDroppedFile").mockResolvedValue("/kept/note.txt");
  drag("dragenter", []);
  expect(box().dataset.over).toBe("true");
  expect(drag("dragover", []).defaultPrevented).toBe(true);
  drag("drop", [new File(["hello"], "note.txt")]);
  expect(box().dataset.over).toBe("false");
  await vi.waitFor(() => expect(onFiles).toHaveBeenCalledWith(["/kept/note.txt"]));
  expect(keep).toHaveBeenCalledWith("note.txt", btoa("hello"));
  expect(inner).not.toHaveBeenCalled();
});

it("refuses a file that is too large and still takes the others", async () => {
  vi.spyOn(backend, "keepDroppedFile").mockResolvedValue("/kept/small.txt");
  const large = new File(["x"], "film.mov");
  Object.defineProperty(large, "size", { value: 51 * 1024 * 1024 });
  drag("drop", [large, new File(["y"], "small.txt")]);
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringContaining("film.mov is larger than 50 MB")));
  expect(onFiles).toHaveBeenCalledWith(["/kept/small.txt"]);
});

it("leaves dragged text and messages alone", () => {
  drag("dragenter", [], ["text/plain"]);
  expect(box().dataset.over).toBe("false");
  expect(drag("dragover", [], ["text/plain"]).defaultPrevented).toBe(false);
  drag("drop", [], ["text/plain"]);
  expect(inner).toHaveBeenCalled();
});
