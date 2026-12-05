import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createLoader, loadTsx, stubSets } from "./load-tsx.mjs";

// Ticket 71b (Q36 A, story 83; ruling 122): one block of an arranged answer, "Shorter" or "Simpler", and Undo. The refined
// texts are an overlay beside the stored program: the program and its claims stay byte for byte, and Undo drops the overlay.
globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, addEventListener() {}, removeEventListener() {} };
const memory = new Map();
globalThis.localStorage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)), removeItem: key => memory.delete(key) };

const seed = loadTsx("src/lib/oakRefineSeed.ts");
const refine = loadTsx("src/components/agent/OakRefineBlock.tsx");
const { setOakWorkspaceFixture, getOakWorkspace } = loadTsx("src/lib/oakWorkspace.ts");
const { projectOakSavedHistory } = loadTsx("src/lib/oakSavedHistoryClient.ts");
const { renderOakAnswer } = loadTsx("packages/oak-agent-contracts/src/output.ts");
const { savedConversationMessageSchema, savedConversationRecordReadSchema } = loadTsx("packages/oak-agent-contracts/src/saved-conversations.ts");
const { oakRefineRequestSchema } = loadTsx("packages/oak-agent-contracts/src/openui/refine.ts");

const stored = JSON.parse(readFileSync(new URL("../premium/stored-openui-programs.json", import.meta.url), "utf8"));
const settled = stored.find(item => item.id === "answer-openui-settled");
const base = { schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "oak-v1", hardPolicyVersion: "policy-v1", operations: ["search", "read"] };
const conversationId = "11111111-1111-4111-8111-111111111111";
const id = "00000071-2222-4222-8222-222222222222";
const answer = { ...base, ...settled.answer };
const program = settled.program;
const ui = { requestId: id, program, status: "done" };
const question = { id: `${id}:user`, role: "user", text: settled.question, answer: null, cards: [], usage: null, state: "complete", page: "/", taskKind: "question" };
const reply = { id, role: "assistant", text: renderOakAnswer(answer), answer, cards: [], usage: null, state: "complete", page: "/", taskKind: "question", ui };
const original = JSON.stringify(reply);
const claim3 = answer.claims[2].text;
const shorter = "He used that training in EcoSmartLoop and an older memory experiment.";
const edit = { statement: "p", component: "Prose", instruction: "shorter", claims: [{ id: "claim-3", text: shorter }] };
const props = { id, answer, ui, question: settled.question, latest: true };
const html = extra => renderToStaticMarkup(createElement(refine.OakRefineBlock, { ...props, ...extra }));
const answered = (status, body) => async (url, init) => {
  answered.calls.push({ url, body: JSON.parse(init.body) });
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
};
answered.calls = [];

test.beforeEach(() => {
  setOakWorkspaceFixture({ conversationId, messages: [question, reply] });
});
test.afterEach(async () => {
  await refine.settledOakRefineAmends?.();
  seed.forceOakRefineSeed(null);
  refine.resetOakRefine();
  memory.clear();
  answered.calls = [];
  setOakWorkspaceFixture({ messages: [], savedRecord: null });
});

test("71b the control names the one block it refines, and the request sends that statement with the original claims", async () => {
  assert.deepEqual(refine.oakRefineTargetOf(answer, ui), { statement: "p", component: "Prose", word: "paragraph", claims: ["claim-3"] },
    "a block a visitor would name, not a timeline row");
  assert.match(html(), /<button(?=[^>]*class="oak-refine__trigger")(?=[^>]*aria-label="Refine this paragraph")/);
  const send = answered(200, { requestId: id, edit });
  assert.equal(await refine.refineOakBlock({ id, instruction: "shorter", send }), "edit");
  const [{ url, body }] = answered.calls;
  assert.equal(url, "/api/oak/refine");
  assert.ok(oakRefineRequestSchema.safeParse(body).success, "the body passes 71a's request schema");
  assert.equal(body.statement, "p");
  assert.equal(body.program, program);
  assert.equal(body.funding, "sponsored");
  assert.equal(body.conversationId, conversationId);
  assert.deepEqual(body.claims, answer.claims.map(({ id: claim, text }) => ({ id: claim, text })));
});

