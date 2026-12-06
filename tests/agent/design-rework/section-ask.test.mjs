import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import * as React from "react";
import { createLoader, loadTsx, strictLoader, stubSets } from "./load-tsx.mjs";

const { createElement } = React;

const root = path.resolve(import.meta.dirname, "../../..");
const read = (file) => readFileSync(path.join(root, file), "utf8");

const calls = [];
const workspace = {
  OAK_DRAFT_LIMIT: 2000,
  quotes: [],
  requestOakWorkspace: (target) => { calls.push(["open", target ?? null]); return true; },
  getOakWorkspace: () => ({ quotes: workspace.quotes }),
  addOakQuote: (text) => { calls.push(["quote", text]); workspace.quotes = [...workspace.quotes, { id: String(workspace.quotes.length), text }]; return "added"; },
  setOakDraft: (draft) => calls.push(["draft", draft]),
};
const load = createLoader({ use: [stubSets.icons], stubs: { "@/lib/oakWorkspace": workspace }, interop: true });
const flag = load("src/lib/oakSectionStaging.ts");
const ask = load("src/components/OakSectionAsk.tsx");
const chips = load("src/data/oakStarterChips.ts");

const reset = () => { calls.length = 0; workspace.quotes = []; flag.clearOakStagedSections(); };
test.afterEach(reset);

globalThis.window ??= { innerWidth: 1280, innerHeight: 800, outerWidth: 1280, outerHeight: 900, screen: {}, addEventListener() {}, removeEventListener() {} };
const store = loadTsx("src/lib/oakWorkspace.ts");

