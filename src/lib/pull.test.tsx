// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READY, resist, usePull, WHEEL_QUIET, WHEEL_READY } from "./pull";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let list: HTMLElement;
let spinner: HTMLElement;
let finish: () => void;
const onPull = vi.fn(() => new Promise<void>((done) => (finish = done)));

function Pulled() {
  const l = useRef<HTMLDivElement>(null);
  const s = useRef<HTMLDivElement>(null);
  const running = usePull(l, s, true, onPull);
  return (
    <>
      <div ref={l} data-running={running} />
      <div ref={s} />
    </>
  );
}

const touch = (type: string, x = 0, y = 0, fingers = 1) => {
  const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: Array.from({ length: fingers }, () => ({ clientX: x, clientY: y })) });
  act(() => void list.dispatchEvent(e));
  return e;
};
const wheel = (deltaY: number, deltaX = 0) => act(() => void list.dispatchEvent(new WheelEvent("wheel", { deltaY, deltaX, bubbles: true })));
const out = () => spinner.hasAttribute("data-out");

beforeEach(() => {
  vi.useFakeTimers();
  onPull.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<Pulled />));
  [list, spinner] = [...host.children] as HTMLElement[];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("pulling with a finger", () => {
  it("resists more the further it goes", () => {
    expect(resist(-10)).toBe(0);
    expect(resist(100) - resist(50)).toBeLessThan(resist(50));
    expect(resist(10_000)).toBeLessThanOrEqual(120);
  });

  it("refreshes when let go far enough, once, and stays out until that is done", async () => {
    touch("touchstart");
    expect(touch("touchmove", 0, 200).defaultPrevented).toBe(true);
    expect(onPull).not.toHaveBeenCalled();
    touch("touchend", 0, 0, 0);
    expect(onPull).toHaveBeenCalledTimes(1);
    expect(spinner.style.transform).toBe(`translateY(${READY}px)`);
    touch("touchstart");
    touch("touchmove", 0, 200);
    touch("touchend", 0, 0, 0);
    expect(onPull).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(out()).toBe(false);
    expect(list.dataset.running).toBe("false");
  });

  it("goes back when let go early or interrupted", () => {
    touch("touchstart");
    touch("touchmove", 0, 40);
    expect(out()).toBe(true);
    touch("touchend", 0, 0, 0);
    expect(out()).toBe(false);
    touch("touchstart");
    touch("touchmove", 0, 200);
    touch("touchcancel", 0, 0, 0);
    expect(out()).toBe(false);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("leaves scrolling and sideways swipes alone", () => {
    touch("touchstart");
    expect(touch("touchmove", 40, 10).defaultPrevented).toBe(false);
    expect(touch("touchmove", 40, 200).defaultPrevented).toBe(false);
    touch("touchend", 0, 0, 0);
    list.scrollTop = 50;
    touch("touchstart");
    list.scrollTop = 0;
    expect(touch("touchmove", 0, 200).defaultPrevented).toBe(false);
    touch("touchend", 0, 0, 0);
    expect(onPull).not.toHaveBeenCalled();
  });
});

describe("pulling with a wheel or trackpad", () => {
  it("refreshes after enough scrolling up at the top, and ignores the rest of that scroll", async () => {
    wheel(-WHEEL_READY / 2);
    expect(out()).toBe(true);
    wheel(-WHEEL_READY / 2);
    expect(onPull).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    wheel(-WHEEL_READY);
    expect(onPull).toHaveBeenCalledTimes(1);
  });

  it("ignores a scroll that arrives at the top with speed", () => {
    list.scrollTop = 50;
    wheel(-100);
    list.scrollTop = 0;
    for (let i = 0; i < 20; i++) {
      act(() => void vi.advanceTimersByTime(WHEEL_QUIET - 100));
      wheel(-100);
    }
    expect(out()).toBe(false);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("goes back when the scroll stops early, and ignores sideways scrolling", () => {
    wheel(-100);
    act(() => void vi.advanceTimersByTime(WHEEL_QUIET));
    expect(out()).toBe(false);
    wheel(-100, -900);
    expect(out()).toBe(false);
  });
});
