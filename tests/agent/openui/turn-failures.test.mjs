// Ticket 405: every way a turn stops is one row in src/lib/oakTurnFailures.ts. These rows hold the behaviour each kind had
// before the table, written out by hand from the base (08da3fd36): oakLimitFailures and oakRefusalFailures
// (src/lib/oakWorkspace.ts:241, :243), the restore expression (:1292), the oakRetryKind chain (:1369, :1371) and the card
// table's `retry` and `tone` (src/components/agent/OakTurn.tsx:300).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadTsx } from "../design-rework/load-tsx.mjs";

const workspace = loadTsx("src/lib/oakWorkspace.ts");
const { chatRejection } = loadTsx("src/lib/oakWorkspaceTransport.ts");
const { oakTurnFailures, oakTurnFailureRow } = loadTsx("src/lib/oakTurnFailures.ts");
const { oakStoppedTitle } = loadTsx("src/components/agent/OakTurn.tsx");

const kinds = ["allowance", "answers-paused", "offline", "unavailable", "unreachable", "busy", "paused", "budget", "budget-today", "network", "injection", "check"];
const base = {
  limit: ["allowance", "answers-paused", "budget", "budget-today", "network"],
  refusal: ["paused", "check", "allowance", "answers-paused", "budget", "budget-today", "network"],
  kept: ["allowance", "answers-paused", "budget", "budget-today", "network", "injection"],
  noRetry: ["allowance", "answers-paused", "unavailable", "budget", "budget-today", "network", "injection", "check"],
  cardRetry: ["offline", "unreachable", "busy", "paused"],
};
const where = (column, value = true) => kinds.filter(kind => oakTurnFailureRow(kind)[column] === value).sort();

test("405 every kind has one row and one card", () => {
  assert.deepEqual(Object.keys(oakTurnFailures).sort(), [...kinds].sort());
  for (const kind of kinds) {
    const title = oakStoppedTitle({ state: "failed", failure: kind });
    assert.ok(typeof title === "string" && title.length > 0, `${kind} has a card`);
  }
  assert.equal(oakStoppedTitle({ state: "failed" }), "This answer stopped before it finished.");
});

test("405 the derived limit, refusal, restore and retry sets equal the base", () => {
  assert.deepEqual(where("limit"), [...base.limit].sort(), "limit (and the card's gold tone)");
  assert.deepEqual(where("refusal"), [...base.refusal].sort(), "refusal");
  assert.deepEqual(where("restore", false), [...base.kept].sort(), "the question is not put back in the box");
  assert.deepEqual(where("retry", false), [...base.noRetry].sort(), "Retry cannot help");
  assert.deepEqual(where("retry"), [...base.cardRetry].sort(), "the card offers Retry");
  assert.deepEqual(oakTurnFailureRow(undefined), { codes: [], limit: false, refusal: false, restore: true, retry: true }, "a plain stop");
});

test("405 oakRetryKind offers no Retry exactly where the base did", () => {
  for (const kind of [...kinds, undefined]) {
    const reply = { id: "a1", role: "assistant", state: "failed", text: "", answer: null, cards: [], usage: null, page: "/", steps: [], ...(kind ? { failure: kind } : {}) };
    const state = { ...workspace.getOakWorkspace(), pending: false, authReauthenticate: false, roleDraft: null, messages: [{ id: "u1", role: "user", text: "Q", page: "/" }, reply] };
    assert.equal(workspace.oakRetryKind(state, "a1"), base.noRetry.includes(kind) ? null : "resend", `${kind ?? "stopped"}`);
  }
});

test("405 each transport code names the kind the base classifier gave it", () => {
  const codes = {
    "allowance-unavailable": "allowance", "answers-paused": "answers-paused", "agent-unavailable": "unavailable", "agent-unreachable": "unreachable",
    "model-stall": "busy", "attempts-paused": "paused", "sponsor-budget-paused": "budget", "sponsor-budget-paused-today": "budget-today",
    "network-limit-today": "network", "turnstile-required": "check", "injection-blocked-question": "injection", "injection-blocked-document": "injection",
    "answer-unavailable": undefined, "sign-in-required": undefined,
  };
  for (const [code, kind] of Object.entries(codes)) assert.equal(workspace.oakTurnFailure(new Error(code)), kind, code);
  assert.equal(workspace.oakTurnFailure(new TypeError("Failed to fetch")), "offline");
});

test("405 a Worker 429 shows its kind: the pause by either name, today's pool with its reset", async () => {
  const refused = async (body, funding = "sponsored") =>
    workspace.oakTurnFailure(new Error(await chatRejection(new Response(JSON.stringify(body), { status: 429 }), funding)));
  assert.equal(await refused({ error: "answers-paused" }), "answers-paused", "a Worker with 405");
  assert.equal(await refused({ error: "budget-paused" }), "answers-paused", "a Worker before 405 refused the pause with no reset");
  assert.equal(await refused({ error: "budget-paused", resetsAt: "2026-11-02T00:00:00.000Z" }), "budget-today", "today's spent pool");
  assert.equal(await refused({ error: "budget-exhausted", resetsAt: "2026-12-01T00:00:00.000Z" }), "budget");
  assert.equal(await refused({ error: "pricing-envelope-breached" }), "budget");
  assert.equal(await refused({ error: "pricing-envelope-breached" }, "visitor"), undefined, "a breach on the visitor's own funding");
  assert.equal(await refused({ error: "network-allowance", resetsAt: "2026-11-02T00:00:00.000Z" }), "network");
  assert.equal(await refused({ error: "attempt-rate-limited" }), "paused");
  assert.equal(await refused({ error: "answer-allowance", resetsAt: "2026-11-01T04:00:00.000Z" }), "allowance");
  assert.equal(await refused({ error: "some-new-reason" }), "allowance", "an unknown reason reads as a spent allowance");
});
