import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/ui/Icon";
import { OakSprite, useOakSprites } from "./OakActivitySprite";
import { oakAllowanceCapped, oakAllowanceSummary, oakAnswersPaused, oakAnswersPausedCopy } from "@/lib/oakAllowance";
import { getOakFundingServerState, getOakFundingState, subscribeOakFunding } from "@/lib/oakFundingSession";
import type { OakWorkspaceState } from "@/lib/oakWorkspace";

export const oakPausedBannerTitle = "You have used the answers available for now.";
export const oakPausedBannerAsk = "Ask again then, or contact Steve.";

export function oakPausedBannerView(status: OakWorkspaceState["authStatus"], now = Date.now()) {
  if (oakAnswersPaused(status?.allowance)) return { ...oakAnswersPausedCopy, returnsAt: null };
  const summary = oakAllowanceSummary(status);
  if (!summary || summary.remaining > 0) return null;
  const returnsAt = status?.allowance && !oakAllowanceCapped(status.allowance) ? status.allowance.answers.refillsAt : null;
  if (returnsAt !== null && returnsAt <= now) return null;
  return { title: oakPausedBannerTitle, detail: `${summary.reset} ${oakPausedBannerAsk}`, returnsAt };
}

/** The paused view as it stands now: it follows the funding choice and comes back off when the answers refill. */
export function useOakPausedView(status: OakWorkspaceState["authStatus"]) {
  const funding = useSyncExternalStore(subscribeOakFunding, getOakFundingState, getOakFundingServerState);
  const [now, setNow] = useState(Date.now);
  const view = oakPausedBannerView(status, now);
  const returnsAt = view?.returnsAt ?? null;
  // Re-runs on every tick of `now`: a timer that fired early (or a clock that stepped back) leaves the view pending, so it
  // arms again for the time left. A hidden view has no returnsAt, so nothing re-arms once the banner is gone.
  useEffect(() => {
    if (returnsAt === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, returnsAt - Date.now()));
    return () => clearTimeout(timer);
  }, [returnsAt, now]);
  return view;
}

export function OakPausedBanner({ status }: { status: OakWorkspaceState["authStatus"] }) {
  const view = useOakPausedView(status);
  const sprites = useOakSprites();
  if (!view) return null;
  return <div className="oak-turn__stopped oak-paused-banner" role="status" data-tone="limit">
    <span className="oak-turn__stopped-art oak-art-tile" aria-hidden="true">{sprites["budget-paused"] ? <OakSprite pose="budget-paused" size="medium" /> : <Icon name="clock" />}</span>
    <div className="oak-turn__stopped-body">
      <p className="oak-turn__stopped-title">{view.title}</p>
      <p className="oak-turn__stopped-detail">{view.detail}</p>
    </div>
  </div>;
}
