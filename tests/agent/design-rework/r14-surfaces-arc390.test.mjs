import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { arcProbe, insetProbe, tintProbe } from "../premium/arc-probe.mjs";
import { openState, stateIds } from "../premium/gallery.mjs";

// Ticket 413: r14-surfaces.test.mjs split by test so no file runs past about 8 minutes. These hold the 390 arc walk and
// the probes that must be able to fail; the 1280 surface walk stays in tests/agent/premium/r14-surfaces.test.mjs.
const states = stateIds();

// Ticket 25 review r25: at 390 the 32px frame pad left the next-step row's copy 6px from its 48px arc, under the 8px bar.
test("R25 at 390 the next-step row keeps its tile and copy 8px off the 48px arc in every state", async () => {
  const browser = await chromium.launch();
  const failures = [];
  let seen = 0;
  try {
    const queue = [...states];
    await Promise.all(Array.from({ length: 4 }, async () => {
      const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
      for (let state = queue.shift(); state; state = queue.shift()) {
        await openState(page, state);
        await page.waitForTimeout(500);
        if (await page.locator(".oak-next-step").count()) seen++;
        for (const miss of await page.evaluate(arcProbe)) if (miss.startsWith("oak-next-step")) failures.push(`${state}: ${miss}`);
      }
    }));
  } finally { await browser.close(); }
  assert.ok(seen > 10, `${seen} states render a next-step row`);
  assert.deepEqual(failures.sort(), []);
});

// Ticket 134 (review r25b note 1): a truncated line paints only inside the box that clips it, so arcProbe measures the
// visible box. A long hidden tail past the arc passes; the same tail left visible fails.
test("R25 the arc probe measures a truncated line's visible box, not its hidden tail", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    await openState(page, "answer-openui-proposal");
    await page.waitForTimeout(500);
    const tail = "Ask about a resume or job post you have and a very long hidden tail that runs far past the row's right curve";
    await page.evaluate(text => { for (const hint of document.querySelectorAll(".oak-next-step__hint")) hint.textContent = text; }, tail);
    await page.addStyleTag({ content: ".oak-workspace .oak-next-step__hint { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }" });
    await page.waitForTimeout(200);
    const hidden = (await page.evaluate(arcProbe)).filter(miss => miss.startsWith("oak-next-step"));
    assert.deepEqual(hidden, [], "a clipped tail is not ink near the arc");
    // The text column keeps its width (width 0 under flex 1), so the tail spills past the curve instead of widening the row.
    await page.addStyleTag({ content: ".oak-workspace .oak-next-step__hint { overflow: visible !important; } .oak-workspace .oak-next-step__text { width: 0 !important; }" });
    await page.waitForTimeout(200);
    const shown = (await page.evaluate(arcProbe)).filter(miss => miss.startsWith("oak-next-step"));
    assert.ok(shown.length > 0, "the same tail left visible crosses the arc");
  } finally { await browser.close(); }
});

// R15 review (interrogate): the arc probe first skipped capsule frames, filled controls, icons and every answer (answers
// render in a ghost bubble, which the question-bubble filter caught), so it passed with nothing measured. A judge that
// cannot fail is no judge: stripping the padding from an answer's next-step row and from the reasoning header must fail it.
test("R15 the arc probe fails when an answer row's content touches its corner", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const caught = {};
    for (const [state, selector] of [["answer-openui-proposal", ".oak-next-step"], ["tool-running", ".ui-chain-of-thought__header"]]) {
      await openState(page, state);
      await page.waitForTimeout(500);
      assert.deepEqual(await page.evaluate(arcProbe), [], `${state} passes as shipped`);
      await page.addStyleTag({ content: `.oak-workspace ${selector} { padding: 0 !important; }` });
      await page.waitForTimeout(200);
      caught[state] = await page.evaluate(arcProbe);
    }
    for (const [state, misses] of Object.entries(caught)) assert.ok(misses.length > 0, `${state}: the probe catches content on the curve`);
  } finally { await browser.close(); }
});

// R17 (Oak, review v14: "add vertical padding for visual harmony" on 12 cells): the inset probe has to be able to fail. Zeroing
// the top padding of a panel and of an answer's reasoning header must each be caught, while both pass as shipped.
test("R17 the inset probe fails when a panel's top padding is stripped", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const caught = {};
    for (const [state, selector] of [["saved-list", ".oak-saved__inset, .oak-saved__inset .oak-saved__row"], ["contact-menu", ".ui-popover__popup"], ["tool-running", ".ui-chain-of-thought__header"]]) {
      await openState(page, state);
      await page.waitForTimeout(500);
      assert.deepEqual(await page.evaluate(insetProbe), [], `${state} passes as shipped`);
      await page.addStyleTag({ content: `${selector.split(",").map(part => `.oak-workspace ${part.trim()}`).join(", ")} { padding-top: 0 !important; margin-top: 0 !important; }` });
      await page.waitForTimeout(200);
      caught[state] = await page.evaluate(insetProbe);
    }
    for (const [state, misses] of Object.entries(caught)) assert.ok(misses.length > 0, `${state}: the probe catches a stripped top pad`);
  } finally { await browser.close(); }
});

// R18 (Oak, review v15, document-selected: "these minor error thing and gap fix"): the tint probe has to be able to fail. A
// 5% fill on one document row, the very thing that read as a square lighter strip under the list's curve, must be caught,
// while the shipped state passes.
test("R18 the tint probe fails when a row paints a fill inside the list's fill", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await openState(page, "document-selected");
    await page.waitForTimeout(500);
    assert.deepEqual(await page.evaluate(tintProbe), [], "document-selected passes as shipped");
    await page.addStyleTag({ content: ".oak-workspace .oak-documents__section[data-selected] { background: color-mix(in srgb, white 5%, transparent) !important; }" });
    await page.waitForTimeout(200);
    const misses = await page.evaluate(tintProbe);
    assert.ok(misses.some(miss => miss.startsWith("oak-documents__section")), "the probe catches a filled row inside the list");
  } finally { await browser.close(); }
});
