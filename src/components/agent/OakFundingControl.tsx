import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/Icon';
import { MeterBar } from '@/components/ui/meter';
import { RollingNumber } from '@/components/ui/rolling-number';
import type { oakAllowanceSummary } from '@/lib/oakAllowance';
import { getOakWorkspace, openOakSurface, setOakContactBriefInput } from '@/lib/oakWorkspace';
import { OakGrantRedeem, requestOakGrantCode } from './OakGrantRedeem';

/** Ask Steve for more: the contact brief with the request written in (D127). Words the visitor already wrote stay (D131). */
export function oakAskSteveForMore() {
  openOakSurface('brief');
  if (!getOakWorkspace().briefDraft?.goals.trim())
    setOakContactBriefInput('goals', "I'd like a few more free answers from Oak AI Agent on SteveOak.com so I can keep exploring your work.");
}

/** Q11-G1: the allowance popover's grant action reuses the funding panel; it starts no flow of its own. */
export function oakOpenGrantCode() { requestOakGrantCode(); openOakSurface('funding'); }

/**
 * Ticket 381: every answer is covered by Steve's allowance (ADR 0011), so the panel is that allowance as one iOS group:
 * the count, a bar, a grant footnote, Ask Steve for more and the grant code field.
 */
export function OakFundingControl({ answersLeft }: { onBeforeChange?: () => void; answersLeft?: ReturnType<typeof oakAllowanceSummary> }) {
  return <section className="oak-funding" aria-label="Answers from Steve's allowance">
    {answersLeft ? <section className="oak-group oak-funding__allowance" aria-label="Answers left">
      <h3 className="oak-group__header">Answers left</h3>
      <div className="oak-group__body">
        <div className="oak-usage-card__count"><strong><RollingNumber value={answersLeft.remaining} /></strong><span>{answersLeft.label}</span></div>
        <MeterBar value={answersLeft.remaining} max={answersLeft.limit} aria-label={answersLeft.detail} />
      </div>
      {answersLeft.grant ? <p className="oak-group__footnote">{answersLeft.grant}</p> : null}
      <div className="oak-funding__more">
        <Button type="button" variant="secondary" size="sm" onClick={oakAskSteveForMore}><Icon name="mail" />Ask Steve for more answers</Button>
      </div>
      <OakGrantRedeem />
    </section> : <OakGrantRedeem />}
  </section>;
}