test("71b an edit touches only the named statement: its claims read the new text, every other claim and the program are unchanged", async () => {
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  const shown = refine.oakRefinedAnswer(answer, refine.oakRefineOverlay(id));
  assert.equal(shown.claims[2].text, shorter);
  assert.deepEqual(shown.claims.slice(0, 2), answer.claims.slice(0, 2));
  assert.deepEqual(shown.claims[2].citations, answer.claims[2].citations, "the block keeps its sources");
  const after = html();
  assert.match(after, /He used that training in EcoSmartLoop/);
  assert.doesNotMatch(after, /He put that training to work/);
  assert.match(after, /EcoSmartLoop was a team capstone/, "the timeline block is as it was");
  assert.equal(JSON.stringify(getOakWorkspace().messages[1]), original, "the stored turn is untouched");
});

test("71b a refused edit, or one naming another statement or claim, leaves the block as it was", async () => {
  const before = html();
  assert.equal(await refine.refineOakBlock({ id, instruction: "shorter", send: answered(422, { error: "refine-refused", reason: "number" }) }), "refused");
  assert.equal(refine.oakRefineOverlay(id), null);
  const stray = [
    { ...edit, statement: "a" },
    { ...edit, claims: [{ id: "claim-1", text: "Shorter." }] },
    { ...edit, claims: [{ id: "claim-3", text: shorter }, { id: "claim-4", text: "More." }] },
    { ...edit, component: "Points" },
  ];
  for (const wrong of stray) assert.equal(await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit: wrong }) }), "refused");
  assert.equal(refine.oakRefineOverlay(id), null);
  const refused = html();
  assert.match(refused, /He put that training to work/);
  assert.match(refused, /That edit was not kept/);
  assert.equal(refused.replace(/<p class="oak-refine__note"[^]*?<\/p>/, ""), before, "only the quiet note is new");
});

test("71b Undo restores the stored program and the rendered block byte for byte", async () => {
  const before = html();
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  assert.notEqual(html(), before);
  refine.undoOakRefine(id);
  assert.equal(refine.oakRefineOverlay(id), null);
  assert.equal(html(), before);
  assert.equal(getOakWorkspace().messages[1].ui.program, program);
  assert.equal(JSON.stringify(getOakWorkspace().messages[1]), original);
});

test("71b a second refine sends the original claim texts, never the refined ones (ruling 122.3)", async () => {
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  await refine.refineOakBlock({ id, instruction: "simpler", send: answered(200, { requestId: id, edit: { ...edit, instruction: "simpler" } }) });
  assert.equal(answered.calls[1].body.claims[2].text, claim3);
  assert.equal(answered.calls[1].body.instruction, "simpler");
});

test("71b the saved chat keeps the stored program, still opens through ticket 02's schema, and reopens with the edit shown", async () => {
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  const snapshot = projectOakSavedHistory(getOakWorkspace());
  const saved = snapshot.messages.find(message => message.id === id);
  assert.equal(saved.ui.program, program);
  assert.deepEqual(saved.answer, answer, "the refined text never becomes a checked claim");
  assert.ok(savedConversationMessageSchema.safeParse(saved).success);
  refine.forgetOakRefineMemory();
  assert.match(html(), /He used that training in EcoSmartLoop/, "a reopened chat shows the edit");
});

test("71b the what-changed note names the block and the edit, and offers Undo", async () => {
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  const after = html();
  assert.match(after, /class="oak-refine__note"[^>]*>(?:(?!<\/p>).)*Paragraph shortened/);
  assert.match(after, /class="oak-refine__undo"[^>]*>(?:(?!<\/button>).)*Undo/);
  await refine.refineOakBlock({ id, instruction: "simpler", send: answered(200, { requestId: id, edit: { ...edit, instruction: "simpler" } }) });
  assert.match(html(), /Paragraph simplified/);
});

test("71b saver mode gets no refine control (it is a model call)", async () => {
  assert.match(html(), /oak-refine__trigger/);
  assert.doesNotMatch(html({ plan: { blocks: [], mode: "record-only" } }), /oak-refine__trigger/, "a record-only plan is a saver turn");
  assert.equal(await refine.refineOakBlock({ id, instruction: "shorter", send: answered(403, { error: "refine-saver" }) }), "saver");
  assert.doesNotMatch(html(), /oak-refine__trigger/, "once the Worker says saver mode, the control steps aside");
  assert.doesNotMatch(html({ ui: { ...ui, status: "streaming" } }), /oak-refine__trigger/, "a streaming answer is not refined");
});

