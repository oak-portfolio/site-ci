import { oakStarterSet, type OakStarter } from "@/lib/oakSuggestions";

/** Ticket 51: the starters shown while a section chip is staged, so the first question is about what the visitor was reading. */
export function oakSectionStarters(): readonly OakStarter[] {
  return [
    { text: "Summarize this section", intent: "page" },
    { text: "What was Steve's part here?", intent: "owned" },
    { text: "What tools did this use?", intent: "built" },
  ];
}

/** Ticket 356 (exploration 36:21): the five moments a visitor meets starters in. */
export type OakStarterMoment = "answer" | "empty" | "paused" | "caseEnd" | "spotlight";

/** A starter that opens a page instead of asking, for when written answers are paused. */
export type OakMomentStarter = OakStarter & Readonly<{ href?: string }>;

const momentStarters: Readonly<Record<Exclude<OakStarterMoment, "empty">, readonly OakMomentStarter[]>> = {
  answer: [
    { text: "Who did what on this?", intent: "owned" },
    { text: "What did this take to build?", intent: "built" },
  ],
  paused: [
    { text: "Open the Work page", intent: "page", href: "/work/" },
    { text: "Read the EcoSmartLoop case study", intent: "page", href: "/work/ecosmartloop/" },
  ],
  caseEnd: [
    { text: "What proof is published?", intent: "learned" },
    { text: "How does this compare with his other work?", intent: "role" },
  ],
  spotlight: [
    { text: "Ask about this section", intent: "page" },
    { text: "What can Oak show me?", intent: "approach" },
  ],
};

/** The starters for one moment; the empty composer keeps the page's own set. */
export function oakMomentStarters(moment: OakStarterMoment, route = "/"): readonly OakMomentStarter[] {
  return moment === "empty" ? oakStarterSet(route) : momentStarters[moment];
}
