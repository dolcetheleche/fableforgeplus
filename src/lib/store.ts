import { load } from "@tauri-apps/plugin-store";
import type { Character, Collection, StoredRegistry, RegistryMeta } from "./schemas";
import type { BackupTarget } from "@/stores/backup";

const STORE_PATH = "fableforge-data.json";

let storePromise: ReturnType<typeof load> | null = null;

function getStore() {
  if (!storePromise) {
    storePromise = load(STORE_PATH);
  }
  return storePromise;
}

// --- Registries ---

export async function getStoredRegistries(): Promise<StoredRegistry[]> {
  const store = await getStore();
  const registries = await store.get<StoredRegistry[]>("registries");
  return registries ?? [];
}

export async function addStoredRegistry(
  url: string,
  meta: RegistryMeta,
  characterCount: number
): Promise<void> {
  const store = await getStore();
  const registries = await getStoredRegistries();
  const now = Date.now();
  const existing = registries.findIndex((r) => r.url === url);
  const entry: StoredRegistry = {
    url,
    meta,
    characterCount,
    addedAt: existing >= 0 ? registries[existing]!.addedAt : now,
    lastUpdated: now,
  };

  if (existing >= 0) {
    registries[existing] = entry;
  } else {
    registries.push(entry);
  }

  await store.set("registries", registries);
}

export async function removeStoredRegistry(url: string): Promise<void> {
  const store = await getStore();
  const registries = await getStoredRegistries();
  await store.set(
    "registries",
    registries.filter((r) => r.url !== url)
  );
  // Also remove associated characters
  const characters = await getStoredCharacters();
  await store.set(
    "characters",
    characters.filter((c) => c.registry_url !== url)
  );
}

// --- Characters ---

export async function getStoredCharacters(): Promise<Character[]> {
  const store = await getStore();
  const characters = await store.get<Character[]>("characters");
  return characters ?? [];
}

export async function setStoredCharacters(
  characters: Character[]
): Promise<void> {
  const store = await getStore();
  await store.set("characters", characters);
}

export async function upsertCharactersForRegistry(
  registryUrl: string,
  newCharacters: Character[]
): Promise<void> {
  const all = await getStoredCharacters();
  // Remove old characters from this registry
  const others = all.filter((c) => c.registry_url !== registryUrl);
  // Add new ones (tag with registry_url)
  const tagged = newCharacters.map((c) => ({ ...c, registry_url: registryUrl }));
  await setStoredCharacters([...others, ...tagged]);
}

// --- Collections ---

export async function getCollections(): Promise<Collection[]> {
  const store = await getStore();
  const collections = await store.get<Collection[]>("collections");
  return collections ?? [];
}

export async function saveCollection(collection: Collection): Promise<void> {
  const store = await getStore();
  const collections = await getCollections();
  const idx = collections.findIndex((c) => c.id === collection.id);

  if (idx >= 0) {
    collections[idx] = { ...collection, updated_at: new Date().toISOString() };
  } else {
    collections.push(collection);
  }

  await store.set("collections", collections);
}

export async function removeCollection(id: string): Promise<void> {
  const store = await getStore();
  const collections = await getCollections();
  await store.set(
    "collections",
    collections.filter((c) => c.id !== id)
  );
}

export async function getCollectionById(
  id: string
): Promise<Collection | undefined> {
  const collections = await getCollections();
  return collections.find((c) => c.id === id);
}

// --- Card slots ---

/** Slot of each synced character by ID. Kept, because its NFC tag points to that slot. */
export async function getCardSlots(): Promise<Record<string, number>> {
  const store = await getStore();
  return (await store.get<Record<string, number>>("card_slots")) ?? {};
}

export async function setCardSlot(characterId: string, slot: number): Promise<void> {
  const store = await getStore();
  await store.set("card_slots", { ...(await getCardSlots()), [characterId]: slot });
}

// --- Library backup ---

/** What a backup contains, besides the audio and pictures. */
export interface LibraryData {
  collections: Collection[];
  card_slots: Record<string, number>;
}

export async function getLibraryData(): Promise<LibraryData> {
  return { collections: await getCollections(), card_slots: await getCardSlots() };
}

/**
 * Put the collections of a backup back. Replaces those that still exist, adds
 * the others, and keeps collections that are not in the backup.
 */
export async function mergeLibraryData(data: LibraryData): Promise<void> {
  const store = await getStore();
  const collections = new Map((await getCollections()).map((c) => [c.id, c]));
  for (const collection of data.collections ?? []) collections.set(collection.id, collection);
  await store.set("collections", [...collections.values()]);
  await store.set("card_slots", { ...(await getCardSlots()), ...data.card_slots });
}

export async function getBackupTarget(): Promise<BackupTarget | null> {
  const store = await getStore();
  return (await store.get<BackupTarget>("backup_target")) ?? null;
}

export async function setBackupTarget(target: BackupTarget | null): Promise<void> {
  const store = await getStore();
  if (target) {
    await store.set("backup_target", target);
  } else {
    await store.delete("backup_target");
    await store.delete("last_backup");
  }
}

export async function getLastBackup(): Promise<number | null> {
  const store = await getStore();
  return (await store.get<number>("last_backup")) ?? null;
}

export async function setLastBackup(time: number): Promise<void> {
  const store = await getStore();
  await store.set("last_backup", time);
}
