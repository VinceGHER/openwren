// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backend } from "../backend";
import { useStore } from "../store";
import type { Draft } from "../types";
import { useDraftSaving, useFileDrop } from "./composeParts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
const onFiles = vi.fn();
const onError = vi.fn();
const inner = vi.fn();
const onLate = vi.fn(async () => {});

function Target() {
  const { over, target } = useFileDrop(onFiles, onError, onLate);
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

/** Copies that finish when the test says so. */
function slowCopies() {
  const finish: ((path: string) => void)[] = [];
  vi.spyOn(backend, "keepDroppedFile").mockImplementation(() => new Promise((done) => finish.push(done)));
  return finish;
}

it("takes files dropped while others are still being attached", async () => {
  const finish = slowCopies();
  drag("drop", [new File(["1"], "one.txt")]);
  drag("drop", [new File(["2"], "two.txt")]);
  await vi.waitFor(() => expect(finish).toHaveLength(1));
  finish[0]("/kept/one.txt");
  await vi.waitFor(() => expect(finish).toHaveLength(2));
  finish[1]("/kept/two.txt");
  await vi.waitFor(() => expect(onFiles.mock.calls).toEqual([[["/kept/one.txt"]], [["/kept/two.txt"]]]));
});

describe("an editor closed while a file is being attached", () => {
  const draft = { id: 7, subject: "Plan", attachments: ["/a.txt"] } as unknown as Draft;
  const saveDraft = vi.fn(async (d: Draft) => d.id ?? 8);
  const other = vi.fn();
  function Editor({ start, add }: { start: Draft; add: (paths: string[]) => void }) {
    const { addLate } = useDraftSaving(start.id, () => start, add);
    return (
      <div {...useFileDrop(add, onError, addLate).target}>
        <p>text</p>
      </div>
    );
  }
  async function closeWhileCopying(start: Draft, next: React.ReactNode) {
    const finish = slowCopies();
    act(() => root.render(<Editor key="first" start={start} add={onFiles} />));
    drag("drop", [new File(["x"], "late.txt")]);
    await vi.waitFor(() => expect(finish).toHaveLength(1));
    act(() => root.render(next));
    finish[0]("/kept/late.txt");
  }
  beforeEach(() => useStore.setState({ saveDraft, drafts: [{ ...draft, subject: "Changed since", updatedAt: 1 }] as never }));

  it("adds it to the saved draft as it is now", async () => {
    await closeWhileCopying(draft, null);
    await vi.waitFor(() => expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ id: 7, subject: "Changed since", attachments: ["/a.txt", "/kept/late.txt"] })));
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("saves a message that was not a draft yet", async () => {
    await closeWhileCopying({ ...draft, id: undefined }, null);
    await vi.waitFor(() => expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ id: undefined, subject: "Plan", attachments: ["/a.txt", "/kept/late.txt"] })));
  });

  it("hands it to the editor that has the draft open now", async () => {
    await closeWhileCopying(draft, <Editor key="second" start={draft} add={other} />);
    await vi.waitFor(() => expect(other).toHaveBeenCalledWith(["/kept/late.txt"]));
    expect(saveDraft).not.toHaveBeenCalled();
  });
});
