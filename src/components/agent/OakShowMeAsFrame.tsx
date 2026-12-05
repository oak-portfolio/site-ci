import * as React from "react";
import { OakArrangedAnswer } from "./OakOpenUIAnswer";

type Arranged = React.ComponentProps<typeof OakArrangedAnswer>;
/** A reorder of one settled program: `to` applies only while the answer still carries `from`. */
export type OakShowMeAsOrder = { from: string; to: string };
export type OakShowMeAsControlsProps = { id: string; ui: Arranged["ui"]; purpose?: string | null; onOrder: (order: OakShowMeAsOrder | undefined) => void };
/** One answer as Refine reads it: `to` shows only while the answer is still `from`. */
export type OakRefinedAnswer = { from: Arranged["answer"]; to: Arranged["answer"] };
export type OakRefineControlsProps = Arranged & { root: React.RefObject<HTMLDivElement | null>; onRefined: (refined: OakRefinedAnswer | undefined) => void };

/**
 * An arranged answer with the controls that change how it reads beside it: ticket 19's Show me as (its order) and ticket 71's
 * Refine (one block's text). The answer mounts here, outside the controls' lazy chunks, so it keeps its node when either lands:
 * an open source popover, a selection or a reveal in it carries on. `refined` is what a render with no effects draws.
 */
export function OakShowMeAsFrame({ Controls, Refine, purpose, refined: drawn, ...props }: Arranged & { purpose?: string | null;
  Controls?: React.ComponentType<OakShowMeAsControlsProps>; Refine?: React.ComponentType<OakRefineControlsProps>; refined?: OakRefinedAnswer }) {
  const [order, setOrder] = React.useState<OakShowMeAsOrder>();
  const [refined, setRefined] = React.useState(drawn);
  const root = React.useRef<HTMLDivElement>(null);
  const ui = React.useMemo(() => order && props.ui?.status === "done" && props.ui.program === order.from ? { ...props.ui, program: order.to } : props.ui,
    [order, props.ui]);
  return <div ref={root} className={Controls ? "oak-show-me-as" : undefined}>
    <OakArrangedAnswer id={props.id} answer={refined && refined.from === props.answer ? refined.to : props.answer} ui={ui} question={props.question}
      citationLabels={props.citationLabels} latest={props.latest} live={props.live} plan={props.plan} pending={props.pending} contactAfter={props.contactAfter} />
    {Controls ? <Controls id={props.id} ui={props.ui} purpose={purpose} onOrder={setOrder} /> : null}
    {Refine ? React.createElement(Refine, { ...props, root, onRefined: setRefined }) : null}
  </div>;
}
