import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testNames } from "../support/test-names.mjs";
import { galleryStates, statePart } from "../premium/gallery.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));

// Ticket 413: the five longest browser files (24 to 28.6 minutes alone) and every title they held before the split. A walk
// over the gallery may run as "<title> (part k of n)" across sibling files that share the original name's prefix.
const BEFORE = {
  "d57-answer-kinds": ["D57-G1 every answer kind says something: a handoff card for contact, a nod for a decline, no empty answers anywhere"],
  "d69-ring-and-motion": [
    "D69-G1 the ring only where it matters: the launcher, the box being typed in, focused fields, live reasoning and a panel Oak is busy for (D79); white and gray everywhere else",
    "D69-G2 every change moves: popups, tooltips and disclosures on the Motion spring, the ring fades, Send pops alive, chips arrive in turn, and reduced motion holds still",
  ],
  "d60-placeholder-focus": ["D60-G1 a pending answer shows no skeleton (D124), and every text field focuses with the launcher ring"],
  "d53-room": ["D53-G1 room around every chip and pill: one chip after each point's last word, 32px chips with 12px text sides, 8px between neighbours"],
  "r14-surfaces": [
    "R14 every gallery state keeps frames, insets, borders and siblings on the surface roles",
    "R25 at 390 the next-step row keeps its tile and copy 8px off the 48px arc in every state",
    "R25 every next-step hint reads whole at 360, 390 and 430, and on one line at 1280",
    "R25 the arc probe measures a truncated line's visible box, not its hidden tail",
    "R14 a workspace status line reads in the message box's column",
    "R15 the arc probe fails when an answer row's content touches its corner",
    "R17 the inset probe fails when a panel's top padding is stripped",
    "R18 the tint probe fails when a row paints a fill inside the list's fill",
  ],
};
const PART = / \(part (\d+) of (\d+)\)$/;

const filesOf = prefix => globSync(`tests/agent/**/${prefix}*.test.mjs`, { cwd: root }).sort();

/** Each title once: whole in one file, or as parts 1 to n of one walk, each part once. */
export const checkSplit = (before, names) => {
  const problems = [];
  const seen = new Map();
  for (const name of names) {
    const [, part, parts] = name.match(PART) ?? [];
    const base = name.replace(PART, "");
    seen.set(base, [...(seen.get(base) ?? []), part ? `${part}/${parts}` : "whole"]);
  }
  for (const [base, runs] of seen) {
    if (!before.includes(base)) { problems.push(`new title: ${base}`); continue; }
    const parts = runs.filter(run => run !== "whole");
    const total = Number(parts[0]?.split("/")[1]);
    const want = parts.length ? Array.from({ length: total }, (_, index) => `${index + 1}/${total}`) : ["whole"];
    if (JSON.stringify([...runs].sort()) !== JSON.stringify(want.sort())) problems.push(`${base}: runs as ${runs.sort().join(", ")}`);
  }
  for (const base of before) if (!seen.has(base)) problems.push(`dropped: ${base}`);
  return problems;
};

const browserSuite = () => {
  const script = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts["test:agent:ui"];
  return new Set(script.split(/\s+/).filter(arg => arg.startsWith("tests/")).flatMap(arg => (arg.includes("*") ? globSync(arg, { cwd: root }) : [arg])));
};

test("413: the five long browser files keep every test title once across the original and its siblings", () => {
  for (const [prefix, before] of Object.entries(BEFORE)) {
    const files = filesOf(prefix);
    assert.ok(files.length >= 1, `${prefix}: no test file`);
    const names = testNames(files.map(file => path.join(root, file))).map(entry => entry.name);
    assert.deepEqual(checkSplit(before, names), [], `${prefix}: ${files.join(", ")}`);
  }
});

test("413: every file of the split runs in the browser suite", () => {
  const suite = browserSuite();
  const missing = Object.keys(BEFORE).flatMap(filesOf).filter(file => !suite.has(file));
  assert.deepEqual(missing, [], "each file is matched by test:agent:ui in package.json");
});

test("413: the split check catches a dropped, a doubled and a missing part", () => {
  const before = ["A walk", "B probe"];
  assert.deepEqual(checkSplit(before, ["A walk", "B probe"]), []);
  assert.deepEqual(checkSplit(before, ["A walk (part 1 of 2)", "A walk (part 2 of 2)", "B probe"]), []);
  assert.deepEqual(checkSplit(before, ["A walk"]), ["dropped: B probe"]);
  assert.deepEqual(checkSplit(before, ["A walk", "A walk", "B probe"]), ["A walk: runs as whole, whole"]);
  assert.deepEqual(checkSplit(before, ["A walk (part 1 of 3)", "A walk (part 3 of 3)", "B probe"]), ["A walk: runs as 1/3, 3/3"]);
});

test("413: the parts of a split walk visit every gallery state exactly once", () => {
  const ids = galleryStates.map(state => state.id);
  for (const parts of [3, 4]) {
    const walked = Array.from({ length: parts }, (_, index) => statePart(index + 1, parts).map(state => state.id)).flat();
    assert.deepEqual([...walked].sort(), [...ids].sort(), `${parts} parts: each state once`);
  }
});
