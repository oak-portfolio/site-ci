import * as React from "react";
import { Icon } from "@/components/ui/Icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { getOakWorkspace, setOakAmendedSavedRecord, subscribeOakWorkspace } from "@/lib/oakWorkspace";
import { OAK_REFINE_STORE, amendOakSavedRefined, keptOakRefineEdits, oakSavedRefined, sameOakSavedValue } from "@/lib/oakSavedHistoryClient";
import { getOakFundingState, subscribeOakFunding } from "@/lib/oakFundingSession";
import { oakAuthorizationHeaders } from "@/lib/oakAccountClient";
import { oakTurnstileHeaders } from "@/lib/oakTurnstile";
import { announceOakBlock } from "@/lib/openui/a11y/oakBlockAnnounce";
import { oakRefineSeed } from "@/lib/oakRefineSeed";
import { oakLayoutParse } from "../../../packages/oak-agent-contracts/src/openui/program";
import { oakRefineEditSchema, oakRefineTarget, type OakRefineEdit, type OakRefineInstruction } from "../../../packages/oak-agent-contracts/src/openui/refine";
import { OakArrangedAnswer } from "./OakOpenUIAnswer";
import { OakShowMeAsFrame, type OakRefineControlsProps } from "./OakShowMeAsFrame";
import "@/styles/agent/refine.css";

type Arranged = React.ComponentProps<typeof OakArrangedAnswer>;
type WorkAnswer = NonNullable<Arranged["answer"]>;
type Outcome = "edit" | "refused" | "saver" | "unfunded" | "limited" | "error";

/** Rows a block draws inside itself; a visitor names the block, not its row (as ticket 56's note does). */
const PARTS = new Set(["CompareRow", "TimelineItem", "Source", "Metric", "Meter"]);
const WORDS: Readonly<Record<string, string>> = { Prose: "paragraph" };
const plain = (component: string) => WORDS[component] ?? component.replace(/(?<=[a-z])(?=[A-Z])/g, " ").toLowerCase();
const DONE: Readonly<Record<OakRefineInstruction, string>> = { shorter: "shortened", simpler: "simplified" };
const DOING: Readonly<Record<OakRefineInstruction, string>> = { shorter: "Shortening\u2026", simpler: "Simplifying\u2026" };
const STORE = OAK_REFINE_STORE;
const KEEP = 40;

let overlays: Map<string, OakRefineEdit> | null = null;
const refused = new Set<string>();
/** Answers whose reopened or gallery edit this page has replaced or undone. */
const dropped = new Set<string>();
const inFlight = new Set<string>();
/** The instruction each in-flight refine was pressed with, so the busy trigger can name it. */
const pressed = new Map<string, OakRefineInstruction>();
/** Answers whose last refine did not go through (an error, or a turn the Worker would not fund); the next press clears it. */
const failed = new Set<string>();
/** Answers whose last refine met the refine allowance's limit, with when it comes back (null when the Worker gave no time). */
const limits = new Map<string, number | null>();
let saver = false;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version += 1; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => version;
const storage = () => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
type Amend = typeof amendOakSavedRefined;
let amends: Promise<void> = Promise.resolve();

/** Tests: settles once every queued saved-copy amend has. */
export const settledOakRefineAmends = () => amends;

const saveSettled = () => new Promise<void>(resolve => {
  if (!getOakWorkspace().savePending) { resolve(); return; }
  const stop = subscribeOakWorkspace(() => { if (!getOakWorkspace().savePending) { stop(); resolve(); } });
});

/**
 * Ticket 366 (review r365 N1, N2): after a kept refine or Undo on an answer the saved record holds, its saved copy takes the
 * visitor's last choice. Amends run one at a time, after any Save in flight, and the page then holds the amended record so the
 * next append is still a prefix. A failed amend leaves the saved copy as it was; an answer not yet saved rides in its Save.
 */
