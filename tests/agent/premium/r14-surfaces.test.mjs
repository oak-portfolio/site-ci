import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { arcProbe, equalHeightProbe, insetProbe, slackProbe, tintProbe } from "./arc-probe.mjs";
import { openState, stateIds } from "./gallery.mjs";
// contact-menu carries the popover inset check. Ticket 413: the other R14 to R25 tests run from tests/agent/design-rework/r14-surfaces-*.test.mjs.

// RETRO Q24 round 14, line 1: Oak flagged corners and insets on 10 cells for the second to fourth time in review v11. Each
// earlier fix patched the flagged selectors (a 24px card step in R11, a 40px shell on six selectors in R12), and the R12
// check measured 13 states, parent against child only. A probe of all 95 gallery states found 191 frames at 24px beside
// 15 at 40px (a 24px dropzone over a 40px paste box), copy 16px inside 40px curves, and bordered gray wells in gray frames.
// This walks every gallery state and holds the four surface rules from the R14 role block in oakAgent.css.
const states = stateIds();
const FRAME = 48;

const measure = FRAME => {
  const css = node => getComputedStyle(node);
  const clear = color => /rgba\(0, 0, 0, 0\)|transparent/.test(color);
  const bordered = node => { const s = css(node); return parseFloat(s.borderTopWidth) > 0 && /^(solid|dashed)$/.test(s.borderTopStyle) && !/, 0\)$/.test(s.borderTopColor); };
  const framed = node => !clear(css(node).backgroundColor) || bordered(node);
  const name = node => String(node.className).split(" ")[0] || node.tagName.toLowerCase();
  // A user's question bubble (not the ghost bubble that holds answers), the composer's inner action bar and dialog scrims are not reading-column frames.
  const skip = node => node.matches(".ui-bubble:not(.ui-bubble--ghost), .ui-bubble:not(.ui-bubble--ghost) *, .ui-dialog__backdrop, .oak-composer__surface *, [role=tooltip], .oak-workspace__header *");
  const root = document.querySelector(".oak-workspace");
  const frames = [];
  for (const node of root?.querySelectorAll("*") ?? []) {
    const box = node.getBoundingClientRect();
    if (box.width < 120 || box.height < 40 || !framed(node) || skip(node) || css(node).visibility === "hidden") continue;
    const r = parseFloat(css(node).borderTopLeftRadius);
    if (r >= box.height / 2 - 1) continue;
    let up = node.parentElement;
    while (up && up !== root && !(framed(up) && up.getBoundingClientRect().width > box.width + 4)) up = up.parentElement;
    frames.push({ node, box, r, parent: up && up !== root ? up : null });
  }
  const out = [];
  for (const { node, box, r, parent } of frames) {
    const id = name(node);
    if (!parent && box.width > 300 && box.height > 64 && r && Math.abs(r - FRAME) > 1) out.push(`top-level ${id} is ${r}px, frames are ${FRAME}px`);
    if (parent) {
      const pr = parseFloat(css(parent).borderTopLeftRadius), pb = parent.getBoundingClientRect();
      const inset = Math.round(Math.min(box.left - pb.left, pb.right - box.right, box.top - pb.top, pb.bottom - box.bottom));
      const want = Math.max(16, pr - inset);
      if (inset <= pr && Math.abs(r - want) > 4) out.push(`${name(parent)} ${pr}px holds ${id} ${r}px at ${inset}px (want ${want})`);
      if (bordered(node) && !clear(css(node).backgroundColor) && !clear(css(parent).backgroundColor) && !node.matches(":focus-within"))
        out.push(`${id} has a border on gray inside ${name(parent)}`);
    }
    if (r >= 32) {
      for (const child of node.querySelectorAll("p, h2, h3, label, li, span")) {
        if (child.closest(".ui-button, .ui-badge, .ui-attachment-dropzone, [data-slot=badge]") || !child.childNodes.length) continue;
        const text = [...child.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
        if (!text) continue;
        const range = document.createRange(); range.selectNodeContents(text);
        const rb = range.getBoundingClientRect();
        if (!rb.width || rb.top - box.top > r || box.bottom - rb.bottom > r) continue;
        const inset = Math.round(rb.left - box.left);
        if (inset >= 0 && inset < 20) { out.push(`${id} ${r}px has text "${text.textContent.trim().slice(0, 24)}" ${inset}px from its curve`); break; }
      }
    }
  }
  const groups = new Map();
  // Frames side by side in one column share a corner and an edge: all bordered or none (review v11, question-draft).
  // The Contact card's 1px ring (DESIGN.md, the ring's one use in an answer) is decoration drawn by ::before, neither a border nor
  // none, so like the message box it sits out of the edge comparison (beside bordered blocks in a bridge, beside the bare dialog in focus).
  for (const { node, box, r, parent } of frames) if (box.width > 400 && r) groups.set(parent, [...(groups.get(parent) ?? []), { id: name(node), r, edge: node.matches(".oak-composer__surface, .oak-contact-card") ? null : bordered(node) }]);
  for (const kids of groups.values()) {
    if (new Set(kids.map(k => k.r)).size > 1) out.push(`siblings differ: ${kids.map(k => `${k.id}:${k.r}`).join(" ")}`);
    if (new Set(kids.map(k => k.edge).filter(edge => edge !== null)).size > 1) out.push(`sibling edges differ: ${kids.map(k => `${k.id}:${k.edge ? "border" : "none"}`).join(" ")}`);
  }
  return [...new Set(out)];
};

test("R14 every gallery state keeps frames, insets, borders and siblings on the surface roles", async () => {
  const browser = await chromium.launch();
  const failures = [];
  try {
    const queue = [...states];
    await Promise.all(Array.from({ length: 4 }, async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      for (let state = queue.shift(); state; state = queue.shift()) {
        await openState(page, state);
        await page.waitForTimeout(500);
        // A state still easing in (document-parsing's steps) measures uneven insets mid-motion: wait for finite animations, at most 3 s.
        await page.evaluate(() => Promise.race([
          Promise.all(document.getAnimations().filter(animation => animation.playState === "running"
            && Number.isFinite(animation.effect?.getComputedTiming?.().endTime ?? Infinity)).map(animation => animation.finished.catch(() => {}))),
          new Promise(resolve => setTimeout(resolve, 3000)),
        ]));
        for (const miss of await page.evaluate(measure, FRAME)) failures.push(`${state}: ${miss}`);
        // R15: content clears every 20px+ corner arc by 8px or more.
        for (const miss of await page.evaluate(arcProbe)) failures.push(`${state}: ${miss}`);
        // R17: the four gaps of every frame reach its role pad, and top matches bottom.
        for (const miss of await page.evaluate(insetProbe)) failures.push(`${state}: ${miss}`);
        // R18: no square fill inside a filled frame (tint in tint).
        for (const miss of await page.evaluate(tintProbe)) failures.push(`${state}: ${miss}`);
        // R19: framed siblings side by side in one row share one height.
        for (const miss of await page.evaluate(equalHeightProbe)) failures.push(`${state}: ${miss}`);
        // RETRO Q24 rounds 27j to 27n: no Stats tile holds a stretched empty run.
        for (const miss of await slackProbe(page)) failures.push(`${state}: ${miss}`);
      }
    }));
  } finally { await browser.close(); }
  if (failures.length) process.stderr.write(`${failures.sort().join("\n")}\n`);
  assert.equal(FRAME, 48);
  assert.deepEqual(failures.sort(), []);
});