test("71b while a refine is in flight the trigger keeps focus (aria-disabled, never disabled) and a second press sends nothing", async () => {
  const releases = [];
  const send = async (url, init) => {
    answered.calls.push({ url, body: JSON.parse(init.body) });
    await new Promise(resolve => { releases.push(resolve); });
    return new Response(JSON.stringify({ requestId: id, edit }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const first = refine.refineOakBlock({ id, instruction: "shorter", send });
  const busy = html();
  assert.match(busy, /<button(?=[^>]*class="oak-refine__trigger")(?=[^>]*aria-busy="true")(?=[^>]*aria-disabled="true")/);
  assert.doesNotMatch(busy, /<button(?=[^>]*class="oak-refine__trigger")[^>]*\sdisabled=""/, "a disabled button drops focus to the page");
  const second = refine.refineOakBlock({ id, instruction: "simpler", send });
  assert.equal(answered.calls.length, 1, "a second press while the first is in flight sends nothing");
  releases.forEach(release => release());
  assert.equal(await first, "edit");
  await second;
  assert.doesNotMatch(html(), /<button(?=[^>]*class="oak-refine__trigger")[^>]*aria-(?:busy|disabled)/);
});

test("71b a kept edit that no longer fits the answer's refined block is not shown", () => {
  const before = html();
  memory.set("oak-refine:v1", JSON.stringify([[id, { ...edit, claims: [{ id: "claim-1", text: "An invented line." }] }]]));
  refine.forgetOakRefineMemory();
  assert.equal(html(), before);
});

// Ticket 71c (71b review follow-ups). A second copy of the block whose menu is a stub: the stub records the `open` state the
// block hands Base UI and the items' presses, so a test can press "Shorter" without a DOM.
function pressable() {
  const seen = { menus: [], items: new Map() };
  const menu = {
    Menu: ({ open, onOpenChange, children }) => { seen.menus.push({ open, onOpenChange }); return createElement("div", { "data-menu": "" }, children); },
    MenuTrigger: ({ render, children, ref: _ref, ...rest }) => createElement(render.type, { ...render.props, ...rest }, children),
    MenuContent: ({ children }) => createElement("div", { "data-menu-content": "" }, children),
    MenuItem: ({ onClick, children }) => { seen.items.set(children, onClick); return createElement("div", { role: "menuitem" }, children); },
  };
  const load = createLoader({ use: [stubSets.icons, stubSets.workspaceStore()], interop: true, stubs: { "@/components/ui/menu": menu } });
  const copy = load("src/components/agent/OakRefineBlock.tsx");
  load("src/lib/oakWorkspace.ts").setOakWorkspaceFixture({ conversationId, messages: [question, reply] });
  const said = [];
  const stop = load("src/lib/openui/a11y/oakBlockAnnounce.ts").subscribeOakBlockAnnouncements(text => said.push(text));
  const draw = () => renderToStaticMarkup(createElement(copy.OakRefineBlock, props));
  const done = () => { stop(); copy.resetOakRefine(); };
  return { copy, seen, said, draw, done };
}

const held = () => {
  const releases = [];
  const send = async () => {
    await new Promise(resolve => { releases.push(resolve); });
    return new Response(JSON.stringify({ requestId: id, edit }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return { send, release: () => releases.forEach(release => release()) };
};

/** A menu item's press does not return its refine; wait (briefly) until the block has said something new. */
const heard = async (said, count) => {
  for (let tries = 0; said.length < count && tries < 100; tries += 1) await new Promise(resolve => setTimeout(resolve, 5));
};

test("71c while a refine is in flight the trigger shows a spinner and names the pressed instruction, and keeps focus", async () => {
  for (const [instruction, word] of [["shorter", "Shortening\u2026"], ["simpler", "Simplifying\u2026"]]) {
    const { send, release } = held();
    const pending = refine.refineOakBlock({ id, instruction, send });
    const busy = html();
    const trigger = busy.match(/<button[^>]*class="oak-refine__trigger"[^>]*>(?:(?!<\/button>).)*<\/button>/)?.[0] ?? "";
    assert.match(trigger, new RegExp(`aria-label="${word}"`), "the trigger's name says what is happening");
    assert.match(trigger, /aria-busy="true"/);
    assert.match(trigger, /aria-disabled="true"/);
    assert.doesNotMatch(trigger, /\sdisabled=""/, "a disabled button drops focus to the page");
    assert.match(trigger, /data-icon="loading"/, "the app Icon wrapper's loading glyph");
    assert.doesNotMatch(trigger, /data-icon="pencilEdit"/);
    assert.match(trigger, new RegExp(`>${word}<`));
    assert.doesNotMatch(trigger, />Refine</);
    release();
    await pending;
    refine.undoOakRefine(id);
  }
  const idle = html();
  assert.match(idle, /<button(?=[^>]*class="oak-refine__trigger")(?=[^>]*aria-label="Refine this paragraph")/);
  assert.match(idle, />Refine</);
});

test("71c the gallery's busy state draws the in-flight trigger with no model call", () => {
  const seeded = JSON.parse(readFileSync(new URL("../../../src/data/dev/oak-states/refine-block.json", import.meta.url), "utf8"))
    .find(state => state.id === "refine-block-busy");
  assert.deepEqual(seeded?.refineSeed, { busy: "shorter" }, "the gallery's busy state seeds an in-flight Shorter");
  seed.forceOakRefineSeed(seeded.refineSeed);
  assert.match(html(), /<button(?=[^>]*class="oak-refine__trigger")(?=[^>]*aria-label="Shortening\u2026")(?=[^>]*aria-busy="true")/);
  assert.match(html(), /data-icon="loading"/);
});

test("71c while a refine is in flight the Refine menu is held closed", async () => {
  const view = pressable();
  try {
    view.draw();
    assert.notEqual(view.seen.menus.at(-1).open, true, "idle, the menu is free to open");
    const { send, release } = held();
    const pending = view.copy.refineOakBlock({ id, instruction: "shorter", send });
    view.draw();
    assert.equal(view.seen.menus.at(-1).open, false, "busy, the block hands Base UI open={false}, so a press or Enter opens nothing");
    release();
    await pending;
  } finally { view.done(); }
});

test("71c an edit that does not go through says so in the note slot and aloud, and the next press clears it", async () => {
  const view = pressable();
  const fetched = globalThis.fetch;
  const failed = "That edit did not go through. The paragraph is as it was.";
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: "upstream" }), { status: 500, headers: { "Content-Type": "application/json" } });
    view.draw();
    view.seen.items.get("Shorter")();
    await heard(view.said, 1);
    assert.deepEqual(view.said, [failed], "announced through the block's one say()");
    assert.match(view.draw(), new RegExp(`<p class="oak-refine__note">${failed}</p>`));
    assert.match(view.draw(), /oak-refine__trigger/, "the control stays, so the visitor can try again");

    globalThis.fetch = async () => new Response(JSON.stringify({ error: "refine-unfunded" }), { status: 403, headers: { "Content-Type": "application/json" } });
    view.seen.items.get("Simpler")();
    await heard(view.said, 2);
    assert.deepEqual(view.said, [failed, failed], "a turn the Worker says is unfunded says the same, again");
    assert.match(view.draw(), /That edit did not go through/);

    const { send, release } = held();
    const pending = view.copy.refineOakBlock({ id, instruction: "shorter", send });
    assert.doesNotMatch(view.draw(), /That edit did not go through/, "the next press clears the note");
    release();
    assert.equal(await pending, "edit");
    assert.doesNotMatch(view.draw(), /That edit did not go through/);
  } finally { globalThis.fetch = fetched; view.done(); }
});

// Ticket 365 (71b review N1, ruling 122.2): the kept edit rides on the saved assistant message as `refined`, beside the
// unchanged program and claims, so another browser that reopens the saved chat shows the edit with its note and Undo.
const reopen = messages => setOakWorkspaceFixture({ conversationId, messages: messages.map(message => ({ ...message, state: "complete", usage: null })) });
const savedRecord = messages => {
  const at = Date.now();
  return { conversationId, version: 1, messages, interruptedTurns: [], createdAt: at, lastSavedMessageAt: at, updatedAt: at,
    expiresAt: at + 30 * 24 * 60 * 60 * 1000, lastNewSavedMessageId: messages.at(-1).id };
};

test("365 a saved chat with a kept edit, reopened from the saved copy with an empty localStorage, shows the refined text, note and Undo", async () => {
  const before = html();
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  const snapshot = projectOakSavedHistory(getOakWorkspace());
  const saved = snapshot.messages.find(message => message.id === id);
  assert.deepEqual(saved.refined, edit, "the saved copy carries the kept edit");
  assert.deepEqual(saved.answer, answer, "the refined text never becomes a checked claim");
  assert.equal(saved.ui.program, program);
  refine.resetOakRefine();
  memory.clear();
  reopen(snapshot.messages);
  const reopened = html();
  assert.match(reopened, /He used that training in EcoSmartLoop/);
  assert.doesNotMatch(reopened, /He put that training to work/);
  assert.match(reopened, /class="oak-refine__note"[^>]*>(?:(?!<\/p>).)*Paragraph shortened/);
  assert.match(reopened, /class="oak-refine__undo"[^>]*>(?:(?!<\/button>).)*Undo/);
  refine.undoOakRefine(id);
  assert.equal(refine.oakRefineOverlay(id), null, "Undo clears the reopened copy's edit");
  assert.equal(memory.get("oak-refine:v1") ?? "[]", "[]", "and this browser's kept copy");
  assert.equal(html(), before);
});

test("365 the reopened message's edit reads before this browser's kept copy, and a new refine replaces it", async () => {
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  const snapshot = projectOakSavedHistory(getOakWorkspace());
  refine.resetOakRefine();
  memory.set("oak-refine:v1", JSON.stringify([[id, { ...edit, instruction: "simpler", claims: [{ id: "claim-3", text: "He used the training later." }] }]]));
  reopen(snapshot.messages);
  assert.deepEqual(refine.oakRefineOverlay(id), edit, "the saved copy wins over a stale local one");
  assert.match(html(), /Paragraph shortened/);
  const simpler = { ...edit, instruction: "simpler", claims: [{ id: "claim-3", text: "He used it in EcoSmartLoop." }] };
  await refine.refineOakBlock({ id, instruction: "simpler", send: answered(200, { requestId: id, edit: simpler }) });
  assert.deepEqual(refine.oakRefineOverlay(id), simpler, "the edit made here replaces the reopened one");
  assert.match(html(), /Paragraph simplified/);
});

test("365 a saved message without refined parses as today; a refined that does not fit its ui is rejected", async () => {
  const plain = projectOakSavedHistory(getOakWorkspace()).messages.find(message => message.id === id);
  assert.equal("refined" in plain, false, "no kept edit, no field");
  assert.ok(savedConversationMessageSchema.safeParse(plain).success);
  assert.ok(savedConversationMessageSchema.safeParse({ ...plain, refined: edit }).success);
  const { ui: _ui, ...noLayout } = plain;
  const misfits = [
    { ...edit, statement: "a" },
    { ...edit, statement: "root" },
    { ...edit, statement: "missing" },
    { ...edit, component: "Points" },
    { ...edit, claims: [{ id: "claim-1", text: "Shorter." }] },
    { ...edit, claims: [{ id: "claim-3", text: shorter }, { id: "claim-4", text: "More." }] },
    { ...edit, claims: [] },
    { ...edit, instruction: "longer" },
  ];
  for (const refined of misfits) assert.equal(savedConversationMessageSchema.safeParse({ ...plain, refined }).success, false, JSON.stringify(refined));
  assert.equal(savedConversationMessageSchema.safeParse({ ...noLayout, refined: edit }).success, false, "an edit needs the layout it was made on");
});

test("365 a stored refined that stops fitting is dropped on read; the layout and every other field stay", () => {
  const plain = projectOakSavedHistory(getOakWorkspace()).messages;
  const stale = plain.map(message => message.id === id ? { ...message, refined: { ...edit, statement: "a" } } : message);
  const read = savedConversationRecordReadSchema.safeParse(savedRecord(stale));
  assert.ok(read.success, "the chat still opens");
  const message = read.data.messages.find(item => item.id === id);
  assert.equal("refined" in message, false);
  assert.equal(message.ui.program, program);
  assert.deepEqual(message.answer, answer);
  const kept = savedConversationRecordReadSchema.safeParse(savedRecord(plain.map(item => item.id === id ? { ...item, refined: edit } : item)));
  assert.deepEqual(kept.data.messages.find(item => item.id === id).refined, edit, "a fitting edit reads back as saved");
});

// Ticket 366 (review r365 N1, N2): a saved chat's edit follows the visitor's last choice. After a kept refine or Undo on an
// answer the saved record holds, the page amends that saved message, so a fresh browser that reopens the chat reads the same.
const { oakSavedDelta } = loadTsx("src/lib/oakSavedHistoryClient.ts");
function worker(record) {
  const server = { stored: record, calls: [] };
  server.amend = async body => {
    server.calls.push(body);
    if (body.expectedVersion !== server.stored.version) throw new Error("conflict");
    server.stored = { ...server.stored, version: server.stored.version + 1, messages: server.stored.messages.map(message => {
      if (message.id !== body.messageId) return message;
      const { refined: _old, ...rest } = message;
      return body.refined ? { ...rest, refined: body.refined } : rest;
    }) };
    return server.stored;
  };
  return server;
}
const freshBrowser = record => {
  refine.resetOakRefine();
  memory.clear();
  reopen(record.messages);
  setOakWorkspaceFixture({ savedRecord: record });
};

test("366 refine, save, Undo, reload in a fresh browser shows the stored paragraph", async () => {
  const before = html();
  const unsaved = worker(null);
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }), amend: unsaved.amend });
  await refine.settledOakRefineAmends?.();
  assert.equal(unsaved.calls.length, 0, "a chat not yet saved sends no amend; its edit rides in the Save");
  const server = worker(savedRecord(projectOakSavedHistory(getOakWorkspace()).messages));
  assert.deepEqual(server.stored.messages.find(message => message.id === id).refined, edit);
  setOakWorkspaceFixture({ savedRecord: server.stored });
  refine.undoOakRefine(id, { amend: server.amend });
  await refine.settledOakRefineAmends?.();
  assert.deepEqual(server.calls, [{ intent: "explicit-refine-amend", conversationId, expectedVersion: 1, messageId: id, refined: null }]);
  assert.equal(getOakWorkspace().savedRecord.version, 2, "the page holds the amended record");
  assert.equal(oakSavedDelta(getOakWorkspace().savedRecord, projectOakSavedHistory(getOakWorkspace())), null, "so the next append is still a prefix");
  freshBrowser(server.stored);
  assert.equal(refine.oakRefineOverlay(id), null);
  assert.equal(html(), before);
});

