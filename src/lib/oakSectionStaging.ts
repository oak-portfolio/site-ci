/** Ticket 51: a quiet Ask icon on section headings stages that section as a chip in the same conversation. */
const staged = new Set<string>();

export function stageOakSection(title: string) {
  staged.add(title);
}

export function clearOakStagedSections() {
  staged.clear();
}

/** The staged section whose chip is still in the box, so removing the chip brings the page's own starters back. */
export function oakStagedSection(quotes: readonly string[]) {
  return quotes.find(text => staged.has(text)) ?? null;
}
