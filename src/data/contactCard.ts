/**
 * Ticket 49 (facts rule, NEEDS-OAK O12 and O33). The Contact card shows the availability line only once `reviewed` is true;
 * Oak approved the line as written at sitting 3. Ticket 390: the card has no booking link; talking to Steve goes through Send a note.
 */
export type OakContactCardRecord = Readonly<{ reviewed: boolean; availability: string }>;

const reviewed = true;

export const oakContactCardRecord: OakContactCardRecord = reviewed
  ? { reviewed, availability: "Open to full-time AI engineering roles" }
  : { reviewed, availability: "" };

let forced: OakContactCardRecord | null = null;

/** Tests and the gallery pin a record; null returns to the reviewed one above. */
export function forceOakContactCardRecord(next: OakContactCardRecord | null) {
  forced = next;
}

/** The reviewed availability line, null when unreviewed or empty. Only this field leaves the record. */
export function oakContactCardFacts() {
  const value = forced ?? oakContactCardRecord;
  if (!value.reviewed) return { availability: null };
  return { availability: value.availability.trim() || null };
}
