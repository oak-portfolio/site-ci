#!/usr/bin/env node
// Placed at .github/ci/pack.mjs in the public mirror. Run from the mirror root.
//   node .github/ci/pack.mjs files <npm script>    the script's test files that exist in this tree (private ones are absent)
//   node .github/ci/pack.mjs shard <index> <total> this shard's share of the browser files (test:agent:ui):
//                                                  shard 0 is design-judge alone, shards 1 to total-1 pack the rest by timings.json
//   node .github/ci/pack.mjs judge <index> <total>  this part's gallery states, comma joined, packed by timings.json's judge-states
//   node .github/ci/pack.mjs record <log>...        writes the judge-state times of run logs into timings.json's judge-states
//   node .github/ci/pack.mjs record-files <json>... writes each file's mean seconds from the shards' timings-<n>.json into timings.json
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Its gallery pass is the longest file and prints nothing until it ends, so it gets a shard and a step timeout of its own.
export const ALONE = 'tests/agent/premium/design-judge.test.mjs';
export const STATE_KEY = 'judge-states';
export const WORKERS = 3;
const TIMINGS = join(dirname(fileURLToPath(import.meta.url)), 'timings.json');

export function pack(files, timings, bins = 8) {
  const out = Array.from({ length: bins }, () => ({ load: 0, files: [] }));
  const timed = files.filter((f) => f in timings).sort((a, b) => timings[b] - timings[a] || a.localeCompare(b));
  const untimed = files.filter((f) => !(f in timings)).sort();
  const guess = timed.length ? timed.reduce((s, f) => s + timings[f], 0) / timed.length : 0;
  for (const f of [...timed, ...untimed]) {
    const bin = out.reduce((min, b) => (b.load < min.load || (b.load === min.load && b.files.length < min.files.length) ? b : min));
    bin.files.push(f);
    bin.load += timings[f] ?? guess;
  }
  return out.map((b) => b.files);
}

export function shardFiles(all, timings, index, total) {
  if (index === 0) return all.filter((f) => f === ALONE);
  return pack(all.filter((f) => f !== ALONE), timings, total - 1)[index - 1];
}

export function judgePart(ids, timings, index, total) {
  const part = new Set(pack(ids, timings[STATE_KEY] ?? {}, total)[index]);
  return ids.filter((id) => part.has(id));
}

export function stateTimes(logs) {
  const seen = {};
  for (const log of logs) for (const [, id, s] of log.matchAll(/judge-state: ([a-z0-9][a-z0-9-]*) (\d+(?:\.\d+)?)s\r?$/gm)) (seen[id] ??= []).push(Number(s));
  return Object.fromEntries(Object.keys(seen).sort().map((id) => [id, Math.round((seen[id].reduce((a, b) => a + b) / seen[id].length) * 10) / 10]));
}

export function fileTimes(reports) {
  const seen = {};
  for (const report of reports) for (const [file, { seconds }] of Object.entries(report)) (seen[file] ??= []).push(seconds);
  return Object.fromEntries(Object.keys(seen).sort().map((f) => [f, Math.round((seen[f].reduce((a, b) => a + b) / seen[f].length) * 10) / 10]));
}

export function packedSeconds(files, timings) {
  const times = files.map((f) => timings[f] ?? 0);
  return Math.max(0, ...times, times.reduce((a, b) => a + b, 0) / WORKERS);
}

export function testFiles(script) {
  const cmd = JSON.parse(readFileSync('package.json', 'utf8')).scripts[script];
  const args = cmd.split(/\s+/).filter((a) => a.startsWith('tests/'));
  return [...new Set(args.flatMap((a) => (a.includes('*') ? globSync(a) : [a])))].filter((f) => existsSync(f)).sort();
}

export function browserFiles() {
  return testFiles('test:agent:ui');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  let files;
  if (cmd === 'files') files = testFiles(rest[0]);
  else if (cmd === 'shard') {
    const timings = JSON.parse(readFileSync(TIMINGS, 'utf8'));
    const all = browserFiles();
    files = shardFiles(all, timings, Number(rest[0]), Number(rest[1]));
    process.stderr.write(`shard ${rest[0]} of ${rest[1]}: ${files.length} of ${all.length} files\n`);
  } else if (cmd === 'judge') {
    const states = JSON.parse(readFileSync('src/data/dev/oak-states.json', 'utf8'));
    const ids = (Array.isArray(states) ? states : states.states).map((s) => s.id);
    const part = judgePart(ids, JSON.parse(readFileSync(TIMINGS, 'utf8')), Number(rest[0]), Number(rest[1]));
    process.stderr.write(`judge part ${rest[0]} of ${rest[1]}: ${part.length} of ${ids.length} states\n`);
    if (!part.length) process.exit(1);
    process.stdout.write(`${part.join(',')}\n`);
    process.exit(0);
  } else if (cmd === 'record') {
    const times = stateTimes(rest.map((f) => readFileSync(f, 'utf8')));
    if (!Object.keys(times).length) process.exit(1);
    writeFileSync(TIMINGS, `${JSON.stringify({ ...JSON.parse(readFileSync(TIMINGS, 'utf8')), [STATE_KEY]: times }, null, 1)}\n`);
    process.stderr.write(`recorded ${Object.keys(times).length} state times\n`);
    process.exit(0);
  } else if (cmd === 'record-files') {
    const times = fileTimes(rest.map((f) => JSON.parse(readFileSync(f, 'utf8'))));
    if (!Object.keys(times).length) process.exit(1);
    const { [STATE_KEY]: states, ...files } = JSON.parse(readFileSync(TIMINGS, 'utf8'));
    const merged = { ...files, ...times };
    const sorted = Object.fromEntries(Object.keys(merged).sort().map((f) => [f, merged[f]]));
    writeFileSync(TIMINGS, `${JSON.stringify({ ...sorted, [STATE_KEY]: states }, null, 1)}\n`);
    process.stderr.write(`recorded ${Object.keys(times).length} file times\n`);
    process.exit(0);
  } else {
    process.stderr.write('usage: pack.mjs files <npm script> | shard <index> <total> | judge <index> <total> | record <log>... | record-files <json>...\n');
    process.exit(2);
  }
  if (!files?.length) process.exit(1);
  process.stdout.write(`${files.join('\n')}\n`);
}
