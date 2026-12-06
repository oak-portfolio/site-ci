// Ticket 385: Google refuses a sponsored answer for billing or a daily quota, and the Worker pauses sponsored answers in its
// cleanup step, after the turn's error part has reached the visitor. That first refused visitor sees the calm paused card
// (the banner's words) on the turn instead of Retry, with no reload. A turn that fails for any other reason keeps Retry.
// The pause used none of the visitor's answers and returns on no clock, so its card never says either (f385).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { ownServer } from "../support/own-server.mjs";
import { createLoader, loadTsx, stubSets } from "./load-tsx.mjs";

const galleryUrl = ownServer(process.env.OAK_GALLERY_URL ?? "http://127.0.0.1:4321");
const status = (remaining, refillsAt = null) => ({ configured: false, kind: "guest", phase: "guest", role: "visitor", publishableKey: null, purpose: null,
  allowance: { answers: { limit: 6, remaining, refillsAt }, window: { completed: 6 - remaining, pending: 0, limit: 100, remaining: 100 - (6 - remaining) } } });
const { oakPausedBannerView } = createLoader({ use: [stubSets.icons], interop: true })("src/components/agent/OakPausedBanner.tsx");
const { collectOakOutputAnnouncements, oakOutputUnitKeys } = loadTsx("src/components/agent/OakTranscript.tsx");
const pausedView = oakPausedBannerView(status(0));

/** Asks one question whose stream ends on the Worker's provider-failure error part; `remainingAfter(ms)` is the status the
 * Worker reports `ms` after that error part was sent. `exhausted` instead refuses the ask as a spent allowance (429).
 * `pausedBody` is the Worker's 429 body for every later ask, which the paused ledger refuses before any model runs. */
async function refusedTurn({ width, height }, remainingAfter, run, { exhausted = null, pausedBody = null } = {}) {
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    let endedAt = null;
    let asks = 0;
    await page.route("**/api/oak/auth/status*", route => route.fulfill({ status: 200, contentType: "application/json",
      body: JSON.stringify(exhausted && endedAt !== null ? exhausted : status(endedAt === null ? 6 : remainingAfter(Date.now() - endedAt))) }));
    await page.route("**/api/oak/chat**", async route => {
      const turn = JSON.parse(route.request().postData()).turn;
      asks += 1;
      if (pausedBody && asks > 1) return route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify(pausedBody) });
      if (exhausted) {
        endedAt = Date.now();
        return route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "allowance-exhausted" }) });
      }
      const chunks = [{ type: "start", messageId: turn.requestId }, { type: "error", errorText: "The answer could not finish. Please retry explicitly." }];
      await route.fulfill({ status: 200, headers: { "X-Oak-Request-Id": turn.requestId, "x-vercel-ai-ui-message-stream": "v1", "content-type": "text/event-stream" },
        body: `${chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n` });
      endedAt = Date.now();
    });
    await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Oak AI Agent" }).last().click();
    const box = page.locator(".oak-workspace textarea");
    await box.waitFor();
    await box.fill("What did Steve own on EcoSmartLoop?");
    await box.press("Enter");
    const card = page.locator(".oak-workspace .oak-turn__stopped").last();
    await card.waitFor({ timeout: 15000 });
    await run(page, card);
    assert.deepEqual(errors.filter(error => !/Failed to load resource/.test(error)), [], "no page errors");
  } finally {
    await browser.close();
  }
}

