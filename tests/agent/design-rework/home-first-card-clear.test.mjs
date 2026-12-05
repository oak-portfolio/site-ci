// Ticket 374: on a phone the fixed mascot and the centered Oak AI Agent pill never sit on the first value card's text.
import { ownServer } from "../support/own-server.mjs";
import { existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const galleryUrl = ownServer(process.env.OAK_GALLERY_URL ?? "http://127.0.0.1:4321");
const noBrowser = existsSync(chromium.executablePath()) || process.env.CI ? false : "no Playwright browser on this runner; the UI suite runs this layout check";
const phones = [{ width: 375, height: 812 }, { width: 390, height: 844 }, { width: 430, height: 932 }];

function coverage() {
  const card = document.querySelector(".hero-stage .feature-card");
  const visible = (element) => {
    if (!element) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0.05;
  };
  const named = [
    ["header", document.querySelector(".site-header__inner")],
    ["mascot", document.querySelector(".oak-mascot__sprite-button")],
    ["bubble", document.querySelector(".oak-mascot__bubble")],
    ["pill", document.querySelector(".oak-workspace-launcher")],
  ];
  const covers = named.filter(([, element]) => visible(element) && !element.closest("[hidden]"));
  const hits = [];
  for (const [part, text] of [["heading", card.querySelector("h2")], ["body", card.querySelector("p")]]) {
    const box = text.getBoundingClientRect();
    for (const [name, element] of covers) {
      const over = element.getBoundingClientRect();
      if (over.left < box.right && over.right > box.left && over.top < box.bottom && over.bottom > box.top) {
        hits.push(`${name} (${Math.round(over.top)}-${Math.round(over.bottom)}) over the ${part} (${Math.round(box.top)}-${Math.round(box.bottom)})`);
      }
    }
  }
  return { title: card.querySelector("h2").textContent.trim(), shown: covers.map(([name]) => name), hits };
}

test("the first value card's heading and body are clear of the mascot, bubble, pill and header at load and at the first scroll stop", { skip: noBrowser }, async () => {
  const browser = await chromium.launch();
  const covered = [];
  try {
    for (const viewport of phones) {
      const where = `${viewport.width}x${viewport.height}`;
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
      await page.waitForSelector(".oak-workspace-launcher .ui-button", { timeout: 20000 });
      await page.waitForTimeout(600);
      const atLoad = await page.evaluate(coverage);
      assert.equal(atLoad.title, "Technology as a habit");
      for (const name of ["header", "mascot", "pill"]) assert.ok(atLoad.shown.includes(name), `${where}: the ${name} is on screen`);
      covered.push(...atLoad.hits.map((hit) => `${where} at load: ${hit}`));
      await page.evaluate(() => {
        const header = document.querySelector(".site-header__inner")?.getBoundingClientRect().bottom ?? 0;
        const top = document.querySelector(".hero-stage .feature-card").getBoundingClientRect().top + window.scrollY;
        window.scrollTo(0, top - header - 16);
      });
      await page.waitForTimeout(600);
      covered.push(...(await page.evaluate(coverage)).hits.map((hit) => `${where} at the first scroll stop: ${hit}`));
      await page.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(covered, []);
});

test("at 1280 the value cards stay at least 104px below Say Hi", { skip: noBrowser }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
    const grid = await page.evaluate(() => {
      const say = [...document.querySelectorAll(".hero-copy a, .hero-copy button")].find((element) => /say hi/i.test(element.textContent));
      return Math.round(document.querySelector(".hero-stage .feature-card-grid").getBoundingClientRect().top - say.getBoundingClientRect().bottom);
    });
    assert.ok(grid >= 104, `the desktop gap from Say Hi to the cards never shrinks below 374's 104px (${grid}); ticket 392 moves the row down to clear the launcher`);
    await page.close();
  } finally {
    await browser.close();
  }
});
