// Records the short film shown in the app after the update that brought OpenWren AI:
// a short note becomes a reply, a sentence of it is rewritten, and the conversation is
// summed up. 10 seconds at most.
//
//   pnpm dev            (in another terminal: the interface on sample mail)
//   node scripts/whats-new-film.mjs
//
// Writes src/assets/whats-new-ai.webp, an animated picture of the reading pane: it plays in
// every webview without a video codec, which a Linux system may not have.
//
//   node scripts/whats-new-film.mjs --site
//
// records the same steps with the whole window in view, for the website's home page:
// website/public/screens/ai.mp4, ai.webm and ai-poster.jpg. Needs a Chromium (see
// scripts/screenshots.mjs) and ffmpeg on the PATH. "?film" makes the sample backend answer
// with text that fits the sample mail (src/backend/sample.ts).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const url = `${process.env.OPENWREN_URL ?? "http://localhost:1420"}/?film`;
const out = new URL("../src/assets/whats-new-ai.webp", import.meta.url).pathname;
const site = process.argv.includes("--site");
const screens = new URL("../website/public/screens/", import.meta.url).pathname;
// For the notice in the app, the reading pane fills what is left beside the two lists: 800 by 500
// here, the shape of the picture in the notice. For the website, the whole window.
const size = site ? { width: 1280, height: 800 } : { width: 1362, height: 500 };
const scale = site ? 2 : 1.5;

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const cache = join(homedir(), ".cache", "ms-playwright");
  for (const dir of existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().reverse() : []) {
    for (const sub of ["chrome-linux64", "chrome-linux"]) {
      const file = join(cache, dir, sub, "chrome");
      if (existsSync(file)) return file;
    }
  }
  throw new Error("No Chromium found. Set CHROME=/path/to/chrome.");
}

const work = mkdtempSync(join(tmpdir(), "openwren-film-"));
const browser = await chromium.launch({ executablePath: findChrome() });
const context = await browser.newContext({ viewport: size, deviceScaleFactor: scale });
// A recording shows no mouse pointer, so the page draws one that follows the mouse.
await context.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText = "position:fixed;z-index:99999;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(37,110,243,.35);border:2px solid #256ef3;pointer-events:none;left:-50px;top:-50px;transition:transform .1s";
    document.body.appendChild(dot);
    addEventListener("mousemove", (e) => ((dot.style.left = `${e.clientX}px`), (dot.style.top = `${e.clientY}px`)), true);
    addEventListener("mousedown", () => (dot.style.transform = "scale(.7)"), true);
    addEventListener("mouseup", () => (dot.style.transform = ""), true);
  });
});
const page = await context.newPage();
const frames = [];
const cdp = await context.newCDPSession(page);
cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
  const file = join(work, `${String(frames.length).padStart(5, "0")}.jpg`);
  writeFileSync(file, Buffer.from(data, "base64"));
  frames.push({ file, at: metadata.timestamp });
  void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
});
const wait = (ms) => page.waitForTimeout(ms);
async function click(target, pause) {
  const box = await target.boundingBox();
  await page.mouse.move(box.x + Math.min(box.width / 2, 120), box.y + box.height / 2, { steps: 16 });
  await wait(150);
  await target.click();
  await wait(pause);
}

await page.goto(url);
await page.waitForSelector('[aria-label="Message list"] [role=option]');
await page.locator('[aria-label="Message list"] [role=option]', { hasText: "Mona Kane" }).first().click();
const pane = page.locator('[aria-label="Reading pane"]');
await pane.locator("button", { hasText: "Summarise" }).waitFor();
await page.evaluate(() => document.fonts.ready);
const box = await pane.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await wait(300);

await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: size.width * scale, maxHeight: size.height * scale, everyNthFrame: 1 });
await wait(400);
// A few words become a reply.
await click(pane.getByText("Reply to Mona Kane"), 300);
await page.getByPlaceholder("What should the reply say?").pressSequentially("looks good, no changes", { delay: 40 });
await wait(200);
await page.keyboard.press("Enter");
await wait(1900);
// A sentence of it is selected and changed in place.
const sentence = pane.locator(".ProseMirror p", { hasText: "Thanks for the draft" }).first();
const line = await sentence.boundingBox();
await page.mouse.move(line.x + 60, line.y + line.height / 2, { steps: 12 });
await page.mouse.click(line.x + 60, line.y + line.height / 2, { clickCount: 3 });
await wait(450);
await page.getByPlaceholder("Say what to change").pressSequentially("shorter", { delay: 55 });
await wait(150);
await page.keyboard.press("Enter");
await wait(1500);
await click(pane.locator(".ProseMirror button", { hasText: "Keep" }), 700);
// And a long conversation in two lines.
await click(pane.locator("button", { hasText: "Summarise" }), 2100);
await cdp.send("Page.stopScreencast");
const ended = Date.now() / 1000;
await context.close();
await browser.close();

// Each frame is shown until the next one was drawn. Only the reading pane is kept.
const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.01, (frames[i + 1]?.at ?? Math.max(ended, f.at + 0.5)) - f.at).toFixed(3)}`).join("\n");
writeFileSync(join(work, "frames.txt"), `${list}\nfile '${frames[frames.length - 1].file}'\n`);
if (site) {
  const input = ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "frames.txt"), "-an", "-vf", "fps=30,scale=1600:-2:flags=lanczos"];
  execFileSync("ffmpeg", [...input, "-c:v", "libx264", "-preset", "slow", "-crf", "26", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(screens, "ai.mp4")]);
  execFileSync("ffmpeg", [...input, "-c:v", "libvpx-vp9", "-crf", "36", "-b:v", "0", "-row-mt", "1", join(screens, "ai.webm")]);
  // The poster is the last frame: the reply written and the summary above it.
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", frames[frames.length - 1].file, "-vf", "scale=1600:-2:flags=lanczos", "-q:v", "3", join(screens, "ai-poster.jpg")]);
  rmSync(work, { recursive: true, force: true });
  console.log(`site film: ${(frames[frames.length - 1].at - frames[0].at).toFixed(1)} s, ${frames.length} frames`);
  process.exit(0);
}
// As shares of the frame, whatever size the browser hands the frames out in.
const crop = [`iw*${box.width / size.width}`, `ih*${box.height / size.height}`, `iw*${box.x / size.width}`, `ih*${box.y / size.height}`].join(":");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "frames.txt"), "-an", "-vf", `fps=12,crop=${crop},scale=960:-2:flags=lanczos`, "-c:v", "libwebp_anim", "-loop", "0", "-q:v", "62", "-compression_level", "6", out]);
rmSync(work, { recursive: true, force: true });
const seconds = frames[frames.length - 1].at - frames[0].at;
console.log(`film: ${seconds.toFixed(1)} s, ${Math.round(statSync(out).size / 1024)} KB, ${frames.length} frames`);
if (seconds > 10) throw new Error("The film is longer than 10 seconds.");
