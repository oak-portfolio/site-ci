import { z } from 'zod';
import { CLAIM_BLOCKS, oakLayoutCovers, oakLayoutParse, type OakOpenUIStatement } from './program.ts';

/** The saved half of ticket 71a's refine contract (ticket 365): the kept edit and the block it may stand on, read by saved chats. */
export const OAK_REFINE_INSTRUCTIONS = ['shorter', 'simpler'] as const;
export type OakRefineInstruction = typeof OAK_REFINE_INSTRUCTIONS[number];

const CLAIM_TEXT_MAX = 1200;
export const oakRefineClaimSchema = z.strictObject({ id: z.string().regex(/^claim-\d{1,3}$/), text: z.string().trim().min(1).max(CLAIM_TEXT_MAX) });

export const oakRefineEditSchema = z.strictObject({
  statement: z.string(), component: z.string(), instruction: z.enum(OAK_REFINE_INSTRUCTIONS), claims: z.array(oakRefineClaimSchema),
});
export type OakRefineEdit = z.infer<typeof oakRefineEditSchema>;

const CLAIM_ID = /["'](claim-\d+)["']/g;

/**
 * The statement a refine request may edit and the claims it holds, in order, or null: the program must stand on the
 * answer's claims (oakLayoutCovers), and the statement must be a claim block other than root.
 */
export function oakRefineTarget(request: { program: string; statement: string; claims: z.infer<typeof oakRefineClaimSchema>[] }) {
  const program = oakLayoutParse(request.program);
  const ids = request.claims.map(claim => claim.id);
  if (!program || new Set(ids).size !== ids.length || !oakLayoutCovers(program, ids)) return null;
  const statement: OakOpenUIStatement | undefined = program.statements.find(value => value.name === request.statement);
  if (!statement || statement.name === 'root' || !CLAIM_BLOCKS.has(statement.component)) return null;
  const held = [...statement.body.matchAll(CLAIM_ID)].map(match => match[1]!);
  if (!held.length) return null;
  const byId = new Map(request.claims.map(claim => [claim.id, claim]));
  return { statement: statement.name, component: statement.component, claims: held.map(id => byId.get(id)!) };
}
