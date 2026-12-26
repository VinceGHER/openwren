import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/** How far down (px) the spinner must come for letting go to refresh. It also waits there. */
export const READY = 56;
/** The spinner never comes further than this, however long the finger travels. */
const LIMIT = 120;
/** Movement below this (px) does not tell yet which way a finger is going. */
const START = 6;
/** How far (px) to wheel up at the top of the list: about three notches of a mouse wheel. */
export const WHEEL_READY = 300;
/** Wheel events closer together than this (ms) belong to one scroll, with its leftover momentum. */
export const WHEEL_QUIET = 400;

/** How far the spinner comes down for a finger that travelled `distance`: ever less, as if on a spring. */
export function resist(distance: number): number {
  return distance <= 0 ? 0 : LIMIT * (1 - Math.exp(-distance / (LIMIT * 1.65)));
}

/** A wheel event's vertical distance in pixels; some browsers count in lines or pages. */
function wheelPixels(e: WheelEvent, page: number): number {
  return e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * page : e.deltaY;
}

/**
 * Pulling a list down to refresh it. With a finger, the spinner follows and letting go past
 * READY runs `onPull`. With a wheel or trackpad there is no letting go: it runs once enough was
 * scrolled up, counting only scrolls that begin at the top, so arriving there with speed does
 * nothing. The spinner stays until `onPull` has finished. Returns whether it is running.
 */
export function usePull(list: RefObject<HTMLElement | null>, spinner: RefObject<HTMLElement | null>, enabled: boolean, onPull: () => Promise<unknown>): boolean {
  const latest = useRef(onPull);
  latest.current = onPull;
  const [running, setRunning] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    const el = list.current;
    const mark = spinner.current;
    if (!enabled || !el || !mark) return;

    /** Bring the spinner down by `y`. It follows a finger at once and otherwise glides. */
    const place = (y: number, glide: boolean) => {
      mark.toggleAttribute("data-glide", glide);
      mark.toggleAttribute("data-out", y > 0);
      mark.style.transform = y > 0 ? `translateY(${y}px)` : "";
      mark.style.setProperty("--turn", `${Math.round((y / READY) * 270)}deg`);
    };
    const run = async () => {
      if (busy.current) return;
      busy.current = true;
      setRunning(true);
      place(READY, true);
      try {
        await latest.current();
      } finally {
        busy.current = false;
        setRunning(false);
        place(0, true);
      }
    };

    // ----- fingers -----
    let from: { x: number; y: number } | null = null;
    let pulling = false;
    let pulled = 0;
    const stop = () => {
      from = null;
      if (pulling && !busy.current) place(0, true);
      // The click that may follow is still part of the pull.
      setTimeout(() => (pulling = false));
    };
    const touchStart = (e: TouchEvent) => {
      if (e.touches.length > 1) return stop();
      pulling = false;
      pulled = 0;
      from = !busy.current && el.scrollTop <= 0 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    const touchMove = (e: TouchEvent) => {
      if (!from) return;
      const dx = Math.abs(e.touches[0].clientX - from.x);
      const dy = e.touches[0].clientY - from.y;
      if (!pulling) {
        const far = Math.max(dx, Math.abs(dy)) >= START;
        // Up is scrolling and sideways is a swipe. Neither turns into a pull later on.
        if (dy <= dx || el.scrollTop > 0 || !e.cancelable) return void (far && (from = null));
        pulling = far;
      }
      // Without this the browser takes the finger for its own scrolling.
      e.preventDefault();
      if (!pulling) return;
      pulled = resist(dy);
      place(pulled, false);
    };
    const touchEnd = () => {
      if (pulling && from && pulled >= READY) void run();
      stop();
    };
    // While pulling, moving sideways must not swipe the row under the finger, nor lifting open it.
    const swallow = (e: Event) => {
      if (!pulling) return;
      e.stopPropagation();
      if (e.type === "click") e.preventDefault();
    };

    // ----- wheel and trackpad -----
    let scroll: "pull" | "other" | null = null;
    let up = 0;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const y = wheelPixels(e, el.clientHeight);
      if (scroll === null) {
        scroll = y < 0 && el.scrollTop <= 0 && !busy.current ? "pull" : "other";
        up = 0;
      }
      clearTimeout(quiet);
      quiet = setTimeout(() => {
        if (scroll === "pull") place(0, true);
        scroll = null;
      }, WHEEL_QUIET);
      if (scroll !== "pull") return;
      up = Math.max(0, up - y);
      if (up < WHEEL_READY) return place((up / WHEEL_READY) * READY, true);
      scroll = "other"; // what is left of this scroll does nothing more
      void run();
    };

    el.addEventListener("touchstart", touchStart, { passive: true });
    el.addEventListener("touchmove", touchMove, { passive: false });
    el.addEventListener("touchend", touchEnd);
    el.addEventListener("touchcancel", stop);
    el.addEventListener("pointermove", swallow, true);
    el.addEventListener("click", swallow, true);
    el.addEventListener("wheel", wheel, { passive: true });
    return () => {
      clearTimeout(quiet);
      if (!busy.current) place(0, false);
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchmove", touchMove);
      el.removeEventListener("touchend", touchEnd);
      el.removeEventListener("touchcancel", stop);
      el.removeEventListener("pointermove", swallow, true);
      el.removeEventListener("click", swallow, true);
      el.removeEventListener("wheel", wheel);
    };
  }, [list, spinner, enabled]);
  return running;
}
