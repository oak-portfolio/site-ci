import type { ContactReason } from './types.ts';
import { oakContactCardFacts } from '../../../src/data/contactCard.ts';

/** The draft a contact notice's draft button opens: the contact brief, or the question for Steve. */
export type ContactDraft = 'brief' | 'question';

/** How a contact answer ends, and every word it shows or says. `text` is the answer's plain-text form (live region, copy, saved text). */
export type ContactEnding = Readonly<{
  ending: 'card' | 'notice';
  title: string;
  detail: string;
  primary: string;
  draft: Readonly<{ kind: ContactDraft; label: string }> | null;
  text: string;
}>;

type Voice = Readonly<{
  title: string;
  detail: (draftable: boolean, availability: string) => string;
  primary: string;
  draft: ContactDraft;
  said: (availability: string) => string;
}>;

const drafts: Readonly<Record<ContactDraft, Readonly<{ label: string; offer: string }>>> = {
  brief: { label: 'Draft a contact brief', offer: ' I can help draft the contact brief if you want.' },
  question: { label: 'Draft my question', offer: ' I can help draft the question if you want.' },
};

const voices = {
  reach: {
    title: 'You can write to Steve directly',
    detail: draftable => `Use Contact Steve to reach him.${draftable ? ' I can help you draft it first.' : ''}`,
    primary: 'Contact Steve',
    draft: 'brief',
    said: () => 'You can write to Steve directly through Say Hi.',
  },
  availability: {
    title: 'That one\'s for Steve',
    detail: (_draftable, availability) => `${availability} You can send him a note.`,
    primary: 'Send a note',
    draft: 'question',
    said: availability => `${availability} You can write to him directly through Say Hi.`,
  },
  owner: {
    title: 'That one\'s for Steve',
    detail: () => 'I can\'t quote rates or pay, or promise a start date. Steve answers that himself.',
    primary: 'Contact Steve',
    draft: 'question',
    said: () => 'I can\'t quote Steve\'s pricing, rates, or compensation, or commit to availability or a start date. Ask Steve directly through Say Hi.',
  },
} as const satisfies Record<string, Voice>;

/**
 * One row per contact reason. `card`: the turn ends with the Contact card when it may show (tickets 408 and 410), since its
 * reviewed availability line answers the ask. `voice`: the notice's words otherwise; an availability voice with no reviewed
 * line speaks as the owner (root ruling 137).
 */
export const contactEndingRows = Object.freeze({
  contact: { card: false, voice: 'reach' },
  hiring: { card: true, voice: 'availability' },
  availability: { card: true, voice: 'availability' },
  rates: { card: false, voice: 'owner' },
  'start-date': { card: false, voice: 'owner' },
  call: { card: false, voice: 'owner' },
} as const satisfies Record<ContactReason, { card: boolean; voice: keyof typeof voices }>);

/** An answer saved before the reason existed reads as the owner notice. */
const noReason = { card: false, voice: 'owner' } as const;

function availabilitySentence(): string | null {
  const line = oakContactCardFacts().availability;
  if (!line) return null;
  return `Steve is ${/^\p{Lu}{2}/u.test(line) ? line : line[0]!.toLowerCase() + line.slice(1)}.`;
}

/**
 * How a contact answer with this reason ends. `cardShown` is asked only for a reason that ends with the card while the visitor
 * keeps contact open, so a notice never claims the conversation's one card.
 */
export function contactEnding(reason: ContactReason | undefined, { offerDraft, open, cardShown }: { offerDraft: boolean; open: boolean; cardShown: () => boolean }): ContactEnding {
  const row = reason ? contactEndingRows[reason] : noReason;
  const availability = row.voice === 'availability' ? availabilitySentence() : null;
  const voice: Voice = availability || row.voice !== 'availability' ? voices[row.voice] : voices.owner;
  const draft = drafts[voice.draft];
  return {
    ending: row.card && open && cardShown() ? 'card' : 'notice',
    title: voice.title,
    detail: voice.detail(offerDraft && open, availability ?? ''),
    primary: voice.primary,
    draft: offerDraft ? { kind: voice.draft, label: draft.label } : null,
    text: `${voice.said(availability ?? '')}${offerDraft ? draft.offer : ''}`,
  };
}

/** The answer's plain-text form, which does not depend on the visitor's contact preference or the card. */
export function contactEndingText(reason: ContactReason | undefined, offerDraft: boolean): string {
  return contactEnding(reason, { offerDraft, open: false, cardShown: () => false }).text;
}
