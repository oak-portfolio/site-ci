import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { galleryUrl, openState } from "../premium/gallery.mjs";

// Ticket 189 (gallery on OAK_GALLERY_URL): m5/m6 keyboard findings M5 (Turnstile layer), M1 (timeline lanes).
const widths = [1280, 390];
const where = () => {
  const node = document.activeElement;
  return { inside: Boolean(node?.closest("[role=dialog]")), name: `${node?.tagName} ${node?.getAttribute("aria-label") ?? node?.textContent?.trim().slice(0, 24) ?? ""}` };
};
const walk = async (page, key, presses = 30) => {
  const out = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(key);
    out.push(await page.evaluate(where));
  }
  return out;
};
const outside = stops => stops.filter(stop => !stop.inside).map(stop => stop.name);
const visits = (stops, name) => stops.some(stop => stop.name.includes(name));
test("ticket 192: the Turnstile layer and the header menu share one Tab wrap with one focusable selector", () => {
  const helper = readFileSync(new URL("../../../src/lib/oakFocusWrap.ts", import.meta.url), "utf8");
  assert.match(helper, /\[tabindex\]/, "the shared selector catches tabindex rows");
  for (const file of ["src/components/agent/OakTurnstile.tsx", "src/components/SiteHeader.tsx"]) {
    const source = readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");
    assert.match(source, /from "@\/lib\/oakFocusWrap"/, `${file} uses the shared wrap`);
    assert.doesNotMatch(source, /a\[href\], button/, `${file} keeps no selector of its own`);
  }
});

test("r192 P2: focusStops leaves out disabled, fieldset-disabled, hidden and tabindex=-1 elements", async () => {
  const { transformSync } = await import("esbuild");
  const { code } = transformSync(readFileSync(new URL("../../../src/lib/oakFocusWrap.ts", import.meta.url), "utf8"), { loader: "ts", format: "iife", globalName: "wrap" });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div id="root"><button id="a">a</button><button id="d" disabled tabindex="0">d</button>
      <fieldset disabled><input id="f"></fieldset><input id="h" style="visibility:hidden"><input id="c" style="visibility:collapse"><div id="n" tabindex="-1">n</div>
      <button id="g" hidden>g</button><span style="display:none"><a id="x" href="#">x</a></span><div inert><button id="i">i</button></div>
      <div id="r" tabindex="0">r</div><button id="z">z</button></div>`);
    await page.addScriptTag({ content: code });
    const ids = await page.evaluate(() => window.wrap.focusStops(document.getElementById("root")).map(node => node.id));
    assert.deepEqual(ids, ["a", "r", "z"]);
    // Safari before 17.4 has no checkVisibility: the wrap falls back to client rects instead of throwing on Tab (land-14 review).
    const old = await page.evaluate(() => { delete Element.prototype.checkVisibility; try { return window.wrap.focusStops(document.getElementById("root")).map(node => node.id); } catch (error) { return String(error); } });
    assert.deepEqual(old, ["a", "r", "z"], "without checkVisibility the fallback still drops visibility:hidden and collapse, and nothing throws (r194 N1, r197b N3)");
  } finally { await browser.close(); }
});

test("land-64: focusStops keeps a details summary as a stop, so the agent's Tab wrap can reach the funding paste disclosure", async () => {
  const { transformSync } = await import("esbuild");
  const { code } = transformSync(readFileSync(new URL("../../../src/lib/oakFocusWrap.ts", import.meta.url), "utf8"), { loader: "ts", format: "iife", globalName: "wrap" });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div id="root"><button id="a">a</button><details><summary id="s">s</summary><input id="in"></details>
      <details><summary id="t">t</summary><details><summary id="hid">hid</summary></details></details></div>`);
    await page.addScriptTag({ content: code });
    const ids = await page.evaluate(() => window.wrap.focusStops(document.getElementById("root")).map(node => node.id));
    assert.deepEqual(ids, ["a", "s", "t"], "summaries are stops; a summary inside a closed details is not");
  } finally { await browser.close(); }
});