function amendSaved(id: string, amend: Amend) {
  amends = amends.then(async () => {
    let tried: number | null = null;
    while (true) {
      await saveSettled();
      const { conversationId, savedRecord } = getOakWorkspace();
      const saved = savedRecord && savedRecord.conversationId === conversationId ? savedRecord.messages.find(message => message.id === id && message.role === "assistant") : null;
      if (!savedRecord || !saved || savedRecord.version === tried) return;
      const refined = read().get(id) ?? null;
      if (sameOakSavedValue(oakSavedRefined(saved), refined)) return;
      tried = savedRecord.version;
      try {
        setOakAmendedSavedRecord(await amend({ intent: "explicit-refine-amend", conversationId: savedRecord.conversationId,
          expectedVersion: savedRecord.version, messageId: id, refined }), savedRecord.version);
        return;
      } catch (error) { if (!(error instanceof Error && error.message === "conflict")) return; }
    }
  }).catch(() => {});
}

/** The refined texts this browser kept, by answer id. A saved chat keeps its program untouched (ruling 122.2); its edit rides beside it. */
function read() {
  return overlays ??= keptOakRefineEdits();
}

function write() {
  try { storage()?.setItem(STORE, JSON.stringify([...read()].slice(-KEEP))); } catch { /* private mode keeps it for this page only */ }
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const limitLine = (word: string, at: number | null | undefined) =>
  typeof at === "number" ? `Refine limit reached. Back at ${clock(at)}. The ${word} is as it was.` : `Refine limit reached for now. The ${word} is as it was.`;

type Marked = { tagName: string; textContent: string | null; parentElement: Marked | null; querySelectorAll(selector: string): ArrayLike<Marked>;
  setAttribute(name: string, value: string): void; removeAttribute(name: string): void };
const BLOCKS = new Set(["P", "LI", "OL", "UL", "DL", "SECTION", "FIGURE", "TABLE", "BLOCKQUOTE", "ARTICLE", "DIV"]);
const squash = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/**
 * While a refine is in flight, marks the block it acts on inside `root`: the nearest block holding every one of `texts` (the
 * claims as displayed). Returns the cleanup.
 */
export function oakRefineMarkBusy(root: Marked, texts: readonly string[]) {
  const all = Array.from(root.querySelectorAll("*"));
  const found = texts.map(text => {
    const probe = squash(text).slice(0, 40);
    const holding = probe ? all.filter(element => squash(element.textContent).includes(probe)) : [];
    return holding.at(-1) ?? null;
  });
  if (!found.length || found.some(element => !element)) return () => undefined;
  const chain = (element: Marked) => { const up: Marked[] = []; for (let at: Marked | null = element; at && at !== root; at = at.parentElement) up.push(at); return up; };
  const shared = chain(found[0]!).filter(element => found.every(other => chain(other!).includes(element)));
  const block = shared.find(element => BLOCKS.has(element.tagName));
  if (!block) return () => undefined;
  block.setAttribute("data-oak-refine-busy", "");
  return () => block.removeAttribute("data-oak-refine-busy");
}

/** The block "Shorter" and "Simpler" act on: the named block holding the most claim text, or null when none can be refined. */
export function oakRefineTargetOf(answer: WorkAnswer | null | undefined, ui: Arranged["ui"]) {
  const parsed = answer && ui?.status === "done" ? oakLayoutParse(ui.program) : null;
  if (!answer || !ui || !parsed) return null;
  const claims = answer.claims.map(({ id, text }) => ({ id, text }));
  let best: NonNullable<ReturnType<typeof oakRefineTarget>> | null = null;
  let size = 0;
  for (const statement of parsed.statements) {
    if (PARTS.has(statement.component)) continue;
    const target = oakRefineTarget({ program: ui.program, statement: statement.name, claims });
    const length = target ? target.claims.reduce((sum, claim) => sum + claim.text.length, 0) : 0;
    if (target && length > size) { best = target; size = length; }
  }
  return best && { statement: best.statement, component: best.component, word: plain(best.component), claims: best.claims.map(claim => claim.id) };
}

/** The edit shown on answer `id`: the one its reopened saved message carries (ticket 365), else the one this browser kept, else a gallery state's. */
export function oakRefineOverlay(id: string): OakRefineEdit | null {
  const message = getOakWorkspace().messages.find(turn => turn.id === id);
  const reopened = dropped.has(id) ? null : oakSavedRefined(message);
  if (reopened) return reopened;
  const kept = read().get(id);
  if (kept) return kept;
  const seed = oakRefineSeed();
  if (!seed?.claims || dropped.has(id)) return null;
  const target = message && (message.answer?.kind === "sourced" || message.answer?.kind === "gap") ? oakRefineTargetOf(message.answer, message.ui) : null;
  return target ? { statement: target.statement, component: target.component, instruction: seed.instruction ?? "shorter", claims: [...seed.claims] } : null;
}

/** The answer as the visitor reads it: each claim the edit names takes its new text; ids, order and sources stay. */
export function oakRefinedAnswer<A extends WorkAnswer>(answer: A, edit: OakRefineEdit | null): A {
  if (!edit) return answer;
  const texts = new Map(edit.claims.map(claim => [claim.id, claim.text]));
  return { ...answer, claims: answer.claims.map(claim => texts.has(claim.id) ? { ...claim, text: texts.get(claim.id)! } : claim) };
}

const sponsored = () => getOakFundingState().selected === "sponsored";

async function oakRefineSend(url: string, init: RequestInit) {
  const authorization = await oakAuthorizationHeaders().catch(() => ({}));
  return fetch(url, { ...init, credentials: "same-origin", headers: { ...init.headers, ...authorization, ...oakTurnstileHeaders() } });
}

/**
 * Asks 71a's route to refine answer `id`'s block. The request always carries the stored program and the original claim texts
 * (ruling 122.3); only an edit to that statement, its component and its claims in order is kept. Anything else leaves the
 * block as it was.
 */
type Target = NonNullable<ReturnType<typeof oakRefineTargetOf>>;
const fits = (edit: OakRefineEdit, target: Target) => edit.statement === target.statement && edit.component === target.component &&
  edit.claims.map(claim => claim.id).join() === target.claims.join();

/** The edit answer `id` shows on its refined block, or null (nothing to refine, or a kept edit that no longer fits). */
const shownEdit = ({ id, answer, ui }: Arranged) => {
  const target = oakRefineTargetOf(answer, ui);
  const kept = target ? oakRefineOverlay(id) : null;
  return { target, edit: kept && target && fits(kept, target) ? kept : null };
};

export async function refineOakBlock({ id, instruction, send = oakRefineSend, amend = amendOakSavedRefined }:
  { id: string; instruction: OakRefineInstruction; send?: typeof oakRefineSend; amend?: Amend }): Promise<Outcome> {
  if (inFlight.has(id)) return "error";
  inFlight.add(id); pressed.set(id, instruction); failed.delete(id); limits.delete(id); emit();
  let outcome: Outcome = "error";
  try {
    outcome = await refineOnce(id, instruction, send);
    if (outcome === "edit") amendSaved(id, amend);
    return outcome;
  }
  finally {
    inFlight.delete(id); pressed.delete(id);
    if (outcome === "error" || outcome === "unfunded") failed.add(id);
    emit();
  }
}

async function refineOnce(id: string, instruction: OakRefineInstruction, send: typeof oakRefineSend): Promise<Outcome> {
  const { messages, conversationId } = getOakWorkspace();
  const message = messages.find(turn => turn.id === id && turn.role === "assistant");
  const answer = message?.answer?.kind === "sourced" || message?.answer?.kind === "gap" ? message.answer : null;
  const target = oakRefineTargetOf(answer, message?.ui);
  if (!answer || !message?.ui || !target || !conversationId) return "error";
  if (!sponsored()) return "unfunded";
  if (saver) return "saver";
  const body = { requestId: crypto.randomUUID(), conversationId, funding: "sponsored", program: message.ui.program, statement: target.statement,
    instruction, claims: answer.claims.map(({ id: claim, text }) => ({ id: claim, text })) };
  let response: Response;
  try { response = await send("/api/oak/refine", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch { return "error"; }
  const reply: { error?: unknown; edit?: unknown } | null = await response.json().catch(() => null);
  if (response.status === 403 && reply?.error === "refine-saver") { saver = true; emit(); return "saver"; }
  if (response.status === 403 && reply?.error === "refine-unfunded") return "unfunded";
  if (response.status === 429 && (reply?.error === "attempt-rate-limited" || reply?.error === "budget-unavailable")) {
    const resetsAt = (reply as { resetsAt?: unknown }).resetsAt;
    const at = reply.error === "attempt-rate-limited" && typeof resetsAt === "string" ? Date.parse(resetsAt) : NaN;
    limits.set(id, Number.isFinite(at) ? at : null); emit(); return "limited";
  }
  if (!response.ok && response.status !== 422) return "error";
  const edit = response.ok ? oakRefineEditSchema.safeParse(reply?.edit) : null;
  if (!edit?.success || !fits(edit.data, target) || edit.data.instruction !== instruction) {
    refused.add(id); emit(); return "refused";
  }
  read().delete(id);
  read().set(id, edit.data);
  dropped.add(id);
  refused.delete(id);
  write(); emit();
  return "edit";
}

/** Undo: the overlay goes, the reopened copy's and this browser's, so the block reads the stored program's claims again. */
export function undoOakRefine(id: string, { amend = amendOakSavedRefined }: { amend?: Amend } = {}) {
  read().delete(id);
  dropped.add(id);
  refused.delete(id);
  failed.delete(id);
  limits.delete(id);
  write(); emit();
  amendSaved(id, amend);
}

/** Tests: a reopened page, which reads the kept edits from storage again. */
export function forgetOakRefineMemory() {
  overlays = null;
  emit();
}

export function resetOakRefine() {
  overlays = null;
  refused.clear();
  dropped.clear();
  inFlight.clear();
  pressed.clear();
  failed.clear();
  limits.clear();
  saver = false;
  storage()?.removeItem(STORE);
  emit();
}

/**
 * Ticket 71b (Q36 A, story 83): "Shorter" and "Simpler" on one block of a settled arranged answer, and Undo, in a quiet bar
 * under the answer that names the block, as Show me as's capsule does. The answer is the frame's (OakShowMeAsFrame); this bar
 * hands it the refined reading and marks the block while a refine is in flight. Saver mode, visitor funding and a record-only
 * plan get no control: it is a model call. Off, it draws nothing.
 */
export function OakRefineControls({ root, onRefined, ...props }: OakRefineControlsProps) {
  React.useSyncExternalStore(subscribe, snapshot, snapshot);
  const funding = React.useSyncExternalStore(subscribeOakFunding, getOakFundingState, getOakFundingState);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const { target, edit } = shownEdit(props);
  // A gallery state may seed `busy` (the instruction in flight) to draw this look without a model call.
  const seededBusy = oakRefineSeed()?.busy;
  const busy = inFlight.has(props.id) || Boolean(seededBusy);
  const doing = busy ? DOING[pressed.get(props.id) ?? seededBusy ?? "shorter"] : null;
  const answer = props.answer && edit ? oakRefinedAnswer(props.answer, edit) : props.answer;
  const reading = edit ? JSON.stringify(edit.claims) : "";
  React.useLayoutEffect(() => onRefined(reading && props.answer ? { from: props.answer, to: answer } : undefined), [onRefined, props.answer, reading]);
  const shown = doing && target && answer ? answer.claims.filter(claim => target.claims.includes(claim.id)).map(claim => claim.text).join("\n") : "";
  React.useEffect(() => {
    const box = root.current;
    if (!box || !shown) return;
    const texts = shown.split("\n");
    let clear = oakRefineMarkBusy(box, texts);
    let marked = box.querySelector("[data-oak-refine-busy]") !== null;
    const watch = marked || typeof MutationObserver === "undefined" ? null : new MutationObserver(() => {
      if (marked) return;
      clear = oakRefineMarkBusy(box, texts);
      marked = box.querySelector("[data-oak-refine-busy]") !== null;
      if (marked) watch?.disconnect();
    });
    watch?.observe(box, { childList: true, subtree: true });
    return () => { watch?.disconnect(); clear(); };
  }, [root, shown]);
  const offered = Boolean(target) && funding.selected === "sponsored" && !saver && props.plan?.mode !== "record-only" && !props.pending;
  if (!target || (!offered && !edit)) return null;
  const turnedDown = refused.has(props.id) || Boolean(oakRefineSeed()?.refused && !dropped.has(props.id));
  const seededLimit = Boolean(oakRefineSeed()?.limited && !dropped.has(props.id) && !inFlight.has(props.id));
  const Word = target.word[0]!.toUpperCase() + target.word.slice(1);
  const notKept = `That edit was not kept. The ${target.word} is as it was.`;
  const notThrough = `That edit did not go through. The ${target.word} is as it was.`;
  const say = (text: string) => announceOakBlock(`${props.id}:refine`, text, { repeat: true });
  const run = async (instruction: OakRefineInstruction) => {
    if (busy) return;
    const outcome = await refineOakBlock({ id: props.id, instruction });
    if (outcome === "edit") say(`${Word} ${DONE[instruction]}.`);
    else if (outcome === "refused") say(notKept);
    else if (outcome === "limited") say(limitLine(target.word, limits.get(props.id)));
    else if (outcome === "error" || outcome === "unfunded") say(notThrough);
  };
  const undo = () => { undoOakRefine(props.id); say(`${Word} restored.`); trigger.current?.focus(); };
  const note = edit ? `${Word} ${DONE[edit.instruction]}` : limits.has(props.id) ? limitLine(target.word, limits.get(props.id))
    : failed.has(props.id) ? notThrough : seededLimit ? limitLine(target.word, null) : turnedDown ? notKept : null;
  return <div className="oak-refine__bar" data-refined={edit ? "" : undefined}>
    {note ? <p className="oak-refine__note">{note}</p> : null}
    {edit ? <button type="button" className="oak-refine__undo" onClick={undo}><Icon name="retry" size={14} />Undo</button> : null}
    {offered ? <Menu open={open && !busy} onOpenChange={next => setOpen(next && !busy && !inFlight.has(props.id))}>
      <MenuTrigger ref={trigger} render={<button type="button" className="oak-refine__trigger" />} aria-label={doing ?? `Refine this ${target.word}`}
        aria-busy={busy || undefined} aria-disabled={busy || undefined}>
        {doing ? <><Icon name="loading" size={14} className="oak-refine__spinner" /><span aria-hidden="true">{doing}</span></>
          : <><Icon name="pencilEdit" size={14} /><span aria-hidden="true">Refine</span></>}
      </MenuTrigger>
      <MenuContent>
        <MenuItem onClick={() => void run("shorter")}>Shorter</MenuItem>
        <MenuItem onClick={() => void run("simpler")}>Simpler</MenuItem>
      </MenuContent>
    </Menu> : null}
  </div>;
}

/** The answer in its frame with the Refine bar drawn at once and its kept edit applied up front (tests and any eager caller). */
export function OakRefineBlock(props: Arranged) {
  const { edit } = shownEdit(props);
  const refined = props.answer && edit ? { from: props.answer, to: oakRefinedAnswer(props.answer, edit) } : undefined;
  return React.createElement(OakShowMeAsFrame, { ...props, Refine: OakRefineControls, refined });
}
