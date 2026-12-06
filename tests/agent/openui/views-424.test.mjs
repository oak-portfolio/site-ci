import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadTsx } from "../design-rework/load-tsx.mjs";

// Ticket 424: Timeline's lanes and Metric's kind are contracts views, pure functions of claims and record facts.
const { oakTimelineLanes } = loadTsx("packages/oak-agent-contracts/src/openui/views/timeline.ts");
const { oakMetricKind, oakMetricRow } = loadTsx("packages/oak-agent-contracts/src/openui/views/metric.ts");

const NOW = 2026 * 12 + 6;
const RECORDS = {
  "work:ecosmartloop": { kind: "work", datePublished: "2025-09-01", dateUpdated: "2025-12-15", articleStatus: "full", cover: { src: "/a.webp" } },
  "work:oakminder": { kind: "work", datePublished: "2026-01-10", dateUpdated: "2026-03-02", articleStatus: "full" },
  "work:agentic-brain": { kind: "work", datePublished: "2026-05-01", articleStatus: "in-progress-stub" },
  "work:hyperskalers-ai": { kind: "work", datePublished: "2025-06-01", articleStatus: "full" },
  "experience:sfbu": { kind: "experience", dateStart: "2024-01", dateEnd: "2025-05" },
  "work:undated": { kind: "work", articleStatus: "full" },
  "profile:steve": { kind: "profile" },
};
const factsOf = id => RECORDS[id];
const sourceOf = claim => ({ url: "u", title: `${claim.citations[0].documentId.split(":")[1]}: page` });
const claim = (...ids) => ({ citations: ids.map(documentId => ({ documentId })) });

test("timeline view: two records, one lane each, oldest first, with their month span", () => {
  const view = oakTimelineLanes([claim("work:oakminder"), claim("work:ecosmartloop")], factsOf, sourceOf, NOW);
  assert.deepEqual(view.lanes.map(lane => [lane.id, lane.name, lane.from, lane.to, lane.open]), [
    ["work:ecosmartloop", "ecosmartloop", 2025 * 12 + 8, 2025 * 12 + 11, false],
    ["work:oakminder", "oakminder", 2026 * 12, 2026 * 12 + 2, false],
  ]);
  assert.equal(view.lanes[0].cover, "/a.webp");
  assert.deepEqual([view.first, view.last], [2025 * 12 + 8, 2026 * 12 + 2]);
});

test("timeline view: five records, an open one runs to now, a repeat record keeps one lane", () => {
  const view = oakTimelineLanes([claim("work:ecosmartloop"), claim("work:oakminder"), claim("work:agentic-brain"), claim("work:hyperskalers-ai"),
    claim("experience:sfbu"), claim("work:oakminder")], factsOf, sourceOf, NOW);
  assert.deepEqual(view.lanes.map(lane => lane.id), ["experience:sfbu", "work:hyperskalers-ai", "work:ecosmartloop", "work:oakminder", "work:agentic-brain"]);
  const open = view.lanes.at(-1);
  assert.deepEqual([open.open, open.to], [true, NOW]);
  assert.deepEqual([view.lanes[0].from, view.lanes[0].to, view.lanes[0].open], [2024 * 12, 2025 * 12 + 4, false]);
  assert.deepEqual([view.first, view.last], [2024 * 12, NOW]);
});

test("timeline view: a claim with no dated record, or fewer than two lanes, has no lanes", () => {
  assert.equal(oakTimelineLanes([], factsOf, sourceOf, NOW), null);
  assert.equal(oakTimelineLanes([claim("work:oakminder")], factsOf, sourceOf, NOW), null);
  assert.equal(oakTimelineLanes([claim("work:oakminder"), claim("work:undated")], factsOf, sourceOf, NOW), null, "a record with no start date draws no lane");
  assert.equal(oakTimelineLanes([claim("work:oakminder"), claim("profile:steve")], factsOf, sourceOf, NOW), null, "a record of another kind draws no lane");
  assert.equal(oakTimelineLanes([claim("work:oakminder"), claim("work:missing")], factsOf, sourceOf, NOW), null);
  assert.equal(oakTimelineLanes([claim("work:oakminder"), undefined], factsOf, sourceOf, NOW), null);
  assert.equal(oakTimelineLanes([claim("work:oakminder"), claim("work:oakminder")], factsOf, sourceOf, NOW), null);
  const later = oakTimelineLanes([claim("work:missing", "work:oakminder"), claim("work:ecosmartloop")], factsOf, sourceOf, NOW);
  assert.deepEqual(later.lanes.map(lane => lane.id), ["work:ecosmartloop", "work:oakminder"], "the first cited record with dates names the lane");
});

const metrics = [{ period: "Fall 2025", metrics: [{ value: "4 classes", kind: "result" }, { value: "8K+ images", kind: "scope" }] }];

test("metric view: a result is the display tile and a scope number is the small row", () => {
  const result = oakMetricKind(metrics, "4 classes"), scope = oakMetricKind(metrics, "8K+");
  assert.deepEqual(result, { kind: "result", period: "Fall 2025" });
  assert.deepEqual(scope, { kind: "scope", period: "Fall 2025" });
  assert.equal(oakMetricRow(result?.kind), false);
  assert.equal(oakMetricRow(scope?.kind), true);
  assert.equal(oakMetricRow("context"), true, "a context number is the small row");
  assert.equal(oakMetricRow(undefined), false, "a number with no kind is the display tile");
});

test("metric view: matches that disagree decide nothing", () => {
  const split = [...metrics, { period: "Spring 2026", metrics: [{ value: "4 classes", kind: "context" }] }];
  assert.equal(oakMetricKind(split, "4 classes"), undefined);
  assert.deepEqual(oakMetricKind([...metrics, { metrics: [{ value: "4 classes", kind: "result" }] }], "4 classes"), { kind: "result" });
});

test("PageCards, Timeline and Metric each name their view", () => {
  for (const [name, view] of [["PageCards", "views/page-cards.ts"], ["Timeline", "views/timeline.ts"], ["Metric", "views/metric.ts"]]) {
    const fragment = JSON.parse(readFileSync(`packages/oak-agent-contracts/src/openui/components/${name}.json`, "utf8"));
    assert.equal(fragment.view, view, name);
  }
});
