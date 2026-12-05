// Ticket 402 (ADR 0011): scripts that grade or score call the one Model Route, Vertex `global`, on Oak's express key.
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { VERTEX_ROUTE, vertexCost } from '../../workers/oak-agent/src/funding/modelRoute.ts';

export const VERTEX_GENERATE_URL = `${VERTEX_ROUTE.baseURL}/models/${VERTEX_ROUTE.model}:generateContent`;
const EXPRESS_KEY = /\bAQ\.[A-Za-z0-9_\-.]{16,}/g;

/** The express key file: `OAK_VERTEX_KEY_FILE`, else the Credentials file the eval config reads. */
export const vertexKeyPath = () => process.env.OAK_VERTEX_KEY_FILE ?? join(homedir(), 'Downloads', 'Dev', 'Credentials', 'Gemini API - Oakfolio.md');

/** The one express key in an owner-owned file no one else can write. Never printed; callers keep it in memory. */
export function readVertexExpressKey(path = vertexKeyPath()) {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > 16_384 || stat.uid !== process.getuid() || (stat.mode & 0o022))
      throw new Error('credential-file-must-be-owner-owned-bounded-and-not-writable-by-others');
    const bytes = readFileSync(descriptor);
    try {
      const keys = [...new Set(bytes.toString('utf8').match(EXPRESS_KEY) ?? [])];
      if (keys.length !== 1) throw new Error('credential-file-must-contain-one-vertex-express-key');
      return keys[0];
    } finally { bytes.fill(0); }
  } finally { closeSync(descriptor); }
}

/** `OAK_EVAL_VERTEX_KEY` (as `tool-key run <name> --env OAK_EVAL_VERTEX_KEY` sets it), else the key file, else ''. */
export const evalVertexKey = () => process.env.OAK_EVAL_VERTEX_KEY ?? (existsSync(vertexKeyPath()) ? readVertexExpressKey() : '');

export const looksLikeVertexKey = value => /^AQ\./.test(value ?? '');
export const redactVertexKey = value => JSON.parse(JSON.stringify(value ?? null).replace(EXPRESS_KEY, 'AQ.<redacted>'));

/**
 * One non-streaming call on the route. Returns the reply text without thought parts, the charge at the measured price,
 * and the HTTP status. `parts` is the user turn's parts, text or inline data.
 */
export async function generateContent(key, parts, { maxOutputTokens = 2000, thinkingLevel = 'low', json = false, timeoutMs = 30_000, transport = fetch } = {}) {
  const response = await transport(VERTEX_GENERATE_URL, { method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts }],
      generationConfig: { maxOutputTokens, thinkingConfig: { thinkingLevel }, ...(json ? { responseMimeType: 'application/json' } : {}) } }) });
  const raw = await response.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { /* A non-JSON reply has no text and no charge. */ }
  const usage = body?.usageMetadata;
  const text = (body?.candidates?.[0]?.content?.parts ?? []).filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('');
  const chargeMicroUsd = vertexCost({ inputTokens: usage?.promptTokenCount,
    outputTokens: usage ? (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) : undefined });
  return { status: response.status, text, chargeMicroUsd, usage: usage ?? null, error: body?.error?.message };
}
