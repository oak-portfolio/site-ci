import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTsx } from "../design-rework/load-tsx.mjs";

// Ticket 225: a gap answer that has cited claims reads its note after the answer, not above it.
globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const { OakArrangedAnswer } = loadTsx("src/components/agent/OakOpenUIAnswer.tsx");
const { OakWorkAnswer } = loadTsx("src/components/agent/OakWorkAnswer.tsx");
const { collectOakOutputAnnouncements } = loadTsx("src/components/agent/OakTranscript.tsx");
const { renderOakAnswer } = loadTsx("packages/oak-agent-contracts/src/output.ts");
const { oakNoteLast } = loadTsx("src/lib/oakGapNoteOrder.ts");

const NOTE = "The pages give no accuracy score for Oakminder.";
const cite = n => ({ documentId: "work:oakminder", passageId: `work:oakminder:passage-00${n}`, sectionId: "work:oakminder", url: "https://steveoak.com/work/oakminder/" });
const claims = [
  { id: "claim-1", text: "Oakminder splits the work between the backend and the phone.", citations: [cite(1)] },
  { id: "claim-2", text: "The phone keeps each action to a single tap.", citations: [cite(2)] },
];
const answerOf = (kind, acknowledgment, list = claims) => ({ schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "c", hardPolicyVersion: "h",
  knowledgeRevision: "k", operations: [], kind, acknowledgment, claims: list });
const arranged = answer => renderToStaticMarkup(createElement(OakArrangedAnswer, { id: "m1", question: "What is Oakminder's accuracy score?", latest: true, answer,
  ui: { requestId: "00000000-0000-4000-8000-000000000225", status: "done", program: `root = Answer([p, q])\np = Prose("claim-1")\nq = Prose("claim-2")` } }));
const markdown = answer => renderToStaticMarkup(createElement(OakWorkAnswer, { answer }));
const textOf = html => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const noteAt = html => textOf(html).indexOf(NOTE);
const noteAfterClaims = html => noteAt(html) > textOf(html).indexOf("single tap");

test("an arranged gap answer with cited claims renders its note after the layout", () => {
  const html = arranged(answerOf("gap", NOTE));
  assert.ok(textOf(html).includes(NOTE), "the note is in the answer");
  assert.ok(noteAfterClaims(html), "the note follows the last claim in document order");
});

test("the Markdown path renders a gap's note after its claims", () => {
  assert.ok(noteAfterClaims(markdown(answerOf("gap", NOTE))));
});

test("a gap with no cited claims keeps its note first, and a sourced answer has no note", () => {
  const decline = answerOf("gap", NOTE, []);
  assert.equal(markdown(decline).includes("oak-answer__note-below"), false);
  assert.ok(!textOf(arranged(answerOf("sourced", null))).includes("accuracy score"));
});

const ACK = "Here is what the pages say.";

test("ticket 239: a sourced answer with an acknowledgment keeps it above the claims on both paths", () => {
  for (const html of [arranged(answerOf("sourced", ACK)), markdown(answerOf("sourced", ACK))]) {
    assert.ok(!html.includes("oak-answer__note-below"), "no note-below on a sourced answer");
    assert.ok(textOf(html).indexOf(ACK) >= 0 && textOf(html).indexOf(ACK) < textOf(html).indexOf("splits the work"), "the acknowledgment stays first");
  }
});

test("ticket 239: a sourced answer's live region and Copy answer read the acknowledgment first", () => {
  const answer = answerOf("sourced", ACK);
  const spoken = collectOakOutputAnnouncements([{ id: "a", role: "assistant", text: renderOakAnswer(answer), answer, cards: [], usage: null, state: "complete" }], new Set());
  assert.equal(spoken, `Oak answered. ${ACK}\n\n${claims[0].text}\n\n${claims[1].text}`);
  assert.equal(oakNoteLast(answer, renderOakAnswer(answer)), renderOakAnswer(answer));
});