const read = card => card.evaluate(node => ({
  title: node.querySelector(".oak-turn__stopped-title")?.textContent.trim(),
  detail: node.querySelector(".oak-turn__stopped-detail")?.textContent.trim(),
  tone: node.dataset.tone,
  actions: [...node.querySelectorAll(".oak-turn__stopped-actions :is(button, a)")].map(action => action.getAttribute("aria-label") ?? action.textContent.trim()),
}));

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test(`385 the turn Google refused shows the paused card, not Retry, once the Worker pauses answers (${viewport.width})`, () =>
    refusedTurn(viewport, () => 0, async (page, card) => {
      await card.locator(".oak-turn__stopped-title", { hasText: pausedView.title }).waitFor({ timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(500);
      const shown = await read(card);
      assert.equal(shown.title, pausedView.title, "the refused turn has the paused banner's title");
      assert.equal(shown.detail, pausedView.detail, "and the paused banner's detail");
      for (const phrase of ["You have used", "every 4 hours"]) {
        assert.ok(!`${shown.title} ${shown.detail}`.includes(phrase), `a pause used none of the visitor's answers and returns on no clock ("${phrase}")`);
      }
      assert.equal(shown.tone, "limit", "the calm limit tone");
      assert.ok(shown.actions.some(action => /contact steve/i.test(action)), `Contact Steve is offered (${shown.actions.join(", ")})`);
      assert.ok(!shown.actions.some(action => /retry/i.test(action)), `no Retry on the refused turn (${shown.actions.join(", ")})`);
      assert.equal(await page.locator(".oak-workspace").getByRole("button", { name: /retry/i }).count(), 0, "no Retry anywhere in the chat");
      if (process.env.OAK_385_SHOTS) await page.screenshot({ path: `${process.env.OAK_385_SHOTS}/paused-fixed-${viewport.width}.png` });
    }));

  test(`393 the refused turn keeps its paused card after the pause lifts, through a new question and a reopen (${viewport.width})`, () => {
    let lifted = false;
    return refusedTurn(viewport, () => lifted ? 6 : 0, async (page, card) => {
      const refused = page.locator(".oak-workspace .oak-turn__stopped").first();
      const expectPaused = async (moment) => {
        const shown = await read(refused);
        assert.equal(shown.title, pausedView.title, `${moment}: the refused turn still says answers are paused`);
        assert.equal(shown.detail, pausedView.detail, `${moment}: and keeps the paused detail`);
        assert.ok(shown.actions.some(action => /contact steve/i.test(action)), `${moment}: Contact Steve is offered (${shown.actions.join(", ")})`);
        assert.ok(!shown.actions.some(action => /retry/i.test(action)), `${moment}: no Retry on the refused turn (${shown.actions.join(", ")})`);
      };
      await card.locator(".oak-turn__stopped-title", { hasText: pausedView.title }).waitFor({ timeout: 6000 });
      lifted = true;
      const box = page.locator(".oak-workspace textarea");
      await box.fill("Which tools did Steve use on EcoSmartLoop?");
      await box.press("Enter");
      await page.locator(".oak-workspace .oak-turn__stopped").nth(1).waitFor({ timeout: 15000 });
      await page.waitForTimeout(3500);
      await expectPaused("after the lift and a new question");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
      await page.getByRole("button", { name: "Oak AI Agent" }).last().click();
      await refused.waitFor({ timeout: 6000 });
      await page.waitForTimeout(2000);
      await expectPaused("after close and reopen");
      if (process.env.OAK_393_SHOTS) await page.screenshot({ path: `${process.env.OAK_393_SHOTS}/lifted-${viewport.width}.png` });
    });
  });

  test(`399 a kept paused card shrinks to the slim stopped row once a later turn answers; the newest keeps the full card (${viewport.width})`, () => {
    let lifted = false;
    return refusedTurn(viewport, () => lifted ? 6 : 0, async (page, card) => {
      const height = locator => locator.evaluate(node => node.getBoundingClientRect().height);
      await card.locator(".oak-turn__stopped-title", { hasText: pausedView.title }).waitFor({ timeout: 6000 });
      await page.waitForTimeout(500);
      const newest = await height(card);
      lifted = true;
      const box = page.locator(".oak-workspace textarea");
      await box.fill("Which tools did Steve use on EcoSmartLoop?");
      await box.press("Enter");
      const kept = page.locator(".oak-workspace .oak-turn__stopped").first();
      const slim = page.locator(".oak-workspace .oak-turn__stopped").nth(1);
      await slim.waitFor({ timeout: 15000 });
      await page.waitForTimeout(3500);
      if (process.env.OAK_399_SHOTS) {
        await kept.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${process.env.OAK_399_SHOTS}/kept-${viewport.width}.png` });
      }
      const shown = await read(kept);
      assert.equal(shown.title, pausedView.title, "the kept card keeps the paused title");
      assert.equal(shown.detail, pausedView.detail, "and the paused detail");
      assert.ok(shown.actions.some(action => /contact steve/i.test(action)), `Contact Steve stays (${shown.actions.join(", ")})`);
      assert.ok(!shown.actions.some(action => /retry/i.test(action)), `no Retry on the kept card (${shown.actions.join(", ")})`);
      const [keptHeight, slimHeight] = [await height(kept), await height(slim)];
      assert.ok(keptHeight <= slimHeight + 4, `the kept paused card (${keptHeight}px) is no taller than the slim stopped row (${slimHeight}px)`);
      assert.ok(newest > slimHeight + 4, `the newest paused card kept the full card (${newest}px against the row's ${slimHeight}px)`);
    });
  });

  // Ticket 405: the paused ledger refuses the next ask before any model runs. The body is the Worker's own: today's Worker
  // sends the daily pool's reason with no reset time (provider-pause-371.test.ts T371-3), the next names the pause.
  for (const pausedBody of [{ error: "budget-paused" }, { error: "answers-paused" }]) {
    test(`405 a send while answers are paused keeps the paused card, through the lift (${pausedBody.error}, ${viewport.width})`, () => {
      let lifted = false;
      return refusedTurn(viewport, () => lifted ? 6 : 0, async (page, card) => {
        await card.locator(".oak-turn__stopped-title", { hasText: pausedView.title }).waitFor({ timeout: 6000 });
        const box = page.locator(".oak-workspace textarea");
        await box.fill("Which tools did Steve use on EcoSmartLoop?");
        await box.press("Enter");
        await page.waitForTimeout(3500);
        const cards = page.locator(".oak-workspace .oak-turn__stopped");
        const expectPaused = async (moment) => {
          const titles = await cards.evaluateAll(nodes => nodes.map(node => node.querySelector(".oak-turn__stopped-title")?.textContent.trim()));
          assert.ok(titles.every(title => title === pausedView.title), `${moment}: every stopped card says answers are paused (${titles.join(" | ")})`);
          const shown = await read(cards.last());
          assert.ok(!/tomorrow|next month|back at/i.test(shown.detail), `${moment}: a pause names no reset time (${shown.detail})`);
          assert.equal(shown.tone, "limit", `${moment}: the calm limit tone`);
          assert.ok(shown.actions.some(action => /contact steve/i.test(action)), `${moment}: Contact Steve is offered (${shown.actions.join(", ")})`);
          assert.equal(await page.locator(".oak-workspace").getByRole("button", { name: /retry/i }).count(), 0, `${moment}: no Retry anywhere in the chat`);
          assert.equal(await box.inputValue(), "Which tools did Steve use on EcoSmartLoop?", `${moment}: the repeat refusal gives the question back (Q16-D2)`);
        };
        await expectPaused("after the paused second send");
        if (process.env.OAK_405_SHOTS) await page.screenshot({ path: `${process.env.OAK_405_SHOTS}/paused-second-send-${pausedBody.error}-${viewport.width}.png` });
        lifted = true;
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
        await page.getByRole("button", { name: "Oak AI Agent" }).last().click();
        await cards.last().waitFor({ timeout: 6000 });
        await page.waitForTimeout(2000);
        await expectPaused("after the pause lifts");
      }, { pausedBody });
    });
  }

  test(`385 a real spent allowance keeps the allowance card and its refill clock (${viewport.width})`, () => {
    const refillsAt = Date.now() + 2 * 60 * 60 * 1000;
    return refusedTurn(viewport, () => 0, async (page, card) => {
      await page.waitForTimeout(3500);
      const shown = await read(card);
      assert.equal(shown.title, "You have used the answers available for now.");
      // Ticket 381: the clock is the Worker's reset time, and the card takes a grant code in place.
      const back = await page.evaluate(at => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), refillsAt);
      assert.equal(shown.detail, `Next answer back at ${back}.`);
      assert.equal(await card.getByLabel("Grant code from Steve").count(), 1, "the spent card takes a grant code");
      assert.ok(!shown.actions.some(action => /retry/i.test(action)), "no Retry on a spent allowance");
      if (process.env.OAK_385_SHOTS) await page.screenshot({ path: `${process.env.OAK_385_SHOTS}/exhausted-${viewport.width}.png` });
    }, { exhausted: status(0, refillsAt) });
  });
}

test("385 a turn that fails for another reason keeps Retry, even while its answer is still held for a beat", () =>
  // The Worker gives a failed turn's answer back in its cleanup step: the read right after the error can show none left.
  refusedTurn({ width: 1280, height: 900 }, elapsed => elapsed < 1500 ? 0 : 1, async (page, card) => {
    await page.waitForTimeout(4000);
    const shown = await read(card);
    assert.equal(shown.title, "This answer stopped before it finished.", "the ordinary stopped card");
    assert.ok(shown.actions.some(action => /retry/i.test(action)) ||
      await page.locator(".oak-workspace").getByRole("button", { name: /retry/i }).count() > 0, "Retry is offered");
  }));

test("393 the live region says the pause once, when the turn becomes paused, and not again on reopen", () => {
  const failed = { id: "a1", role: "assistant", state: "failed", text: "", answer: null, cards: [], usage: null, page: "/", steps: [] };
  const paused = { ...failed, failure: "answers-paused" };
  const announced = new Set();
  assert.equal(collectOakOutputAnnouncements([failed], announced),
    "Answer failed. This answer stopped before it finished. Your question is back in the message box.");
  assert.equal(collectOakOutputAnnouncements([paused], announced), pausedView.title);
  assert.equal(collectOakOutputAnnouncements([paused], announced), "", "said once");
  assert.equal(collectOakOutputAnnouncements([paused], new Set(oakOutputUnitKeys([paused]))), "", "a reopened workspace does not say it again");
  assert.equal(collectOakOutputAnnouncements([paused], new Set()), `Answer failed. ${pausedView.title}`,
    "a turn paused when it failed is said once, with its paused title");
});