test("366 refine again after reopen, reload shows the newer edit", async () => {
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  const server = worker(savedRecord(projectOakSavedHistory(getOakWorkspace()).messages));
  freshBrowser(server.stored);
  assert.match(html(), /Paragraph shortened/);
  const simpler = { ...edit, instruction: "simpler", claims: [{ id: "claim-3", text: "He used it in EcoSmartLoop." }] };
  await refine.refineOakBlock({ id, instruction: "simpler", send: answered(200, { requestId: id, edit: simpler }), amend: server.amend });
  await refine.settledOakRefineAmends?.();
  assert.deepEqual(server.calls.map(call => [call.messageId, call.refined, call.expectedVersion]), [[id, simpler, 1]]);
  assert.equal(oakSavedDelta(getOakWorkspace().savedRecord, projectOakSavedHistory(getOakWorkspace())), null);
  freshBrowser(server.stored);
  assert.deepEqual(refine.oakRefineOverlay(id), simpler);
  assert.match(html(), /Paragraph simplified/);
  assert.match(html(), /He used it in EcoSmartLoop\./);
});

test("366 with nothing to change, no amend is sent", async () => {
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }) });
  const server = worker(savedRecord(projectOakSavedHistory(getOakWorkspace()).messages));
  freshBrowser(server.stored);
  await refine.refineOakBlock({ id, instruction: "shorter", send: answered(200, { requestId: id, edit }), amend: server.amend });
  await refine.settledOakRefineAmends?.();
  assert.equal(server.calls.length, 0, "the same edit the saved copy holds sends nothing");
});

