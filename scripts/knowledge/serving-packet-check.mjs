// No imports: the Worker tests run this check inside workerd.
export const servingPacketPath = 'workers/oak-agent/src/knowledge/production-retrieval.ts';
const CERTIFICATE_NOTICE_MS = 7 * 86_400_000;

// #833: a release must not leave semantic search on an index built for another revision, or on a lapsing certificate.
export function checkServingPacket({ revision, generation, packet, now = Date.now() }) {
  if (!packet) return [];
  const findings = [], served = packet.knowledge;
  if (served?.revision !== revision || served?.revocationGeneration !== generation) findings.push(`${servingPacketPath}: the serving generation is for ` +
    `${served?.revision} generation ${served?.revocationGeneration}, the release serves ${revision} generation ${generation}; publish a generation for this release and move the packet pointer`);
  const expiresAt = packet.certificate?.expiresAt;
  if (!Number.isSafeInteger(expiresAt) || expiresAt - now < CERTIFICATE_NOTICE_MS) findings.push(`${servingPacketPath}: the serving certificate expires ` +
    `${Number.isSafeInteger(expiresAt) ? new Date(expiresAt).toISOString() : 'never (missing)'}, within 7 days; re-seal it with workers/oak-agent/scripts/reseal-serving-packet.ts`);
  return findings;
}