/** Holds every chat stream open, recording each request's turn, so a test reads what the agent was sent. */
function holdChat() {
  const turns = [], release = [];
  globalThis.fetch = async (url, init) => {
    if (url !== "/api/oak/chat") return new Response("{}", { status: 503 });
    const turn = JSON.parse(init.body).turn;
    turns.push(turn);
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: "start", messageId: turn.requestId })}\n\n`));
      release.push(() => controller.error(new Error("released")));
    } }), { headers: { "X-Oak-Request-Id": turn.requestId, "x-vercel-ai-ui-message-stream": "v1" } });
  };
  return { turns, release: () => release.splice(0).forEach(fn => fn()) };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const element = (type, props) => ({ type, props: props ?? {} });
const tree = (root) => {
  const nodes = [];
  const visit = node => { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== "object") return; nodes.push(node); visit(node.props.children); };
  visit(root);
  return nodes;
};
const hooks = { useId: () => "composer", useRef: current => ({ current }), useLayoutEffect() {}, useEffect() {}, useState: value => [value, () => {}], lazy: () => "lazy", Suspense: "suspense" };

/** The real starter handler the conversation hands its empty state, wired to the real store. */
function conversationStarter() {
  const host = strictLoader(import.meta.url, { missing: "empty" })("src/components/agent/OakConversation.tsx", {
    "./OakTurnstile": { OakVerification: "div", useOakVerification: () => ({ verifying: false, mounted: false, attempt: 0, dismiss() {} }) },
    react: hooks,
    "react/jsx-runtime": { jsx: element, jsxs: element, Fragment: "fragment" },
    "@/lib/oakWorkspace": store,
    "@/lib/oakDocumentsWorkspace": { useOakDocumentsWorkspace: () => ({ pending: false, usedSelections: [], documents: [] }) },
    "@/lib/oakAccountClient": { getOakAccountContext: () => ({ epoch: 0 }) },
    "../../../packages/oak-agent-contracts/src/transport": { roleDescriptionMaxBytes: 8000 },
    "./OakEmptyState": { OakEmptyState: "empty-state", oakStarters: ["a", "b", "Help me draft a question"] },
  });
  const empty = tree(host.OakConversation({ state: store.getOakWorkspace(), onContact() {}, geometryKey: "1280:800" })).find(node => node.type === "empty-state");
  assert.ok(empty, "the empty state shows before the first question");
  return empty.props.onStarter;
}

/** The real empty state's starter rows, as the visitor sees them, each with the press it makes. */
function emptyStarters(onStarter, { paused = null } = {}) {
  const view = strictLoader(import.meta.url, { missing: "real" })("src/components/agent/OakEmptyState.tsx", {
    react: hooks,
    "react/jsx-runtime": { jsx: element, jsxs: element, Fragment: "fragment" },
    "@/lib/oakWorkspace": { ...store, useOakWorkspace: () => store.getOakWorkspace() },
    "@/lib/oakSectionStaging": flag,
    "@/components/ui/button": { Button: "button" },
    "@/components/ui/Icon": { Icon: "icon" },
    "@/components/ui/suggestion": { Suggestion: "suggestion", Suggestions: "suggestions" },
    "./OakActivitySprite": { OakSprite: "sprite" },
    "./OakAccountAvatar": { useOakAccount: () => ({ ready: false }) },
    "./OakPausedBanner": { OakPausedBanner: "banner", useOakPausedView: () => paused },
    "./OakTip": { OakTip: "tip" },
  });
  return tree(view.OakEmptyState({ onStarter, route: "/work/oak-agent/" })).filter(node => node.type === "suggestion")
    .map(node => ({ text: node.props.suggestion, press: () => node.props.onSelect(node.props.suggestion) }));
}

test("section ask: a section starter pressed with the section's chip staged sends the section with it, and the chip clears", async () => {
  const chat = holdChat();
  store.setOakWorkspaceFixture({ presentation: "human-agent", viewportSupported: true, messages: [], pending: false, error: null, draft: "", quotes: [] });
  assert.equal(store.addOakQuote("How the system works"), "added");
  flag.stageOakSection("How the system works");
  const starters = emptyStarters(conversationStarter());
  const starter = starters.find(row => row.text === "Summarize this section");
  assert.ok(starter, "the section's starters show while its chip is staged");
  starter.press();
  await settle();
  assert.equal(chat.turns.length, 1, "the starter asks straight away");
  assert.match(chat.turns[0].task.text, /How the system works/, "the agent is told which section");
  assert.match(chat.turns[0].task.text, /Summarize this section/);
  assert.equal(chat.turns[0].quotedLines, 1);
  assert.deepEqual(store.getOakWorkspace().quotes, [], "the chip leaves the box as a normal send's does");
  chat.release();
  await settle();
  store.setOakWorkspaceFixture({ messages: [], pending: false, error: null, draft: "", quotes: [] });
});

/** The icon's own functions over the real quote store; only opening the panel is stubbed, since node has no page. */
const askReal = createLoader({ use: [stubSets.icons], interop: true, stubs: {
  "@/lib/oakWorkspace": { ...store, requestOakWorkspace: () => true },
  "@/lib/oakSectionStaging": flag,
} })("src/components/OakSectionAsk.tsx");

test("section ask: a long selection stages the shortened text its chip shows, and a second press adds no second chip", () => {
  store.setOakWorkspaceFixture({ messages: [], pending: false, error: null, draft: "", quotes: [] });
  const long = Array.from({ length: 40 }, (_, index) => `word${index}`).join(" ").repeat(2);
  assert.ok(long.length > 280);
  assert.equal(askReal.oakAskAboutSection({ tag: "work.article", title: "Results" }, null, long), true);
  const shown = store.getOakWorkspace().quotes.map(quote => quote.text);
  assert.equal(shown.length, 1);
  assert.ok(shown[0].length <= 280, "the chip holds the shortened text");
  assert.equal(flag.oakStagedSection(shown), shown[0], "the section's starters show for the chip on screen");
  askReal.oakAskAboutSection({ tag: "work.article", title: "Results" }, null, long);
  assert.equal(store.getOakWorkspace().quotes.length, 1, "pressing again for the same section keeps one chip");
  store.setOakWorkspaceFixture({ quotes: [] });
});

/** Headings and text in document order: a node follows a heading when it comes later on the page or sits inside it. */
const page = (count) => {
  const at = new Map();
  const node = (name, index) => { const value = { name, contains: other => other === value, compareDocumentPosition: other => at.get(other) > at.get(value) ? 4 : 2 }; at.set(value, index); return value; };
  const headings = Array.from({ length: count }, (_, index) => node(`h2-${index}`, index * 10));
  return { headings, text: (index) => node(`p-${index}`, index) };
};

test("section ask: on an article, a selection belongs to the heading above it, and none before the first", () => {
  const { headings, text } = page(3);
  assert.equal(ask.oakSelectionHeading(headings, text(15)), headings[1]);
  assert.equal(ask.oakSelectionHeading(headings, text(25)), headings[2]);
  assert.equal(ask.oakSelectionHeading(headings, headings[0]), headings[0], "a selection in the heading itself");
  assert.equal(ask.oakSelectionHeading(headings, text(-1)), null, "text before the first section heading has no section");
  const one = page(1);
  assert.equal(ask.oakSelectionHeading(one.headings, one.text(-1)), one.headings[0], "a one-heading section owns all of its text");
});

test("section ask: ?assistant= is read on each mount and on every in-site page load, until the mount goes", () => {
  const listeners = new Map(), opened = [];
  const target = { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: (name, fn) => listeners.get(name) === fn && listeners.delete(name) };
  const stop = ask.watchOakAssistantLink(target, () => opened.push("open"));
  assert.equal(opened.length, 1, "read on mount");
  listeners.get("astro:page-load")();
  assert.equal(opened.length, 2, "read again after in-site navigation");
  const again = ask.watchOakAssistantLink(target, () => opened.push("second mount"));
  assert.equal(opened.at(-1), "second mount", "a later mount reads the link too");
  again();
  stop();
  assert.equal(listeners.size, 0);
});

test("section ask: with no section staged, a page starter and a suggestion chip still ask only their own words", async () => {
  const chat = holdChat();
  store.setOakWorkspaceFixture({ presentation: "human-agent", viewportSupported: true, messages: [], pending: false, error: null, draft: "", quotes: [] });
  const starters = emptyStarters(conversationStarter());
  assert.ok(!starters.some(row => row.text === "Summarize this section"), "the page's own starters show");
  const page = starters.find(row => !/draft a question/i.test(row.text));
  page.press();
  await settle();
  assert.deepEqual(chat.turns.map(turn => [turn.task.text, turn.quotedLines]), [[page.text, undefined]]);
  chat.release();
  await settle();
  store.setOakWorkspaceFixture({ messages: [], pending: false, error: null, draft: "", quotes: [] });
  assert.equal(store.askOakSuggestion("What has Steve built?"), true);
  await settle();
  assert.deepEqual(chat.turns.map(turn => [turn.task.text, turn.quotedLines]).at(-1), ["What has Steve built?", undefined]);
  chat.release();
  await settle();
  store.setOakWorkspaceFixture({ messages: [], pending: false, error: null, draft: "", quotes: [] });
});

const mounts = [
  "src/components/home/sections/HomeProof.astro",
  "src/components/home/sections/HomeWorkspace.astro",
  "src/components/work/WorkPreviewSection.astro",
  "src/pages/work/[...slug].astro",
];

test("section ask: 38i5 retired the switch, so every Astro mount draws the icon unguarded", () => {
  for (const file of mounts) {
    const source = read(file);
    const lines = source.split("\n").filter(line => /OakSectionAsk/i.test(line));
    assert.ok(lines.some(line => /[>}]<OakSectionAsk client:idle section=/.test(line)), `${file} mounts the icon`);
    for (const line of lines) {
      assert.match(line.trim(), /^(import OakSectionAsk from "@\/components\/OakSectionAsk";|.*[>}]<OakSectionAsk client:idle section=[^>]*\/>)$/,
        `${file}: only the import and the mount mention the icon, the mount joined to the tag before it so the HTML keeps main's whitespace`);
    }
  }
});

