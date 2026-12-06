import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { loadTsx } from "../design-rework/load-tsx.mjs";

const DAY = 24 * 60 * 60 * 1000;
const WINDOW = 7 * DAY;
const TICKET = /^\d+[a-z]?$/;
const RETIRE_INSTANCE = /^38i\d+$/;
const RETIRE_INSTANCES = {};
const RETIRED_38I2_583 = ["oakDiagramBlock", "oakPageCards", "oakProfileBlock", "oakProjectWall", "oakTableBlock"];
const RETIRED_38I2_595 = ["oakAnswerOrnament", "oakBoardBlock", "oakCompareMatrix", "oakScreensBlock", "oakSourceButton", "oakStackMap", "oakStepPeeks",
  "oakTimelineLanes"];
const RETIRED_38I3_4 = ["oakPlanFirst", "oakRecordCardsAtPlan", "oakGapNoteBelow"];
const RETIRED_38I5 = ["oakKindSimilar", "oakKindUnresolved", "oakPausedBanner", "oakSectionAsk", "oakShowMeAs", "oakWebBesideWork", "oakWhatChanged"];
const RETIRED_38I6_8 = ["oakRefineBlock", "oakFramingLineCount", "oakCardAfterAnswer", "oakContactCard", "oakMetricKind", "oakMetricResult"];

// Ticket 368: each switch file exports its own `oakSwitchRows`, so a Flip edits that file and its PINS row and nothing else.
const switchFiles = ["src/lib/oakChatFlags.ts", ...readdirSync("src/lib/oakFlags").filter(file => file.endsWith(".ts")).map(file => `src/lib/oakFlags/${file}`)];
const placeOf = file => file.startsWith("src/lib/oakFlags/") ? "src/lib/oakFlags" : file;
const switches = () => switchFiles.map(file => {
  const module = loadTsx(file);
  return { file, constants: Object.fromEntries(Object.entries(module).filter(([, value]) => typeof value === "boolean")), rows: module.oakSwitchRows ?? {} };
});
const byPlace = pick => switches().reduce((all, entry) => ({ ...all, [placeOf(entry.file)]: { ...all[placeOf(entry.file)], ...pick(entry) } }), {});
const shipped = () => byPlace(entry => entry.constants);
const registry = () => byPlace(entry => entry.rows);

// An open ticket 38 instance, keyed by the id its switch rows name, mirrors that instance's ticket file: when it was cut and when it is due. Remove the entry when the instance closes.
const held = (row, instance, now) => Boolean(instance) && Date.parse(instance.cut) > Date.parse(row.live) && now <= Date.parse(instance.due) + DAY;

export const overdue = (registry, constants, now, instances = RETIRE_INSTANCES) => Object.entries(constants).flatMap(([place, names]) => Object.entries(names)
  .filter(([name, value]) => {
    const row = registry[place]?.[name];
    return value && !(Date.parse(row?.live) + WINDOW > now) && !held(row, instances[row?.retire], now);
  })
  .map(([name]) => `${place}: ${name}`));

test("flag registry: every switch file carries one row per constant; an off row names its ticket, an on row also its go-live and retire instance", () => {
  for (const { file, constants, rows } of switches()) {
    assert.deepEqual(Object.keys(rows).sort(), Object.keys(constants).sort(), `${file}: oakSwitchRows lists exactly its switch constants`);
    for (const [name, value] of Object.entries(constants)) {
      const row = rows[name];
      assert.match(row.ticket, TICKET, `${file}: ${name} names its ticket`);
      if (!value) {
        assert.deepEqual(Object.keys(row), ["ticket"], `${file}: ${name} is off, so its row names only its ticket`);
        continue;
      }
      assert.ok(Number.isFinite(Date.parse(row.live)), `${file}: ${name} is on, so its row names when it went live`);
      assert.match(String(row.retire), RETIRE_INSTANCE, `${file}: ${name} is on, so its row names its ticket 38 retire instance`);
    }
  }
});

