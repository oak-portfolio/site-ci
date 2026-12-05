import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createLoader, loadTsx, stubSets } from "../design-rework/load-tsx.mjs";

// Ticket 43a: a metric's kind (result, context, scope) decides its chip and whether it is the display tile.
globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const { primeOakRecordFacts } = loadTsx("src/lib/oakRecordFacts.ts");
const { OakArrangedAnswer } = loadTsx("src/components/agent/OakOpenUIAnswer.tsx");

const REVISION = "k43";
const document = "work:ecosmartloop";
const citation = { documentId: document, passageId: `${document}:passage-001`, sectionId: document, url: "https://steveoak.com/work/ecosmartloop/" };
const CLAIMS = [
  { id: "claim-1", text: "Sorting accuracy rose to 92% in the pilot." },
  { id: "claim-2", text: "LEAF Engine had 8K+ images of training context behind it." },
  // Ruling 93: a figure within the sentence's first two words opens it and drops the Metric, so the figure sits later here.
  { id: "claim-3", text: "As a global estimate, UNEP projects $640.3B in annual waste cost by 2050, not an EcoSmartLoop outcome." },
];
const answer = { schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "c", hardPolicyVersion: "h", knowledgeRevision: REVISION, operations: [],
  kind: "sourced", acknowledgment: null, claims: CLAIMS.map(claim => ({ ...claim, citations: [citation] })) };
const ALL = [{ label: "Accuracy", value: "92%", kind: "result" }, { label: "Dataset", value: "8K+", kind: "scope" }, { label: "Global problem", value: "$640.3B", kind: "context" }];
const seed = (metrics, extra = {}) => primeOakRecordFacts(REVISION, { version: 1, knowledgeRevision: REVISION, records: metrics ? { [document]: { kind: "work", metrics, ...extra } } : {} });
const STATS = 'root = Answer([nums])\nnums = Stats([a, b, c])\na = Metric("Accuracy", "92%", "claim-1")\nb = Metric("Dataset", "8K+", "claim-2")\nc = Metric("Global problem", "$640.3B", "claim-3")';
const ONE = name => `root = Answer([m])\nm = Metric("${name}", "${ALL.find(metric => metric.label === name).value}", "claim-${ALL.findIndex(metric => metric.label === name) + 1}")`;
const render = (program, status = "done", claimsOf = claim => claim) => {
  const claims = answer.claims.filter(claim => program.includes(`"${claim.id}"`)).map(claimsOf);
  return renderToStaticMarkup(createElement(OakArrangedAnswer, { id: "m1", answer: { ...answer, claims }, question: "What results did EcoSmartLoop have?", latest: true,
    ui: { requestId: "00000000-0000-4000-8000-000000004301", status, program } }));
};
const tiles = html => html.split('class="oak-openui__metric-value"').length - 1;
const text = html => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("a context or scope metric never renders as the display tile, and its chip says so", () => {
  seed(ALL);
  for (const name of ["Dataset", "Global problem"]) {
    const html = render(ONE(name));
    assert.equal(tiles(html), 0, `${name} is not a display tile`);
    assert.match(text(html), name === "Dataset" ? /\bScope\b/ : /\bContext\b/);
    assert.match(html, /data-kind="(scope|context)"/);
  }
  const result = render(ONE("Accuracy"));
  assert.equal(tiles(result), 1, "a result is the display tile");
  assert.match(text(result), /\bResult\b/);
});

test("Stats sets the result first as the one display tile, then scope, then context as small rows", () => {
  seed(ALL);
  const html = render(STATS);
  assert.equal(tiles(html), 1);
  const order = ["92%", "8K+", "$640.3B"].map(value => html.indexOf(value));
  assert.ok(order[0] < order[1] && order[1] < order[2], `order ${order}`);
  assert.doesNotMatch(html, /No measured result yet/);
});

