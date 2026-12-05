/**
 * Ticket 405: every way a turn can stop, one row per kind. A row says which transport codes lead to the kind and what Oak
 * does next, so a new kind is one row the type checker holds complete.
 * - `limit`: asking again meets the same limit (Q03-G5); its card takes the gold limit tone.
 * - `refusal`: the Worker turned the send away before any model ran, so a repeat adds nothing to the thread (Q16-D2).
 * - `restore`: the question goes back to the message box. A limit or a blocked injection meets the same refusal (R19).
 * - `retry`: Retry can help. A spent limit, a missing agent, the filter and the quick check each meet the same refusal.
 */
type OakTurnFailureRow = { codes: readonly string[]; limit: boolean; refusal: boolean; restore: boolean; retry: boolean };

export const oakTurnFailures = {
  allowance: { codes: ["allowance-unavailable"], limit: true, refusal: true, restore: false, retry: false },
  "answers-paused": { codes: ["answers-paused"], limit: true, refusal: true, restore: false, retry: false },
  offline: { codes: [], limit: false, refusal: false, restore: true, retry: true },
  unavailable: { codes: ["agent-unavailable"], limit: false, refusal: false, restore: true, retry: false },
  unreachable: { codes: ["agent-unreachable"], limit: false, refusal: false, restore: true, retry: true },
  busy: { codes: ["model-stall"], limit: false, refusal: false, restore: true, retry: true },
  paused: { codes: ["attempts-paused"], limit: false, refusal: true, restore: true, retry: true },
  budget: { codes: ["sponsor-budget-paused"], limit: true, refusal: true, restore: false, retry: false },
  "budget-today": { codes: ["sponsor-budget-paused-today"], limit: true, refusal: true, restore: false, retry: false },
  network: { codes: ["network-limit-today"], limit: true, refusal: true, restore: false, retry: false },
  injection: { codes: ["injection-blocked-question", "injection-blocked-document"], limit: false, refusal: false, restore: false, retry: false },
  check: { codes: ["turnstile-required"], limit: false, refusal: true, restore: true, retry: false },
} as const satisfies Record<string, OakTurnFailureRow>;

export type OakTurnFailure = keyof typeof oakTurnFailures;

/** A turn that stopped with no known kind: the question goes back and Retry is offered. */
const oakStoppedTurn: OakTurnFailureRow = { codes: [], limit: false, refusal: false, restore: true, retry: true };

export function oakTurnFailureRow(failure: OakTurnFailure | undefined): OakTurnFailureRow {
  return failure ? oakTurnFailures[failure] : oakStoppedTurn;
}

/** The kind a transport error code names, if any. */
export function oakTurnFailureOfCode(code: string): OakTurnFailure | undefined {
  return (Object.keys(oakTurnFailures) as OakTurnFailure[]).find(kind => (oakTurnFailures[kind].codes as readonly string[]).includes(code));
}

/**
 * The transport code for a 429 the Worker sent with `reason` (ConversationLedger.reserve). A pricing breach on the visitor's
 * own funding is not Oak's budget, so it reads as a plain failure there.
 */
export function oakRefusedCode(reason: string | null, resetsAt: string | undefined, visitorFunded: boolean): string {
  if (reason === "attempt-rate-limited") return "attempts-paused";
  if (reason === "pricing-envelope-breached" && visitorFunded) return "answer-unavailable";
  if (reason === "answers-paused") return "answers-paused";
  // Today's sponsored pool is spent: answers return at the next UTC day. A Worker before 405 refused a provider pause with
  // this reason and no reset time; that is the pause, until every Worker names it.
  if (reason === "budget-paused") return resetsAt ? "sponsor-budget-paused-today" : "answers-paused";
  // P03-G2: this network address has used its own daily share; other visitors elsewhere are unaffected.
  if (reason === "network-allowance") return "network-limit-today";
  if (reason === "budget-exhausted" || reason === "pricing-envelope-breached") return "sponsor-budget-paused";
  return "allowance-unavailable";
}
