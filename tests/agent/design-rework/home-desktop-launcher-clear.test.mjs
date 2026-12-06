// Ticket 392: on a laptop or desktop the fixed mascot and the centered Oak AI Agent pill clear the value card row on load and at every rest stop.
import { ownServer } from "../support/own-server.mjs";
import { existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const galleryUrl = ownServer(process.env.OAK_GALLERY_URL ?? "http://127.0.0.1:4321");
const noBrowser = existsSync(chromium.executablePath()) || process.env.CI ? false : "no Playwright browser on this runner; the UI suite runs this layout check";
const desktops = [{ width: 1024, height: 768 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }];

async function openHome(browser, viewport) {
  const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
  await page.goto(`${galleryUrl}/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".oak-workspace-launcher .ui-button", { timeout: 20000 });
  await page.waitForTimeout(600);
  return page;
}

function firstScreen() {
  const box = (element) => element.getBoundingClientRect();
  const launcher = [["mascot", box(document.querySelector(".oak-mascot__sprite-button"))], ["pill", box(document.querySelector(".oak-workspace-launcher"))]];
  const say = [...document.querySelectorAll(".hero-copy a, .hero-copy button")].find((element) => /say hi/i.test(element.textContent));
  const problems = [];
  for (const card of document.querySelectorAll(".hero-stage .feature-card")) {
    const title = card.querySelector("h2").textContent.trim();
    const edge = box(card);
    for (const [name, over] of launcher) {
      if (over.left >= edge.right || over.right <= edge.left) continue;
      const gap = Math.max(edge.top - over.bottom, over.top - edge.bottom);
      if (gap < 16) problems.push(`${name} (${Math.round(over.top)}-${Math.round(over.bottom)}) is ${Math.round(gap)}px from "${title}" (${Math.round(edge.top)}-${Math.round(edge.bottom)})`);
    }
  }
  const mascot = launcher[0][1];
  const button = box(say);
  if (mascot.left < button.right && mascot.right > button.left && mascot.top < button.bottom) problems.push(`mascot top ${Math.round(mascot.top)} is over Say Hi (bottom ${Math.round(button.bottom)})`);
  const pill = box(document.querySelector(".oak-workspace-launcher .ui-button"));
  return {
    problems,
    rowTop: Math.round(box(document.querySelector(".hero-stage .feature-card-grid")).top),
    pillCenter: Math.round(pill.left + pill.width / 2),
    pillOnScreen: pill.top >= 0 && pill.bottom <= window.innerHeight && pill.height >= 44,
  };
}

function coverage() {
  const covers = [["mascot", document.querySelector(".oak-mascot__sprite-button")], ["pill", document.querySelector(".oak-workspace-launcher")]];
  const header = document.querySelector(".site-header__inner");
  const hits = [];
  for (const card of document.querySelectorAll(".hero-stage .feature-card")) {
    const title = card.querySelector("h2").textContent.trim();
    for (const [part, text] of [["heading", card.querySelector("h2")], ["body", card.querySelector("p")]]) {
      const box = text.getBoundingClientRect();
      for (const [name, element] of part === "heading" ? [...covers, ["header", header]] : covers) {
        const over = element.getBoundingClientRect();
        if (over.left < box.right && over.right > box.left && over.top < box.bottom && over.bottom > box.top) {
          hits.push(`${name} (${Math.round(over.top)}-${Math.round(over.bottom)}) over "${title}" ${part} (${Math.round(box.top)}-${Math.round(box.bottom)})`);
        }
      }
    }
  }
  return hits;
}

function restUnderHeader(index) {
  const header = document.querySelector(".site-header__inner").getBoundingClientRect().bottom;
  const top = document.querySelectorAll(".hero-stage .feature-card")[index].getBoundingClientRect().top + window.scrollY;
  window.scrollTo(0, top - header - 16);
}

function stopJustPastLauncher() {
  const pill = document.querySelector(".oak-workspace-launcher").getBoundingClientRect();
  const ends = [...document.querySelectorAll(".hero-stage .feature-card p")]
    .map((text) => text.getBoundingClientRect())
    .filter((box) => box.left < pill.right && box.right > pill.left)
    .map((box) => box.bottom + window.scrollY);
  window.scrollTo(0, Math.min(...ends) - pill.top - 24);
}

test("on load at 1024, 1280 and 1440 the mascot and the pill sit at least 16px from every value card, clear of Say Hi, with the card row peeking above the fold", { skip: noBrowser }, async () => {
  const browser = await chromium.launch();
  const problems = [];
  try {
    for (const viewport of desktops) {
      const where = `${viewport.width}x${viewport.height}`;
      const page = await openHome(browser, viewport);
      const load = await page.evaluate(firstScreen);
      problems.push(...load.problems.map((problem) => `${where}: ${problem}`));
      assert.ok(load.rowTop < viewport.height, `${where}: the card row starts on the first screen (${load.rowTop})`);
      assert.ok(Math.abs(load.pillCenter - viewport.width / 2) <= 1, `${where}: the pill stays centered (${load.pillCenter})`);
      assert.ok(load.pillOnScreen, `${where}: the pill stays one click away`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(problems, []);
});

test("scrolling the card row past the launcher, it comes to rest with no card heading or body under the mascot or the pill", { skip: noBrowser }, async () => {
  const browser = await chromium.launch();
  const covered = [];
  try {
    for (const viewport of desktops) {
      const where = `${viewport.width}x${viewport.height}`;
      const page = await openHome(browser, viewport);
      const count = await page.evaluate(() => document.querySelectorAll(".hero-stage .feature-card").length);
      assert.ok(count >= 3, `${where}: the home shows its value cards`);
      const stops = [["just past the launcher", stopJustPastLauncher, undefined], ...[0, Math.floor(count / 2), count - 1].map((index) => [`card ${index + 1} under the header`, restUnderHeader, index])];
      for (const [stop, move, index] of stops) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(200);
        await page.evaluate(move, index);
        await page.waitForTimeout(700);
        covered.push(...(await page.evaluate(coverage)).map((hit) => `${where} ${stop}: ${hit}`));
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(covered, []);
});

test("away from the home, the launcher keeps its 24px dock at 1280", { skip: noBrowser }, async () => {
  const browser = await chromium.launch();
  try {
    for (const path of ["/apps", "/work"]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
      await page.goto(`${galleryUrl}${path}`, { waitUntil: "networkidle" });
      const dock = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--audience-dock-bottom").trim());
      const bottom = await page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--audience-dock-bottom")) || 0));
      assert.ok(bottom === 24 || /^max\(24px/.test(dock), `${path}: dock bottom stays 24px (${dock})`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
