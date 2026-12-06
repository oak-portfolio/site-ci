// Run: node --test tests/quality/owner-control.test.mjs (part of npm run test:quality).
// #859: owner-control sends the knowledge release operations as well as the id reads. No test reads a secret or calls the owner.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseArgs, releaseBody } from "../../scripts/quality/owner-control.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const script = path.join(repo, "scripts/quality/owner-control.mjs");
const hash = "ab".repeat(32), id = "5c".repeat(32), dir = "/x/.local-setup/p13-serving";

test("each release operation is sent with the authority alone", () => {
  for (const op of ["release-retire", "release-install", "release-stage", "release-write-0", "release-write-19", "release-embed-63",
    "release-seal", "release-status", "release-activate", "release-generation", "release-retire-stale"])
    assert.deepEqual(parseArgs([op, hash, "--dir", dir]), { body: { authoritySha256: hash, operation: op }, dir, dryRun: false }, op);
  assert.throws(() => releaseBody("release-seal", "nope"), /authoritySha256/);
});

test("every other operation is still refused", () => {
  for (const op of ["pause", "resume", "install", "owner-status", "status", "status-by-id", "release-write-64", "release-embed-07",
    "release-publish", "release-", "release-status-x"])
    assert.throws(() => parseArgs([op, hash, "--dir", dir]), /usage|Not/, op);
  assert.throws(() => releaseBody("pause", hash), /Not a release operation/);
  assert.deepEqual(parseArgs(["status-by-id", id, hash, "--dir", dir]).body, { authoritySha256: hash, operation: "status-by-id", candidateId: id });
});

test("--dry-run prints the request, runs no Keychain helper and writes no receipt", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "owner-control-")), marker = path.join(tmp, "helper-ran"), receipts = path.join(tmp, "receipts");
  const helper = path.join(tmp, "helper");
  writeFileSync(helper, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nprintf ${"0".repeat(64)}\n`, { mode: 0o700 });
  const run = args => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: "utf8",
    env: { ...process.env, OAK_OWNER_KEYCHAIN_HELPER: helper, OAK_OWNER_SERVICE_URL: "http://127.0.0.1:9/never" } });
  writeFileSync(path.join(tmp, "keep"), "");
  const release = run(["release-activate", hash, "--dir", receipts, "--dry-run"]);
  assert.equal(release.status, 0, release.stderr);
  assert.deepEqual(JSON.parse(release.stdout), { dryRun: true, service: "set", timeoutMs: 30000, receiptDir: receipts,
    body: { authoritySha256: hash, operation: "release-activate" } });
  const read = run(["status-by-id", id, hash, "--dir", receipts, "--dry-run"]);
  assert.equal(JSON.parse(read.stdout).timeoutMs, 10000);
  assert.equal(existsSync(marker), false, "the helper ran");
  assert.equal(existsSync(receipts), false);
  assert.deepEqual(readdirSync(tmp).sort(), ["helper", "keep"]);
});

test("a refused reply exits non-zero, so a runbook loop with || break stops on it", async () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "owner-control-")), helper = path.join(tmp, "helper");
  writeFileSync(helper, `#!/bin/sh\nprintf ${"0".repeat(64)}\n`, { mode: 0o700 });
  let reply = 409;
  const server = createServer((_, res) => { res.writeHead(reply, { "content-type": "application/json" }); res.end('{"error":"refused"}'); });
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  const run = () => new Promise(ok => execFile(process.execPath, [script, "release-write-3", hash, "--dir", tmp], { cwd: repo,
    env: { ...process.env, OAK_OWNER_KEYCHAIN_HELPER: helper, OAK_OWNER_SERVICE_URL: `http://127.0.0.1:${server.address().port}/` } },
    (error, stdout) => ok({ code: error?.code ?? 0, line: JSON.parse(stdout) })));
  try {
    const refused = await run();
    assert.equal(refused.code, 1);
    assert.equal(refused.line.status, 409);
    assert.equal(existsSync(refused.line.out), true, "the receipt of a refusal is kept");
    reply = 200;
    assert.equal((await run()).code, 0);
  } finally { server.close(); }
});
