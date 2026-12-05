export const oakGalleryKey = "diagram";

let forcedPresets: readonly string[] | null = null;

/** Ticket 45: the gallery and tests pin which presets count as taught; null reads the fragment's `taughtPresets`. */
export function forceOakDiagramPresets(presets: readonly string[] | null) {
  forcedPresets = presets;
}

export const oakDiagramPresetsForced = () => forcedPresets;
