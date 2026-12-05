import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTsx } from "../design-rework/load-tsx.mjs";

// Ticket 423: a plain Points row leads with a neutral mark, never a check mark (definition of done item 36).
globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const { OakArrangedAnswer } = loadTsx("src/components/agent/OakOpenUIAnswer.tsx");
const { primeOakRecordFacts } = loadTsx("src/lib/oakRecordFacts.ts");

const cite = slug => ({ documentId: `work:${slug}`, passageId: `work:${slug}:passage-001`, sectionId: `work:${slug}`, url: `https://steveoak.com/work/${slug}/` });
const work = (slug, title, stack) => ({ documentId: `work:${slug}`, title: `${title}: case study`, canonicalUrl: `https://steveoak.com/work/${slug}/`, card: { kind: "work", title, stack } });
const labels = { knowledgeRevision: "k", documents: [work("ecosmartloop", "EcoSmartLoop", ["Next.js", "Supabase"]), work("oakminder", "Oakminder", ["Expo", "Convex"])] };
const facts = (stack, oak) => ({ kind: "work", category: "App", datePublished: "2025-04-01", systemMap: stack.map(label => ({ label, description: label })), ownership: { oak, collaborators: [] } });
primeOakRecordFacts("k", { version: 1, knowledgeRevision: "k", records: { "work:ecosmartloop": facts(["Next.js", "Supabase"], ["Product direction"]), "work:oakminder": facts(["Expo", "Convex"], ["Everything end to end"]) } });
const CLAIMS = [
  { id: "claim-1", text: "EcoSmartLoop ran on Next.js with a Supabase backend.", citations: [cite("ecosmartloop")] },
  { id: "claim-2", text: "Oakminder is an Expo app on a Convex backend.", citations: [cite("oakminder")] },
];
const render = (program, status = "done") => renderToStaticMarkup(createElement(OakArrangedAnswer, { id: "m1", question: "What did Steve build?", latest: true, citationLabels: labels,
  answer: { schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "c", hardPolicyVersion: "h", knowledgeRevision: "k", operations: [], kind: "sourced", acknowledgment: null, claims: CLAIMS },
  ui: { requestId: "00000000-0000-4000-8000-000000000423", status, program } }));

const BLOCKS = {
  Points: 'root = Answer([p])\np = Points(["claim-1", "claim-2"])',
  StackMap: 'root = Answer([m])\nm = StackMap(["claim-1", "claim-2"])',
  Table: 'root = Answer([t])\nt = Table(["claim-1", "claim-2"], "matrix")',
};
const STREAMING = { partial: 'root = Answer([p])\np = Points(["claim-1", "cla', none: 'root = Answer([p])\np = Points(["cla' };
for (const program of Object.values(BLOCKS)) render(program);
for (const program of Object.values(STREAMING)) render(program, "streaming");
await new Promise(setImmediate);

const rowsOf = html => [...html.matchAll(/<ul class="oak-openui__points"[^>]*data-rows=""[^>]*>([\s\S]*?)<\/ul>/g)].flatMap(list => list[1].split("<li").slice(1));

for (const [block, program] of Object.entries(BLOCKS)) test(`${block}: no claim row shows a check mark, and each row keeps one decorative mark hidden from assistive tech`, () => {
  const rows = rowsOf(render(program));
  assert.ok(rows.length >= 2, `${block} renders its claims as Points rows`);
  for (const row of rows) {
    assert.doesNotMatch(row, /data-icon="(tick|checkmark|verified|fileVerified|securityCheck)"/, "no check mark beside a claim");
    assert.equal(row.split('class="oak-openui__point-mark"').length - 1, 1, "one row mark");
    assert.match(row, /<span class="oak-openui__point-mark" aria-hidden="true"/, "the mark is decoration");
  }
});

test("mid-stream, an id that names no claim yet draws no row: no empty row holding only its mark (land-64 r14, lead-claim-streaming)", () => {
  const rows = rowsOf(render(STREAMING.partial, "streaming"));
  assert.equal(rows.length, 1, "only the claim that exists has a row");
  assert.match(rows[0], /EcoSmartLoop ran on Next\.js/);
  assert.doesNotMatch(render(STREAMING.none, "streaming"), /oak-openui__point-mark"/, "a list with no known claim yet draws no rows");
});

test("the row mark keeps its 24px tile and drops the leaf green", () => {
  const css = readFileSync(new URL("../../../src/styles/openui/points.css", import.meta.url), "utf8");
  const mark = css.match(/\.oak-openui__point-mark \{([^}]*)\}/)?.[1] ?? "";
  assert.match(mark, /width: 24px;[\s\S]*height: 24px;/, "the mark keeps the 24px tile so rows do not shift");
  assert.doesNotMatch(mark, /oak-leaf/, "the mark carries no leaf green that reads as a pass");
});
