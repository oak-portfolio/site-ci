import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTsx } from "../design-rework/load-tsx.mjs";

// Ticket 403 (m14 client review P2-1): on a live planned turn the Worker sends the contact card part right after the answer,
// before the arranged program streams. The Contact card waits for the turn to settle, so it never stands under the ghosts.
globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const once = loadTsx("src/lib/oakContactCardOnce.ts");
const { OakTurn } = loadTsx("src/components/agent/OakTurn.tsx");
const workspace = loadTsx("src/lib/oakWorkspace.ts");

const cite = { documentId: "work:oak-ai-agent", passageId: "work:oak-ai-agent:passage-001", sectionId: "work:oak-ai-agent", url: "https://steveoak.com/work/oak-ai-agent/" };
const answer = { schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "c", hardPolicyVersion: "h", knowledgeRevision: "k", operations: [],
  kind: "sourced", acknowledgment: null, claims: [{ id: "claim-1", text: "The agent runs on a Cloudflare Worker with a typed tool loop.", citations: [cite] }] };
const POINT = 'class="oak-answer__point"';
const plan = { blocks: [{ kind: "Prose", count: 1 }, { kind: "Points", count: 3 }] };
const contact = { kind: "contact", label: "Say Hi", url: "/contact" };
const msg = (over) => ({ id: "p403", role: "assistant", text: "", answer, cards: [contact], usage: null, state: "pending", page: "/", ui: null, plan, ...over });
const turn = (m, enter) => renderToStaticMarkup(createElement(OakTurn, { latest: true, question: "I need the stack of the agent project. How do I contact Steve?",
  progress: "", contactPreference: "open", retry: null, copied: null, onCopy() {}, onContact() {}, enter, message: m }));
const CARD = /class="oak-contact-card"/;
const cards = html => html.split(CARD).length - 1;
const BARE = />Contact Steve<\/button>/;
const fresh = (conversationId) => { once.resetOakContactCardOnce(); workspace.setOakWorkspaceFixture({ conversationId }); };

before(async () => {
  workspace.setOakWorkspaceFixture({ conversationId: "warm" });
  for (let i = 0; i < 100 && !CARD.test(turn(msg({ id: "warm", state: "complete" }), false)); i++) { once.resetOakContactCardOnce(); await new Promise(r => setTimeout(r, 10)); }
});

test("shipped switches: a live planned turn still pending draws neither the Contact card nor a bare Contact Steve button", () => {
  fresh("s1");
  const html = turn(msg({}), true);
  assert.doesNotMatch(html, CARD, "the card waits for the answer to settle");
  assert.doesNotMatch(html, BARE, "the contact part is not drawn as a bare button while the card waits");
});

test("the same turn once complete draws the Contact card once, below the answer", () => {
  fresh("s2");
  const html = turn(msg({ state: "complete" }), true);
  assert.equal(cards(html), 1);
  assert.ok(html.indexOf(POINT) >= 0 && html.indexOf(POINT) < html.search(CARD), "the card closes the answer");
  assert.doesNotMatch(html, BARE);
});

test("the same turn once failed still draws the Contact card", () => {
  fresh("s3");
  const html = turn(msg({ state: "failed" }), true);
  assert.equal(cards(html), 1);
  assert.doesNotMatch(html, BARE);
});

test("a pending turn leaves the card's once-per-conversation slot free for the settled turn", () => {
  fresh("s4");
  turn(msg({}), true);
  assert.equal(cards(turn(msg({ state: "complete" }), true)), 1);
});