// Ticket 389 (Oak, 2026-11-30, sitting 3: "no dont mention disclaimers"): a record with no result shows its scope and
// context rows and nothing else; no line says a result is missing.
const MISSING = /No measured result|no result|not measured|Result:/i;
const galleryState = id => JSON.parse(readFileSync("src/data/dev/oak-states/openui-metric-kind.json", "utf8")).find(state => state.id === id);
const renderState = id => {
  const state = galleryState(id);
  const message = state.workspace.messages.find(entry => entry.role === "assistant");
  primeOakRecordFacts(REVISION, { version: 1, knowledgeRevision: REVISION, records: state.recordFacts });
  return renderToStaticMarkup(createElement(OakArrangedAnswer, { id: "m1", answer: { ...answer, ...message.answer }, question: state.workspace.messages[0].text, latest: true, ui: message.ui }));
};

test("gallery state metric-kind-no-result: only the scope and context rows with their chips, no line saying a result is missing", () => {
  const html = renderState("metric-kind-no-result");
  assert.equal(tiles(html), 0, "no number is a display tile");
  assert.doesNotMatch(text(html), MISSING);
  assert.doesNotMatch(html, /oak-openui-stats__no-result/);
  assert.equal((html.match(/data-kind="scope"/g) ?? []).length, 2);
  assert.match(text(html), /\bScope\b/);
  // The fixture's context number ($640.3B) reaches the reader as its cited sentence, on main as well; it never reads as a result.
  assert.doesNotMatch(html, /data-kind="result"/);
  for (const value of ["8K+", "$640.3B"]) assert.match(html, new RegExp(value.replace(/[$.+]/g, "\\$&")));
});

test("a record with a result (Oakminder, App Store live) keeps its result tile and draws no missing-result line", () => {
  seed([{ label: "Launch status", value: "App Store live", kind: "result" }, { label: "App surface", value: "Productivity AI agent", kind: "scope" }]);
  const OAKMINDER = { "claim-1": "Oakminder shipped and is now App Store live for iPhone.", "claim-2": "The app surface is a Productivity AI agent for reminder follow-through." };
  const html = render('root = Answer([nums])\nnums = Stats([a, b])\na = Metric("Launch status", "App Store live", "claim-1")\nb = Metric("App surface", "Productivity AI agent", "claim-2")', "done",
    claim => ({ ...claim, text: OAKMINDER[claim.id] }));
  assert.equal(tiles(html), 1);
  assert.match(html, /data-kind="result"/);
  assert.ok(html.indexOf("App Store live") < html.indexOf("Productivity AI agent"));
  assert.doesNotMatch(html, /No measured result/);
  const state = renderState("metric-kind-result");
  assert.equal(tiles(state), 1, "the gallery's result state keeps its one display tile");
  assert.doesNotMatch(text(state), /No measured result/);
});

const SCOPE_ONLY = 'root = Answer([nums])\nnums = Stats([b, c])\nb = Metric("Dataset", "8K+", "claim-2")\nc = Metric("Global problem", "$640.3B", "claim-3")';

test("a record with a result that the Stats leaves out shows no No measured result yet row", () => {
  seed(ALL);
  assert.doesNotMatch(render(SCOPE_ONLY), /No measured result yet/);
});

test("a result tile shows the record's period beside its kind, and no period on the record means no period line", () => {
  seed(ALL, { period: "September to December 2025" });
  const html = render(ONE("Accuracy"));
  assert.match(html, /class="oak-openui__metric-period"[^>]*>September to December 2025</);
  assert.doesNotMatch(render(ONE("Dataset")), /oak-openui__metric-period/);
  seed(ALL);
  assert.doesNotMatch(render(ONE("Accuracy")), /oak-openui__metric-period/);
});

