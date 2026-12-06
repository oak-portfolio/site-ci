// Tickets 285, 310 and 414: the card and record facts and Work metrics the quality bar reads, generated so the eval's workerd pool
// needs no disk read.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { parse as parseYaml } from "yaml";
import snapshot from "../../src/data/generated/knowledgeSnapshot.json" with { type: "json" };
import * as prompt from "../../scripts/openui/build-prompt.mjs";

const { oakCardFactsJson, oakRecordFactsJson } = prompt;
const committed = name => readFileSync(new URL(`../../src/data/generated/${name}`, import.meta.url), "utf8");

test("work facts: the committed card-facts.json, record-facts.json and work-metrics.json match every Work page's front matter (npm run openui:prompt)", () => {
  assert.equal(committed("card-facts.json"), oakCardFactsJson());
  assert.equal(committed("record-facts.json"), oakRecordFactsJson());
  assert.equal(committed("work-metrics.json"), prompt.oakWorkMetricsJson());
});

test("work facts: a page keeps its systemMap, articleStatus and card title", () => {
  const brain = JSON.parse(oakRecordFactsJson())["work:agentic-brain"];
  assert.ok(brain.systemMap.length > 0 && brain.systemMap.every(step => step.label && step.description));
  assert.equal(brain.articleStatus, "in-progress-stub");
  assert.equal(JSON.parse(oakCardFactsJson())["https://steveoak.com/work/agentic-brain"].title, "Agentic Brain");
});

test("work facts: work-metrics.json holds each Work page's verified result metrics with label, value and kind, as the MDX states them", () => {
  const dir = new URL("../../src/content/work/", import.meta.url);
  const fromMdx = Object.fromEntries(readdirSync(dir).filter(name => name.endsWith(".mdx")).map(name => {
    const metrics = parseYaml(readFileSync(new URL(name, dir), "utf8").split(/^---\s*$/m)[1]).metrics ?? [];
    const shown = metrics.filter(m => m.status === "verified" && !/^(cover|role)\b/i.test(m.label) && !/^tbd$/i.test(m.value.trim()));
    return [`work:${name.replace(/\.mdx$/, "")}`, shown.map(({ label, value, kind }) => ({ label, value, ...(kind ? { kind } : {}) }))];
  }));
  assert.deepEqual(JSON.parse(committed("work-metrics.json")), fromMdx);
  assert.deepEqual(fromMdx["work:ecosmartloop"].find(m => m.label === "Model output"), { label: "Model output", value: "4 classes", kind: "scope" });
});

test("work facts: quality-bar-core imports with every disk read failing, as in the eval's workerd pool", () => {
  const blind = `
    import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
    for (const name of ["readdirSync", "readFileSync", "statSync", "existsSync", "opendirSync"]) {
      const real = fs[name];
      fs[name] = (path, ...rest) => {
        if (new Error().stack.split("\\n")[2].includes("node:internal/modules/")) return real(path, ...rest);
        throw new Error(\`no disk in workerd: \${name} \${path}\`);
      };
    }
    syncBuiltinESMExports();
    await import("./scripts/quality/quality-bar-core.mjs");`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", blind], { cwd: new URL("../../", import.meta.url), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr.split("\n").find(line => line.startsWith("Error:")) ?? run.stderr.slice(0, 400));
});

test("work facts: the printer draws a cited Work metric with its kind chip from the page's metrics (ticket 315)", async () => {
  const { arrangedView } = await import("../../scripts/quality/quality-bar-core.mjs");
  const said = [{ id: "claim-1", text: "The classifier sorts waste into 4 classes.", citations: [{ documentId: "work:ecosmartloop" }] }];
  const ui = { status: "done", program: 'root = Answer([m])\nm = Metric("Model output", "4 classes", "claim-1")' };
  const { view } = arrangedView({ ui, answer: { knowledgeRevision: snapshot.revision } }, said, { shared: false });
  assert.match(view, /^\[big number\] Scope 4 classes Model output: The classifier sorts waste into 4 classes\.$/m);
});
