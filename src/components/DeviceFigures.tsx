import type { DeviceFigure } from "@/stores/device";
import type { Character } from "@/lib/schemas";

interface DeviceFiguresProps {
  figures: DeviceFigure[];
  /** Characters from all registries, used to look up the names. */
  characters: Character[];
}

/** Name from the registries. Some IDs are listed under more than one name. */
function findName(figure: DeviceFigure, characters: Character[]): string | null {
  const names = characters
    .filter((character) => character.nfc_payload === figure.nfcPayload)
    .map((character) => character.name);
  return names.length > 0 ? [...new Set(names)].join(" / ") : null;
}

/** Official and other figures on the device. Shown only, FableForge doesn't change them. */
export function DeviceFigures({ figures, characters }: DeviceFiguresProps) {
  return (
    <section aria-labelledby="device-figures-title">
      <h2 id="device-figures-title" className="inventory-section__title">
        FABA figures
      </h2>
      <p className="inventory-section__hint">
        Already on the device. FableForge doesn't change or remove these.
      </p>
      <div className="inventory-grid">
        {figures.map((figure) => {
          const name = findName(figure, characters);
          return (
            <div key={figure.figureId} className="card inventory-item">
              <div className="inventory-item__info">
                <div className="inventory-item__slot-badge">Figure {figure.figureId}</div>
                <h3 className="inventory-item__name">{name ?? "Unknown Figure"}</h3>
                <div className="inventory-item__meta">
                  {figure.trackCount} track{figure.trackCount !== 1 ? "s" : ""}
                  {!name && " · not in your registries"}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
