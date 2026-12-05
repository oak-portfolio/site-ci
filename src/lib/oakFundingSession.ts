/** Ticket 381: visitors no longer connect their own account, so every browser turn is sponsored. */
export type OakFundingState = Readonly<{ selected: 'sponsored' }>;
const initial: OakFundingState = Object.freeze({ selected: 'sponsored' });

export class OakFundingMemory {
  getSnapshot = () => initial;
  getServerSnapshot = () => initial;
  subscribe = (_listener: () => void) => () => {};
  /** A model-reading turn needed a visitor's own account, which no longer exists. */
  submission(requireModelReading = false): Readonly<{ funding: 'sponsored' }> {
    if (requireModelReading) throw new Error('visitor-funding-required');
    return { funding: 'sponsored' };
  }
}
export const oakFundingMemory = new OakFundingMemory();
export const getOakFundingSelection = (requireModelReading = false) => oakFundingMemory.submission(requireModelReading);
export const oakFundingContentGuardHeaders = (): Readonly<Record<string, string>> => Object.freeze({});
export const subscribeOakFunding = oakFundingMemory.subscribe;
export const getOakFundingState = oakFundingMemory.getSnapshot;
export const getOakFundingServerState = oakFundingMemory.getServerSnapshot;
