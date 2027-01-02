import interFile from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import nunitoFile from "@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2?url";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../components/ui";
import { fontChoice, fontStack } from "../lib/font";
import { useStore } from "../store";
import { isAndroid } from "../lib/device";

/** Senders whose pictures are always shown, as kept in the "image_senders" setting. */
export function imageSenders(setting: string | undefined): string[] {
  try {
    const list: unknown = JSON.parse(setting ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The message's document, while the reading pane around it has the keyboard. */
export function messageInFocus(): Document | null {
  return document.activeElement?.querySelector<HTMLIFrameElement>("iframe[data-mail-frame]")?.contentDocument ?? null;
}

/**
 * Select all (`a`) and copy (`c`) for the message. Its frame never has the keyboard (see
 * `HtmlBody`), so the window does these for it. Returns whether the key was used.
 */
export function messageKey(key: string): boolean {
  const mail = messageInFocus();
  const picked = mail?.getSelection();
  if (!mail || !picked) return false;
  if (key === "a") return picked.selectAllChildren(mail.body), true;
  // Text selected outside the message is copied by the window as usual.
  if (key !== "c" || picked.isCollapsed || !document.getSelection()?.isCollapsed) return false;
  // A copy by the window, filled with the message's selection, formatting included.
  const box = document.createElement("div");
  box.append(picked.getRangeAt(0).cloneContents());
  let copied = false;
  const fill = (e: ClipboardEvent) => {
    e.clipboardData?.setData("text/plain", picked.toString());
    e.clipboardData?.setData("text/html", box.innerHTML);
    e.preventDefault();
    copied = true;
  };
  document.addEventListener("copy", fill);
  document.execCommand("copy");
  document.removeEventListener("copy", fill);
  if (!copied) void navigator.clipboard.writeText(picked.toString()).catch(() => {});
  return true;
}

/**
 * Mail HTML in a locked-down frame.
 *
 * The HTML is already sanitised by the Rust core. On top of that the frame
 * runs no scripts (sandbox), and its own policy blocks every network request;
 * remote images load only after the reader asks for them, and only over
 * HTTPS. The app's own policy (tauri.conf.json) must allow `img-src https:`
 * for that; the frame's stricter policy is what keeps them blocked by default.
 *
 * The frame never keeps the keyboard. Keys pressed in it would not reach the window's
 * shortcuts, and in WebKit no listener can be added to a frame that runs no scripts. So when
 * a click puts the keyboard in the frame, the reading pane around it takes it instead: the
 * shortcuts work, and the arrow keys still scroll the message. The window hears of it by
 * losing the keyboard itself, which needs nothing from inside the frame.
 */
/** `confirmed` says the account's mail server confirmed `sender`; only then does "always show images" apply. */
export function HtmlBody({ html, note, sender, confirmed }: { html: string; note?: string; sender: string; confirmed: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  // Select the stored text and parse it here: a selector must not build a new list on every call.
  const font = useStore((s) => fontChoice(s.settings.font));
  const systemFont = useStore((s) => s.systemFont);
  const textSize = useStore((s) => s.settings.text_size ?? "15");
  const stored = useStore((s) => s.settings.image_senders);
  const trusted = useMemo(() => imageSenders(stored), [stored]);
  const setSetting = useStore((s) => s.setSetting);
  const address = sender.trim().toLowerCase();
  // A From address is easy to forge. Without the server's confirmation, a mail that only
  // claims to be from a trusted sender would load its tracking images unasked.
  const always = confirmed && address !== "" && trusted.includes(address);
  const [once, setOnce] = useState(false);
  const images = once || always;
  const setAlways = (on: boolean) => void setSetting("image_senders", JSON.stringify(on ? [...trusted, address] : trusted.filter((a) => a !== address)));
  const [height, setHeight] = useState(120);
  const hasRemoteImages = /<img[^>]+src=["']?https:/i.test(html);

  useEffect(() => {
    // The frame becomes the focused element just after the window loses the keyboard.
    const handBack = () =>
      setTimeout(() => {
        if (document.activeElement === frame.current) frame.current?.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
      });
    window.addEventListener("blur", handBack);
    return () => window.removeEventListener("blur", handBack);
  }, []);

  // The frame runs no scripts, and in WebKit that also silences click handlers added
  // from outside. So every link is pointed at a blank page of the app itself, with
  // the real address after the #; `onLoad` sees the frame arrive there and opens it.
  const framed = useMemo(() => {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const stop = new URL("link.html", window.location.href).href;
    for (const link of Array.from(parsed.querySelectorAll("a[href]"))) {
      const href = link.getAttribute("href") ?? "";
      link.removeAttribute("target");
      if (!/^(https?:|mailto:)/i.test(href)) {
        link.removeAttribute("href");
        continue;
      }
      link.setAttribute("data-href", href);
      if (!link.getAttribute("title")) link.setAttribute("title", href);
      link.setAttribute("href", `${stop}#${encodeURIComponent(href)}`);
    }
    return parsed.body.innerHTML;
  }, [html]);
  /** Bumped to draw the frame afresh after a link took it away. */
  const [shown, setShown] = useState(0);
  const openLink = useStore((s) => s.openLink);

  const doc = useMemo(() => {
    const img = images ? "data: cid: https:" : "data: cid:";
    const fontUrl = new URL(font === "nunito" ? nunitoFile : interFile, window.location.href).href;
    const fontOrigin = new URL(fontUrl).origin;
    // Mail text uses the same font, weight and size as the rest of the window.
    const family = font === "system" ? fontStack("system", systemFont.family) : '"OpenWren Sans", system-ui, sans-serif';
    const weight = font === "system" && systemFont.light ? 300 : 400;
    // Mail is always shown dark on white. In the light theme it sits straight on the page;
    // in the dark theme it becomes a white sheet, which needs its own margin.
    const theme = document.documentElement.dataset.theme;
    const dark = theme === "dark" || (!theme && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const padding = dark ? "12px 14px" : "2px 0";
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${img}; style-src 'unsafe-inline'; font-src ${fontOrigin}">
<style>
  /* The app's own font, so mail text matches the rest of the window. It is the only thing the frame may load. */
  @font-face { font-family: "OpenWren Sans"; src: url("${fontUrl}") format("woff2"); font-weight: 200 1000; }
  html, body { margin: 0; padding: 0; }
  body { font: ${weight} ${textSize}px/1.6 ${family}; color: #1f2328; background: #fff; padding: ${padding}; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  a { color: #1a64b0; }
  blockquote { margin: 0 0 0 8px; padding-left: 10px; border-left: 3px solid #e3e6ea; color: #5f6772; }
</style></head><body>${framed}</body></html>`;
  }, [framed, images, font, systemFont, textSize]);

  function onLoad() {
    // A clicked link takes the frame to link.html#<address> (see `framed` below):
    // open that address in the browser and show the message again.
    try {
      const at = frame.current?.contentWindow?.location;
      if (at && at.pathname.endsWith("/link.html")) {
        const target = decodeURIComponent(at.hash.slice(1));
        if (/^(https?:|mailto:)/i.test(target)) openLink(target);
        setShown((n) => n + 1);
        return;
      }
    } catch {
      setShown((n) => n + 1); // the frame went somewhere we cannot read: bring the message back
      return;
    }
    const inner = frame.current?.contentDocument;
    if (!inner) return;
    const measure = () => {
      // Newsletters are often laid out 600 pixels wide. On a phone they are made smaller to fit,
      // as other mail apps do, but never too small to read: the rest is scrolled sideways.
      if (isAndroid) {
        inner.body.style.zoom = "";
        const { scrollWidth, clientWidth } = inner.documentElement;
        if (scrollWidth > clientWidth) inner.body.style.zoom = String(Math.max(0.5, clientWidth / scrollWidth));
      }
      setHeight(inner.documentElement.scrollHeight);
    };
    measure();
    inner.querySelectorAll("img").forEach((i) => i.addEventListener("load", measure));
    // Links never navigate the frame; they open in the system browser.
    inner.addEventListener("click", (e) => {
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!link) return;
      e.preventDefault();
      const href = link.getAttribute("href") ?? "";
      const target = link.getAttribute("data-href") ?? href;
      if (/^(https?:|mailto:)/i.test(target)) openLink(target);
    });
  }

  return (
    <div>
      {hasRemoteImages && !images && (
        <div className="mb-2 flex items-center gap-3 phone:flex-wrap rounded-[10px] bg-canvas px-3 py-1.5 text-[13px] text-ink2">
          Images from the internet are hidden to protect your privacy.
          <Button className="ml-auto h-7 flex-none phone:ml-0" onClick={() => setOnce(true)}>
            Show images
          </Button>
          {address && confirmed && (
            <Button className="h-7 flex-none" onClick={() => setAlways(true)}>
              Always from this sender
            </Button>
          )}
        </div>
      )}
      {hasRemoteImages && always && (
        <p className="mb-2 px-1 text-xs text-ink3">
          Images from {address} are always shown.{" "}
          <button type="button" className="text-brand underline" onClick={() => setAlways(false)}>
            Stop
          </button>
        </p>
      )}
      {note && <p className="mb-2 px-1 text-xs text-ink3">{note}</p>}
      <iframe
        key={shown}
        ref={frame}
        title="Message"
        data-mail-frame=""
        sandbox="allow-same-origin"
        srcDoc={doc}
        onLoad={onLoad}
        style={{ height }}
        className="w-full rounded-[10px] bg-white"
      />
    </div>
  );
}
