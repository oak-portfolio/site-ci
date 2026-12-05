// Ticket 829: the funnel's one stage definition. The funnel report (#826) and the live-health reading both put each turn at a stage
// through `stageOf`, so a bank run and the live traces cannot count differently. Facts hold fixed codes and names only. Erasable
// TypeScript with no imports, so Node loads this file straight from a script. It sits in the public package because the live reading,
// which the public Snapshot tree runs, imports it.
export type Layout = 'blocks' | 'text' | 'failed';
/** What a turn's stage reads: the failure code, who cancelled it, the answer kind, the arranged layout and the blocks it drew. */
export type StageFacts = {
  failure: string | null; cancelledBy: string | null; answerKind: string | null; layout: Layout | null; blocks: readonly string[];
};

export const STAGES = ['cancelled', 'failed', 'safety', 'gap', 'not-eligible', 'text-only', 'layout-failure', 'block'] as const;
export type Stage = typeof STAGES[number];
export const ANSWERED: readonly Stage[] = ['gap', 'not-eligible', 'text-only', 'layout-failure', 'block'];
export const ARRANGED: readonly Stage[] = ['text-only', 'layout-failure', 'block'];
// Only the visitor's own Stop leaves the count; a turn the deadline cut is a failure (chat.ts CancellationSource).
const VISITOR_CANCEL = new Set(['request-signal', 'response-close']);
/** A fixed code: lowercase words joined by hyphens. Anything else a trace or a record holds is never printed. */
export const CODE = /^[a-z][a-z0-9-]{1,39}$/;

export function stageOf(facts: StageFacts): Stage {
  if (facts.failure === 'cancelled' && VISITOR_CANCEL.has(facts.cancelledBy ?? '')) return 'cancelled';
  if (facts.failure === 'injection-blocked' || facts.answerKind === 'declined') return 'safety';
  if (!facts.answerKind) return 'failed';
  if (facts.answerKind === 'gap') return 'gap';
  if (!facts.layout) return 'not-eligible';
  return facts.layout === 'failed' ? 'layout-failure' : facts.layout === 'text' || !facts.blocks.length ? 'text-only' : 'block';
}

/** The code a failed turn is counted under: `unrecorded` when the turn names no fixed code and has no HTTP status. */
export const causeOf = (facts: Pick<StageFacts, 'failure' | 'cancelledBy'>, status = 0): string =>
  facts.failure === 'cancelled' ? `cancelled:${facts.cancelledBy ?? 'unattributed'}` : facts.failure ?? (status ? `http-${status}` : 'unrecorded');

/** Turns per stage, and the failed ones per cause. */
export function tally(rows: readonly { stage: Stage; cause: string }[]) {
  const stages = Object.fromEntries(STAGES.map(stage => [stage, rows.filter(row => row.stage === stage).length])) as Record<Stage, number>;
  const failedBy: Record<string, number> = {};
  for (const row of rows) if (row.stage === 'failed') failedBy[row.cause] = (failedBy[row.cause] ?? 0) + 1;
  return { stages, failedBy };
}
