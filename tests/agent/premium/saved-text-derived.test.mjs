import assert from "node:assert/strict";
import { test } from "node:test";
import { createLoader, loadTsx } from "../design-rework/load-tsx.mjs";

const contracts = loadTsx("packages/oak-agent-contracts/src/saved-conversations.ts");

const conversationId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const savedAt = Date.UTC(2026, 11, 3);
const identity = { schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "oak-v1", hardPolicyVersion: "policy-v1", knowledgeRevision: "k" };

const acknowledgment = "The parts of Steve's case studies I read do not provide impact numbers for his work.";
const claimText = "For EcoSmartLoop, numbers like the 450,000 California businesses modeled under an SB 1383 cost scenario describe the problem scale, but they do not describe EcoSmartLoop adoption, savings, compliance, or impact.";

const rows = [
  {
    name: "a hiring answer saved with the 412-era offer",
    question: "Is Steve open to full-time roles?",
    answer: { ...identity, operations: [], kind: "contact", control: "Say Hi", offerDraft: true, reason: "hiring" },
    sent: "Steve is open to full-time AI engineering roles. You can write to him directly through Say Hi. I can help draft the contact brief if you want.",
    today: "Steve is open to full-time AI engineering roles. You can write to him directly through Say Hi. I can help draft the question if you want.",
  },
  {
    name: "a gap answer saved with its note last",
    question: "What impact numbers does Steve have for his work?",
    answer: { ...identity, operations: ["search", "read"], kind: "gap", acknowledgment, claims: [{ id: "claim-1", text: claimText,
      citations: [{ documentId: "work:ecosmartloop", passageId: "work:ecosmartloop:section-004:passage-003", sectionId: "work:ecosmartloop:section-004",
        url: "https://steveoak.com/work/ecosmartloop/" }] }] },
    sent: `${claimText}\n\n${acknowledgment}`,
    today: `${acknowledgment}\n\n${claimText}`,
  },
];

const turn = (row, text) => [
  { id: `${requestId}:user`, role: "user", text: row.question, answer: null, cards: [], page: "/", taskKind: "question" },
  { id: requestId, role: "assistant", text, answer: row.answer, cards: [], page: "/", taskKind: "question" },
];
const record = (messages) => ({ conversationId, version: 1, messages, interruptedTurns: [], createdAt: savedAt, lastSavedMessageAt: savedAt,
  updatedAt: savedAt, expiresAt: contracts.getSavedConversationExpiry(savedAt), lastNewSavedMessageId: messages.at(-1).id });

for (const row of rows) {
  test(`421: ${row.name} is taken on save, append and record write, carrying today's words`, () => {
    const messages = turn(row, row.sent);
    const save = contracts.parseSaveConversationRequest({ intent: "explicit-save", conversationId, messages });
    assert.ok(save, "the save is taken");
    assert.equal(save.messages[1].text, row.today);
    const append = contracts.parseAppendSavedConversationRequest({ conversationId, expectedVersion: 1, messages });
    assert.ok(append, "the append is taken");
    assert.equal(append.messages[1].text, row.today);
    const written = contracts.parseSavedConversationRecord(record(messages));
    assert.ok(written, "the record the Worker writes is taken");
    assert.equal(written.messages[1].text, row.today);
    assert.deepEqual(written.messages[0], messages[0], "the visitor's own words are kept as sent");
  });

  test(`421: ${row.name} reads back with today's words`, () => {
    const read = contracts.parseSavedConversationRecordForRead(record(turn(row, row.sent)));
    assert.ok(read, "the chat opens");
    assert.equal(read.messages[1].text, row.today);
  });

  test(`421: a sign-in handoff holding ${row.name} restores with today's words`, () => {
    const items = new Map();
    const window = { sessionStorage: { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: key => items.delete(key) } };
    const handoff = createLoader({ globals: { window } })("src/lib/oakAuthHandoff.ts");
    const createdAt = Date.now();
    items.set(handoff.oakAuthHandoffKey, JSON.stringify({ version: 1, intent: "sign-in", createdAt, expiresAt: createdAt + handoff.oakAuthHandoffLifetimeMs,
      data: { conversationId, draft: "", draftKind: "question", contactPreference: "open", questionDraft: null, roleDraft: null, briefDraft: null,
        messages: turn(row, row.sent).map(message => ({ ...message, state: "complete", research: null })) } }));
    const restored = handoff.readOakAuthHandoff();
    assert.ok(restored, "the handoff restores");
    assert.equal(restored.messages[1].text, row.today);
  });
}

test("421: an assistant message whose answer is not valid is still refused, whatever its text", () => {
  const [user, assistant] = turn(rows[1], rows[1].today);
  const broken = { ...assistant, answer: { ...assistant.answer, claims: [{ ...assistant.answer.claims[0], citations: [] }] } };
  assert.equal(contracts.parseSaveConversationRequest({ intent: "explicit-save", conversationId, messages: [user, broken] }), null);
  assert.equal(contracts.parseSavedConversationRecordForRead(record([user, broken])), null);
});