test("Turnstile layer: with a stand-in widget frame, 30 Tab and 30 Shift+Tab presses never leave the dialog", async () => {
  const browser = await chromium.launch();
  try {
    for (const width of widths) {
      const page = await (await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 }, reducedMotion: "reduce" })).newPage();
      await openState(page, "verification", { settle: 300 });
      await page.evaluate(() => {
        const frame = document.createElement("iframe");
        frame.title = "Widget containing a Cloudflare security challenge";
        frame.src = "data:text/html,<div tabindex=0>a</div><div tabindex=0>b</div><input type=checkbox aria-label=verify>";
        document.querySelector(".oak-verification__placeholder").replaceWith(frame);
      });
      const layer = page.locator(".oak-verification[data-visible=true]");
      assert.ok(await layer.getAttribute("aria-labelledby"), `${width}: the check layer has a name`);
      assert.equal(await page.evaluate(() => document.activeElement?.closest(".oak-verification") !== null), true, `${width}: focus starts in the layer`);
      for (const key of ["Tab", "Shift+Tab"]) {
        const stops = await walk(page, key);
        assert.deepEqual(outside(stops), [], `${width}: ${key} stays in the dialog`);
        assert.ok(visits(stops, "Cancel") && visits(stops, "IFRAME"), `${width}: ${key} reaches the widget and Cancel`);
      }
      await page.context().close();
    }
  } finally { await browser.close(); }
});

test("timeline lanes: each lane's accessible text carries its dates", async () => {
  const browser = await chromium.launch();
  try {
    for (const id of ["timeline-lanes-2", "timeline-lanes-5"]) {
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
      await openState(page, id, { settle: 300 });
      const lanes = await page.locator(".oak-lanes__lane").all();
      assert.ok(lanes.length >= 2, `${id}: the lanes drew`);
      for (const lane of lanes) {
        const heard = await lane.ariaSnapshot();
        assert.match(heard, /[A-Z][a-z]{2} \d{4}/, `${id}: a lane reads a month and year (${heard})`);
      }
      await page.context().close();
    }
  } finally { await browser.close(); }
});

test("204 N3: the workspace status region is mounted before a 401 and only its text changes; the failure line names the next step", async () => {
  const browser = await chromium.launch();
  try {
    for (const width of widths) {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 }, reducedMotion: "reduce" });
      await context.route(/\/api\/oak\/chat/, route => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "invalid-session" }) }));
      const page = await context.newPage();
      await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
      await page.locator("[data-oak-workspace-launcher]").first().focus();
      await page.keyboard.press("Enter");
      const box = page.getByRole("textbox", { name: "Message Oak AI Agent" });
      await box.waitFor();
      await page.evaluate(() => { window.__region = document.querySelector("[role=dialog] .oak-workspace__live[aria-live=polite]"); });
      assert.equal(await page.evaluate(() => window.__region?.textContent.trim() ?? null), "", `${width}: an empty polite region is mounted before the send`);
      await box.fill("How does Steve build agents?");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => /Sign in again/.test(window.__region?.textContent ?? ""), null, { timeout: 5000 });
      assert.ok(await page.evaluate(() => window.__region.isConnected), `${width}: the same region carries the notice`);
      const line = await page.evaluate(() => [...document.querySelectorAll("[role=dialog] .sr-only")].map(node => node.textContent).find(text => /Answer failed/.test(text)) ?? "");
      assert.match(line, /Answer failed\. This answer stopped before it finished\. Your question is back in the message box\./, `${width}: the failure line names what happened and what next`);
      await context.close();
    }
  } finally { await browser.close(); }
});

const agentStop = () => {
  const node = document.activeElement;
  return { name: `${node?.tagName} ${node?.getAttribute("aria-label") ?? node?.textContent?.trim().slice(0, 24) ?? ""}`,
    stray: !node?.closest("[role=dialog]") || node === document.body || node.hasAttribute("data-base-ui-focus-guard")
      || node.classList.contains("skip-link") || Boolean(node.closest("[aria-hidden=true]")) };
};
const agentWalk = async (page, key, presses = 8) => {
  const out = [];
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(key);
    out.push(await page.evaluate(agentStop));
  }
  return out;
};
const keyboardOpen = async (browser, width) => {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
  for (let i = 0; i < 6 && (await page.evaluate(() => document.activeElement?.textContent?.trim())) !== "Skip to Oak AI Agent"; i++) await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Skip to Oak AI Agent", `${width}: Tab reaches the skip link`);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Message Oak AI Agent" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Message Oak AI Agent", `${width}: a keyboard open starts in the message box`);
  return { context, page };
};

test("425: after a keyboard open from the skip link, 8 Tab presses from the message box stay in the agent, never on BODY, a focus guard or a hidden skip link", async () => {
  const browser = await chromium.launch();
  try {
    for (const width of widths) {
      const { context, page } = await keyboardOpen(browser, width);
      const stops = await agentWalk(page, "Tab");
      assert.deepEqual(stops.filter(stop => stop.stray).map(stop => stop.name), [], `${width}: every Tab stop is inside the agent (${stops.map(stop => stop.name).join(" > ")})`);
      assert.ok(visits(stops, "Contact Steve"), `${width}: Tab past Send wraps to the agent's first control`);
      await context.close();
    }
  } finally { await browser.close(); }
});

