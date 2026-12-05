import * as React from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui/Icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { addOakQuote, getOakWorkspace, removeOakQuote, requestOakWorkspace, setOakDraft } from "@/lib/oakWorkspace";
import { clearOakStagedSections, oakStagedSection, stageOakSection } from "@/lib/oakSectionStaging";
import "@/styles/section-ask.css";

export const oakSectionAskLabel = "Ask about this section";

type Section = Readonly<{ tag: string; title: string }>;

/** A selection counts once it holds a few words' worth of text; a stray click-drag over one letter does not. */
export function oakSectionSelection(text: string) {
  const value = text.replace(/\s+/g, " ").trim();
  return value.length >= 3 ? value : "";
}

/** What each asked text became as a chip: a long selection shortens to the quote room, so the chip holds less. */
const chipFor = new Map<string, string>();

/** Opens the same conversation and stages the section (or the text selected in it) as a chip, in place of an earlier one. Nothing is sent. */
export function oakAskAboutSection(section: Section, target: HTMLElement | null, selected = "") {
  const text = oakSectionSelection(selected) || section.title.trim();
  if (!text || !requestOakWorkspace(target)) return false;
  const shown = () => getOakWorkspace().quotes.find(quote => quote.text === (chipFor.get(text) ?? text));
  const earlier = oakStagedSection(getOakWorkspace().quotes.map(quote => quote.text));
  if (earlier !== null && earlier !== shown()?.text) {
    const chip = getOakWorkspace().quotes.find(quote => quote.text === earlier);
    if (chip) removeOakQuote(chip.id);
    clearOakStagedSections();
  }
  if (!shown() && addOakQuote(text) === "added") chipFor.set(text, getOakWorkspace().quotes.at(-1)!.text);
  const chip = shown();
  if (chip) stageOakSection(chip.text);
  return true;
}

/** `?assistant=<message>` is a plain link into the chat: the message waits in the box for the visitor to send. */
export function oakAssistantMessage(search: string) {
  const value = new URLSearchParams(search).get("assistant")?.trim();
  return value ? value : null;
}

type Place = Pick<Location, "href" | "search">;
type Past = Pick<History, "state" | "replaceState">;

export function openOakAssistantLink(place: Place = location, past: Past = history) {
  const message = oakAssistantMessage(place.search);
  if (!message || !requestOakWorkspace(null)) return false;
  setOakDraft(message);
  const url = new URL(place.href);
  url.searchParams.delete("assistant");
  past.replaceState(past.state, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}

/** Reads the link when an icon mounts and on each in-site page load, so a `?assistant=` reached by navigation opens too. */
export function watchOakAssistantLink(target: Pick<Document, "addEventListener" | "removeEventListener"> = document, open = () => { openOakAssistantLink(); }) {
  open();
  target.addEventListener("astro:page-load", open);
  return () => target.removeEventListener("astro:page-load", open);
}

const FOLLOWING = 4;

/** The heading whose section holds the selected text: the last one above it, or the only one a section has. */
export function oakSelectionHeading<Heading extends Pick<Node, "contains" | "compareDocumentPosition">>(headings: readonly Heading[], node: Node) {
  if (headings.length === 1) return headings[0]!;
  return headings.filter(heading => heading.contains(node) || heading.compareDocumentPosition(node) & FOLLOWING).at(-1) ?? null;
}

type Box = Readonly<{ left: number; top: number }>;
type Line = Readonly<{ right: number; top: number; height: number; width: number }>;

/** Ticket 356 (N4, N5): the icon's place in its row, just after the heading's last line of text and on that line's center. */
export function oakSectionAskPlace(row: Box, lines: readonly Line[]) {
  const last = lines.filter(line => line.width > 0).at(-1);
  return last ? { x: last.right - row.left, y: last.top + last.height / 2 - row.top } : null;
}

export function OakSectionAskButton({ headingId, onAsk }: { headingId?: string; onAsk: (button: HTMLButtonElement) => void }) {
  return <Tooltip>
    <TooltipTrigger type="button" className="oak-section-ask__button" aria-label={oakSectionAskLabel} aria-describedby={headingId}
      onMouseDown={event => event.preventDefault()} onClick={event => onAsk(event.currentTarget)}>
      <Icon name="followUp" size={16} />
    </TooltipTrigger>
    <TooltipContent>{oakSectionAskLabel}</TooltipContent>
  </Tooltip>;
}

type Mounted = Readonly<{ row: HTMLElement; heading: HTMLElement; host: HTMLElement }>;

type Props = { section: string; heading?: string; all?: boolean };

function SectionAsk({ section, heading: headingId, all = false }: Props) {
  const [mounted, setMounted] = React.useState<readonly Mounted[]>([]);
  const selected = React.useRef<{ heading: HTMLElement | null; text: string }>({ heading: null, text: "" });
  React.useEffect(() => watchOakAssistantLink(), []);
  React.useEffect(() => {
    const named = headingId ? document.getElementById(headingId) : null;
    const region = named?.closest<HTMLElement>("[data-oak-section]") ?? document.querySelector<HTMLElement>(`[data-oak-section="${CSS.escape(section)}"]`);
    if (!region) return;
    const headings = named ? [named] : [...region.querySelectorAll<HTMLElement>(all ? ".work-article-body h2[id]" : "h2")].slice(0, all ? undefined : 1);
    const made = headings.map(heading => {
      const row = document.createElement("div"), host = document.createElement("span");
      row.className = "oak-section-ask-row";
      host.className = "oak-section-ask";
      heading.before(row);
      row.append(heading, host);
      return { row, heading, host };
    });
    setMounted(made);
    const place = () => {
      for (const { row, heading, host } of made) {
        const range = document.createRange();
        range.selectNodeContents(heading);
        const at = oakSectionAskPlace(row.getBoundingClientRect(), [...range.getClientRects()]);
        if (!at) continue;
        host.style.left = `${at.x}px`;
        host.style.top = `${at.y}px`;
      }
    };
    place();
    void document.fonts?.ready.then(place);
    const resized = new ResizeObserver(place);
    for (const { row } of made) resized.observe(row);
    const read = () => {
      const selection = document.getSelection();
      const anchor = selection && !selection.isCollapsed ? selection.anchorNode : null;
      const text = anchor && region.contains(anchor) ? oakSectionSelection(selection!.toString()) : "";
      const heading = text ? oakSelectionHeading(headings, anchor!) : null;
      selected.current = heading ? { heading, text } : { heading: null, text: "" };
      for (const mount of made) mount.row.toggleAttribute("data-oak-section-selecting", mount.heading === heading);
    };
    document.addEventListener("selectionchange", read);
    return () => {
      resized.disconnect();
      document.removeEventListener("selectionchange", read);
      for (const { row, heading } of made) { row.before(heading); row.remove(); }
      setMounted([]);
    };
  }, [section, headingId, all]);
  return <>{mounted.map(({ heading, host }) => createPortal(<OakSectionAskButton headingId={heading.id || undefined}
    onAsk={button => oakAskAboutSection({ tag: section, title: heading.textContent ?? "" }, button, selected.current.heading === heading ? selected.current.text : "")} />, host))}</>;
}

/** One mount per section, per named heading, or per article with `all`: the icon joins each heading's line once the page is idle. */
export default function OakSectionAsk({ section, heading, all }: Props) {
  return <SectionAsk section={section} heading={heading} all={all} />;
}