test("section ask: the icon is a named button tied to its heading, with no hidden copy of the heading", () => {
  const html = renderToStaticMarkup(createElement(ask.OakSectionAskButton, { headingId: "proof-title", onAsk: () => {} }));
  assert.match(html, /<button[^>]*type="button"/);
  assert.match(html, /aria-label="Ask about this section"/);
  assert.match(html, /aria-describedby="proof-title"/, "the heading describes the button instead of a copy of its words");
  assert.match(html, /data-icon="followUp"/);
  assert.doesNotMatch(html, /tabindex="-1"/, "reachable by keyboard");
  assert.doesNotMatch(html, /sr-only|visually-hidden|clip:\s*rect/, "no visually hidden text");
  const source = read("src/components/OakSectionAsk.tsx");
  assert.doesNotMatch(source, /sr-only|visually-hidden|textContent\s*=|innerText\s*=/, "the component writes no heading copy");
});

test("section ask: asking opens the same conversation with the section staged as a chip and sends nothing", () => {
  const target = { tagName: "BUTTON" };
  assert.equal(ask.oakAskAboutSection({ tag: "home.proof", title: "How the system works" }, target), true);
  assert.deepEqual(calls, [["open", target], ["quote", "How the system works"]]);
  assert.equal(flag.oakStagedSection(["How the system works"]), "How the system works");
  ask.oakAskAboutSection({ tag: "home.proof", title: "How the system works" }, target);
  assert.equal(calls.filter(([kind]) => kind === "quote").length, 1, "a second press keeps one chip");
});

test("section ask: on the real store, pressing the icon sends nothing and leaves the visitor's draft alone", async () => {
  const chat = holdChat();
  store.setOakWorkspaceFixture({ presentation: "human-agent", viewportSupported: true, messages: [], pending: false, error: null, draft: "half a thought", quotes: [] });
  assert.equal(askReal.oakAskAboutSection({ tag: "home.proof", title: "How the system works" }, null), true);
  await settle();
  const state = store.getOakWorkspace();
  assert.deepEqual(chat.turns, [], "no request goes out");
  assert.deepEqual(state.messages, []);
  assert.equal(state.pending, false);
  assert.equal(state.draft, "half a thought");
  assert.deepEqual(state.quotes.map(quote => quote.text), ["How the system works"]);
  store.setOakWorkspaceFixture({ draft: "", quotes: [] });
});

test("section ask: a text selection inside the section is what the icon stages", () => {
  ask.oakAskAboutSection({ tag: "home.proof", title: "How the system works" }, null, "  the planner reads every source  ");
  assert.deepEqual(calls.at(-1), ["quote", "the planner reads every source"]);
  assert.equal(ask.oakSectionSelection(" x "), "", "a stray character is not a selection");
});

test("section ask: shown on focus and hover only where hover exists, always visible on touch widths", () => {
  const css = read("src/styles/section-ask.css");
  assert.match(read("src/components/OakSectionAsk.tsx"), /import "@\/styles\/section-ask\.css";/);
  const hidden = /@media \(hover: hover\) and \(min-width: 48rem\) \{([\s\S]*?)\n\}/.exec(css);
  assert.ok(hidden, "the icon hides only on hover-capable wide screens");
  assert.match(hidden[1], /\.oak-section-ask__button \{\s*opacity: 0;\s*\}/);
  assert.match(hidden[1], /\.oak-section-ask-row:hover \.oak-section-ask__button/);
  assert.match(hidden[1], /\.oak-section-ask__button:focus-visible/);
  assert.match(hidden[1], /\[data-oak-section-selecting\] \.oak-section-ask__button/);
  assert.equal(css.match(/opacity: 0/g).length, 1, "no other rule hides it");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^@]*transition: none/);
  assert.match(css, /@media \(hover: none\), \(pointer: coarse\) \{[^@]*min-inline-size: 44px/, "a 44px target on any touch screen, hybrids that report hover included");
});

