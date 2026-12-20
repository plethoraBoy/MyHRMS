/**
 * A snapshot history for a text editor. Consecutive edits that share a group
 * label (typing, deleting) collapse into one entry while they arrive within a
 * short delay, so a single undo steps back a burst rather than a keystroke.
 */

export type UndoStackOptions = {
  /** How many entries are kept. Default 100. */
  limit?: number;
  /** Milliseconds of pause after which typing starts a new entry. Default 500. */
  groupDelay?: number;
};

/**
 * `options` can be a getter, read on every edit, so a limit or delay set
 * after creation applies.
 */
export function createUndoStack<State>(
  initial: State,
  options: UndoStackOptions | (() => UndoStackOptions | undefined) = {},
) {
  const settings = () => (typeof options === "function" ? options() : options) ?? {};
  let entries = [initial];
  let cursor = 0;
  // The group of the newest entry, while it can still take more edits.
  let open: { group: string; time: number } | null = null;

  return {
    /**
     * Records the state after an edit. Edits of the same `group`, like
     * "insert" or "delete", join the last entry while they come within
     * `groupDelay` of each other. Without a group, the edit is its own entry.
     */
    record(state: State, { group, time = Date.now() }: { group?: string; time?: number } = {}) {
      const { limit = 100, groupDelay = 500 } = settings();
      // A new edit after an undo drops the branch that was undone.
      entries = entries.slice(0, cursor + 1);
      const joins = !!group && open?.group === group && time - open.time < groupDelay;
      if (joins) {
        entries[cursor] = state;
      } else {
        entries.push(state);
        if (entries.length > limit + 1) entries.shift();
        cursor = entries.length - 1;
      }
      open = group ? { group, time } : null;
    },
    /** Ends the open group, so the next edit starts an entry, like after a caret jump. */
    seal() {
      open = null;
    },
    /** Steps back, and returns the state to show, or `undefined` at the first entry. */
    undo() {
      open = null;
      if (cursor === 0) return undefined;
      return entries[--cursor];
    },
    /** Steps forward again, and returns the state to show, or `undefined` at the last entry. */
    redo() {
      open = null;
      if (cursor === entries.length - 1) return undefined;
      return entries[++cursor];
    },
    canUndo: () => cursor > 0,
    canRedo: () => cursor < entries.length - 1,
    /** Rewrites every entry, like a token's data changing everywhere without an entry of its own. */
    map(update: (state: State) => State) {
      entries = entries.map(update);
    },
    /** Starts over from `state`, like after a controlled value from outside. */
    reset(state: State) {
      entries = [state];
      cursor = 0;
      open = null;
    },
  };
}
