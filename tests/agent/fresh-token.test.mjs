import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLoader, stubSets } from './design-rework/load-tsx.mjs';

let mint = async () => ({}), server = async () => new Response(null, { status: 500 });
const account = {
  oakAuthorizationHeaders: fresh => mint(fresh === true),
  getOakAccountContext: () => ({ epoch: 1, accountVersion: 1, authenticated: true }),
  getOakAccountPurpose: () => null,
};
const load = createLoader({ use: [stubSets.react], stubs: { './oakAccountClient': account },
  globals: { window: { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980 }, fetch: (...args) => server(...args) } });
const chat = load('src/lib/oakWorkspaceTransport.ts'), documents = load('src/lib/oakDocumentsClient.ts'), history = load('src/lib/oakSavedHistoryClient.ts');

const job = { conversationId: '11111111-1111-4111-8111-111111111111', submissionId: '22222222-2222-4222-8222-222222222222', generation: 1 };
const outcome = error => error === null ? 'ok' : error?.name === 'AbortError' ? 'stopped' : error?.code ?? error?.message;
const clients = {
  chat: {
    url: '/api/oak/chat',
    call: signal => chat.streamOakTurn({ requestId: crypto.randomUUID(), conversationId: job.conversationId, task: { kind: 'question', text: 'Who owned it?' },
      sourceIds: [], messages: [], funding: 'sponsored' }, signal, { progress() {}, output() {} }),
    stopped: 'stopped',
  },
  documents: {
    url: `/api/oak/documents/${job.submissionId}/scan`,
    call: signal => documents.createOakDocumentsClient((...args) => server(...args)).scanAllowance(job, signal),
    stopped: 'stopped',
  },
  'saved history': {
    url: '/api/oak/conversations',
    call: signal => history.listOakSavedConversations(null, signal),
    stopped: 'cancelled',
  },
};

async function run(name, { tokens: issue, reply, between }) {
  const tokens = [], sends = [], controller = new AbortController(), client = clients[name];
  mint = async fresh => { tokens.push(fresh); return issue(fresh); };
  server = async (url, init) => {
    if (!String(url).startsWith(client.url)) return new Response(null, { status: 500 });
    sends.push(init.headers.Authorization ?? null);
    if (between && sends.length === 1) { const original = mint; mint = async fresh => { const value = await original(fresh); controller.abort(); return value; }; }
    return reply(init.headers.Authorization ?? null, sends.length);
  };
  const error = await client.call(controller.signal).then(() => null, e => e);
  return { tokens, sends, outcome: outcome(error) };
}
const bearer = fresh => ({ Authorization: `Bearer ${fresh ? 'fresh' : 'cached'}.payload.signature` });
const rejected = error => () => Response.json({ error }, { status: 401 });
const failing = code => Object.assign(new Error(code), { code });

const rows = [
  { row: 'a repeat 401 invalid-session ends at sign-in-required after two sends, no third',
    tokens: bearer, reply: rejected('invalid-session'),
    expect: () => ({ tokens: [false, true], sends: ['Bearer cached.payload.signature', 'Bearer fresh.payload.signature'], outcome: 'sign-in-required' }) },
  { row: 'a 401 invalid-guest-session with a bearer gets one send',
    tokens: bearer, reply: rejected('invalid-guest-session'),
    expect: () => ({ tokens: [false], sends: ['Bearer cached.payload.signature'], outcome: 'sign-in-required' }) },
  { row: 'a 401 invalid-session without a bearer gets one send (saved history never sends without one)',
    tokens: () => ({}), reply: rejected('invalid-session'),
    expect: name => ({ tokens: [false], sends: name === 'saved history' ? [] : [null], outcome: 'sign-in-required' }) },
  { row: 'a fresh mint that throws sign-in-required keeps the real 401',
    tokens: fresh => { if (fresh) throw failing('sign-in-required'); return bearer(false); }, reply: rejected('invalid-session'),
    expect: () => ({ tokens: [false, true], sends: ['Bearer cached.payload.signature'], outcome: 'sign-in-required' }) },
  { row: 'a stop between the fresh mint and the resend stops the resend',
    tokens: bearer, reply: rejected('invalid-session'), between: true,
    expect: name => ({ tokens: [false, true], sends: ['Bearer cached.payload.signature'], outcome: clients[name].stopped }) },
  { row: 'only chat retries a first mint that fails unavailable',
    tokens: fresh => { if (!fresh) throw failing('unavailable'); return bearer(true); }, reply: rejected('invalid-guest-session'),
    expect: name => name === 'chat' ? { tokens: [false, true], sends: ['Bearer fresh.payload.signature'], outcome: 'sign-in-required' }
      : { tokens: [false], sends: [], outcome: 'unavailable' } },
];

for (const row of rows) for (const name of Object.keys(clients)) test(`422 ${name}: ${row.row}`, async () => {
  assert.deepEqual(await run(name, row), row.expect(name));
});
