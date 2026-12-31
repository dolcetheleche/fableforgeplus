import { deviceService, type SyncCharacter, type SyncStep } from "@/services/device";
import { getCardSlots, getCollections, setCardSlot } from "@/lib/store";
import type { Character, Collection } from "@/lib/schemas";
import type { CardSyncResult, CardSyncState } from "@/stores/cardSync";

/** Characters of all collections that are kept on the card, each one once. */
export function charactersToSync(collections: Collection[]): Character[] {
  const characters = collections
    .filter((collection) => collection.sync_to_card)
    .flatMap((collection) => collection.characters);
  return [...new Map(characters.map((c) => [c.id, c])).values()];
}

function trackPaths(character: Character): string[] {
  return character.tracks
    .map((track) => track.local_path || track.url)
    .filter((path): path is string => !!path);
}

function problemWith(step: SyncStep): string | null {
  switch (step.action) {
    case "missingFiles":
      return "Audio files are missing on this computer.";
    case "slotTaken":
      return `Slot ${step.slot}, which its tag points to, holds something else on this card.`;
    case "cardFull":
      return "All 500 slots on the card are in use.";
    default:
      return null;
  }
}

/**
 * Write new and changed characters to the card. Never deletes anything.
 *
 * Returns null if no collection is kept on the card. Stops at the first failed
 * write, because the next ones would fail too (card pulled out, locked or full).
 */
export async function syncCard(
  onProgress: (state: CardSyncState) => void
): Promise<CardSyncResult | null> {
  const characters = charactersToSync(await getCollections());
  if (characters.length === 0) return null;

  onProgress({ status: "checking" });
  const knownSlots = await getCardSlots();
  const steps = await deviceService.planCardSync(
    characters.map(
      (c): SyncCharacter => ({
        id: c.id,
        name: c.name,
        description: c.description,
        registryUrl: c.registry_url,
        tracks: trackPaths(c),
        knownSlot: knownSlots[c.id],
      })
    )
  );

  const result: CardSyncResult = { added: [], updated: [], problems: [] };
  const byId = new Map(characters.map((c) => [c.id, c]));
  const toWrite: { character: Character; slot: number; step: SyncStep }[] = [];
  for (const step of steps) {
    const character = byId.get(step.characterId);
    if (!character) continue;
    const reason = problemWith(step);
    if (reason) {
      result.problems.push({ name: character.name, reason });
    } else if (step.slot !== null) {
      if (step.action !== "new" && knownSlots[character.id] !== step.slot) {
        await setCardSlot(character.id, step.slot);
      }
      if (step.action !== "unchanged") toWrite.push({ character, slot: step.slot, step });
    }
  }

  for (const [index, { character, slot, step }] of toWrite.entries()) {
    onProgress({
      status: "writing",
      name: character.name,
      current: index + 1,
      total: toWrite.length,
    });
    try {
      const nfcPayload = await deviceService.writeCharacterToSlot({
        slot,
        tracks: trackPaths(character),
        characterId: character.id,
        characterName: character.name,
        description: character.description,
        previewImageUrl: character.preview_image,
        registryUrl: character.registry_url,
        contentHash: step.contentHash ?? undefined,
      });
      await setCardSlot(character.id, slot);
      // A known slot means that the figure already has a tag, this card is just new to it
      const isNew = step.action === "new" && knownSlots[character.id] === undefined;
      (isNew ? result.added : result.updated).push({ name: character.name, slot, nfcPayload });
    } catch (error) {
      result.problems.push({ name: character.name, reason: `${error} The next sync tries again.` });
      break;
    }
  }
  return result;
}
