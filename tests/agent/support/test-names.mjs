#!/usr/bin/env node
// Lists the test titles a test file registers, without running a test body or opening a browser:
//   node tests/agent/support/test-names.mjs <file>...   prints [{ file, name }] as JSON, nested titles joined by " > "
// Run as a script, it maps `node:test` to a second copy of this module (`?recorder`), so each file's test(), it(),
// describe() and suite() calls land in the recorder below and hooks are ignored. testNames() runs it in a child, away
// from the calling test runner.
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const self = fileURLToPath(import.meta.url);
const recorder = new URL("?recorder", import.meta.url).href;
const found = [];
const within = [];
let current = null;

const title = (name, fn) => (typeof name === "string" ? name : (typeof name === "function" ? name : fn)?.name || "<anonymous>");
const record = (name, options, fn) => { found.push({ file: current, name: [...within, title(name, typeof options === "function" ? options : fn)].join(" > ") }); };
const group = (name, options, fn) => {
  const body = [name, options, fn].find(arg => typeof arg === "function");
  within.push(title(name, body));
  try { body?.(); } finally { within.pop(); }
};
const variants = fn => Object.assign(fn, { skip: fn, todo: fn, only: fn });
const ignore = () => {};

export const test = variants((...args) => record(...args));
export const it = test;
export const describe = variants((...args) => group(...args));
export const suite = describe;
export const before = ignore, after = ignore, beforeEach = ignore, afterEach = ignore;
export const mock = new Proxy({}, { get: () => ignore });
test.describe = describe;
test.it = it;
export default test;
export const recorded = () => found;
export const reading = file => { current = file; };

export function testNames(files) {
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const out = spawnSync(process.execPath, [self, ...files], { encoding: "utf8", env });
  if (out.status !== 0) throw new Error(`test-names failed: ${out.stderr}`);
  return JSON.parse(out.stdout);
}

if (import.meta.url !== recorder && process.argv[1] && path.resolve(process.argv[1]) === self) {
  registerHooks({ resolve: (specifier, context, next) => (specifier === "node:test"
    ? { url: recorder, shortCircuit: true } : next(specifier, context)) });
  const names = await import(recorder);
  for (const file of process.argv.slice(2)) {
    names.reading(path.relative(process.cwd(), path.resolve(file)));
    await import(pathToFileURL(path.resolve(file)).href);
  }
  process.stdout.write(`${JSON.stringify(names.recorded())}\n`);
}
