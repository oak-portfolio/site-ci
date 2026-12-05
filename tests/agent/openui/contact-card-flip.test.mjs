import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTsx } from "../design-rework/load-tsx.mjs";

// Ticket 49 flip (Oak, sitting 3): the availability line "Open to full-time AI engineering roles" is right as written, so the
// shipped record is reviewed and the Contact card shows it; ticket 390 keeps the card free of any booking action.
globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const record = loadTsx("src/data/contactCard.ts");
const once = loadTsx("src/lib/oakContactCardOnce.ts");
const { OakArrangedAnswer } = loadTsx("src/components/agent/OakOpenUIAnswer.tsx");
const workspace = loadTsx("src/lib/oakWorkspace.ts");

const AVAILABILITY = "Open to full-time AI engineering roles";
const cite = { documentId: "work:ecosmartloop", passageId: "work:ecosmartloop:passage-001", sectionId: "work:ecosmartloop", url: "https://steveoak.com/work/ecosmartloop/" };
const answer = { schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "c", hardPolicyVersion: "h", knowledgeRevision: "k", operations: [],
  kind: "sourced", acknowledgment: null, nextTool: "brief", claims: [{ id: "claim-1", text: "Steve builds AI products end to end.", citations: [cite] }] };
const program = 'root = Answer([lead, offer])\nlead = Prose("claim-1")\noffer = Proposal("prepareBrief", "Talk to Steve about a role")';
const render = id => renderToStaticMarkup(createElement(OakArrangedAnswer, { id, answer, question: "How do I contact Steve?", latest: true,
  ui: { requestId: "00000000-0000-4000-8000-0000000000c9", status: "done", program } }));
const CARD = /class="oak-contact-card"/;

// Ticket 167 loads the card lazily: render until its chunk resolves.
before(async () => {
  workspace.setOakWorkspaceFixture({ conversationId: "warm" });
  for (let tries = 0; tries < 100 && !CARD.test(render("warm")); tries++) {
    once.resetOakContactCardOnce();
    await new Promise(resolve => setTimeout(resolve, 10));
  }
});

beforeEach(() => { once.resetOakContactCardOnce(); record.forceOakContactCardRecord(null); workspace.setOakWorkspaceFixture({ messages: [], conversationId: "flip" }); });

test("ticket 49 flip: the shipped record is reviewed and carries Oak's availability line exactly", () => {
  assert.equal(record.oakContactCardRecord.reviewed, true, "Oak reviewed the line at sitting 3");
  assert.equal(record.oakContactCardRecord.availability, AVAILABILITY);
  assert.deepEqual(record.oakContactCardFacts(), { availability: AVAILABILITY });
});

test("ticket 49 flip: 'How do I contact Steve?' shows the card with the reviewed availability line and no booking action", () => {
  const html = render("m1");
  assert.match(html, CARD);
  const line = html.match(/<p class="oak-contact-card__availability">(.*?)<\/p>/);
  assert.ok(line, "the availability line renders");
  assert.equal(line[1].replace(/<[^>]*>/g, ""), AVAILABILITY);
  assert.doesNotMatch(html, /book a call|booking|calendly|cal\.com/i, "ticket 390: no booking action");
  assert.equal(html.split("oak-contact-card__primary").length - 1, 1, "Send a note stays the one primary");
});
