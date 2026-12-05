import { oakPageCardTitle } from './page-cards.ts';

type Cited = Readonly<{ citations: readonly Readonly<{ documentId: string }>[] }>;
type Titled = Parameters<typeof oakPageCardTitle>[0];
type Dated = Readonly<{ kind: string; datePublished?: string; dateUpdated?: string; articleStatus?: string; cover?: Readonly<{ src: string }>;
  dateStart?: string; dateEnd?: string; period?: string }>;
export type OakTimelineLane = { id: string; name: string; cover?: string; from: number; to: number; open: boolean };

const monthOf = (value: string) => {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : null;
};

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = `(${MONTHS.join('|')})`;
const PERIOD = new RegExp(`^${MONTH}(?:\\s+(\\d{4}))?(?:\\s+to\\s+${MONTH})?\\s+(\\d{4})$`, 'i');

/** The first and last month of an authored build period: "May 2026", "January to March 2026" or "November 2025 to February 2026". */
function periodOf(value: string | undefined): readonly [number, number] | null {
  const match = PERIOD.exec(value?.trim() ?? '');
  if (!match) return null;
  const [, start, startYear, end, endYear] = match;
  if (startYear && !end) return null;
  const month = (name: string, year: string) => Number(year) * 12 + MONTHS.indexOf(name.toLowerCase());
  const from = month(start, startYear ?? endYear), to = month(end ?? start, endYear);
  return from <= to ? [from, to] : null;
}

/** A lane for the first cited record with dates: a case study's build period (else its publish to update months), or a career entry's start to end. */
function laneOf<C extends Cited>(claim: C, factsOf: (documentId: string) => Dated | undefined, sourceOf: (claim: C) => Titled | null | undefined, now: number): OakTimelineLane | null {
  for (const citation of claim.citations) {
    const facts = factsOf(citation.documentId);
    if (facts?.kind !== 'work' && facts?.kind !== 'experience') continue;
    const source = sourceOf({ ...claim, citations: [citation] }) ?? null;
    const name = source ? oakPageCardTitle(source) : undefined;
    const work = facts.kind === 'work';
    const period = work ? periodOf(facts.period) : null;
    const from = period ? period[0] : monthOf((work ? facts.datePublished : facts.dateStart) ?? '');
    if (!name || from === null) continue;
    const open = work ? facts.articleStatus === 'in-progress-stub' : !facts.dateEnd;
    const end = period ? period[1] : monthOf((work ? facts.dateUpdated : facts.dateEnd) ?? '');
    const to = open ? Math.max(from, now) : Math.max(from, end ?? from);
    return { id: citation.documentId, name, from, to, open, cover: work ? facts.cover?.src : undefined };
  }
  return null;
}

export function oakTimelineLanes<C extends Cited>(claims: readonly (C | undefined)[], factsOf: (documentId: string) => Dated | undefined,
  sourceOf: (claim: C) => Titled | null | undefined, now: number) {
  const lanes: OakTimelineLane[] = [];
  for (const claim of claims) {
    const lane = claim ? laneOf(claim, factsOf, sourceOf, now) : null;
    if (!lane) return null;
    if (!lanes.some(item => item.id === lane.id)) lanes.push(lane);
  }
  if (lanes.length < 2) return null;
  lanes.sort((a, b) => a.from - b.from);
  return { lanes, first: Math.min(...lanes.map(lane => lane.from)), last: Math.max(...lanes.map(lane => lane.to)) };
}
