// Ticket 375: on a phone the fixed mascot and the centered Oak AI Agent pill never rest on value card text mid-scroll, and the floating header never rests on a card heading.
import { ownServer } from "../support/own-server.mjs";
import { existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const galleryUrl = ownServer(process.env.OAK_GALLERY_URL ?? "http://127.0.0.1:4321");
const noBrowser = existsSync(chromium.executablePath()) || process.env.CI ? false : "no Playwright browser on this runner; the UI suite runs this layout check";
const phones = [{ width: 375, height: 812 }, { width: 390, height: 844 }, { width: 430, height: 932 }];

function restUnder(index) {
  const header = document.querySelector(".site-header__inner")?.getBoundingClientRect().bottom ?? 0;
  const top = document.querySelectorAll(".hero-stage .feature-card")[index].getBoundingClientRect().top + window.scrollY;
  window.scrollTo(0, top - header - 16);
}

function coverage() {
  const visible = (element) => {
    if (!element || element.closest("[hidden]")) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0.05;
  };
  const pill = document.querySelector(".oak-workspace-launcher");
  const covers = [["mascot", document.querySelector(".oak-mascot__sprite-button")], ["pill", pill]].filter(([, element]) => visible(element));
  const header = document.querySelector(".site-header__inner");
  const hits = [];
  document.querySelectorAll(".hero-stage .feature-card").forEach((card) => {
    const title = card.querySelector("h2").textContent.trim();
    for (const [part, text] of [["heading", card.querySelector("h2")], ["body", card.querySelector("p")]]) {
      const box = text.getBoundingClientRect();
      for (const [name, element] of part === "heading" && visible(header) ? [...covers, ["header", header]] : covers) {
        const over = element.getBoundingClientRect();
        if (over.left < box.right && over.right > box.left && over.top < box.bottom && over.bottom > box.top) {
          hits.push(`${name} (${Math.round(over.top)}-${Math.round(over.bottom)}) over "${title}" ${part} (${Math.round(box.top)}-${Math.round(box.bottom)})`);
        }
      }
    }
  });
  const button = pill?.querySelector(".ui-button")?.getBoundingClientRect();
  return {
    cards: document.querySelectorAll(".hero-stage .feature-card").length,
    shown: covers.map(([name]) => name),
    pillCenter: button ? Math.round(button.left + button.width / 2) : null,
    pillOnScreen: Boolean(button && button.top >= 0 && button.bottom <= window.innerHeight && button.height >= 44),
    hits,
  };
}

test("at rest with the first, middle and last value card under the header, no card heading or body sits under the mascot or the pill, and no card heading under the header", { skip: noBrowser }, async () => {
  const browser = await chromium.launch();
  const covered = [];
  try {
    for (const viewport of phones) {
      const where = `${viewport.width}x${viewport.height}`;
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
      await page.waitForSelector(".oak-workspace-launcher .ui-button", { timeout: 20000 });
      await page.waitForTimeout(600);
      const count = (await page.evaluate(coverage)).cards;
      assert.ok(count >= 3, `${where}: the home shows its value cards`);
      for (const [stop, index] of [["first", 0], ["middle", Math.floor(count / 2)], ["last", count - 1]]) {
        await page.evaluate(restUnder, index);
        await page.waitForTimeout(700);
        const rest = await page.evaluate(coverage);
        for (const name of ["mascot", "pill"]) assert.ok(rest.shown.includes(name), `${where} ${stop}: the ${name} stays on screen`);
        assert.ok(Math.abs(rest.pillCenter - viewport.width / 2) <= 1, `${where} ${stop}: the pill stays centered (${rest.pillCenter})`);
        assert.ok(rest.pillOnScreen, `${where} ${stop}: the pill stays one tap away`);
        covered.push(...rest.hits.map((hit) => `${where} ${stop} card stop: ${hit}`));
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(covered, []);
});
