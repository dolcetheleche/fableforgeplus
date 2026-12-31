import type { Track } from "./schemas";

// numeric: "2" comes before "10", also inside names like "Track 2"
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortTracks(tracks: Track[]): Track[] {
  return [...tracks].sort((a, b) => byName.compare(a.title ?? "", b.title ?? ""));
}

export function isSorted(tracks: Track[]): boolean {
  return tracks.every(
    (track, i) => i === 0 || byName.compare(tracks[i - 1]!.title ?? "", track.title ?? "") <= 0
  );
}

/**
 * Adds files to the list in name order. A list the user arranged differently
 * keeps its order, and the new files go to the end.
 */
export function addInOrder(existing: Track[], added: Track[]): Track[] {
  return isSorted(existing)
    ? sortTracks([...existing, ...added])
    : [...existing, ...sortTracks(added)];
}
