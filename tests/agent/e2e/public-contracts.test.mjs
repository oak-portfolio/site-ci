import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const live = process.env.OAK_E2E_LIVE_CONTRACTS === '1';
const paths = ['/api/oak/owner/usage', '/api/oak/owner/usage/daily', '/api/oak/owner/services', '/api/oak/owner/alerts/history', '/api/oak/owner/evaluation', '/api/oak/owner/grants', '/api/oak/owner/keys',
  '/llms.txt', '/llms-full.txt', '/api/md', '/profile.json', '/skill.md', '/robots.txt', '/api/oak/health'];
for (const pathname of paths) test(`J12 GET ${pathname} signed out`, { skip: !live }, () => {
  const raw = execFileSync('curl', ['-sS', '--max-time', '30', '-L', '-w', '\n%{http_code}', `https://steveoak.com${pathname}`], { encoding: 'utf8' });
  const split = raw.lastIndexOf('\n'), body = raw.slice(0, split), status = Number(raw.slice(split + 1));
  assert.equal(status, pathname.startsWith('/api/oak/owner/') ? 403 : 200);
  const privatePattern = /\/Users\/|\/home\/oak\/|\.scratch\/|\.dev\.vars|sk-or-v1-[a-zA-Z0-9]{16,}|Bearer\s+[a-zA-Z0-9._-]{16,}|BEGIN PRIVATE KEY|internal notes|PRIVATE_.*CANARY/i;
  assert.ok(!privatePattern.test(body), `${pathname}: private-content pattern detected, body withheld`);
  if (pathname === '/api/oak/health') assert.equal(JSON.parse(body).ok, true);
  console.log(JSON.stringify({ pathname, status, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') }));
});

test('J12 owner console stays off the public visitor surface', { skip: !live }, () => {
  for (const pathname of ['/__dev/owner-keys', '/__dev/oak-states']) {
    const status = execFileSync('curl', ['-sS', '--max-time', '30', '-o', '/dev/null', '-w', '%{http_code}', `https://steveoak.com${pathname}`], { encoding: 'utf8' });
    assert.equal(status, '404');
  }
  for (const pathname of ['/owner/services', '/owner/console']) {
    const headers = execFileSync('curl', ['-sS', '--max-time', '30', '-D', '-', '-o', '/dev/null', `https://steveoak.com${pathname}`], { encoding: 'utf8' });
    assert.match(headers, /^HTTP\/2 302/m, pathname);
    assert.match(headers, /^location: (?:https:\/\/steveoak\.com)?\/\r?$/mi, pathname);
  }
});

// J37 / ADR 0010: the home is the normal page again, so no public resource says it opens as a chat.
const homeChatPattern = /\bhome(?:\s?page)?\b(?:(?!launcher)[^.\n]){0,80}\b(?:opens?|starts?|begins?|loads?|lands?|greets?)\b(?:(?!launcher)[^.\n]){0,60}\b(?:conversation|chat)\b|\b(?:chat-first|full-screen chat) home\b/i;
const homeChatSentences = (text) => text.split(/(?<=[.!?])\s+|\n/).filter((sentence) => homeChatPattern.test(sentence));
const homeChatFixture = 'Intro line.\nThe home page opens as a conversation with Oak, Steve Oak\'s AI agent.\n';
const dist = process.env.OAK_DIST ?? path.join(fileURLToPath(new URL('../../../', import.meta.url)), 'dist');
const homeChatFiles = ['/llms.txt', '/profile.json', '/skill.md'];

test('J37 the home-chat guard flags a fixture sentence', () => {
  assert.equal(homeChatSentences(homeChatFixture).length, 1);
  assert.equal(homeChatSentences('The homepage opens on a chat with Oak. SteveOak.com\'s home begins as a chat with Oak.').length, 2);
  assert.equal(homeChatSentences('The home page has a hero, work, career, apps and contact. The launcher opens the Oak AI Agent conversation.').length, 0);
  assert.equal(homeChatSentences('On every page, the home page included, the Oak AI Agent launcher opens a chat with Oak.').length, 0);
});

test('J37 built resources never say the home opens as a conversation', { skip: !existsSync(path.join(dist, 'llms.txt')) && 'build first (npm run build) or set OAK_DIST' }, () => {
  for (const pathname of homeChatFiles) assert.deepEqual(homeChatSentences(readFileSync(path.join(dist, pathname), 'utf8')), [], pathname);
});

test('J37 live resources never say the home opens as a conversation', { skip: !live }, () => {
  for (const pathname of homeChatFiles) {
    const body = execFileSync('curl', ['-fsS', '--max-time', '30', '-L', `https://steveoak.com${pathname}`], { encoding: 'utf8' });
    assert.deepEqual(homeChatSentences(body), [], pathname);
  }
});