test("section ask: the row keeps the heading's own layout and the icon leaves the flow, so a centered heading stays centered (N5)", () => {
  const css = read("src/styles/section-ask.css");
  const rule = (selector) => new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  const row = rule(".oak-section-ask-row");
  assert.match(row, /position: relative;/);
  assert.match(row, /padding-inline-end: var\(--oak-section-ask-slot\);/, "room for the icon after the longest line");
  assert.doesNotMatch(row, /display: flex/, "the heading is not a flex item that shrinks or recenters with the icon");
  assert.doesNotMatch(css, /margin-block: 0|margin-inline: 0|oak-section-ask-row[^{]*\{[^}]*justify-content/, "the heading keeps the margins and alignment it has on main");
  assert.match(rule(".center-copy > .oak-section-ask-row,\n.oak-section-ask-row:has(> .section-title)"), /padding-inline: var\(--oak-section-ask-slot\);/,
    "a centered row reserves the icon's room on both sides, so the text's center does not move");
  const host = rule(".oak-section-ask");
  assert.match(host, /position: absolute;/, "the icon takes no room in the heading's line");
  assert.match(host, /left: calc\(100% - var\(--oak-section-ask-slot\)\);/, "until measured, at the row's end; OakSectionAsk then sets left and top from the last line");
  assert.match(host, /top: 50%;/);
  assert.match(read("src/components/OakSectionAsk.tsx"), /host\.style\.left = `\$\{at\.x\}px`;[\s\S]*host\.style\.top = `\$\{at\.y\}px`;/);
  assert.match(rule(".work-article-body > .oak-section-ask-row:first-child > h2"), /margin-top: 0;/, "a first article heading keeps main's flush top");
  assert.match(rule(".work-article-body > .oak-section-ask-row"), /width: min\(100%, var\(--work-reading-width\)\);/, "the heading stays in the reading column");
});

test("section ask: on a heading that wraps, the icon sits after the last line's text, on that line's center (N4)", () => {
  const row = { left: 100, top: 40, right: 900 };
  const lines = [{ left: 100, right: 880, top: 40, height: 48, width: 780 }, { left: 100, right: 420, top: 88, height: 48, width: 320 }, { left: 420, right: 420, top: 88, height: 48, width: 0 }];
  assert.deepEqual(ask.oakSectionAskPlace(row, lines), { x: 320, y: 72 }, "after the second line's last word, not at the row's right edge");
  const centered = [{ left: 350, right: 650, top: 40, height: 48, width: 300 }];
  assert.deepEqual(ask.oakSectionAskPlace(row, centered), { x: 550, y: 24 }, "a centered one-line heading keeps its icon just after its text");
  assert.equal(ask.oakSectionAskPlace(row, []), null, "a heading with no laid-out text keeps the fallback place");
});


test("section ask: ?assistant=<message> opens the chat with the message in the box, never sent", () => {
  assert.equal(ask.oakAssistantMessage("?assistant=What%20did%20Steve%20build%3F"), "What did Steve build?");
  assert.equal(ask.oakAssistantMessage("?assistant=%20%20"), null);
  assert.equal(ask.oakAssistantMessage("?q=1"), null);
  const replaced = [];
  const opened = ask.openOakAssistantLink({ href: "https://steveoak.com/work/?assistant=Hi&x=1#top", search: "?assistant=Hi&x=1" }, { state: null, replaceState: (_s, _t, url) => replaced.push(url) });
  assert.equal(opened, true);
  assert.deepEqual(calls, [["open", null], ["draft", "Hi"]]);
  assert.deepEqual(replaced, ["/work/?x=1#top"], "the message leaves the address so a reload does not reopen it");
});

test("section ask: a staged section swaps the empty state's starters for section starter chips", () => {
  const starters = chips.oakSectionStarters("How the system works");
  assert.equal(starters.length, 3);
  for (const starter of starters) assert.ok(starter.text.length <= 40 && starter.intent, starter.text);
  store.setOakWorkspaceFixture({ messages: [], pending: false, error: null, draft: "", quotes: [] });
  store.addOakQuote("How the system works");
  flag.stageOakSection("How the system works");
  assert.deepEqual(emptyStarters(() => {}).map(row => row.text), starters.map(starter => starter.text), "the section's starters while its chip is staged");
  store.removeOakQuote(store.getOakWorkspace().quotes[0].id);
  assert.ok(!emptyStarters(() => {}).some(row => starters.some(starter => starter.text === row.text)), "removing the chip brings the page's starters back");
  store.setOakWorkspaceFixture({ quotes: [] });
});

test("section ask: the conversation gallery state stages a section chip, and the off state is gone (38i5)", () => {
  flag.stageOakSection("How the system works");
  assert.equal(flag.oakStagedSection(["How the system works"]), "How the system works");
  const states = JSON.parse(read("src/data/dev/oak-states/section-ask.json"));
  assert.ok(states.some(state => state.id === "section-ask-chip" && state.stagedSection === "How the system works" && state.workspace?.quotes?.length === 1));
  assert.ok(!states.some(state => state.id === "section-ask-off" || "sectionAsk" in state));
  assert.match(read("src/dev/OakStatesGallery.tsx"), /if \(entry\.stagedSection\) stageOakSection\(entry\.stagedSection\);/);
});

test("section ask: pressing a second section's icon replaces the first section's chip, so a section starter sends one section (N2)", () => {
  store.setOakWorkspaceFixture({ messages: [], pending: false, error: null, draft: "", quotes: [] });
  store.addOakQuote("a line the visitor quoted");
  askReal.oakAskAboutSection({ tag: "home.proof", title: "How the system works" }, null);
  askReal.oakAskAboutSection({ tag: "home.workspace", title: "Selected work" }, null);
  const shown = store.getOakWorkspace().quotes.map(quote => quote.text);
  assert.deepEqual(shown, ["a line the visitor quoted", "Selected work"], "one section chip, the latest, and the visitor's own quote stays");
  assert.equal(flag.oakStagedSection(shown), "Selected work");
  askReal.oakAskAboutSection({ tag: "home.proof", title: "How the system works" }, null);
  assert.deepEqual(store.getOakWorkspace().quotes.map(quote => quote.text), ["a line the visitor quoted", "How the system works"], "going back swaps again");
  store.setOakWorkspaceFixture({ quotes: [] });
});

const moments = ["answer", "empty", "paused", "caseEnd", "spotlight"];

test("section ask: each of the five moments has its own starters, short enough for one chip", () => {
  const sets = moments.map(moment => chips.oakMomentStarters(moment, "/work/ecosmartloop/"));
  for (const [index, set] of sets.entries()) {
    assert.ok(set.length >= 2, moments[index]);
    for (const starter of set) assert.ok(starter.text.length <= 48 && starter.intent, starter.text);
  }
  assert.equal(new Set(sets.map(set => set.map(starter => starter.text).join("|"))).size, 5, "no two moments share a set");
  for (const link of chips.oakMomentStarters("paused")) assert.match(link.href ?? "", /^\/[a-z/-]*$/, "while answers are paused the chips are page links");
});

test("section ask: the empty composer shows its moment's starters, and a paused allowance swaps them for page links that open the page", () => {
  store.setOakWorkspaceFixture({ messages: [], pending: false, error: null, draft: "", quotes: [] });
  assert.deepEqual(emptyStarters(() => {}).map(row => row.text), chips.oakMomentStarters("empty", "/work/oak-agent/").map(starter => starter.text));
  const paused = { title: "You have used the answers available for now.", detail: "", returnsAt: null };
  const links = chips.oakMomentStarters("paused");
  const rows = emptyStarters(() => assert.fail("a page link asks nothing"), { paused });
  assert.deepEqual(rows.map(row => row.text), links.map(link => link.text));
  const opened = [];
  const before = globalThis.window.location;
  globalThis.window.location = { assign: href => opened.push(href) };
  try { rows[0].press(); } finally { globalThis.window.location = before; }
  assert.deepEqual(opened, [links[0].href]);
});

const { OakTurn } = loadTsx("src/components/agent/OakTurn.tsx");
const cite = (url) => ({ documentId: `doc:${url}`, passageId: `doc:${url}:p1`, sectionId: `doc:${url}`, url });
const sourced = (urls) => ({ schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "c", hardPolicyVersion: "h", knowledgeRevision: "k", operations: [],
  kind: "sourced", acknowledgment: null, claims: urls.map((url, index) => ({ id: `claim-${index}`, text: `Point ${index}.`, citations: [cite(url)] })) });
const settledTurn = (props = {}) => renderToStaticMarkup(createElement(OakTurn, { latest: true, question: "What did Steve build?", progress: "", contactPreference: "open",
  retry: null, copied: null, onCopy() {}, onContact() {}, enter: false,
  message: { id: "m356", role: "assistant", text: "", answer: sourced(["https://steveoak.com/work/a/", "https://steveoak.com/work/b/"]), cards: [], usage: null, state: "complete", page: "/", ui: null }, ...props }));

test("section ask: after a settled answer with no follow-ups of its own, the answer moment's starters close the turn", () => {
  const answerStarters = chips.oakMomentStarters("answer").map(starter => starter.text);
  const html = settledTurn();
  for (const text of answerStarters) assert.ok(html.includes(text), text);
  const own = settledTurn({ related: ["What tools did he use?"] });
  assert.ok(own.includes("What tools did he use?") && !answerStarters.some(text => own.includes(text)), "the model's own follow-ups win");
  assert.ok(!answerStarters.some(text => settledTurn({ latest: false }).includes(text)), "only the latest answer offers them");
});

/** Show on page's own hooks, run by hand: each effect waits in `committed` until a test commits it, and a re-check is counted. */
const shownHooks = { effects: [], rechecks: 0 };
const shownReact = { ...React, useReducer: (_reducer, initial) => [initial, () => { shownHooks.rechecks += 1; }], useEffect: (effect) => { shownHooks.effects.push(effect); },
  useSyncExternalStore: (_subscribe, snapshot) => snapshot() };
const answerView = createLoader({ use: [stubSets.icons], interop: true, stubs: {
  react: shownReact,
  "@/lib/oakSectionStaging": flag,
  "@/lib/oakWorkspace": { ...store,
    closeOakWorkspace: () => { calls.push(["close"]); store.setOakWorkspaceFixture({ presentation: "human-browse" }); } },
} })("src/components/agent/OakTurn.tsx");
/** The same view over the real store, with the real close path that stops a running turn. */
const answerOnStore = createLoader({ use: [stubSets.icons], interop: true, stubs: {
  react: shownReact,
  "@/lib/oakSectionStaging": flag,
  "@/lib/oakWorkspace": store,
} })("src/components/agent/OakTurn.tsx");

/** A page with one element per id, each recording the scroll, focus and marks it is given; `width` answers width queries. */
function onPage(pathname, ids, { narrow = false, width = narrow ? 390 : 1280, chat = "human-browse" } = {}) {
  const listeners = new Map();
  const page = {};
  const made = id => ({ id, isConnected: true, scrolled: [], focused: [], marks: new Set(), attrs: new Map(), heard: new Map(),
    get ownerDocument() { return globalThis.document; },
    scrollIntoView(options) { this.scrolled.push(options); },
    focus(options) { this.focused.push(options); globalThis.document.activeElement = this; },
    blur() { if (globalThis.document.activeElement === this) globalThis.document.activeElement = null; [...(this.heard.get("blur") ?? [])].forEach(listener => listener({ target: this })); },
    addEventListener(type, listener) { this.heard.set(type, new Set([...(this.heard.get(type) ?? []), listener])); },
    removeEventListener(type, listener) { this.heard.get(type)?.delete(listener); },
    hasAttribute(name) { return this.attrs.has(name); }, getAttribute(name) { return this.attrs.get(name) ?? null; },
    setAttribute(name, value) { this.marks.add(name); this.attrs.set(name, String(value)); },
    removeAttribute(name) { this.marks.delete(name); this.attrs.delete(name); } });
  const elements = new Map(ids.map(id => [id, made(id)]));
  const saved = { document: globalThis.document, location: globalThis.location, matchMedia: globalThis.window.matchMedia };
  const queries = new Map();
  globalThis.document = { getElementById: id => elements.get(id) ?? null, activeElement: null, documentElement: { dataset: {} }, querySelectorAll: () => [],
    querySelector: selector => queries.get(selector) ?? null,
    addEventListener: (type, listener) => listeners.set(type, listener), removeEventListener: (type) => listeners.delete(type) };
  globalThis.location = { origin: "http://localhost:4321", pathname, href: `http://localhost:4321${pathname}` };
  globalThis.window.matchMedia = query => {
    const max = /max-width: ([\d.]+)(rem|px)/.exec(query), min = /min-width: ([\d.]+)(rem|px)/.exec(query);
    const px = match => Number(match[1]) * (match[2] === "rem" ? 16 : 1);
    return { matches: (!max || width <= px(max)) && (!min || width >= px(min)) && (max || min ? true : false) };
  };
  store.setOakWorkspaceFixture({ presentation: chat });
  return Object.assign(page, { elements, listeners, queries, mount: id => elements.set(id, made(id)), unmount: id => elements.delete(id),
    restore: () => { shownHooks.effects.length = 0; shownHooks.rechecks = 0; store.setOakWorkspaceFixture({ presentation: "human-browse" });
      Object.assign(globalThis, { document: saved.document, location: saved.location }); globalThis.window.matchMedia = saved.matchMedia; } });
}
const showButton = (answer) => tree(answerView.OakShowOnPage({ answer })).find(node => node.type === "button");

test("section ask: a cited part that mounts after the answer renders still gets Show on page, and a press scrolls the part the page has now (R2)", () => {
  const page = onPage("/work/ecosmartloop/", []);
  try {
    const answer = sourced(["https://steveoak.com/work/ecosmartloop/#results"]);
    assert.equal(showButton(answer), undefined, "the part is not on the page yet");
    page.mount("results");
    const cleanups = shownHooks.effects.splice(0).map(effect => effect());
    assert.equal(shownHooks.rechecks, 1, "once the turn is on screen it looks again");
    const button = showButton(answer);
    assert.ok(button, "the part mounted in the same commit as the turn, as the gallery's message box does");
    assert.equal(typeof page.listeners.get("astro:page-load"), "function", "and again after each page load, since the chat stays open across pages");
    page.unmount("results");
    page.mount("results");
    button.props.onClick();
    assert.equal(page.elements.get("results").scrolled.length, 1, "the element on the page now, not the one the render saw");
    page.unmount("results");
    assert.doesNotThrow(() => button.props.onClick(), "a part gone since the render is a quiet no-op");
    for (const cleanup of cleanups) cleanup?.();
    assert.equal(page.listeners.has("astro:page-load"), false, "the listener leaves with the turn");
  } finally { page.restore(); }
});

test("section ask: the Show on page gallery state cites a part the gallery page renders, so its still shows the button (R1)", () => {
  const state = JSON.parse(read("src/data/dev/oak-states/section-ask.json")).find(entry => entry.id === "section-ask-show-on-page");
  const here = state.workspace.messages.flatMap(message => message.answer?.claims ?? []).flatMap(claim => claim.citations)
    .map(citation => new URL(citation.url, "http://localhost:4321")).filter(url => url.pathname === "/__dev/oak-states" && url.hash);
  assert.equal(here.length, 1, "one citation points at a part of the gallery page");
  // Show on page closes the chat first (ruling 132), so the cited part must live on the gallery page, outside the chat.
  assert.match(read("src/dev/OakStatesGallery.tsx"), new RegExp(`id="${here[0].hash.slice(1)}"`), "the gallery page renders that id outside the chat");
  assert.doesNotMatch(read("src/components/agent/OakComposer.tsx"), new RegExp(`id="${here[0].hash.slice(1)}"`), "not inside the conversation, which closes");
});

test("section ask: an answer citing a part of this page offers Show on page, which scrolls to it and marks it for a moment", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = onPage("/work/ecosmartloop/", ["results"]);
  try {
    const answer = sourced(["https://steveoak.com/work/ecosmartloop/#results"]);
    showButton(answer).props.onClick();
    const element = page.elements.get("results");
    assert.equal(element.scrolled.length, 1);
    assert.equal(element.scrolled[0].block, "center");
    assert.ok(element.marks.has("data-oak-shown"), "marked as soon as it scrolls");
    t.mock.timers.tick(2400);
    assert.ok(!element.marks.has("data-oak-shown"), "the mark leaves after a moment");
    assert.ok(!calls.some(([kind]) => kind === "close"), "with the chat already closed, nothing is closed (and no turn is stopped)");
  } finally { page.restore(); }
});

