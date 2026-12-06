#!/usr/bin/env node
// Owner requests control.mjs cannot send. The companion of .local-setup/p13-serving/control.mjs, which sends the fixed
// serving operations (owner-status, install, status, pause, resume). This sends one POST and nothing else:
//   - an id read (ADR 0005): { authoritySha256, operation, candidateId } for `status-by-id` or `header-by-id`;
//   - a knowledge release operation (#859): { authoritySha256, operation } for release-retire (#862: retired grants and
//     one superseded generation, before release-install), release-install, release-stage,
//     release-write-N, release-embed-N (N 0-63), release-seal, release-status, release-activate, release-generation,
//     release-retire-stale (#833: stale operations from before the release record, retired at full charge).
//     The owner answers these only under a release or activation build (workers/oak-agent/scripts/owner-release-build.mjs).
// Every other operation is refused here. The setup secret is read from the Keychain helper in-process and never printed.
// Output matches control.mjs: one JSON line { op, status, out, preview } and a 0600 receipt in --dir. --dry-run prints the
// request and touches neither the helper, the network nor --dir. A reply that is not 2xx exits 1 after the line and the
// receipt, so `oc <op> ... || break` stops a runbook loop.
//
// Usage: node scripts/quality/owner-control.mjs <status-by-id|header-by-id> <candidateId> <authoritySha256> --dir DIR [--dry-run]
//        node scripts/quality/owner-control.mjs <release-operation> <authoritySha256> --dir DIR [--dry-run]
// owner-read.mjs runs id reads inside its guarded workers.dev window. OAK_OWNER_SERVICE_URL names the owner setup service
// and has no default, so the host stays out of the repo.
import { spawn } from "node:child_process";
import { writeFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const ID_READS = ["status-by-id", "header-by-id"];
export const RELEASE_OPERATION = /^release-(retire|install|stage|seal|status|activate|generation|retire-stale|(write|embed)-([0-9]|[1-5][0-9]|6[0-3]))$/;
const sha256 = /^[a-f0-9]{64}$/;
export const serviceUrl = process.env.OAK_OWNER_SERVICE_URL;
const usage = "usage: owner-control.mjs <status-by-id|header-by-id> <candidateId> <authoritySha256> --dir DIR [--dry-run] | " +
  "<release-operation> <authoritySha256> --dir DIR [--dry-run]";

/** The exact request body, or a throw on anything but an id read with a 64-hex id and authority. */
export function requestBody(op, candidateId, authoritySha256) {
  if (!ID_READS.includes(op)) throw new Error(`Not an id read: ${op} (${ID_READS.join(", ")})`);
  if (!sha256.test(candidateId ?? "")) throw new Error("candidateId must be a 64-character lowercase hex sha256");
  if (!sha256.test(authoritySha256 ?? "")) throw new Error("authoritySha256 must be a 64-character lowercase hex sha256");
  return { authoritySha256, operation: op, candidateId };
}

/** The exact release request body, or a throw on anything but a release operation with a 64-hex authority. */
export function releaseBody(op, authoritySha256) {
  if (!RELEASE_OPERATION.test(op ?? "")) throw new Error(`Not a release operation: ${op}`);
  if (!sha256.test(authoritySha256 ?? "")) throw new Error("authoritySha256 must be a 64-character lowercase hex sha256");
  return { authoritySha256, operation: op };
}

export function parseArgs(argv) {
  const dryRun = argv.at(-1) === "--dry-run", args = dryRun ? argv.slice(0, -1) : argv;
  if (RELEASE_OPERATION.test(args[0] ?? "")) {
    const [op, authority, flag, dir] = args;
    if (flag !== "--dir" || !dir || args.length !== 4) throw new Error(usage);
    return { body: releaseBody(op, authority), dir, dryRun };
  }
  const [op, candidateId, authority, flag, dir] = args;
  if (flag !== "--dir" || !dir || args.length !== 5) throw new Error(usage);
  return { body: requestBody(op, candidateId, authority), dir, dryRun };
}

/** The Keychain helper control.mjs uses, beside the p13-serving dir in the main checkout's .local-setup. */
export const helperFor = dir => process.env.OAK_OWNER_KEYCHAIN_HELPER ?? path.join(dir, "..", "rag-v109-native", "keychain-helper");

const readSecret = helper => new Promise((ok, no) => {
  const child = spawn(helper, ["read"], { stdio: ["ignore", "pipe", "ignore"] }); let out = "";
  child.stdout.on("data", chunk => { out += chunk; });
  child.on("error", () => no(new Error("custody")));
  child.on("close", code => (code === 0 && sha256.test(out) ? ok(out) : no(new Error("custody"))));
});

export async function main(argv) {
  const { body, dir, dryRun } = parseArgs(argv);
  // A release step stages or writes up to a batch of rows; an id read is one row.
  const timeoutMs = RELEASE_OPERATION.test(body.operation) ? 30000 : 10000;
  if (dryRun) { console.log(JSON.stringify({ dryRun: true, service: serviceUrl ? "set" : "unset", timeoutMs, receiptDir: dir, body })); return; }
  if (!serviceUrl) throw new Error("OAK_OWNER_SERVICE_URL is not set: export the owner setup service URL before an id read");
  const secret = await readSecret(helperFor(dir));
  const res = await fetch(serviceUrl, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (text.includes(secret)) throw new Error("secret-echo");
  const op = !body.candidateId ? body.operation : `${body.operation === "status-by-id" ? "status" : "header"}=${body.candidateId}`;
  const out = path.join(dir, `${body.operation}${body.candidateId ? `-${body.candidateId.slice(0, 8)}` : ""}-${Date.now()}.json`);
  let parsed = "large";
  if (text.length < 200000) { try { parsed = JSON.parse(text || "null"); } catch { parsed = "unreadable"; } }
  writeFileSync(out, JSON.stringify({ op, status: res.status, at: new Date().toISOString(), body: parsed }, null, 1), { mode: 0o600 });
  console.log(JSON.stringify({ op, status: res.status, out, preview: text.slice(0, 700) }));
  if (!res.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { await main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 2; }
}
