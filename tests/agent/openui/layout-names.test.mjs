import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Ticket 357: one reading of the names a program uses (root items, defined, mentioned), so every fresh statement name
// avoids a name a body already lists, and the streamed lead needs no rename after the fact.
const { oakLayoutLeadStream, oakLayoutListSplit, oakLayoutParsePrefix } = await import("../../../packages/oak-agent-contracts/src/openui/program.ts");
const repo = fileURLToPath(new URL("../../../", import.meta.url));

const SHAPES = {
  "r17-lead program cut after the card": 'root = Answer([eco, lead, src])\neco = Project(["claim-1", "claim-2", "claim-3"])\n',
  "r353 Stats child": 'root = Answer([eco, nums, src])\neco = Project(["claim-1", "claim-2", "claim-3"])\nnums = Stats([lead, b])\n',
  "r353 inline root call": 'root = Answer([eco, Stats([lead, b]), src])\neco = Project(["claim-1", "claim-2", "claim-3"])\n',
};
const namesIn = body => [...body.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/(?<![\w.])([A-Za-z_]\w*)\b(?!\s*\()/g)].map(match => match[1]);

test("T357-1 the stream's lead rule names its added lead `leadx` when a written body already lists `lead`, and every name is listed once", () => {
  for (const [shape, text] of Object.entries(SHAPES)) for (const overview of [null, "claim-1"]) {
    const at = `${shape}, overview ${overview}`;
    const written = new Set(oakLayoutParsePrefix(text).program.statements.map(value => value.name));
    const { statements } = oakLayoutParsePrefix(oakLayoutLeadStream(text, overview)).program;
    const added = statements.filter(value => !written.has(value.name));
    assert.deepEqual(added.map(value => [value.name, value.component, value.body]), [["leadx", "Prose", '"claim-1"']], at);
    const root = statements.find(value => value.name === "root");
    const items = oakLayoutListSplit(root.body.match(/^\s*\[([\s\S]*)\]\s*$/)[1]);
    assert.equal(items[0], "leadx", `${at}: root [${items}]`);
    const mentions = statements.flatMap(value => namesIn(value.body));
    for (const name of new Set(mentions)) assert.equal(mentions.filter(other => other === name).length, 1, `${at}: ${name} listed more than once`);
  }
});

const rg = (pattern, ...paths) => {
  const present = paths.filter(path => existsSync(new URL(path, `file://${repo}`)));
  try { return execFileSync("rg", ["-n", pattern, ...present], { cwd: repo, encoding: "utf8" }); } catch (error) { if (error.status === 1) return ""; throw error; }
};

test("T357-2 no caller keeps its own copy of the names reading", () => {
  assert.equal(rg("oakLayoutLeadStreamOnce|rootListOf|namesListedIn", "packages", "workers", "src"), "");
});

test("T355-1 settle code says settle move, the glossary's word", () => {
  const avoided = [["Settle", "Step"], ["settle", "Steps"], ["Arrange", "Step"]].map(parts => parts.join("")).join("|");
  assert.equal(rg(avoided, "packages", "workers", "src", "tests"), "");
});
