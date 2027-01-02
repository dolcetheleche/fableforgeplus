import { atom } from "jotai";
import type { Character, StoredRegistry } from "@/lib/schemas";
import { figureCode } from "@/lib/characterInfo";

// --- Core Data Atoms ---
export const registriesAtom = atom<StoredRegistry[]>([]);
export const charactersAtom = atom<Character[]>([]);

// --- UI State Atoms ---
export const searchQueryAtom = atom<string>("");
export const sortOrderAtom = atom<"code" | "name-asc" | "name-desc" | "date-desc" | "date-asc">("code");

export const FILTER_KEYS = ["language", "type", "collection"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export const NO_FILTERS: Record<FilterKey, string> = { language: "", type: "", collection: "" };
/** An empty string means "All". */
export const filtersAtom = atom<Record<FilterKey, string>>(NO_FILTERS);

// Ignores case and accents, so "cancion" finds "Canción"
const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const isLoadingAtom = atom<boolean>(false);

// --- Derived: Filtered & Sorted Characters ---
export const filteredCharactersAtom = atom((get) => {
  const characters = get(charactersAtom);
  const query = normalize(get(searchQueryAtom).trim());
  const filters = get(filtersAtom);
  const sort = get(sortOrderAtom);

  let filtered = characters.filter((c) =>
    FILTER_KEYS.every((key) => !filters[key] || c[key] === filters[key])
  );

  // Search filter
  if (query) {
    filtered = filtered.filter(
      (c) =>
        normalize(
          [c.name, c.description, figureCode(c), c.collection].join(" ")
        ).includes(query)
    );
  }

  // Sort
  const sorted = [...filtered];
  switch (sort) {
    case "code":
      // Figures without a tag code go last
      sorted.sort((a, b) =>
        (figureCode(a) || "~").localeCompare(figureCode(b) || "~")
      );
      break;
    case "name-asc":
      sorted.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case "name-desc":
      sorted.sort((a, b) => b.name.localeCompare(a.name));
      break;
    case "date-desc":
      sorted.sort(
        (a, b) =>
          new Date(b.created_at ?? 0).getTime() -
          new Date(a.created_at ?? 0).getTime()
      );
      break;
    case "date-asc":
      sorted.sort(
        (a, b) =>
          new Date(a.created_at ?? 0).getTime() -
          new Date(b.created_at ?? 0).getTime()
      );
      break;
  }

  return sorted;
});

// --- Derived: Character count per registry ---
export const registryStatsAtom = atom((get) => {
  const characters = get(charactersAtom);
  const stats = new Map<string, number>();

  for (const c of characters) {
    if (c.registry_url) {
      stats.set(c.registry_url, (stats.get(c.registry_url) ?? 0) + 1);
    }
  }

  return stats;
});
