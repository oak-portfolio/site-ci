import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { ownServer } from "../support/own-server.mjs";
import { answerStates, openState } from "../premium/gallery.mjs";

// Ticket 367: the conversation is its own chunk. Needs this worktree's dev server (OAK_GALLERY_URL).
const base = ownServer(process.env.OAK_GALLERY_URL ?? "http://localhost:4321");
const CONVERSATION = /\/(src\/components\/agent\/OakConversation\.tsx|_astro\/OakConversation\.[^/]+\.js)(\?|$)/;
const ghost = "[data-oak-conversation-ghost]";
let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser?.close());

const watchPage = () => {
  window.__oakShift = 0;
  window.__oakGhostSeen = false;
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__oakShift += entry.value;
  }).observe({ type: "layout-shift", buffered: true });
  new MutationObserver(() => { if (document.querySelector("[data-oak-conversation-ghost]")) window.__oakGhostSeen = true; })
    .observe(document, { childList: true, subtree: true });
};

const settle = page => page.waitForFunction(() => document.querySelector(".oak-workspace__body")?.getAnimations({ subtree: true })
  .every(animation => animation.playState !== "running" || animation.effect?.getComputedTiming().iterations === Infinity), null, { timeout: 5000 });

const withPage = async (width, run) => {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 800 } });
  try { await run(await context.newPage(), context); } finally { await context.close(); }
};

for (const width of [1280, 390]) {
  for (const [label, path] of [["with page context", "/"], ["without page context", "/no-such-page"]]) {
    test(`367 at ${width} ${label}: the ghost message box has the landed composer's top and height`, async () => {
      await withPage(width, async (page, context) => {
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        await context.route(CONVERSATION, async route => { await gate; await route.fallback(); });
        await page.goto(new URL(path, base).href, { waitUntil: "load" });
        const launcher = page.locator("[data-oak-workspace-launcher]");
        await launcher.waitFor();
        await launcher.click();
        await page.locator(ghost).waitFor({ timeout: 2000 });
        await settle(page);
        const rect = selector => page.locator(selector).first().evaluate(node => {
          const box = node.getBoundingClientRect();
          return { top: Math.round(box.top), height: Math.round(box.height) };
        });
        const held = await rect(ghost);
        release();
        await page.locator("#oak-composer-input").waitFor({ timeout: 15000 });
        await settle(page);
        const landed = await rect("form.oak-composer");
        assert.ok(Math.abs(held.top - landed.top) <= 2 && Math.abs(held.height - landed.height) <= 2,
          `ghost top ${held.top} height ${held.height}, composer top ${landed.top} height ${landed.height}`);
      });
    });
  }

  test(`367 at ${width}: a slow first open shows the message box ghost at once, then focus lands in the composer with no layout shift`, async () => {
    await withPage(width, async (page, context) => {
      let release;
      let held = 0;
      const gate = new Promise(resolve => { release = resolve; });
      await context.route(CONVERSATION, async route => { held += 1; await gate; await route.fallback(); });
      await page.goto(base, { waitUntil: "load" });
      const launcher = page.locator("[data-oak-workspace-launcher]");
      await launcher.waitFor();
      await page.evaluate(watchPage);
      await launcher.click();
      setTimeout(release, 1200);
      await page.locator(ghost).waitFor({ timeout: 500 });
      assert.equal(await page.locator("#oak-composer-input").count(), 0, "the composer drew while the chunk was held");
      await page.locator("#oak-composer-input").waitFor({ timeout: 15000 });
      assert.ok(held > 0, "the conversation chunk request was never held");
      await page.waitForFunction(() => document.activeElement?.id === "oak-composer-input", null, { timeout: 2000 });
      await page.waitForTimeout(600);
      assert.equal(await page.locator(ghost).count(), 0);
      const shift = await page.evaluate(() => window.__oakShift);
      assert.ok(shift <= 0.02, `layout shift ${shift.toFixed(4)} after the chunk landed`);
    });
  });

  test(`367 at ${width}: after the preload, the workspace opens on the composer with no ghost frame`, async () => {
    await withPage(width, async page => {
      await page.goto(base, { waitUntil: "load" });
      const launcher = page.locator("[data-oak-workspace-launcher]");
      await launcher.hover();
      await page.waitForFunction(() => performance.getEntriesByType("resource").some(entry => /OakConversation/.test(entry.name)), null, { timeout: 15000 });
      await page.waitForTimeout(1500);
      await page.evaluate(watchPage);
      await launcher.click();
      await page.locator("#oak-composer-input").waitFor({ timeout: 2000 });
      assert.equal(await page.evaluate(() => window.__oakGhostSeen), false, "the ghost drew after the preload");
    });
  });
}

test("367: a gallery state with a thread is ready only after the conversation drew", async () => {
  await withPage(1280, async page => {
    await openState(page, answerStates()[0]);
    assert.equal(await page.locator(ghost).count(), 0);
    assert.ok(await page.locator(".oak-conversation__viewport").count() > 0);
  });
});

// R3 review: a state with no replay waits for nothing else, so a slow chunk must still hold its ready mark.
test("367: a gallery state is ready only after the conversation drew, even when the chunk is slow", async () => {
  await withPage(1280, async (page, context) => {
    await context.route(CONVERSATION, async route => { await new Promise(resolve => setTimeout(resolve, 3000)); await route.fallback(); });
    await openState(page, "empty");
    assert.equal(await page.locator(ghost).count(), 0, "the gallery said ready while the ghost was drawn");
    assert.equal(await page.locator("#oak-composer-input").count(), 1);
  });
});