test("section ask: a second Show on page press keeps the mark for its own full moment", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = onPage("/work/ecosmartloop/", ["results"]);
  try {
    const button = showButton(sourced(["https://steveoak.com/work/ecosmartloop/#results"]));
    const element = page.elements.get("results");
    button.props.onClick();
    t.mock.timers.tick(1500);
    button.props.onClick();
    t.mock.timers.tick(1000);
    assert.ok(element.marks.has("data-oak-shown"), "the first press's timer does not clear the second press's mark");
    t.mock.timers.tick(1100);
    assert.ok(!element.marks.has("data-oak-shown"), "the mark leaves a moment after the last press");
  } finally { page.restore(); }
});

test("section ask: the settled turn puts Show on page beside its Sources button, with one source too", () => {
  const page = onPage("/work/ecosmartloop/", ["results"]);
  const turn = (urls) => settledTurn({ message: { id: "m356", role: "assistant", text: "", answer: sourced(urls), cards: [], usage: null, state: "complete", page: "/", ui: null } });
  try {
    const many = turn(["https://steveoak.com/work/ecosmartloop/#results", "https://steveoak.com/work/b/"]);
    assert.ok(many.includes(">Sources<") && many.indexOf(">Sources<") < many.indexOf(">Show on page<"), "after the Sources button, in the same action row");
    assert.match(turn(["https://steveoak.com/work/ecosmartloop/#results"]), />Show on page</, "one source is enough");
  } finally { page.restore(); }
});

