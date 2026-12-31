import { beforeEach, describe, expect, it, vi } from "vitest";
import { syncCard } from "@/services/cardSync";
import { deviceService, type SyncStep } from "@/services/device";
import { getCardSlots, getCollections, setCardSlot } from "@/lib/store";
import type { Collection } from "@/lib/schemas";

vi.mock("@/services/device", () => ({
  deviceService: { planCardSync: vi.fn(), writeCharacterToSlot: vi.fn() },
}));
vi.mock("@/lib/store", () => ({
  getCardSlots: vi.fn(),
  getCollections: vi.fn(),
  setCardSlot: vi.fn(),
}));

const collection = (id: string, names: string[], sync = true) =>
  ({
    id,
    name: id,
    sync_to_card: sync,
    characters: names.map((name) => ({ id: name, name, tracks: [{ local_path: `/${name}.mp3` }] })),
  }) as unknown as Collection;

const step = (characterId: string, action: SyncStep["action"], slot: number | null): SyncStep => ({
  characterId,
  action,
  slot,
  contentHash: "hash",
});

describe("syncCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCardSlots).mockResolvedValue({});
    vi.mocked(deviceService.writeCharacterToSlot).mockImplementation(async ({ slot }) => `nfc-${slot}`);
  });

  it("does nothing without synced collections", async () => {
    vi.mocked(getCollections).mockResolvedValue([collection("a", ["x"], false)]);
    const progress = vi.fn();
    expect(await syncCard(progress)).toBeNull();
    expect(progress).not.toHaveBeenCalled();
    expect(deviceService.planCardSync).not.toHaveBeenCalled();
  });

  it("writes only new and changed characters and remembers their slots", async () => {
    vi.mocked(getCollections).mockResolvedValue([
      collection("a", ["new", "changed", "same"]),
      collection("b", ["other"], false),
    ]);
    vi.mocked(deviceService.planCardSync).mockResolvedValue([
      step("new", "new", 1),
      step("changed", "changed", 2),
      step("same", "unchanged", 3),
    ]);
    const result = await syncCard(vi.fn());
    expect(vi.mocked(deviceService.planCardSync).mock.calls[0]![0].map((c) => c.id)).toEqual([
      "new",
      "changed",
      "same",
    ]);
    expect(deviceService.writeCharacterToSlot).toHaveBeenCalledTimes(2);
    expect(result?.added).toEqual([{ name: "new", slot: 1, nfcPayload: "nfc-1" }]);
    expect(result?.updated.map((f) => f.name)).toEqual(["changed"]);
    expect(setCardSlot).toHaveBeenCalledWith("new", 1);
    expect(setCardSlot).toHaveBeenCalledWith("same", 3);
  });

  it("passes the known slot and asks for no new tag on another card", async () => {
    vi.mocked(getCollections).mockResolvedValue([collection("a", ["conni"])]);
    vi.mocked(getCardSlots).mockResolvedValue({ conni: 7 });
    vi.mocked(deviceService.planCardSync).mockResolvedValue([step("conni", "new", 7)]);
    const result = await syncCard(vi.fn());
    expect(vi.mocked(deviceService.planCardSync).mock.calls[0]![0][0]!.knownSlot).toBe(7);
    expect(result?.added).toEqual([]);
    expect(result?.updated).toHaveLength(1);
  });

  it("explains problems and writes the rest", async () => {
    vi.mocked(getCollections).mockResolvedValue([collection("a", ["gone", "taken", "ok"])]);
    vi.mocked(deviceService.planCardSync).mockResolvedValue([
      step("gone", "missingFiles", null),
      step("taken", "slotTaken", 4),
      step("ok", "new", 5),
    ]);
    const result = await syncCard(vi.fn());
    expect(result?.problems.map((p) => p.name)).toEqual(["gone", "taken"]);
    expect(result?.added).toHaveLength(1);
  });

  it("stops after a failed write", async () => {
    vi.mocked(getCollections).mockResolvedValue([collection("a", ["one", "two"])]);
    vi.mocked(deviceService.planCardSync).mockResolvedValue([step("one", "new", 1), step("two", "new", 2)]);
    vi.mocked(deviceService.writeCharacterToSlot).mockRejectedValue("The card is write-protected.");
    const result = await syncCard(vi.fn());
    expect(deviceService.writeCharacterToSlot).toHaveBeenCalledTimes(1);
    expect(setCardSlot).not.toHaveBeenCalled();
    expect(result?.problems[0]?.reason).toContain("write-protected");
  });
});
