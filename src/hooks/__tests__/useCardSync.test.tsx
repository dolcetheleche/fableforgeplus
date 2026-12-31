import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCardSync } from "@/hooks/useCardSync";
import { syncCard } from "@/services/cardSync";
import { cardSyncAtom, manualWriteOpenAtom } from "@/stores/cardSync";
import { collectionsAtom } from "@/stores/collections";
import { deviceStatusAtom } from "@/stores/device";
import type { Collection } from "@/lib/schemas";

vi.mock("@/services/cardSync", async (original) => ({
  ...(await original<typeof import("@/services/cardSync")>()),
  syncCard: vi.fn(),
}));
vi.mock("@/services/device", () => ({ deviceService: { getSlots: vi.fn(async () => []) } }));

const collections = (name: string, sync = true) =>
  [{ id: "c", sync_to_card: sync, characters: [{ id: "x", name, tracks: [] }] }] as unknown as Collection[];

function setup(connected: boolean) {
  const store = createStore();
  store.set(deviceStatusAtom, { connected });
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
  const { result } = renderHook(() => useCardSync(), { wrapper });
  return { store, sync: result.current };
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(3000));

describe("useCardSync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.mocked(syncCard).mockResolvedValue({ added: [], updated: [], problems: [] });
  });
  afterEach(() => vi.useRealTimers());

  it("syncs once after an edit, and not when the same collections are loaded again", async () => {
    const { store } = setup(true);
    act(() => store.set(collectionsAtom, collections("a")));
    act(() => store.set(collectionsAtom, collections("ab")));
    await settle();
    expect(syncCard).toHaveBeenCalledTimes(1);
    act(() => store.set(collectionsAtom, collections("ab")));
    await settle();
    expect(syncCard).toHaveBeenCalledTimes(1);
  });

  it("does not sync edits without a card", async () => {
    const { store } = setup(false);
    act(() => store.set(collectionsAtom, collections("a")));
    await settle();
    expect(syncCard).not.toHaveBeenCalled();
  });

  it("waits while a figure is written by hand", async () => {
    const { store, sync } = setup(true);
    act(() => store.set(manualWriteOpenAtom, true));
    await act(() => sync());
    expect(syncCard).not.toHaveBeenCalled();
    act(() => store.set(manualWriteOpenAtom, false));
    await settle();
    expect(syncCard).toHaveBeenCalledTimes(1);
  });

  it("runs again for a change during a sync, never twice at the same time", async () => {
    const { store, sync } = setup(true);
    let finish = () => {};
    vi.mocked(syncCard).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ added: [{ name: "a", slot: 1, nfcPayload: "n" }], updated: [], problems: [] });
        })
    );
    act(() => void sync());
    act(() => void sync());
    expect(syncCard).toHaveBeenCalledTimes(1);
    finish();
    await settle();
    expect(syncCard).toHaveBeenCalledTimes(2);
    const state = store.get(cardSyncAtom);
    expect(state.status === "done" && state.result.added).toHaveLength(1);
  });

  it("reports an unreadable card", async () => {
    vi.mocked(syncCard).mockRejectedValue("The card is write-protected.");
    const { store, sync } = setup(true);
    await act(() => sync());
    const state = store.get(cardSyncAtom);
    expect(state.status === "done" && state.result.problems[0]?.reason).toContain("write-protected");
  });
});
