import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// ADR 0010: the home is the normal page with the centered launcher, so no public resource says it opens as a chat.
const root = fileURLToPath(new URL("../../", import.meta.url));
const dist = process.env.OAK_DIST ?? path.join(root, "dist");
const chatHome = /opens as a conversation/;
const built = existsSync(path.join(dist, "llms.txt"));
const read = (file) => readFileSync(path.join(dist, file), "utf8");

test("machineContent.ts says nothing about the home opening as a chat", () => {
  assert.doesNotMatch(readFileSync(path.join(root, "src/data/machineContent.ts"), "utf8"), chatHome);
});

test("the built llms.txt, llms-full.txt, skill.md and profile.json say nothing about the home opening as a chat", { skip: !built && "build first (npm run build) or set OAK_DIST" }, () => {
  for (const file of ["llms.txt", "llms-full.txt", "skill.md", "profile.json"]) assert.doesNotMatch(read(file), chatHome, file);
  const llms = read("llms.txt");
  const full = read("llms-full.txt");
  for (const line of llms.split("\n").filter((line) => line.startsWith("- "))) assert.ok(full.includes(line), `llms-full.txt has ${line}`);
  assert.equal(JSON.parse(read("profile.json"))["@type"], "Person");
});
