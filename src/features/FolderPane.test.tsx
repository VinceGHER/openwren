// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useStore } from "../store";
import type { Account, Folder } from "../types";
import { FolderPane } from "./FolderPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: number, name: string, role: Folder["role"]) => ({ id, accountId: 1, name, role, unread: 0, favorite: false }) as Folder;

let root: Root;
let host: HTMLElement;
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);

beforeEach(() => {
  useStore.setState({
    accounts: [{ id: 1, address: "me@example.com" } as Account],
    folders: [folder(1, "Inbox", "inbox"), folder(2, "Receipts", "custom")],
    folderId: 1,
    settings: {},
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<FolderPane width={240} />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("custom folders", () => {
  it("are under More by default", () => {
    expect(button("Receipts")).toBeUndefined();
    act(() => button("More")!.click());
    expect(button("Receipts")).toBeDefined();
    expect(button("Less")).toBeDefined();
  });

  it("are always listed, without More or Less, when Settings says so", () => {
    act(() => useStore.setState({ settings: { custom_folders: "show" } }));
    expect(button("Receipts")).toBeDefined();
    expect(button("More")).toBeUndefined();
    expect(button("Less")).toBeUndefined();
  });

  it("go back under More when the setting is changed back", () => {
    act(() => useStore.setState({ settings: { custom_folders: "show" } }));
    act(() => useStore.setState({ settings: { custom_folders: "collapse" } }));
    expect(button("Receipts")).toBeUndefined();
    expect(button("More")).toBeDefined();
  });
});
