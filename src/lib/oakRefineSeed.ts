import type { OakRefineInstruction } from "../../packages/oak-agent-contracts/src/openui/refine-edit";

/** A gallery state's edit already applied, a refused one, one in flight or one over the refine limit, so the state draws without a model call. */
export type OakRefineSeed = Readonly<{ instruction?: OakRefineInstruction; claims?: readonly Readonly<{ id: string; text: string }>[]; refused?: true;
  busy?: OakRefineInstruction; limited?: true }>;

let seed: OakRefineSeed | null = null;

export function forceOakRefineSeed(next: OakRefineSeed | null) {
  seed = next;
}

export const oakRefineSeed = () => seed;
