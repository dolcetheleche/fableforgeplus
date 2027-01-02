import { useAtom, useAtomValue } from "jotai";
import { Search } from "lucide-react";
import {
  charactersAtom,
  filteredCharactersAtom,
  filtersAtom,
  searchQueryAtom,
  sortOrderAtom,
  FILTER_KEYS,
  NO_FILTERS,
  type FilterKey,
} from "@/stores/registries";
import styles from "./SearchBar.module.css";

const LABELS: Record<FilterKey, string> = {
  language: "Language",
  type: "Type",
  collection: "Collection",
};

const SORTS = [
  ["code", "Code"],
  ["name-asc", "A → Z"],
  ["name-desc", "Z → A"],
  ["date-desc", "Newest"],
] as const;

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`${styles.chip} ${active ? styles.active : ""}`}
      aria-pressed={active}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export function SearchBar() {
  const [query, setQuery] = useAtom(searchQueryAtom);
  const [sort, setSort] = useAtom(sortOrderAtom);
  const [filters, setFilters] = useAtom(filtersAtom);
  const characters = useAtomValue(charactersAtom);
  const shown = useAtomValue(filteredCharactersAtom).length;

  const active = FILTER_KEYS.filter((key) => filters[key]).length;
  const options = (key: FilterKey) =>
    [...new Set(characters.map((c) => c[key]).filter((v): v is string => !!v))].sort();

  return (
    <div className={styles.filters}>
      <div className="search-bar">
        <div className="search-bar__input-wrapper">
          <Search size={16} className="search-bar__icon" />
          <input
            type="text"
            className="search-bar__input"
            placeholder="Search by name, code or collection..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {FILTER_KEYS.map((key) => {
        const values = options(key);
        // Keep the row while it is filtering, so it can always be switched off
        if (values.length === 0 && !filters[key]) return null;
        const select = (value: string) => setFilters({ ...filters, [key]: value });
        return (
          <div key={key} className={styles.row} role="group" aria-label={LABELS[key]}>
            <span className={styles.label}>{LABELS[key]}</span>
            <Chip label="All" active={!filters[key]} onClick={() => select("")} />
            {values.map((value) => (
              <Chip key={value} label={value} active={filters[key] === value} onClick={() => select(value)} />
            ))}
          </div>
        );
      })}

      <div className={styles.row} role="group" aria-label="Sort">
        <span className={styles.label}>Sort</span>
        {SORTS.map(([value, label]) => (
          <Chip key={value} label={label} active={sort === value} onClick={() => setSort(value)} />
        ))}
      </div>

      <div className={styles.summary}>
        <span>
          {shown} shown{active > 0 && ` · ${active} ${active === 1 ? "filter" : "filters"}`}
        </span>
        {(query || active > 0) && (
          <button
            type="button"
            className={styles.clear}
            onClick={() => {
              setQuery("");
              setFilters(NO_FILTERS);
            }}
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
