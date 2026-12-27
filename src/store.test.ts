// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backend } from "./backend";
import { useStore } from "./store";

const store = () => useStore.getState();
const unread = (id: number) => store().items.find((m) => m.id === id)?.unread;

/** Two unread messages of the sample inbox. */
async function twoUnread(): Promise<[number, number]> {
  const inbox = (await backend.listFolders()).find((f) => f.role === "inbox")!;
  const items = (await backend.listMessages(inbox.id, null, 50, 0, null)).slice(0, 2);
  for (const m of items) await backend.setFlags(m.id, { unread: true });
  useStore.setState({ items: items.map((m) => ({ ...m, unread: true })), pinned: [], messageId: null });
  return [items[0].id, items[1].id];
}

describe("marking a message read when it opens", () => {
  let a: number;
  let b: number;
  beforeEach(async () => {
    [a, b] = await twoUnread();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });
  const choose = (mark_read?: string) => useStore.setState({ settings: mark_read ? { mark_read } : {} });

  it("marks it at once unless told otherwise", async () => {
    choose();
    await store().selectMessage(a);
    expect(unread(a)).toBe(false);
  });

  it("marks only the message still open after the pause", async () => {
    choose("delay");
    await store().selectMessage(a);
    await vi.advanceTimersByTimeAsync(1000);
    await store().selectMessage(b);
    await vi.advanceTimersByTimeAsync(2900);
    expect([unread(a), unread(b)]).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(200);
    expect([unread(a), unread(b)]).toEqual([true, false]);
  });

  it("leaves a message closed before the pause ends unread", async () => {
    choose("delay");
    await store().selectMessage(a);
    store().closeMessage();
    await vi.advanceTimersByTimeAsync(5000);
    expect(unread(a)).toBe(true);
  });

  it("keeps a message unread when it is marked so during the pause", async () => {
    choose("delay");
    await store().selectMessage(a);
    await store().setFlags(a, { unread: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(unread(a)).toBe(true);
  });

  it.each([undefined, "delay"])("keeps a message unread when it is marked so while it loads (%s)", async (mode) => {
    choose(mode);
    // The engine read the message before the choice reached it.
    const detail = { ...(await backend.getMessage(a)), unread: true };
    let loaded = () => {};
    const slow = vi.spyOn(backend, "getMessage").mockImplementationOnce(() => new Promise((resolve) => (loaded = () => resolve(detail))));
    const opening = store().selectMessage(a);
    await store().setFlags(a, { unread: true });
    loaded();
    await opening;
    slow.mockRestore();
    await vi.advanceTimersByTimeAsync(5000);
    expect(unread(a)).toBe(true);
  });

  it("shows a message as read when it is marked so while it loads", async () => {
    choose("manual");
    const detail = { ...(await backend.getMessage(a)), unread: true };
    let loaded = () => {};
    const slow = vi.spyOn(backend, "getMessage").mockImplementationOnce(() => new Promise((resolve) => (loaded = () => resolve(detail))));
    const opening = store().selectMessage(a);
    await store().setFlags(a, { unread: false });
    loaded();
    await opening;
    slow.mockRestore();
    expect([unread(a), store().detail?.unread]).toEqual([false, false]);
  });

  it("follows a switch to manual during the pause", async () => {
    choose("delay");
    await store().selectMessage(a);
    choose("manual");
    await vi.advanceTimersByTimeAsync(5000);
    expect(unread(a)).toBe(true);
  });

  it("leaves it to the reader when set to manual", async () => {
    choose("manual");
    await store().selectMessage(a);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(unread(a)).toBe(true);
    await store().setFlags(a, { unread: false });
    expect(unread(a)).toBe(false);
  });
});

describe("a mailto: link from another program", () => {
  const open = async (link: string | null) => {
    const take = vi.spyOn(backend, "takeMailLink").mockResolvedValueOnce(link);
    await store().openMailLink();
    take.mockRestore();
  };
  beforeEach(async () => {
    useStore.setState({ accounts: await backend.listAccounts(), draft: null, dialog: null });
  });

  it("opens a new mail with everything the link names", async () => {
    useStore.setState({ dialog: "settings" });
    await open("mailto:a@b.example?cc=c@d.example&bcc=e@f.example&subject=Hi&body=One%0ATwo%0A%0A%3Cb%3E");
    expect(store().draft).toMatchObject({ to: "a@b.example", cc: "c@d.example", bcc: "e@f.example", subject: "Hi", html: "<p>One<br>Two</p><p>&lt;b&gt;</p>" });
    expect(store().dialog).toBeNull();
  });

  it("gets a composer of its own while another mail is being written", async () => {
    store().compose();
    const before = store().linksOpened;
    await open("mailto:a@b.example");
    expect([store().draft?.to, store().linksOpened]).toEqual(["a@b.example", before + 1]);
  });

  it("does nothing without a link", async () => {
    await open(null);
    await open("https://b.example");
    expect(store().draft).toBeNull();
  });
});

describe("a tapped notification", () => {
  const tap = async (id: number | null) => {
    const take = vi.spyOn(backend, "takeOpenedMail").mockResolvedValueOnce(id);
    await store().openNotified();
    take.mockRestore();
  };

  it("opens its message, in the inbox and over Settings", async () => {
    const inbox = (await backend.listFolders()).find((f) => f.role === "inbox")!;
    const [message] = await backend.listMessages(inbox.id, null, 1, 0, null);
    useStore.setState({ dialog: "settings", folderId: 2, messageId: null });
    await tap(message.id);
    expect(store()).toMatchObject({ dialog: null, folderId: -1, messageId: message.id });
    expect(store().detail?.id).toBe(message.id);
  });

  it("shows the inbox for several messages, and does nothing without one", async () => {
    useStore.setState({ folderId: 2, messageId: 5 });
    await tap(null);
    expect(store()).toMatchObject({ folderId: 2, messageId: 5 });
    await tap(0);
    expect(store()).toMatchObject({ folderId: -1, messageId: null });
  });
});
