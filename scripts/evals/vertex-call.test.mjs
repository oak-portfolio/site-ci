import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { VERTEX_ROUTE } from '../../workers/oak-agent/src/funding/modelRoute.ts';
import { generateContent, readVertexExpressKey, redactVertexKey } from './vertex-call.mjs';

const KEY = 'AQ.TEST_ONLY_EXPRESS_KEY_0000000000';

test('402: a script call goes to the Vertex route on the express key, and reads text without thoughts at the measured price', async () => {
  const sent = [];
  const transport = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: '{"pick":"A"}' }] } }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 100 } }), { status: 200 });
  };
  const reply = await generateContent(KEY, [{ text: 'judge this' }], { json: true, transport });
  // The model id lives only in modelRoute.ts (ticket 402 box 5); the URL is the route's own host, location and model.
  const url = new URL(sent[0].url);
  assert.equal(url.host, 'aiplatform.googleapis.com');
  assert.match(url.pathname, new RegExp(`^/v1/projects/[^/]+/locations/${VERTEX_ROUTE.location}/publishers/google/models/${VERTEX_ROUTE.model.replaceAll('.', '\\.')}:generateContent$`));
  assert.equal(VERTEX_ROUTE.location, 'global');
  assert.equal(sent[0].headers['x-goog-api-key'], KEY);
  assert.equal(sent[0].headers.authorization, undefined);
  assert.deepEqual(sent[0].body, { contents: [{ role: 'user', parts: [{ text: 'judge this' }] }],
    generationConfig: { maxOutputTokens: 2000, thinkingConfig: { thinkingLevel: 'low' }, responseMimeType: 'application/json' } });
  // 1000 input at 1.5 and 200 output (candidates plus thoughts) at 7.5 micro-USD per token.
  assert.deepEqual({ status: reply.status, text: reply.text, chargeMicroUsd: reply.chargeMicroUsd }, { status: 200, text: '{"pick":"A"}', chargeMicroUsd: 3000 });
});

test('402: the express key is read from an owner-only file and redacted from anything recorded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-key-')), file = join(dir, 'key.md');
  writeFileSync(file, `# Gemini\n\nkey: ${KEY}\n`, { mode: 0o600 });
  assert.equal(readVertexExpressKey(file), KEY);
  chmodSync(file, 0o666);
  assert.throws(() => readVertexExpressKey(file), /not-writable-by-others/);
  assert.deepEqual(redactVertexKey({ note: `sent ${KEY}` }), { note: 'sent AQ.<redacted>' });
});