test("one page across every tile still keeps the result tile's source chip", () => {
  seed(ALL, { period: "September to December 2025" });
  const html = render(STATS);
  assert.match(html, /data-one-page/);
  const result = html.slice(html.indexOf('data-kind="result"'), html.indexOf('data-kind="scope"'));
  assert.match(result, /oak-source-chip/);
  const css = readFileSync("src/styles/openui/stats.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const hides = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, selector, body]) => /\[data-one-page\]/.test(selector) && /oak-source-chip/.test(selector) && /display:\s*none/.test(body));
  assert.ok(hides.length > 0, "the one-page rule still hides the other tiles' chips");
  for (const [, selector] of hides) for (const part of selector.split(","))
    assert.match(part, /:not\([^{]*\[data-kind="result"\]/, `a one-page hide spares the result tile: ${part.trim()}`);
});

test("a value takes its kind by the whole value, never by a shared prefix", () => {
  seed([{ label: "Dataset", value: "8K+", kind: "scope" }, { label: "Labels", value: "8K+ labeled images", kind: "result" }]);
  assert.match(render(ONE("Dataset")), /data-kind="scope"/);
  seed([{ label: "Dataset", value: "8K+ images", kind: "scope" }]);
  assert.match(render(ONE("Dataset")), /data-kind="scope"/, "the number of a value with its unit still matches");
  seed([{ label: "Images", value: "8K+ images", kind: "scope" }, { label: "Labels", value: "8K+ labels", kind: "result" }]);
  assert.doesNotMatch(render(ONE("Dataset")), /data-kind=/, "two values sharing the number decide no kind");
});

test("every citation of a claim is read, not only the first", () => {
  const other = "work:oakminder";
  seed(null);
  primeOakRecordFacts(REVISION, { version: 1, knowledgeRevision: REVISION, records: { [other]: { kind: "work", metrics: [] }, [document]: { kind: "work", metrics: ALL } } });
  const first = { documentId: other, passageId: `${other}:passage-001`, sectionId: other, url: "https://steveoak.com/work/oakminder/" };
  const html = render(ONE("Accuracy"), "done", claim => ({ ...claim, citations: [first, citation] }));
  assert.match(html, /data-kind="result"/);
});

test("tile order does not change when the stream settles", () => {
  seed(ALL);
  const program = 'root = Answer([nums])\nnums = Stats([c, b, a])\na = Metric("Accuracy", "92%", "claim-1")\nb = Metric("Dataset", "8K+", "claim-2")\nc = Metric("Global problem", "$640.3B", "claim-3")';
  const order = html => ["92%", "8K+", "$640.3B"].map(value => html.indexOf(value)).map((at, index, all) => all.filter(other => other < at).length);
  assert.deepEqual(order(render(program, "streaming")), order(render(program, "done")));
  assert.deepEqual(order(render(program, "done")), [0, 1, 2]);
});

test("a metric with no kind renders as one with no record facts, with no kind chip", () => {
  seed(null);
  const bare = render(STATS);
  assert.doesNotMatch(bare, /data-kind=|No measured result yet/);
  seed(ALL.map(({ label, value }) => ({ label, value })));
  assert.equal(render(STATS), bare);
});

test("the record-facts asset carries kind, and a do-not-publish metric never appears", async () => {
  const entry = { id: "fixture.mdx", data: { dek: "d", card: { category: "c", image: "/assets/work/ecosmartloop/ecosmartloop-cover.png", imageAlt: "a" }, articleStatus: "full", timeline: "September to December 2025",
    datePublished: new Date("2026-01-01"), systemMap: [], artifacts: [], metrics: [
      { label: "Accuracy", value: "92%", status: "verified", note: "n", kind: "result" },
      { label: "Dataset", value: "8K+ images", status: "verified", note: "n" },
      { label: "Revenue", value: "$1M", status: "do-not-publish", note: "n", kind: "result" },
      { label: "Reach", value: "10K", status: "needs-oak", note: "n", kind: "result" }] } };
  const load = createLoader({ use: [stubSets.icons], interop: true, stubs: {
    "@/lib/workContent": { getWorkEntries: async () => [entry], getWorkSlug: () => "ecosmartloop" } } });
  const { oakRecordFacts } = load("src/lib/oakRecordFacts.server.ts");
  const facts = (await oakRecordFacts()).records[document];
  assert.deepEqual(facts.metrics, [{ label: "Accuracy", value: "92%", kind: "result" }, { label: "Dataset", value: "8K+ images" }]);
  assert.equal(facts.period, "September to December 2025");
  assert.doesNotMatch(JSON.stringify(facts), /Revenue|\$1M|Reach/);
});

test("the content schema takes an optional kind of result, context or scope", () => {
  const config = readFileSync("src/content.config.ts", "utf8");
  assert.match(config, /kind: z\.enum\(\["result", "context", "scope"\]\)\.optional\(\)/);
});
