import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { openState, stateIds } from "../premium/gallery.mjs";

// Ticket 413: r14-surfaces.test.mjs split by test so no file runs past about 8 minutes. These hold the next-step hint
// widths and the status line; the 1280 surface walk stays in tests/agent/premium/r14-surfaces.test.mjs.

// Ticket 134 (review r25b note 3): at 390 every next-step hint stopped mid-word ("...job you have i...") and the brief hint
// lost "yourself". On a phone the hint wraps whole; at 1280 it stays one line.
test("R25 every next-step hint reads whole at 360, 390 and 430, and on one line at 1280", async () => {
  const browser = await chromium.launch();
  const failures = [];
  const actions = new Set();
  const probe = () => [...document.querySelectorAll(".oak-next-step__hint")].map(hint => ({
    action: hint.closest(".oak-next-step")?.dataset.action, text: hint.textContent,
    cut: hint.scrollWidth > hint.clientWidth,
    lines: Math.round(hint.offsetHeight / parseFloat(getComputedStyle(hint).lineHeight)),
  }));
  try {
    const ids = stateIds(state => /answer|research|role-fit/.test(state.id));
    await Promise.all([360, 390, 430, 1280].map(async width => {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      for (const state of ids) {
        await openState(page, state);
        for (const hint of await page.evaluate(probe)) {
          actions.add(hint.action);
          if (hint.cut) failures.push(`${width} ${state}: "${hint.text}" is cut`);
          if (width === 1280 && hint.lines !== 1) failures.push(`1280 ${state}: "${hint.text}" takes ${hint.lines} lines`);
          if (width < 560 && hint.lines > 2) failures.push(`${width} ${state}: "${hint.text}" takes ${hint.lines} lines`);
        }
      }
      await page.close();
    }));
  } finally { await browser.close(); }
  assert.ok(actions.size >= 3, `hints seen for ${[...actions].join(", ")}`);
  assert.deepEqual([...new Set(failures)].sort(), []);
});

// RETRO Q24 round 14 pass 2: on steveoak.com an account notice ("Sign in again to continue...") sat at the window's left
// edge, 256px outside the reading column, because no gallery state renders an .oak-workspace__status line (contact,
// error, save and account notices all use it). This places one where OakConversation renders it, beside the message box,
// and holds its text to the message box's column at full width and at full screen.
test("R14 a workspace status line reads in the message box's column", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const misses = [];
    for (const state of ["empty", "answer-sourced", "sign-in-again"]) {
      await openState(page, state);
      await page.waitForTimeout(400);
      const gap = await page.evaluate(() => {
        const composer = document.querySelector(".oak-composer");
        const line = Object.assign(document.createElement("p"), { className: "oak-workspace__status", textContent: "Sign in again to continue. Your draft is still here." });
        composer.parentElement.insertBefore(line, composer);
        const range = document.createRange(); range.selectNodeContents(line);
        return Math.round(range.getBoundingClientRect().left - document.querySelector(".oak-composer__surface").getBoundingClientRect().left);
      });
      if (gap < 0 || gap > 40) misses.push(`${state}: status text starts ${gap}px from the message box`);
    }
    assert.deepEqual(misses, []);
  } finally { await browser.close(); }
});
