import type { Character } from "@/lib/schemas";

/** "K0126" for a FABA tag record (02190530 + figure number + 00), otherwise "". */
export function figureCode(c: Pick<Character, "nfc_payload">): string {
  const match = c.nfc_payload?.match(/^02190530(\d{4})00$/);
  return match ? `K${match[1]}` : "";
}

/** "30 min · Age 3–5 · 9 tracks", leaving out what isn't known. */
export function characterFacts(c: Character): string {
  return [
    c.duration,
    c.age && `Age ${c.age}`,
    c.track_count && `${c.track_count} ${c.track_count === 1 ? "track" : "tracks"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A collection's own copy of a figure may predate these; take them from the registry. */
export function withCatalogueDetails(own: Character, registry?: Character): Character {
  if (!registry) return own;
  return {
    ...own,
    language: own.language ?? registry.language,
    type: own.type ?? registry.type,
    collection: own.collection ?? registry.collection,
    duration: own.duration ?? registry.duration,
    age: own.age ?? registry.age,
    track_count: own.track_count ?? registry.track_count,
  };
}
