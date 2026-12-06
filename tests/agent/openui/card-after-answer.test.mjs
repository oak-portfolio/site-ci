import { test, before, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import postcss from "postcss";
import { parseDocument } from "htmlparser2";
import { is as matches } from "css-select";
import { parse as parseSelector } from "css-what";
import { loadTsx } from "../design-rework/load-tsx.mjs";

// Ticket 230: a sourced answer to a mixed contact and work ask carries the Worker's contact card part; the answer reads first and the Contact card follows it, the only way to write to Steve in that turn.
globalThis.window ??= { innerWidth: 1440, innerHeight: 900, outerWidth: 1440, outerHeight: 980, screen: {}, location: { search: "" }, addEventListener() {}, removeEventListener() {} };
const once = loadTsx("src/lib/oakContactCardOnce.ts");
const { OakTurn } = loadTsx("src/components/agent/OakTurn.tsx");
const workspace = loadTsx("src/lib/oakWorkspace.ts");

const cite = { documentId: "work:oak-ai-agent", passageId: "work:oak-ai-agent:passage-001", sectionId: "work:oak-ai-agent", url: "https://steveoak.com/work/oak-ai-agent/" };
const answer = { schema: "oak.answer.v1", speaker: "oak-ai-host", characterVersion: "c", hardPolicyVersion: "h", knowledgeRevision: "k", operations: [],
  kind: "sourced", acknowledgment: null, claims: [{ id: "claim-1", text: "The agent runs on a Cloudflare Worker with a typed tool loop.", citations: [cite] }] };
const message = (cards, id = "m230") => ({ id, role: "assistant", text: "", answer, cards, usage: null, state: "complete", page: "/", ui: null });
const contact = { kind: "contact", label: "Say Hi", url: "/contact" };
const turn = (msg) => renderToStaticMarkup(createElement(OakTurn, { latest: true, question: "I need the stack of the agent project. How do I contact Steve?",
  progress: "", contactPreference: "open", retry: null, copied: null, onCopy() {}, onContact() {}, enter: false, message: msg }));
const CARD = /class="oak-contact-card"/;
const BARE = />Contact Steve<\/button>/;

// The Contact card loads lazily (ticket 167): render until its chunk resolves.
before(async () => {
  workspace.setOakWorkspaceFixture({ conversationId: "warm" });
  for (let tries = 0; tries < 100 && !CARD.test(turn(message([contact], "warm"))); tries++) {
    once.resetOakContactCardOnce();
    await new Promise(resolve => setTimeout(resolve, 10));
  }
});
afterEach(() => { once.resetOakContactCardOnce(); workspace.setOakWorkspaceFixture({ messages: [], conversationId: "c230" }); });

test("the answer comes first, then the Contact card, and no second Contact Steve button", () => {
  workspace.setOakWorkspaceFixture({ conversationId: "c230" });
  const html = turn(message([contact]));
  assert.match(html, CARD);
  assert.ok(html.indexOf("typed tool loop") < html.search(CARD), "answer text precedes the card");
  assert.ok(html.search(CARD) < html.indexOf('aria-label="Answer actions"'), "the card closes the answer, before its action row");
  assert.doesNotMatch(html, BARE);
  assert.doesNotMatch(html, /Draft a contact brief/, "the brief next step is a second way to write to Steve");
});

test("the card shows once per conversation; a second answer keeps neither card nor button", () => {
  workspace.setOakWorkspaceFixture({ conversationId: "c230" });
  turn(message([contact], "first"));
  const second = turn(message([contact], "second"));
  assert.doesNotMatch(second, CARD);
  assert.doesNotMatch(second, BARE);
});

test("no contact card part: no card", () => {
  assert.doesNotMatch(turn(message([])), CARD);
});

// Root ruling 28: the card follows whatever ends the turn, a narrowing question or the Retry line as well as an answer.
const { claims: _claims, acknowledgment: _ack, ...base } = answer;
const narrowing = { ...base, kind: "clarify", question: "Which role do you mean?", options: ["Kusala", "Oak Labs"] };

test("a narrowing question, then the Contact card, and no bare Contact Steve button", () => {
  workspace.setOakWorkspaceFixture({ conversationId: "c230" });
  const html = turn({ ...message([contact]), answer: narrowing });
  assert.match(html, CARD);
  assert.ok(html.indexOf("Which role do you mean?") < html.search(CARD), "the question precedes the card");
  assert.doesNotMatch(html, BARE);
});

test("a failed turn, the Retry line, then the Contact card", () => {
  workspace.setOakWorkspaceFixture({ conversationId: "c230" });
  const html = turn({ ...message([contact]), answer: null, state: "failed" });
  assert.match(html, CARD);
  assert.ok(html.indexOf("This answer stopped before it finished.") < html.search(CARD), "the failure line precedes the card");
  assert.doesNotMatch(html, BARE);
});

// Ticket 38i7: retired on; the turn ends with the Contact card.
test("default: the turn ends with the Contact card and no bare button", () => {
  workspace.setOakWorkspaceFixture({ conversationId: "c230-default" });
  const html = turn(message([contact], "default"));
  assert.match(html, CARD);
  assert.doesNotMatch(html, BARE);
});

// Ticket 408 box 3: the Worker answers a hiring-openness ask on the contact path, and that turn ends with the Contact card
// (its reviewed availability line and Send a note) in place of the handoff notice. Every other contact ask keeps the notice.
// Ticket 410: the card or the notice follows the reason the Worker set on the answer, never the visitor's words, so each row
// carries the reason `workers/oak-agent/tests/contact-reason-410.test.ts` pins for the same question.
const contactAnswer = (extra = {}) => ({ ...base, kind: "contact", control: "Say Hi", offerDraft: true, ...extra });
const asked = (question, msg) => renderToStaticMarkup(createElement(OakTurn, { latest: true, question, progress: "", contactPreference: "open",
  retry: null, copied: null, onCopy() {}, onContact() {}, enter: false, message: msg }));
const handoffTurn = (question, id, extra) => asked(question, { ...message([contact], id), answer: contactAnswer(extra) });
const AVAILABILITY = /class="oak-contact-card__availability"/g;
const PRIMARY = /oak-contact-card__primary|ui-button--primary/g;
const NOTICE = /That one&#x27;s for Steve|That one's for Steve/;

// R3 review: "startups" is not a start date, so a recruiter's startup ask still ends with the card.
for (const [question, reason] of [["Is Steve open to full-time roles?", "hiring"], ["Is he looking for a senior role?", "hiring"],
  ["Would you consider hiring Steve for contract work?", "hiring"], ["Is Steve open to roles at early-stage startups?", "hiring"],
  ["Is Steve available for hire?", "availability"], ["Is Steve open to roles in cloud cost optimization?", "hiring"]]) {
  test(`408: "${question}" ends with the Contact card, one availability line and one primary, no handoff notice`, () => {
    workspace.setOakWorkspaceFixture({ conversationId: `c408-${question.length}` });
    const html = handoffTurn(question, `h408-${question.length}`, { reason });
    assert.match(html, CARD);
    assert.equal(html.match(AVAILABILITY)?.length ?? 0, 1, "the reviewed availability line shows once");
    assert.match(html, /Open to full-time AI engineering roles/);
    assert.equal(html.match(PRIMARY)?.length ?? 0, 1, "Send a note is the one primary action");
    assert.doesNotMatch(html, NOTICE);
    assert.doesNotMatch(html, BARE);
  });
}

for (const [question, extra] of [["What is Steve's hourly rate?", { reason: "rates" }], ["Can I book a call with Steve?", { reason: "call" }],
  ["When could Steve start?", { reason: "start-date" }], ["Is Steve open to contract work, and what is his rate?", { reason: "rates" }],
  ["Is Steve open to contract work, and what would it cost?", { reason: "rates" }], ["What are Steve's rates?", { reason: "rates" }],
  ["How do I contact Steve?", { reason: "contact" }]]) {
  test(`408: "${question}" keeps today's handoff and no Contact card`, () => {
    workspace.setOakWorkspaceFixture({ conversationId: `c408-keep-${question.length}` });
    const html = handoffTurn(question, `k408-${question.length}`, extra);
    assert.doesNotMatch(html, CARD);
    assert.match(html, extra.reason === "contact" ? /You can write to Steve directly/ : NOTICE);
    assert.match(html, /Contact Steve<\/button>/);
  });
}

// Ticket 410: a contact answer saved before the reason existed renders as it did before 408, the notice, even for a hiring ask.
test("410: an old saved hiring answer with no reason shows the notice and no Contact card", () => {
  workspace.setOakWorkspaceFixture({ conversationId: "c410-old" });
  const html = handoffTurn("Is Steve open to full-time roles?", "old410");
  assert.doesNotMatch(html, CARD);
  assert.match(html, NOTICE);
});

// R3 review P2-1: a draft request with hiring wording is answered on the draft path, so the hiring card never replaces the note.
test(`408: "Draft a short note to Steve saying we'd like to hire him" answered as a draft shows no Contact card`, () => {
  workspace.setOakWorkspaceFixture({ conversationId: "c408-draft" });
  const html = asked("Draft a short note to Steve saying we'd like to hire him for our AI platform team.", message([], "d408"));
  assert.doesNotMatch(html, CARD);
});

test("408: a hiring ask after the card already showed in this conversation keeps the handoff", () => {
  workspace.setOakWorkspaceFixture({ conversationId: "c408-twice" });
  assert.match(handoffTurn("Is Steve open to full-time roles?", "twice-1", { reason: "hiring" }), CARD);
  const second = handoffTurn("Is Steve still open to new roles?", "twice-2", { reason: "hiring" });
  assert.doesNotMatch(second, CARD);
  assert.match(second, NOTICE);
});

// Ticket 412: the live region reads the answer's own words, so a hiring or availability answer says the card's reviewed
// availability line and Say Hi, never the rates refusal. Rates, a start date, a call and an answer with no reason keep it.
const { collectOakOutputAnnouncements } = loadTsx("src/components/agent/OakTranscript.tsx");
const { oakContactCardFacts } = loadTsx("src/data/contactCard.ts");
const announced = extra => collectOakOutputAnnouncements([{ ...message([contact], `a412-${extra.reason}`), answer: contactAnswer(extra) }], new Set());
const REFUSAL = /can't quote|commit to availability/;

for (const reason of ["hiring", "availability"]) {
  test(`412: the ${reason} answer announces the card's availability line and Say Hi, not the rates refusal`, () => {
    const said = announced({ reason });
    assert.ok(said.includes(oakContactCardFacts().availability.slice(1)), said);
    assert.match(said, /Say Hi/);
    assert.doesNotMatch(said, REFUSAL);
  });
}

for (const extra of [{ reason: "rates" }, { reason: "start-date" }, { reason: "call" }, {}]) {
  test(`412: the ${extra.reason ?? "no-reason"} answer keeps the refusal in the live region`, () => {
    const said = announced(extra);
    assert.match(said, REFUSAL);
    assert.doesNotMatch(said, /full-time AI engineering roles/);
  });
}

// Root ruling 137: with the card hidden (it already showed in this conversation), a hiring or availability
// turn's visible notice says the same reviewed availability line the live region reads, and keeps Contact Steve. Rates, a start
// date, a call and an answer with no reason keep the refusal notice word for word, and so does an unreviewed record.
const unescape = html => html.replaceAll("&#x27;", "'");
const SAID_LINE = () => `Steve is ${oakContactCardFacts().availability[0].toLowerCase()}${oakContactCardFacts().availability.slice(1)}.`;
const REFUSAL_NOTICE = "I can't quote rates or pay, or promise a start date. Steve answers that himself.";
const record = loadTsx("src/data/contactCard.ts");
// Ruling 137 addendum (Magic Patterns f6aca39c): that notice's action carries the card's label, Send a note; the refusal keeps Contact Steve.
const SEND_NOTE = /Send a note<\/button>/;
const CONTACT_BUTTON = /Contact Steve<\/button>/;

for (const reason of ["hiring", "availability"]) {
  test(`ruling 137: a second ${reason} ask in one conversation shows the notice with the availability line, not the refusal`, () => {
    workspace.setOakWorkspaceFixture({ conversationId: `c137-${reason}` });
    assert.match(handoffTurn("Is Steve open to full-time roles?", `r137-${reason}-1`, { reason }), CARD);
    const second = unescape(handoffTurn("Is Steve open to full-time roles?", `r137-${reason}-2`, { reason }));
    assert.doesNotMatch(second, CARD);
    assert.ok(second.includes(SAID_LINE()), second);
    assert.doesNotMatch(second, /can't quote|promise a start date/);
    assert.match(second, SEND_NOTE);
    assert.doesNotMatch(second, CONTACT_BUTTON);
    assert.doesNotMatch(second, /Use Contact Steve/, "the words name no button the notice lacks");
  });
}

for (const extra of [{ reason: "rates" }, { reason: "start-date" }, { reason: "call" }, {}]) {
  test(`ruling 137: the ${extra.reason ?? "no-reason"} notice keeps the refusal word for word`, () => {
    workspace.setOakWorkspaceFixture({ conversationId: `c137-keep-${extra.reason}` });
    const html = unescape(handoffTurn("What is Steve's hourly rate?", `r137-keep-${extra.reason}`, extra));
    assert.ok(html.includes(`>${REFUSAL_NOTICE}<`), html);
    assert.doesNotMatch(html, /full-time AI engineering roles/);
    assert.match(html, CONTACT_BUTTON);
    assert.doesNotMatch(html, SEND_NOTE);
  });
}

test("ruling 137: with an unreviewed record a hiring notice and its announced text keep the refusal", () => {
  record.forceOakContactCardRecord({ reviewed: false, availability: "Open to full-time AI engineering roles" });
  try {
    workspace.setOakWorkspaceFixture({ conversationId: "c137-unreviewed" });
    once.oakContactCardAllowed("c137-unreviewed", "an-earlier-answer");
    const html = unescape(asked("Is Steve open to full-time roles?", { ...message([contact], "r137-unreviewed"), answer: contactAnswer({ reason: "hiring" }) }));
    assert.ok(html.includes(`>${REFUSAL_NOTICE}<`), html);
    assert.match(html, CONTACT_BUTTON);
    assert.match(announced({ reason: "hiring" }), REFUSAL);
  } finally { record.forceOakContactCardRecord(null); }
});

// Sitting 3 (root's still at 1280): the card sat flush under the Stats tiles while every other block in
// the answer keeps the stack's one gap. Measured without a browser: the site stylesheets are cascaded onto the rendered
// turn at each width, and the space above the card (its margin, the previous block's margin, the parent's gap) must equal
// the gap between the answer's own blocks.
const sheets = [];
const load = file => postcss.parse(readFileSync(file, "utf8")).each(node => {
  if (node.type === "atrule" && node.name === "import") load(resolve(dirname(file), node.params.replace(/^["']|["']$/g, "")));
  else sheets.push(node);
});
load("src/styles/theme.css");
const mediaOk = (params, width) => [...params.matchAll(/\((min|max)-width:\s*(\d+)px\)/g)].every(([, side, px]) => side === "min" ? width >= +px : width <= +px)
  && !/prefers-reduced-motion: reduce|forced-colors|prefers-contrast|print|hover: none|pointer: coarse/.test(params);
const rulesAt = width => {
  const out = [];
  const walk = (node, ok) => {
    if (node.type === "rule") { if (ok) out.push(node); return; }
    if (node.type === "atrule" && node.nodes) {
      const inner = node.name === "media" ? ok && mediaOk(node.params, width) : node.name === "supports" || node.name === "layer" ? ok : false;
      node.nodes.forEach(child => walk(child, inner));
    }
  };
  sheets.forEach(node => walk(node, true));
  return out;
};
const specificity = selector => {
  let a = 0, b = 0, c = 0;
  for (const token of parseSelector(selector)[0] ?? []) {
    if (token.type === "attribute" && token.name === "id") a++;
    else if (token.type === "attribute" || (token.type === "pseudo" && !["where", "is", "not", "has"].includes(token.name))) b++;
    else if (token.type === "tag") c++;
  }
  return a * 1e6 + b * 1e3 + c;
};
// The winning value of a property on an element at a width: highest specificity, then the later rule.
const valueOf = (element, props, width) => {
  let best = null;
  rulesAt(width).forEach((rule, order) => {
    for (const selector of rule.selectors) {
      if (/::|:(hover|focus|active|focus-visible|focus-within|checked)/.test(selector)) continue;
      let hit = false;
      try { hit = matches(element, selector); } catch { hit = false; }
      if (!hit) continue;
      const weight = specificity(selector);
      rule.walkDecls(decl => {
        if (decl.parent !== rule || !props.includes(decl.prop)) return;
        if (!best || weight > best.weight || (weight === best.weight && order >= best.order)) best = { weight, order, value: decl.value, prop: decl.prop };
      });
    }
  });
  return best;
};
const px = (element, value, width, depth = 0) => {
  if (value == null) return 0;
  const v = String(value).trim();
  const variable = v.match(/^var\((--[\w-]+)(?:,\s*(.+))?\)$/);
  if (variable && depth < 8) {
    for (let node = element; node && node.type === "tag"; node = node.parent) {
      const found = valueOf(node, [variable[1]], width);
      if (found) return px(node, found.value, width, depth + 1);
    }
    const root = rulesAt(width).filter(rule => rule.selectors.includes(":root")).flatMap(rule => rule.nodes.filter(n => n.type === "decl" && n.prop === variable[1]));
    if (root.length) return px(element, root.at(-1).value, width, depth + 1);
    return variable[2] ? px(element, variable[2], width, depth + 1) : NaN;
  }
  if (v === "0" || v === "auto" || v === "normal") return 0;
  const plain = v.match(/^(-?[\d.]+)px$/);
  return plain ? +plain[1] : NaN;
};
const side = (element, which, width) => {
  const own = valueOf(element, [`margin-${which}`, `margin-block-${which === "top" ? "start" : "end"}`, "margin", "margin-block"], width);
  if (!own) return 0;
  if (own.prop.startsWith(`margin-`) && own.prop !== "margin-block") return px(element, own.value, width);
  const parts = own.value.split(/\s+(?![^(]*\))/);
  const pick = own.prop === "margin-block" ? (which === "top" ? parts[0] : parts[1] ?? parts[0]) : (which === "top" ? parts[0] : parts[2] ?? parts[0]);
  return px(element, pick, width);
};
const elementsOf = node => (node.children ?? []).filter(child => child.type === "tag");
const find = (node, test) => { for (const child of elementsOf(node)) { if (test(child)) return child; const deep = find(child, test); if (deep) return deep; } return null; };
const classed = name => element => (element.attribs.class ?? "").split(/\s+/).includes(name);
// The space the page draws between an element and the block before it, in px.
const spaceAbove = (element, width) => {
  const parent = element.parent;
  const siblings = elementsOf(parent);
  const before = siblings[siblings.indexOf(element) - 1];
  const display = valueOf(parent, ["display"], width)?.value ?? "block";
  const gap = /grid|flex/.test(display) ? px(parent, (valueOf(parent, ["row-gap", "gap"], width)?.value ?? "0").split(/\s+/)[0], width) : 0;
  const top = side(element, "top", width), bottom = before ? side(before, "bottom", width) : 0;
  return gap + (/grid|flex/.test(display) ? top + bottom : Math.max(top, bottom));
};
const fixture = JSON.parse(readFileSync("src/data/dev/oak-states/card-after-answer.json", "utf8"))[0].workspace.messages[1];
const arranged = () => ({ ...message([contact], "spaced"), answer: { ...answer, claims: fixture.answer.claims }, ui: fixture.ui });

for (const width of [1280, 390]) {
  test(`on, at ${width}: the card sits one answer-stack gap below the Stats tiles, as the answer's own blocks do`, () => {
    workspace.setOakWorkspaceFixture({ conversationId: "c230-gap" });
    const dom = parseDocument(turn(arranged()));
    const card = find(dom, classed("oak-contact-card"));
    const stack = find(dom, classed("oak-openui-answer"));
    const blocks = stack && find(stack, classed("oak-openui"));
    assert.ok(card && blocks, "the arranged answer and the Contact card both render");
    assert.ok(find(blocks, classed("oak-openui-stats")), "the Stats tiles are the last block above the card");
    assert.equal(elementsOf(card.parent)[elementsOf(card.parent).indexOf(card) - 1], stack, "the card follows the answer frame directly");
    const gap = px(blocks, valueOf(blocks, ["row-gap", "gap"], width)?.value, width);
    assert.equal(gap, 24, "the answer's blocks keep their one gap (--space-md)");
    assert.equal(spaceAbove(card, width), gap, "space between the last answer block and the card");
    assert.equal(spaceAbove(stack, width), 0, "the answer frame itself does not move");
  });
}

test("a Contact card drawn inside the answer's own grid (a Proposal) keeps the grid gap alone, no added margin", () => {
  const dom = parseDocument('<div class="ui-bubble__content"><div class="oak-openui-answer"><div class="oak-openui"><p class="oak-openui__prose">x</p><section class="oak-contact-card"></section></div></div></div>');
  const card = find(dom, classed("oak-contact-card"));
  for (const width of [1280, 390]) assert.equal(spaceAbove(card, width), 24);
});