test("section ask: Show on page appears only for a part of the current page that exists", () => {
  const page = onPage("/work/ecosmartloop/", ["results"]);
  try {
    assert.equal(showButton(sourced(["https://steveoak.com/work/oakminder/#results"])), undefined, "another page's citation shows no chip");
    assert.equal(showButton(sourced(["https://steveoak.com/work/ecosmartloop/#missing"])), undefined, "a fragment not on the page shows no chip");
    assert.equal(showButton(sourced(["https://steveoak.com/work/ecosmartloop/"])), undefined, "a whole-page citation has nothing to point at");
    assert.ok(showButton(sourced(["/work/ecosmartloop#results"])), "a site-relative URL without its slash still counts");
  } finally { page.restore(); }
});

test("section ask: on a phone, Show on page closes the chat sheet first so the page is visible", () => {
  const page = onPage("/work/ecosmartloop/", ["results"], { narrow: true, chat: "human-agent" });
  try {
    showButton(sourced(["https://steveoak.com/work/ecosmartloop/#results"])).props.onClick();
    assert.deepEqual(calls.filter(([kind]) => kind === "close"), [["close"]]);
    assert.equal(page.elements.get("results").scrolled.length, 1);
  } finally { page.restore(); }
});

test("section ask: the close-first rule covers every width the open panel overlays, not only phones (900 and 1280 too)", () => {
  for (const width of [390, 768, 900, 1100, 1280, 1920]) {
    const page = onPage("/work/ecosmartloop/", ["results"], { width, chat: "human-agent" });
    try {
      calls.length = 0;
      showButton(sourced(["https://steveoak.com/work/ecosmartloop/#results"])).props.onClick();
      assert.deepEqual(calls.filter(([kind]) => kind === "close"), [["close"]], `${width}px: the open chat closes before the scroll`);
      assert.equal(page.elements.get("results").scrolled.length, 1, `${width}px: one scroll`);
    } finally { page.restore(); }
  }
});

