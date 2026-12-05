import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTsx } from "./design-rework/load-tsx.mjs";

globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const status = (remaining, refillsAt = null) => ({ kind: "guest", configured: true,
  allowance: { answers: { limit: 6, remaining, refillsAt }, window: { completed: 10, pending: 0, limit: 100, remaining: 90 } } });

test("381: the funding control offers no OpenRouter option", () => {
  const { OakFundingControl } = loadTsx("src/components/agent/OakFundingControl.tsx");
  const { oakAllowanceSummary } = loadTsx("src/lib/oakAllowance.ts");
  const html = renderToStaticMarkup(createElement(OakFundingControl, { answersLeft: oakAllowanceSummary(status(3)) }));
  assert.doesNotMatch(html, /openrouter/i);
  assert.doesNotMatch(html, /value="visitor"/);
  assert.match(html, /Grant code from Steve/);
});

test("381: allowance notes never mention OpenRouter", () => {
  const { oakAllowanceSummary } = loadTsx("src/lib/oakAllowance.ts");
  for (const summary of [oakAllowanceSummary(status(0)), oakAllowanceSummary(status(3, Date.UTC(2026, 10, 30, 23, 40)))])
    assert.doesNotMatch(JSON.stringify(summary), /openrouter/i);
});

test("381: the allowance-out notice keeps its title, shows when the next answer is back and takes a grant code", () => {
  const { OakTurn } = loadTsx("src/components/agent/OakTurn.tsx");
  const refillsAt = Date.UTC(2026, 10, 30, 23, 40);
  const html = renderToStaticMarkup(createElement(OakTurn, { latest: true, question: "q", progress: "", contactPreference: "open", retry: null, copied: null, onContact() {}, onCopy() {},
    allowance: status(0, refillsAt).allowance,
    message: { id: "a1", role: "assistant", text: "", cards: [], usage: null, state: "failed", failure: "allowance", page: "/" } }));
  assert.match(html, /You have used the answers available for now\./);
  assert.match(html, /Next answer back at /);
  assert.match(html, /Grant code from Steve/);
  assert.match(html, />Use code</);
  assert.match(html, /Contact Steve/);
  assert.doesNotMatch(html, /openrouter/i);
});

test("381: the OpenRouter sign-in return page is gone", () => {
  assert.equal(existsSync("src/pages/oak/funding/callback.astro"), false);
});
