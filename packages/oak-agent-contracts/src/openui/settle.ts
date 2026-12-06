import {
  oakLayoutJoinSteps, oakLayoutLead, oakLayoutLeadStream, oakLayoutNames, oakLayoutParsePrefix, oakLayoutPrint, oakLayoutStepsFor,
  type OakLayoutAsked, type OakLayoutMove, type OakLayoutProgram,
} from './program.ts';

type OakSettleClaim = OakLayoutAsked['claims'][number];
/** What a settle move reads beside the program: the answer's claims in order, their ids, the visitor's question and the overview claim. */
export type OakSettleInput<C extends OakSettleClaim = OakSettleClaim> = Readonly<{ claims: readonly C[]; claimIds: readonly string[]; question: string; overview: string | null }>;
/** A move's program (the same object when it does not apply), the components it turned into Prose, and a lead-claim reason. */
export type OakSettleOutcome = Readonly<{ program: OakLayoutProgram; components?: readonly string[]; reason?: 'lead-claim' }>;
export type OakSettleRun<C extends OakSettleClaim = OakSettleClaim> = (program: OakLayoutProgram, input: OakSettleInput<C>) => OakSettleOutcome;
/** What the browser has while a layout streams: the overview claim, the question with the claims (null with no question), and a stop. */
export type OakSettleView = Readonly<{ overview: string | null; asked: OakLayoutAsked | null; stopped: boolean }>;
/**
 * How the browser makes a move before settle, so nothing it drew moves at done: `streaming` on every frame through `text`,
 * `stopped` on a stopped turn's whole statements through the move's own run. A move with neither runs at settle only.
 */
export type OakSettleStreamed = Readonly<{ when: 'streaming'; text: (text: string, view: OakSettleView) => string }> | Readonly<{ when: 'stopped' }>;
export type OakSettleMove<C extends OakSettleClaim = OakSettleClaim> = Readonly<{ move: OakLayoutMove; run: OakSettleRun<C>; streamed?: OakSettleStreamed }>;
/** The moves that read the Worker's claim records; the Worker supplies their runs (arrange.ts). */
export type OakWorkerMove = 'one-item' | 'one-card';
type OakWorkerSlot = Readonly<{ move: OakWorkerMove; streamed?: undefined }>;

/**
 * Ticket 313: a Project or Role card beside a Stack draws its settled form only once the Stack statement has streamed, so the
 * prompt asks for the Stack statement right after root. When the model still writes it after a card it sits beside, the
 * settled program prints it right after root too, so the done frame keeps the statement order the prompt teaches. Only the
 * statement order changes; root's list, and so the page order, stays as written.
 */
const STACK_BESIDE: ReadonlySet<string> = new Set(['Project', 'Role']);
export function oakLayoutStackFirst(program: OakLayoutProgram): OakLayoutProgram {
  const { statements } = program;
  const rootAt = statements.findIndex(value => value.name === 'root' && value.component === 'Answer');
  const listed = new Set(oakLayoutNames(program).root);
  const firstCard = statements.findIndex(value => listed.has(value.name) && STACK_BESIDE.has(value.component));
  const late = statements.filter((value, at) => at > firstCard && listed.has(value.name) && value.component === 'Stack');
  if (rootAt < 0 || firstCard < 0 || firstCard < rootAt || !late.length) return program;
  const rest = statements.filter(value => !late.includes(value));
  const after = rest.indexOf(statements[rootAt]!) + 1;
  return { statements: [...rest.slice(0, after), ...late, ...rest.slice(after)] };
}

/**
 * Ruling 112 and ticket 317: the client holds a Stack until the answer finishes, so a Stack root lists before a block drawn
 * while streaming (a card, a closing Prose or Proposal) would draw above it and push it down. Its root entry moves to just
 * after the last such block. Sources draws nothing in the answer and Pills move to the action row, so both stay after it.
 * A root item not written yet counts as drawn, so a stopped turn places its Stack where the finished answer would.
 */
const DRAWN_AFTER: ReadonlySet<string> = new Set(['Stack', 'Sources', 'Pills']);
export function oakLayoutStackAfterCards(program: OakLayoutProgram): OakLayoutProgram {
  const { statements } = program;
  const root = statements.find(value => value.name === 'root' && value.component === 'Answer');
  const items = oakLayoutNames(program).root ?? [];
  const kind = new Map(statements.map(value => [value.name, value.component]));
  const lastDrawn = items.map(item => !DRAWN_AFTER.has(kind.get(item) ?? '')).lastIndexOf(true);
  const early = items.filter((item, at) => at < lastDrawn && kind.get(item) === 'Stack');
  if (!root || !early.length) return program;
  const rest = items.filter(item => !early.includes(item));
  const after = rest.indexOf(items[lastDrawn]!) + 1;
  const body = `[${[...rest.slice(0, after), ...early, ...rest.slice(after)].join(', ')}]`;
  return { statements: statements.map(value => value === root ? { ...value, body } : value) };
}