/** The launcher as the real store sees it once the page is visible again, and the dialog's own late return focus (Base UI
 * resolves `finalFocus` after the close animation, when the page is no longer aria-hidden, and focuses what it gets). */
function launcherOn(page) {
  const launcher = { id: "launcher", isConnected: true, closest: () => null, getClientRects: () => [{}], focus() { globalThis.document.activeElement = this; } };
  page.queries.set("[data-oak-workspace-launcher]", launcher);
  const saved = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ visibility: "visible" });
  const dialogReturnsFocus = () => {
    const target = store.oakReturnFocus();
    if (target) target.focus({ preventScroll: true });
    return target;
  };
  return { launcher, dialogReturnsFocus, restore: () => { globalThis.getComputedStyle = saved; } };
}

test("section ask: the chat's late return focus, resolved after the close, leaves focus on the shown part and only for that close (R1)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = onPage("/work/ecosmartloop/", ["results"], { width: 1280, chat: "human-agent" });
  const dialog = launcherOn(page);
  try {
    showButton(sourced(["https://steveoak.com/work/ecosmartloop/#results"])).props.onClick();
    const element = page.elements.get("results");
    assert.equal(globalThis.document.activeElement, element, "focus lands on the part at the press");
    t.mock.timers.tick(250);
    dialog.dialogReturnsFocus();
    assert.equal(globalThis.document.activeElement, element, "the dialog's return focus after the close does not move it to the launcher");
    assert.equal(element.scrolled.length, 1, "the page did not jump twice");
    assert.equal(dialog.dialogReturnsFocus(), dialog.launcher, "the next close returns focus to the launcher as before");
  } finally { dialog.restore(); page.restore(); }
});

test("section ask: after Show on page the marked part is the focused element, the page scrolls once, and the chat's return focus does not take it back", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = onPage("/work/ecosmartloop/", ["results"], { width: 900, chat: "human-agent" });
  const dialog = launcherOn(page);
  try {
    showButton(sourced(["https://steveoak.com/work/ecosmartloop/#results"])).props.onClick();
    const element = page.elements.get("results");
    assert.equal(element.getAttribute("tabindex"), "-1", "focusable while marked");
    assert.equal(globalThis.document.activeElement, element, "focus lands on the part");
    dialog.dialogReturnsFocus();
    assert.ok(element.focused.length > 0 && element.focused.every(options => options?.preventScroll === true), "every focus keeps the scroll");
    assert.equal(globalThis.document.activeElement, element, "the closing chat's return focus to the launcher is handed back to the part");
    assert.equal(element.scrolled.length, 1, "the page did not jump twice");
    t.mock.timers.tick(2400);
    assert.ok(!element.marks.has("data-oak-shown"), "the tint leaves after its moment");
    assert.equal(page.listeners.has("focusin"), false, "no focus listener is left behind");
    element.blur();
    assert.equal(element.hasAttribute("tabindex"), false, "the tabindex leaves once focus moves on");
  } finally { dialog.restore(); page.restore(); }
});