// Ticket 71 flip (parity gaps 1, 3, 4 against Magic Patterns bcae816c and Strut): while a refine is in flight the block it
// acts on is marked and names the edit beside itself, and a used-up refine allowance reads as a limit, not a failure.
class Node {
  constructor(tag, children = [], text = "") {
    this.tagName = tag.toUpperCase();
    this.children = children;
    this.text = text;
    this.attributes = new Map();
    this.parentElement = null;
    for (const child of children) child.parentElement = this;
  }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
  querySelectorAll() { return this.children.flatMap(child => [child, ...child.querySelectorAll()]); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
}

test("71 flip the busy block is marked, and the mark goes when the refine settles", () => {
  const cite = new Node("sup", [], "1");
  const target = new Node("p", [new Node("span", [], claim3), cite]);
  const other = new Node("p", [], answer.claims[0].text);
  const root = new Node("div", [new Node("div", [new Node("h3", [], "In order"), other, target])]);
  const clear = refine.oakRefineMarkBusy(root, [claim3]);
  assert.equal(target.getAttribute("data-oak-refine-busy"), "", "the paragraph the edit acts on is marked");
  assert.equal(other.getAttribute("data-oak-refine-busy"), null, "no other block is marked");
  clear();
  assert.equal(target.getAttribute("data-oak-refine-busy"), null);

  const a = new Node("li", [], answer.claims[0].text), b = new Node("li", [], answer.claims[1].text);
  const list = new Node("ol", [a, b]);
  const two = new Node("div", [list, new Node("p", [], claim3)]);
  refine.oakRefineMarkBusy(two, [answer.claims[0].text, answer.claims[1].text]);
  assert.equal(list.getAttribute("data-oak-refine-busy"), "", "a block of two claims is marked as one, at their common block");
  assert.equal(refine.oakRefineMarkBusy(new Node("div", [new Node("p", [], "nothing here")]), [claim3])(), undefined,
    "no match marks nothing and clears safely");
});

test("71 flip (r71flip M1) the busy mark paints outside layout: tint and hairline, no padding, margin, border or label in the block", () => {
  const css = readFileSync(new URL("../../../src/styles/agent/refine.css", import.meta.url), "utf8");
  const rules = [...css.matchAll(/([^{}]*\[data-oak-refine-busy\][^{}]*)\{([^}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  assert.ok(rules.length > 0, "a busy rule exists");
  for (const { selector, body } of rules) {
    assert.doesNotMatch(selector, /::?(after|before)/, `${selector}: no generated label inside the block`);
    assert.doesNotMatch(body, /(^|[;\s])(padding|margin|border|width|height|inset|position)[\w-]*\s*:/, `${selector}: nothing that moves or resizes the block`);
  }
  assert.match(rules[0].body, /box-shadow:[^;]*var\(--panel-soft\)/);
  assert.match(rules[0].body, /outline:[^;]*var\(--line\)/);
});

const limitAt = new Date(Date.UTC(2026, 10, 29, 22, 30)).toISOString();
const limitWorker = (error, extra = {}) => async () => new Response(JSON.stringify({ error, ...extra }), { status: 429, headers: { "Content-Type": "application/json" } });

test("71 flip an over-limit refine reads as a limit with when it comes back, distinct from a failure, and aloud", async () => {
  const view = pressable();
  const fetched = globalThis.fetch;
  try {
    globalThis.fetch = limitWorker("attempt-rate-limited", { resetsAt: limitAt });
    view.draw();
    view.seen.items.get("Shorter")();
    await heard(view.said, 1);
    const line = view.said[0];
    assert.match(line, /^Refine limit reached\. Back at \d{1,2}:\d{2}\s?(AM|PM)?\. The paragraph is as it was\.$/i);
    assert.doesNotMatch(line, /did not go through/);
    assert.match(view.draw(), /<p class="oak-refine__note">Refine limit reached\. Back at /);
    assert.match(view.draw(), /oak-refine__trigger/, "the control stays for when the limit lifts");

    globalThis.fetch = limitWorker("budget-unavailable");
    view.seen.items.get("Simpler")();
    await heard(view.said, 2);
    assert.equal(view.said[1], "Refine limit reached for now. The paragraph is as it was.", "a budget denial has no time to promise");
    assert.match(view.draw(), /Refine limit reached for now\./);
  } finally { globalThis.fetch = fetched; view.done(); }
  assert.equal(await refine.refineOakBlock({ id, instruction: "shorter", send: limitWorker("attempt-rate-limited", { resetsAt: limitAt }) }), "limited");
});

test("71 flip the gallery's limited state draws the limit line with no model call", () => {
  const seeded = JSON.parse(readFileSync(new URL("../../../src/data/dev/oak-states/refine-block.json", import.meta.url), "utf8"))
    .find(state => state.id === "refine-block-limited");
  assert.deepEqual(seeded?.refineSeed, { limited: true });
  const icons = JSON.parse(readFileSync(new URL("../../../design/visual-integration/oak-agent-assets/refine-block.json", import.meta.url), "utf8"));
  assert.equal(icons["refine-block-limited"]?.iconOnly, true);
  seed.forceOakRefineSeed(seeded.refineSeed);
  assert.match(html(), /<p class="oak-refine__note">Refine limit reached for now\. The paragraph is as it was\.<\/p>/);
  assert.match(html(), /oak-refine__trigger/);
});
