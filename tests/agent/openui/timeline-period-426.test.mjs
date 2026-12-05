import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { loadTsx } from "../design-rework/load-tsx.mjs";

// Ticket 426: a case study's lane spans its authored build period, the same months its page and the answer text give.
const { oakTimelineLanes } = loadTsx("packages/oak-agent-contracts/src/openui/views/timeline.ts");
const RECORDS = JSON.parse(readFileSync("src/data/generated/record-facts.json", "utf8"));

const NOW = 2026 * 12 + 11;
const m = (year, month) => year * 12 + month - 1;
const sourceOf = claim => ({ url: "u", title: `${claim.citations[0].documentId.split(":")[1]}: page` });
const claim = id => ({ citations: [{ documentId: id }] });
const lanesOf = (records, ids) => oakTimelineLanes(ids.map(claim), id => records[id], sourceOf, NOW);

test("timeline period: the five live case studies span their authored build periods", () => {
  const ids = ["work:ecosmartloop", "work:oakminder", "work:linkedin-growth-loop", "work:omnisocial", "work:agentic-brain"];
  const view = lanesOf(RECORDS, ids);
  assert.deepEqual(view.lanes.map(lane => [lane.id, lane.from, lane.to, lane.open]), [
    ["work:ecosmartloop", m(2025, 9), m(2025, 12), false],
    ["work:oakminder", m(2026, 1), m(2026, 3), false],
    ["work:linkedin-growth-loop", m(2026, 2), m(2026, 4), false],
    ["work:omnisocial", m(2026, 5), NOW, true],
    ["work:agentic-brain", m(2026, 5), NOW, true],
  ]);
  assert.deepEqual([view.first, view.last], [m(2025, 9), NOW]);
});

test("timeline period: every Work page's timeline value parses to a lane of its own months", () => {
  const values = readdirSync("src/content/work", { recursive: true }).filter(file => /\.mdx?$/.test(file))
    .map(file => parseYaml(readFileSync(`src/content/work/${file}`, "utf8").match(/^---\n([\s\S]*?)\n---/)[1]).timeline);
  assert.ok(values.length >= 5);
  for (const period of values) {
    const records = { "work:a": { kind: "work", articleStatus: "full", datePublished: "2030-01-01", period },
      "work:b": { kind: "work", articleStatus: "full", datePublished: "2031-01-01" } };
    const lane = lanesOf(records, ["work:a", "work:b"]).lanes.find(item => item.id === "work:a");
    assert.ok(lane.from < m(2030, 1), `${period} parses`);
  }
});

test("timeline period: each authored form, and a period that does not parse keeps the publish-to-update span", () => {
  const work = (period, extra = {}) => ({ kind: "work", articleStatus: "full", datePublished: "2026-03-09", dateUpdated: "2026-06-13", period, ...extra });
  const other = { kind: "work", articleStatus: "full", datePublished: "2020-01-01" };
  const span = period => {
    const lane = lanesOf({ "work:a": work(period), "work:z": other }, ["work:a", "work:z"]).lanes.find(item => item.id === "work:a");
    return [lane.from, lane.to];
  };
  assert.deepEqual(span("May 2026"), [m(2026, 5), m(2026, 5)]);
  assert.deepEqual(span("January to March 2026"), [m(2026, 1), m(2026, 3)]);
  assert.deepEqual(span("November 2025 to February 2026"), [m(2025, 11), m(2026, 2)]);
  for (const period of ["Spring 2026", "2026", "March to January 2026", "June 2026 to May 2026", "", undefined])
    assert.deepEqual(span(period), [m(2026, 3), m(2026, 6)], `${period} falls back to publish to update`);
});

test("timeline period: career lanes keep their start and end months", () => {
  const records = { "experience:sfbu": { kind: "experience", dateStart: "2024-01", dateEnd: "2025-05", period: "May 2026" },
    "experience:now": { kind: "experience", dateStart: "2025-06" } };
  const view = lanesOf(records, ["experience:now", "experience:sfbu"]);
  assert.deepEqual(view.lanes.map(lane => [lane.id, lane.from, lane.to, lane.open]), [
    ["experience:sfbu", m(2024, 1), m(2025, 5), false],
    ["experience:now", m(2025, 6), NOW, true],
  ]);
});