test("section ask: when the mark ends while the part still holds focus, the part keeps focus and its tabindex until it blurs", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = onPage("/work/ecosmartloop/", ["results"]);
  try {
    const button = showButton(sourced(["https://steveoak.com/work/ecosmartloop/#results"]));
    button.props.onClick();
    const element = page.elements.get("results");
    t.mock.timers.tick(2400);
    assert.ok(!element.marks.has("data-oak-shown"), "the tint leaves on time");
    assert.equal(element.getAttribute("tabindex"), "-1", "a focused part stays focusable, so focus does not fall to the body");
    assert.equal(globalThis.document.activeElement, element, "focus stays on the part");
    button.props.onClick();
    t.mock.timers.tick(2400);
    element.blur();
    assert.equal(element.hasAttribute("tabindex"), false, "a press during the wait still knows the tabindex was its own, and it leaves on blur");
    assert.equal([...(element.heard.get("blur") ?? [])].length, 0, "no blur listener is left behind");
    button.props.onClick();
    globalThis.document.activeElement = null;
    t.mock.timers.tick(2400);
    assert.equal(element.hasAttribute("tabindex"), false, "a part that lost focus before the end loses the tabindex with the mark");
  } finally { page.restore(); }
});

test("section ask: Show on page is absent while a later turn runs, back when it settles, and a press never stops the running turn", async () => {
  const chat = holdChat();
  const page = onPage("/work/ecosmartloop/", ["results"], { width: 1280, chat: "human-agent" });
  store.setOakWorkspaceFixture({ viewportSupported: true, messages: [], pending: false, error: null, draft: "", quotes: [] });
  const answer = sourced(["https://steveoak.com/work/ecosmartloop/#results"]);
  const button = () => tree(answerOnStore.OakShowOnPage({ answer })).find(node => node.type === "button");
  try {
    const before = button();
    assert.ok(before, "a settled conversation offers Show on page");
    assert.equal(store.askOakSuggestion("What did he measure?"), true);
    await settle();
    assert.equal(store.getOakWorkspace().pending, true, "the later turn is streaming");
    assert.equal(button(), undefined, "hidden while any turn in the conversation runs");
    before.props.onClick();
    await settle();
    assert.equal(store.getOakWorkspace().pending, true, "a press from before the turn began does not stop it");
    assert.equal(store.getOakWorkspace().presentation, "human-agent", "and does not close the chat under it");
    assert.equal(page.elements.get("results").scrolled.length, 0, "nor scroll the page");
    chat.release();
    await settle();
    assert.equal(store.getOakWorkspace().pending, false, "the turn settles");
    assert.ok(button(), "Show on page is back once nothing runs");
  } finally {
    chat.release();
    await settle();
    store.setOakWorkspaceFixture({ messages: [], pending: false, error: null, draft: "", quotes: [] });
    page.restore();
  }
});

test("section ask: a part that is already focusable keeps its own tabindex", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = onPage("/work/ecosmartloop/", ["results"]);
  try {
    const element = page.elements.get("results");
    element.attrs.set("tabindex", "0");
    showButton(sourced(["https://steveoak.com/work/ecosmartloop/#results"])).props.onClick();
    assert.equal(globalThis.document.activeElement, element);
    t.mock.timers.tick(2400);
    assert.equal(element.getAttribute("tabindex"), "0");
  } finally { page.restore(); }
});

test("section ask: on a phone, Show on page keeps only its icon beside Sources, and no pill label breaks", () => {
  const css = read("src/styles/section-ask.css");
  const phone = /@media \(max-width: 640px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  assert.match(phone, /\.oak-answer__show-label \{[^}]*clip: rect\(0, 0, 0, 0\);/, "on a phone the label is hidden from sight only");
  assert.match(css, /\.oak-turn__actions:has\(\.oak-answer__show\) \.oak-answer__sources-button,\s*\.oak-answer__show \{\s*white-space: nowrap;/, "neither pill label breaks mid-word");
  const button = showButtonMarkup();
  assert.match(button, /title="Show on page"/, "the icon-only button still names itself on hover");
  assert.match(button, /className="oak-answer__show-label">Show on page</, "and keeps its label as its name");
});

function showButtonMarkup() {
  return read("src/components/agent/OakTurn.tsx").split("export function OakShowOnPage")[1].split("\n}\n")[0];
}

test("section ask: the shown element gets a soft tint with no layout shift, and no fade under reduced motion", () => {
  const css = read("src/styles/section-ask.css");
  const shown = /\n\[data-oak-shown\] \{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(shown, /background-color: var\(--button-dark\);/);
  assert.doesNotMatch(shown, /border|padding|margin|outline-width/, "nothing that moves the page");
  assert.match(shown, /animation: oak-shown 2000ms/, "fades in and out over the mark's time");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^@]*\[data-oak-shown\] \{\s*animation: none;/, "reduced motion keeps the tint without the fade");
  assert.match(read("src/components/agent/OakTurn.tsx"), /import "@\/styles\/section-ask\.css";/);
});
