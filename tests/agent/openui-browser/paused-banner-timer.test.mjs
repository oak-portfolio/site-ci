import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { figureHarness, openHarness } from "./figure-helpers.mjs";

// Ticket 48 review (genui-rest 48pb): the paused banner's client timer. The page swaps Date.now and setTimeout for a fake
// clock after React has loaded (React keeps its own timers), so a test can move time, or fire the banner's timer early.
const entry = `
import * as React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { OakPausedBanner } from "@/components/agent/OakPausedBanner";

let clock = Date.UTC(2026, 10, 29, 18, 0, 0);
let next = 1;
const pending = new Map<number, { due: number; run: () => void }>();
Date.now = () => clock;
window.setTimeout = ((run: () => void, ms = 0) => { const id = next++; pending.set(id, { due: clock + ms, run }); return id; }) as typeof window.setTimeout;
window.clearTimeout = ((id: number) => { pending.delete(id); }) as typeof window.clearTimeout;
const fire = (id: number) => { const timer = pending.get(id); pending.delete(id); timer?.run(); };

const refillsAt = clock + 60_000;
const status = { allowance: { answers: { limit: 6, remaining: 0, refillsAt }, window: { completed: 0, pending: 0, limit: 100, remaining: 90 } } };
const root = createRoot(document.getElementById("root")!);
flushSync(() => root.render(<OakPausedBanner status={status as never} />));

Object.assign(window, {
  refillsAt,
  shown: () => document.querySelector(".oak-paused-banner") !== null,
  timers: () => [...pending.values()].map(timer => timer.due),
  // Moves the clock forward and runs every timer now due.
  advance: (ms: number) => { clock += ms; for (const [id, timer] of [...pending]) if (timer.due <= clock) fire(id); },
  // Runs every pending timer \`early\` ms before its due time: the clock reads due - early inside the callback.
  fireEarly: (early: number) => { for (const [id, timer] of [...pending]) { clock = timer.due - early; fire(id); } },
});
document.documentElement.dataset.ready = "true";
`;

const settle = page => page.waitForTimeout(150);

async function withBanner(run) {
  const browser = await chromium.launch();
  const { page, errors, close } = await openHarness(browser, await figureHarness(entry));
  try {
    await page.waitForFunction(() => window.timers().length > 0, null, { timeout: 2000 }).catch(() => {});
    assert.equal(await page.evaluate(() => window.shown()), true, "the spent allowance shows the banner");
    assert.deepEqual(await page.evaluate(() => window.timers()), [await page.evaluate(() => window.refillsAt)], "one timer, due at the named return time");
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await close();
    await browser.close();
  }
}

test("48pb the banner leaves on its own once the clock passes refillsAt", () => withBanner(async page => {
  await page.evaluate(() => window.advance(60_001));
  await page.waitForFunction(() => !window.shown(), null, { timeout: 2000 }).catch(() => {});
  assert.equal(await page.evaluate(() => window.shown()), false, "the banner is gone after the named return time");
  await settle(page);
  assert.deepEqual(await page.evaluate(() => window.timers()), [], "a hidden banner holds no timer");
}));

test("48pb a timer that fires a millisecond early re-arms for the rest, then the banner leaves at refillsAt", () => withBanner(async page => {
  await page.evaluate(() => window.fireEarly(1));
  await settle(page);
  assert.equal(await page.evaluate(() => window.shown()), true, "one millisecond before the named time the banner still shows");
  const refillsAt = await page.evaluate(() => window.refillsAt);
  assert.deepEqual(await page.evaluate(() => window.timers()), [refillsAt], "the still-pending banner sets one new timer for the remaining millisecond");
  await page.evaluate(() => window.advance(1));
  await page.waitForFunction(() => !window.shown(), null, { timeout: 2000 }).catch(() => {});
  assert.equal(await page.evaluate(() => window.shown()), false, "the banner is gone at the named return time");
  await settle(page);
  assert.deepEqual(await page.evaluate(() => window.timers()), [], "once hidden it sets no further timer, so the re-arm cannot loop");
}));