test("425: after a keyboard open, 8 Shift+Tab presses from the agent's first control stay in the agent at 1280 and 390", async () => {
  const browser = await chromium.launch();
  try {
    for (const width of widths) {
      const { context, page } = await keyboardOpen(browser, width);
      await page.getByRole("dialog").getByRole("button", { name: "Contact Steve" }).focus();
      const stops = await agentWalk(page, "Shift+Tab");
      assert.deepEqual(stops.filter(stop => stop.stray).map(stop => stop.name), [], `${width}: every Shift+Tab stop is inside the agent (${stops.map(stop => stop.name).join(" > ")})`);
      assert.ok(visits(stops, "Send") && visits(stops, "Message Oak AI Agent"), `${width}: Shift+Tab before the first control wraps to Send and walks back up`);
      await context.close();
    }
  } finally { await browser.close(); }
});

// Ticket 824: search left both headers with its shortcut, and the gallery page left with its play dialog.
const sized = width => ({ viewport: { width, height: width === 390 ? 844 : 800 }, reducedMotion: "reduce" });
const searchControls = (page, header) => {
  const scope = page.locator(header);
  return scope.getByRole("button", { name: /search/i, includeHidden: true })
    .or(scope.getByRole("link", { name: /search/i, includeHidden: true }))
    .or(scope.getByRole("searchbox", { includeHidden: true })).count();
};
const openAgent = async page => {
  await page.locator("[data-oak-workspace-launcher]").first().click();
  await page.getByRole("textbox", { name: "Message Oak AI Agent" }).waitFor();
  await page.waitForTimeout(300);
};
const shownDialogs = page => page.locator("[role=dialog]:visible").count();
const pressShortcuts = async page => {
  for (const key of ["Meta+k", "Control+k"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(400);
  }
};

test("824: neither the site header nor the agent header holds a Search control at 390, 768 and 1280", async () => {
  const browser = await chromium.launch();
  try {
    for (const width of [390, 768, 1280]) {
      const context = await browser.newContext(sized(width));
      const page = await context.newPage();
      await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
      assert.ok(await page.locator(".site-header").count(), `${width}: the site header drew`);
      assert.equal(await searchControls(page, ".site-header"), 0, `${width}: the site header holds no Search control`);
      await openAgent(page);
      assert.ok(await page.locator(".oak-workspace__header").count(), `${width}: the agent header drew`);
      assert.equal(await searchControls(page, ".oak-workspace__header"), 0, `${width}: the agent header holds no Search control`);
      await context.close();
    }
  } finally { await browser.close(); }
});

test("824: Cmd K and Ctrl K open nothing on the home page, on a work page and inside the agent", async () => {
  const browser = await chromium.launch();
  try {
    for (const width of widths) {
      const context = await browser.newContext(sized(width));
      const page = await context.newPage();
      for (const path of ["/work/agentic-brain", "/"]) {
        await page.goto(`${galleryUrl}${path}`, { waitUntil: "networkidle" });
        await pressShortcuts(page);
        assert.equal(await shownDialogs(page), 0, `${width} ${path}: no dialog opens`);
      }
      await openAgent(page);
      const open = await shownDialogs(page);
      await pressShortcuts(page);
      assert.equal(await shownDialogs(page), open, `${width}: no dialog opens inside the agent`);
      assert.equal(await page.getByRole("combobox").count(), 0, `${width}: no search field opens inside the agent`);
      await context.close();
    }
  } finally { await browser.close(); }
});

test("824: /gallery and its paged routes return the site's not-found page, and the agent's empty state links to no gallery", async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(sized(1280));
    const page = await context.newPage();
    for (const path of ["/gallery", "/gallery/", "/gallery/2"]) {
      const response = await page.goto(`${galleryUrl}${path}`, { waitUntil: "domcontentloaded" });
      assert.equal(response.status(), 404, `${path} answers 404`);
      await page.getByRole("heading", { name: "This page is not here." }).waitFor();
    }
    await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
    await openAgent(page);
    assert.ok(await page.locator(".oak-conversation__starters [data-slot=suggestion]").count(), "the task starters drew");
    assert.equal(await page.locator('.oak-workspace a[href*="/gallery"]').count(), 0, "the empty state links to no gallery");
    await context.close();
  } finally { await browser.close(); }
});