/**
 * R17/R18 and ticket 334: while streaming, the whole statements lead as the Worker's one lead-first move will: ticket 328's
 * asked rule on the arranger's own order (never after an R17 or R18 lead it never runs after, r334 M1), else the overview
 * or card lead as it streams (oakLayoutLeadStream). The unfinished last statement stays as written.
 */
function oakLayoutLeadFirstStream(text: string, { overview, asked }: OakSettleView) {
  const { program: head, lines, rest } = oakLayoutParsePrefix(text);
  const led = lines && asked ? oakLayoutLead(head, null, overview, asked) : null;
  return led?.lead === 'asked' ? [oakLayoutPrint(led.program), ...rest].join('\n') : oakLayoutLeadStream(text, overview);
}

/**
 * The settle's moves, in order (oakArrangeSettle runs them). R17 and R18: a layout that opens on a multi-claim card or on
 * numbers leads with a claim; ticket 328: claim 1 leads an opener that does not name the asked project. R19: a visitor who
 * asked for steps gets Steps when the layout came back as paragraphs only. R27f: two Steps blocks side by side become one
 * list. Ticket 251: a one-item block the model wrote or a lead move left behind reads as Prose. Ticket 254 and 296: then a
 * lone record card with one claim, or beside Prose, reads as Prose. Review E M4: a joined list takes no second lead; the
 * overview leads before the join, and without one the app's framing line (oakOpenUIIntro) sits above whatever list opens
 * the answer. Ticket 313: a Stack statement written after the cards it sits beside prints right after root. Ruling 112 and
 * ticket 317: last, a Stack root lists before a block drawn while streaming moves to just after the last one.
 * Ticket 345: a move the browser must make before settle says so in `streamed`, and oakLayoutSettleStream makes only those.
 */
export const OAK_SETTLE_MOVES: readonly (OakSettleMove | OakWorkerSlot)[] = [
  { move: 'lead-first', streamed: { when: 'streaming', text: oakLayoutLeadFirstStream }, run: (program, { claimIds, overview, question, claims }) => {
    const led = oakLayoutLead(program, claimIds, overview, { question, claims });
    return led.lead === 'asked' ? { program: led.program, reason: 'lead-claim' } : { program: led.program };
  } },
  { move: 'steps-for-order', run: (program, { question, claimIds }) => ({ program: oakLayoutStepsFor(program, question, claimIds) }) },
  { move: 'steps-joined', run: (program, { question }) => ({ program: oakLayoutJoinSteps(program, question) }) },
  { move: 'one-item' },
  { move: 'one-card' },
  { move: 'stack-first', run: program => ({ program: oakLayoutStackFirst(program) }) },
  { move: 'stack-after-cards', streamed: { when: 'stopped' }, run: program => ({ program: oakLayoutStackAfterCards(program) }) },
];

/** The whole ordered list, with the Worker's own runs in its two slots. */
export function oakSettleMoves<C extends OakSettleClaim>(worker: Readonly<Record<OakWorkerMove, OakSettleRun<C>>>): readonly OakSettleMove<C>[] {
  return OAK_SETTLE_MOVES.map(step => 'run' in step ? step : { move: step.move, run: worker[step.move] });
}

/**
 * Ticket 345: the browser's streaming program, from the same list the Worker settles with. Each `streaming` move rewrites
 * the frame in list order. A turn the visitor stopped with a whole Stack statement draws that Stack as a finished answer does
 * (ruling 112, ticket 317): it reads only its whole statements, so a card cut mid claim id draws nothing, and the `stopped`
 * moves place the Stack where settle would; `held` says so. A stopped turn with no Stack yet keeps drawing as it streamed.
 */
export function oakLayoutSettleStream(text: string, view: OakSettleView): Readonly<{ program: string; held: boolean }> {
  let program = text;
  for (const step of OAK_SETTLE_MOVES) if (step.streamed?.when === 'streaming') program = step.streamed.text(program, view);
  if (!view.stopped) return { program, held: false };
  const { statements } = oakLayoutParsePrefix(program).program;
  if (!statements.some(value => value.component === 'Stack')) return { program, held: false };
  const claims = view.asked?.claims ?? [];
  const input: OakSettleInput = { claims, claimIds: claims.map(value => value.id), question: view.asked?.question ?? '', overview: view.overview };
  let whole: OakLayoutProgram = { statements };
  for (const step of OAK_SETTLE_MOVES) if (step.streamed?.when === 'stopped' && 'run' in step) whole = step.run(whole, input).program;
  return { program: oakLayoutPrint(whole), held: true };
}
