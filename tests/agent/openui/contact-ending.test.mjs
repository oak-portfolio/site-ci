import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTsx } from "../design-rework/load-tsx.mjs";

// Ticket 416: a contact answer ends one way, decided by one row per contact reason. The notice's draft button and the words a
// screen reader hears or a visitor copies name the same draft.
globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const { OakTurn } = loadTsx("src/components/agent/OakTurn.tsx");
const workspace = loadTsx("src/lib/oakWorkspace.ts");
const record = loadTsx("src/data/contactCard.ts");
const once = loadTsx("src/lib/oakContactCardOnce.ts");
const { renderOakAnswer, contactReasons } = loadTsx("packages/oak-agent-contracts/src/output.ts");

const base = { schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "c", hardPolicyVersion: "h", knowledgeRevision: "k", operations: [] };
const contactAnswer = extra => ({ ...base, kind: "contact", control: "Say Hi", offerDraft: true, ...extra });
// cardOn: the turn carries the Worker's contact card part; without it no card can show (ticket 38 retired the cardAfterAnswer switch).
const turn = (id, answer, { cardOn = false, preference = "open" } = {}) =>
  renderToStaticMarkup(createElement(OakTurn, { latest: true, question: "Is Steve open to full-time roles?", progress: "", contactPreference: preference,
    retry: null, copied: null, onCopy() {}, onContact() {}, enter: false,
    message: { id, role: "assistant", text: "", answer, cards: cardOn ? [{ kind: "contact", label: "Say Hi", url: "/contact" }] : [], usage: null, state: "complete", page: "/", ui: null } }))
    .replaceAll("&#x27;", "'");
const buttons = html => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(match => match[1].replace(/<[^>]+>/g, ""));
const CARD = /class="oak-contact-card"/;

// The Contact card loads lazily (ticket 167): render until its chunk resolves.
before(async () => {
  for (let tries = 0; tries < 100 && !CARD.test(turn("warm", contactAnswer({ reason: "hiring" }), { cardOn: true })); tries++) {
    once.resetOakContactCardOnce();
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  once.resetOakContactCardOnce();
});

// The draft each button label opens, and the words that offer that same draft.
const DRAFTS = { "Draft my question": /draft the question/, "Draft a contact brief": /draft the contact brief/ };

for (const reason of [...contactReasons, undefined]) {
  test(`416: the ${reason ?? "no-reason"} notice's draft button and its plain text name the same draft`, () => {
    workspace.setOakWorkspaceFixture({ conversationId: `c416-draft-${reason}` });
    const answer = contactAnswer(reason ? { reason } : {});
    const html = turn(`d416-${reason}`, answer);
    assert.doesNotMatch(html, CARD);
    const label = buttons(html).find(text => text.startsWith("Draft"));
    assert.ok(label in DRAFTS, `a draft button shows: ${buttons(html)}`);
    const text = renderOakAnswer(answer);
    assert.match(text, DRAFTS[label], `"${label}" opens one draft, the text offers: ${text}`);
    for (const [other, words] of Object.entries(DRAFTS)) if (other !== label) assert.doesNotMatch(text, words);
  });
}

test("416: with no draft offered, neither the notice nor the text offers one", () => {
  for (const reason of contactReasons) {
    workspace.setOakWorkspaceFixture({ conversationId: `c416-nodraft-${reason}` });
    const answer = contactAnswer({ reason, offerDraft: false });
    assert.ok(!buttons(turn(`n416-${reason}`, answer)).some(text => text.startsWith("Draft")), reason);
    assert.doesNotMatch(renderOakAnswer(answer), /draft/i, reason);
  }
});

const ending = () => loadTsx("packages/oak-agent-contracts/src/contact-ending.ts");

test("416: one row per contact reason, and each keeps today's card or notice", () => {
  const { contactEndingRows } = ending();
  assert.deepEqual(Object.keys(contactEndingRows).sort(), [...contactReasons].sort());
  const expected = { hiring: "card", availability: "card", contact: "notice", rates: "notice", "start-date": "notice", call: "notice" };
  for (const reason of contactReasons) {
    assert.equal(ending().contactEnding(reason, { offerDraft: true, open: true, cardShown: () => true }).ending, expected[reason], reason);
    assert.equal(ending().contactEnding(reason, { offerDraft: true, open: true, cardShown: () => false }).ending, "notice", reason);
    workspace.setOakWorkspaceFixture({ conversationId: `c416-row-${reason}` });
    assert.equal(CARD.test(turn(`r416-${reason}`, contactAnswer({ reason }), { cardOn: true })), expected[reason] === "card", reason);
  }
  assert.equal(ending().contactEnding(undefined, { offerDraft: true, open: true, cardShown: () => true }).ending, "notice", "an answer saved before reasons keeps the notice");
});

test("416: a reason that keeps the notice never asks whether the card may show", () => {
  for (const reason of ["contact", "rates", "start-date", "call"]) {
    ending().contactEnding(reason, { offerDraft: true, open: true, cardShown: () => assert.fail(`${reason} asked for the card`) });
  }
  ending().contactEnding("hiring", { offerDraft: true, open: false, cardShown: () => assert.fail("a declined visitor asked for the card") });
});

test("416 review: notice turns leave the conversation's one card for the first hiring ask, and a second hiring ask keeps the notice", () => {
  once.resetOakContactCardOnce();
  workspace.setOakWorkspaceFixture({ conversationId: "c416-one-card" });
  for (const reason of ["contact", "rates", "start-date", "call"]) {
    assert.doesNotMatch(turn(`o416-${reason}`, contactAnswer({ reason }), { cardOn: true }), CARD, reason);
  }
  assert.match(turn("o416-hiring-1", contactAnswer({ reason: "hiring" }), { cardOn: true }), CARD, "the first hiring ask still gets the card");
  const second = turn("o416-hiring-2", contactAnswer({ reason: "availability" }), { cardOn: true });
  assert.doesNotMatch(second, CARD, "the card shows once per conversation");
  assert.ok(buttons(second).includes("Send a note"), `a second ask keeps the notice: ${buttons(second)}`);
  once.resetOakContactCardOnce();
});

test("416: the notice shows the row's title, detail and action labels", () => {
  for (const reason of contactReasons) {
    workspace.setOakWorkspaceFixture({ conversationId: `c416-words-${reason}` });
    const row = ending().contactEnding(reason, { offerDraft: true, open: true, cardShown: () => false });
    const html = turn(`w416-${reason}`, contactAnswer({ reason }));
    assert.ok(html.includes(`>${row.title}<`), `${reason} title`);
    assert.ok(html.includes(`>${row.detail}<`), `${reason} detail`);
    assert.deepEqual(buttons(html), [row.primary, row.draft.label], reason);
    assert.equal(renderOakAnswer(contactAnswer({ reason })), row.text, reason);
  }
});

test("416: an availability line opening with an acronym keeps its case", () => {
  record.forceOakContactCardRecord({ reviewed: true, availability: "AI platform roles, full time" });
  try {
    for (const reason of ["hiring", "availability"]) {
      const text = renderOakAnswer(contactAnswer({ reason }));
      assert.match(text, /^Steve is AI platform roles, full time\./, text);
      assert.match(ending().contactEnding(reason, { offerDraft: true, open: true, cardShown: () => false }).detail, /^Steve is AI platform/);
    }
  } finally { record.forceOakContactCardRecord(null); }
  assert.match(renderOakAnswer(contactAnswer({ reason: "hiring" })), /^Steve is open to full-time AI engineering roles\./);
});
