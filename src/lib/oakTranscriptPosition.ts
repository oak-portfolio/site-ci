export type TranscriptPosition = { messageId: string; offset: number; top: number; atEnd: boolean; lastId: string };
export const transcriptPositions = new Map<string, TranscriptPosition>();
// The turns a reopened conversation came back with, so the "Today" marker still finds its place when the transcript remounts.
export const savedTurnIds = new Map<string, ReadonlySet<string>>();
export function clearOakTranscriptPosition() { transcriptPositions.clear(); savedTurnIds.clear(); }
