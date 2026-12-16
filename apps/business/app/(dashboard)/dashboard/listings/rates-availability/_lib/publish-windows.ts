/**
 * Which grid windows a publish is checked against.
 *
 * A draft outlives the week on screen: a host stages a price on week 1, steps
 * to week 3, stages a closure, and publishes from there. The grid's `version`
 * only covers the dates it loaded, so checking the visible window alone would
 * let week 1's edits land unchecked over somebody else's change. Instead the
 * client remembers the version of every window it loaded while drafting, and
 * the server re-reads each one the draft touches.
 */

export interface VersionedWindow {
  /** Inclusive ISO date. */
  from: string;
  /** Inclusive ISO date. */
  to: string;
  /** `AriGridData.version` for exactly this from..to. */
  version: string;
}

/** Most windows one publish carries: a year of weekly steps, with room to spare. */
export const MAX_PUBLISH_WINDOWS = 60;

const sameWindow = (a: VersionedWindow, b: VersionedWindow) => a.from === b.from && a.to === b.to;

/**
 * Record a window the grid just loaded.
 *
 * With no draft, only the window on screen matters, at its newest version.
 * While drafting, a window seen before keeps the version it had when first
 * seen: re-loading it after somebody else's edit must not quietly bless the
 * edits staged against the older data.
 */
export function recordWindow(
  windows: readonly VersionedWindow[],
  loaded: VersionedWindow,
  drafting: boolean,
): VersionedWindow[] {
  if (!drafting) {
    return windows.length === 1 && sameWindow(windows[0], loaded) && windows[0].version === loaded.version
      ? (windows as VersionedWindow[])
      : [loaded];
  }
  if (windows.some((w) => sameWindow(w, loaded))) return windows as VersionedWindow[];
  return [...windows, loaded];
}

const inside = (date: string, w: Pick<VersionedWindow, "from" | "to">) => date >= w.from && date <= w.to;

/** The windows holding at least one staged date: what the publish sends. */
export function windowsForDates(windows: readonly VersionedWindow[], dates: Iterable<string>): VersionedWindow[] {
  const staged = [...dates];
  return windows.filter((w) => staged.some((d) => inside(d, w)));
}

/** The first staged date no window covers, or null. The server refuses a draft with one. */
export function uncoveredDate(
  windows: readonly Pick<VersionedWindow, "from" | "to">[],
  dates: Iterable<string>,
): string | null {
  for (const date of dates) {
    if (!windows.some((w) => inside(date, w))) return date;
  }
  return null;
}

/** Every date a draft's changes touch. */
export function changeDates(changes: readonly { dates: readonly string[] }[]): string[] {
  return [...new Set(changes.flatMap((c) => c.dates))].sort();
}
