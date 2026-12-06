import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTsx } from "../design-rework/load-tsx.mjs";

globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const { oakPlanFor, oakLinkedCaseStudy } = loadTsx("packages/oak-agent-contracts/src/openui/plan.ts");
const { OakArrangedAnswer } = loadTsx("src/components/agent/OakOpenUIAnswer.tsx");
const taught = JSON.parse(readFileSync("packages/oak-agent-contracts/src/openui/taught.json", "utf8"));
const table = JSON.parse(readFileSync("packages/oak-agent-contracts/src/career-case-study-links.json", "utf8"));
const snapshot = JSON.parse(readFileSync("src/data/generated/knowledgeSnapshot.json", "utf8"));
const facts = JSON.parse(readFileSync("src/data/generated/card-facts.json", "utf8"));
const documentIds = new Set(snapshot.documents.map(document => document.id));

const hits = (...ids) => ids.map(documentId => ({ documentId }));
const shapeOf = plan => plan?.blocks.map(block => `${block.kind} x${block.count}`) ?? null;
const link = { entry: "experience:sanfranciscobayuniversity", caseStudy: "work:ecosmartloop", sentence: "x", source: "x", approved: true };
const roles = hits("experience:sanfranciscobayuniversity");
const planWith = links => oakPlanFor("employer-experience", roles, undefined, taught, links);

const SFBU = "experience:sanfranciscobayuniversity", HYPER = "experience:hyperskalers";
const label = (documentId, url) => ({ documentId, title: facts[url].place ?? facts[url].title, canonicalUrl: url, card: facts[url] });
const labels = { knowledgeRevision: "r845", documents: [label(SFBU, "https://steveoak.com/work#sanfranciscobayuniversity"),
  label(HYPER, "https://steveoak.com/work#hyperskalers"), label("work:ecosmartloop", "https://steveoak.com/work/ecosmartloop"),
  label("work:linkedin-growth-loop", "https://steveoak.com/work/linkedin-growth-loop")] };
/** The shipped table's plan for one career entry, each card block naming its records as the Worker's turn plan does. */
const entryPlan = entry => {
  const records = [entry, oakLinkedCaseStudy(entry)].filter(Boolean);
  const prefix = { Project: "work:", Role: "experience:" };
  return { blocks: oakPlanFor("employer-experience", hits(entry), undefined, taught).blocks.map(block =>
    prefix[block.kind] ? { ...block, records: records.filter(id => id.startsWith(prefix[block.kind])) } : block) };
};
const drawn = entry => renderToStaticMarkup(createElement(OakArrangedAnswer, { id: "t845", answer: null, ui: null, question: "q",
  citationLabels: labels, latest: true, plan: entryPlan(entry), pending: true }));

test("ticket 845 (Q19): the table holds one approved row, SFBU M.S. to EcoSmartLoop; HyperSkalers has no row", () => {
  assert.deepEqual(table.links.map(({ entry, caseStudy, approved }) => ({ entry, caseStudy, approved })),
    [{ entry: SFBU, caseStudy: "work:ecosmartloop", approved: true }]);
});

test("ticket 845: an answer that shows the SFBU entry shows the EcoSmartLoop card before it; HyperSkalers shows no case-study card", () => {
  const sfbu = drawn(SFBU);
  assert.equal((sfbu.match(/data-plan-card=""/g) ?? []).length, 2);
  assert.match(sfbu, /oak-openui-project[^>]*data-plan-card=""[\s\S]*EcoSmartLoop/);
  assert.ok(sfbu.indexOf("EcoSmartLoop") < sfbu.indexOf("San Francisco Bay University"), "the Project card sits before the Role card");
  const hyper = drawn(HYPER);
  assert.match(hyper, /HyperSkalers/);
  assert.equal((hyper.match(/data-plan-card=""/g) ?? []).length, 1);
  assert.doesNotMatch(hyper, /oak-openui-project|EcoSmartLoop|LinkedIn Growth Loop/);
});

test("links: every row names an existing entry, an existing case study and a sentence found in its public source", () => {
  for (const row of table.links) {
    assert.match(row.entry, /^experience:/);
    assert.ok(documentIds.has(row.entry), `${row.entry} is a career entry`);
    assert.match(row.caseStudy, /^work:/);
    assert.ok(documentIds.has(row.caseStudy), `${row.caseStudy} is a case study`);
    assert.ok(existsSync(`src/content/work/${row.caseStudy.slice(5)}.mdx`), `${row.caseStudy} has a page`);
    assert.ok(readFileSync(row.source, "utf8").includes(row.sentence), `${row.entry}: sentence is in ${row.source}`);
    assert.equal(typeof row.approved, "boolean");
  }
});

test("links: an unapproved link never unlocks a card or a plan slot", () => {
  const without = shapeOf(oakPlanFor("employer-experience", roles, undefined, taught, []));
  assert.deepEqual(without, ["Prose x1", "Role x1", "Table x1"]);
  assert.deepEqual(shapeOf(planWith([{ ...link, approved: false }])), without);
  assert.equal(oakLinkedCaseStudy("experience:sanfranciscobayuniversity", [{ ...link, approved: false }]), null);
  assert.deepEqual(shapeOf(oakPlanFor("employer-experience", roles, undefined, taught)), shapeOf(planWith(table.links)), "the default is the shipped table");
  assert.equal(oakLinkedCaseStudy("experience:sanfranciscobayuniversity", [{ ...link, approved: "false" }]), null, "only true unlocks");
  assert.deepEqual(shapeOf(planWith([{ ...link, approved: "false" }])), without);
});

test("links: an approved link plans the Project card right after the lead", () => {
  assert.deepEqual(shapeOf(planWith([link])), ["Prose x1", "Project x1", "Role x1", "Table x1"]);
  assert.equal(shapeOf(oakPlanFor("employer-experience", roles, undefined, taught.filter(name => name !== "Project"), [link])).includes("Project x1"), false);
  assert.deepEqual(shapeOf(oakPlanFor("project-deep-dive", hits("work:ecosmartloop", "experience:sanfranciscobayuniversity"), undefined, taught, [link])).filter(slot => slot.startsWith("Project")), ["Project x1"]);
});

test("links: an approved link adds the Project card only and leaves every other kind's counts alone", () => {
  for (const kind of ["employer-experience", "timeline", "stack", "results-metrics", "how-it-works", "skills", "project-deep-dive"]) {
    const cited = hits("experience:sanfranciscobayuniversity");
    const strip = plan => shapeOf(plan)?.filter(slot => !slot.startsWith("Project"));
    assert.deepEqual(strip(oakPlanFor(kind, cited, undefined, taught, [link])), strip(oakPlanFor(kind, cited, undefined, taught, [])), kind);
  }
});

test("links: the entry card reads the same table", () => {
  assert.equal(oakLinkedCaseStudy("experience:sanfranciscobayuniversity", [link]), "work:ecosmartloop");
  assert.equal(oakLinkedCaseStudy("experience:hyperskalers", [link]), null);
});