test("flag registry: no switch is on past its 7-day window without an open retire instance", () => {
  assert.deepEqual(overdue(registry(), shipped(), Date.now()), []);
});


test("flag registry: with the clock at 2030-01-01 every on switch is overdue", () => {
  const on = Object.entries(shipped()).flatMap(([place, names]) => Object.entries(names).filter(([, value]) => value).map(([name]) => `${place}: ${name}`));
  assert.deepEqual(overdue(registry(), shipped(), Date.parse("2030-01-01T00:00:00Z")), on);
});

test("flag registry: an open retire instance holds a past window until its due date plus 1 day, then the switch is overdue", () => {
  const registry = { f: { held: { live: "2026-11-01T00:00:00Z", retire: "38i9" } } };
  const instances = { "38i9": { cut: "2026-11-09T00:00:00Z", due: "2026-11-20T00:00:00Z" } };
  assert.deepEqual(overdue(registry, { f: { held: true } }, Date.parse("2026-11-21T00:00:00Z"), instances), []);
  assert.deepEqual(overdue(registry, { f: { held: true } }, Date.parse("2026-11-21T00:00:01Z"), instances), ["f: held"]);
});

test("flag registry: a past window is overdue when its retire instance is not open or was cut before the switch went live", () => {
  const registry = { f: { shut: { live: "2026-11-01T00:00:00Z", retire: "38i8" }, stale: { live: "2026-11-01T00:00:00Z", retire: "38i9" } } };
  const instances = { "38i9": { cut: "2026-10-30T00:00:00Z", due: "2026-12-30T00:00:00Z" } };
  assert.deepEqual(overdue(registry, { f: { shut: true, stale: true } }, Date.parse("2026-11-10T00:00:00Z"), instances), ["f: shut", "f: stale"]);
});

test("flag registry: ticket 38 instance 2 retired the #583 switches whose window ended 2026-11-27T17:51Z", () => {
  const live = Object.keys(shipped()["src/lib/oakFlags"]);
  assert.deepEqual(RETIRED_38I2_583.filter(name => live.includes(name)), []);
});

test("flag registry: ticket 38 instance 2 retired the #595 switches whose window ended 2026-11-28T18:13Z", () => {
  const live = Object.keys(shipped()["src/lib/oakFlags"]);
  assert.deepEqual(RETIRED_38I2_595.filter(name => live.includes(name)), []);
});

test("flag registry: ticket 38 instances 3 and 4 retired oakPlanFirst, oakRecordCardsAtPlan and oakGapNoteBelow", () => {
  const live = Object.keys(shipped()["src/lib/oakFlags"]);
  assert.deepEqual(RETIRED_38I3_4.filter(name => live.includes(name)), []);
});

test("flag registry: ticket 38 instance 5 retired its nine switches whose window ended 2026-12-06T22:00Z", () => {
  const live = Object.keys(shipped()["src/lib/oakFlags"]);
  assert.deepEqual(RETIRED_38I5.filter(name => live.includes(name)), []);
});

test("flag registry: ticket 38 instances 6 to 8 retired the refine, framing count, contact card and metric kind switches", () => {
  const live = Object.keys(shipped()["src/lib/oakFlags"]);
  assert.deepEqual(RETIRED_38I6_8.filter(name => live.includes(name)), []);
});

test("flag registry: the window check flags an on switch past 7 days with no open retire instance, and only that one", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  const registry = { f: { late: { live: "2026-11-01T00:00:00Z" }, fresh: { live: "2026-11-30T00:00:00Z" }, owned: { live: "2026-11-01T00:00:00Z", retire: "38i9" }, unlisted: undefined } };
  const instances = { "38i9": { cut: "2026-11-05T00:00:00Z", due: "2026-12-10T00:00:00Z" } };
  assert.deepEqual(overdue(registry, { f: { late: true, fresh: true, owned: true, dark: false, unlisted: true } }, now, instances), ["f: late", "f: unlisted"]);
});
