import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTsx } from "./load-tsx.mjs";

globalThis.window ??= { innerWidth: 1280, innerHeight: 800, outerWidth: 1280, outerHeight: 900, screen: {}, addEventListener() {}, removeEventListener() {} };
const workspace = loadTsx("src/lib/oakWorkspace.ts");
const { OakTurn, oakStoppedTitle } = loadTsx("src/components/agent/OakTurn.tsx");
const { collectOakOutputAnnouncements } = loadTsx("src/components/agent/OakTranscript.tsx");

const question = "What has Steve built?";
const allowance = { answers: { limit: 6, remaining: 4, refillsAt: null }, window: { limit: 20, remaining: 18, resetsAt: null } };
const refuse = async (error) => {
  const sent = [];
  globalThis.fetch = async (url) => {
    sent.push(String(url));
    return new Response(JSON.stringify({ error }), { status: 403, headers: { "Content-Type": "application/json" } });
  };
  workspace.setOakWorkspaceFixture({ presentation: "human-agent", viewportSupported: true, messages: [], pending: false, draft: question, error: null, authReauthenticate: false,
    authStatus: { kind: "guest", configured: true, humanPassed: true, allowance: structuredClone(allowance) } });
  await workspace.submitOakTurn();
  return { state: workspace.getOakWorkspace(), chats: sent.filter(url => url.includes("/chat")).length };
};
const card = (message) => renderToStaticMarkup(createElement(OakTurn, { question, progress: "", contactPreference: "open", retry: null, copied: null,
  onCopy() {}, onContact() {}, message }));

test("397 a refused Turnstile token shows the quick check, keeps the question and offers no Retry", async () => {
  const { state, chats } = await refuse("turnstile-required");
  const last = state.messages.at(-1);
  assert.equal(last.state, "failed");
  assert.equal(last.failure, "check", "the turn names the check, not a stopped answer");
  assert.equal(state.draft, question, "the question is saved and ready to send");
  assert.equal(workspace.oakRetryKind(state, last.id), null, "Retry would resend without a token");
  assert.equal(chats, 1, "nothing was sent again");
  assert.deepEqual(state.authStatus.allowance, allowance, "no allowance is spent");
  assert.notEqual(state.error, workspace.oakTurnFailedNotice, "the composer does not call it a failed answer");

  const html = card(last);
  assert.match(html, /data-failure="check"/);
  assert.match(html, /A quick check before Oak answers/);
  assert.match(html, /Your question is saved and ready to send\./);
  assert.doesNotMatch(html, /stopped before it finished/);
  assert.doesNotMatch(html, />Retry</);
  assert.equal(oakStoppedTitle(last), "A quick check before Oak answers", "the live region reads the real cause");
  const spoken = collectOakOutputAnnouncements([last], new Set());
  assert.match(spoken, /A quick check before Oak answers\. Your question is saved and ready to send\./);
  assert.doesNotMatch(spoken, /Answer failed/, "the live region does not call it a failed answer");
});

test("397 other 403 codes keep their own notices", async () => {
  const signIn = await refuse("sign-in-required");
  assert.equal(signIn.state.authReauthenticate, true);
  assert.match(signIn.state.error, /^Sign in again to continue\./);
  assert.notEqual(signIn.state.messages.at(-1).failure, "check");

  const purpose = await refuse("purpose-required");
  assert.match(purpose.state.error, /^Continue with your account before sending another question\./);
  assert.notEqual(purpose.state.messages.at(-1).failure, "check");

  const unknown = await refuse("something-else");
  assert.equal(unknown.state.error, workspace.oakTurnFailedNotice, "an unknown code is the ordinary failure with its Retry");
  assert.equal(workspace.oakRetryKind(unknown.state, unknown.state.messages.at(-1).id), "resend");
});
