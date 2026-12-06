/** Ticket 52: each Explainer topic id and its reviewed one-paragraph summary, which the switched-off block draws as Prose. */
export const oakExplainerSummaries = {
  rag: "Retrieval-augmented generation looks up relevant passages first, adds them to the prompt, and only then lets the model write, so the answer leans on sources instead of memory alone.",
  embeddings: "An embedding turns text into a list of numbers so that texts with similar meaning land close together, which lets a search find passages by meaning rather than exact words.",
  "tool-calling": "Tool calling lets a model ask the app to run a named function, such as a search or a calendar write, and then continue with the result instead of guessing.",
  "agent-memory": "Agent memory keeps what a session learned, such as decisions and constraints, somewhere a later session can read it back, so the agent does not start from nothing each time.",
  "voice-agents": "A voice agent turns speech into text, decides what to do with a model, and answers or acts, so a person can get something done without typing.",
  "multi-agent": "A multi-agent team splits one job between agents with narrow roles, with an orchestrator handing out the work and checking what comes back.",
  "image-classification": "Image classification takes a photo and returns the label a trained model thinks fits best, often with a confidence score that decides what happens next.",
} as const;

export type OakExplainerTopicId = keyof typeof oakExplainerSummaries;
export const OAK_EXPLAINER_TOPIC_IDS = Object.keys(oakExplainerSummaries) as [OakExplainerTopicId, ...OakExplainerTopicId[]];
/** An id outside the list reads as the first topic, as oakExplainerTopic does. */
export const oakExplainerSummary = (id: string): string =>
  Object.hasOwn(oakExplainerSummaries, id) ? oakExplainerSummaries[id as OakExplainerTopicId] : oakExplainerSummaries.rag;
