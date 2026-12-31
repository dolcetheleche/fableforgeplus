import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { createStore, Provider } from "jotai";
import { confirm } from "@tauri-apps/plugin-dialog";
import { DeviceInventoryPage } from "@/pages/DeviceInventoryPage";
import { ToastProvider } from "@/components/ToastProvider";
import { deviceService } from "@/services/device";
import { getStoredCharacters } from "@/lib/store";
import type { Character } from "@/lib/schemas";
import { deviceSlotsAtom, deviceStatusAtom } from "@/stores/device";

vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@/services/device", () => ({
  deviceService: { getSlots: vi.fn(), getFigures: vi.fn(), deleteDeviceCharacter: vi.fn() },
}));
vi.mock("@/lib/store", () => ({ getStoredCharacters: vi.fn() }));

const slot = { index: 1, name: "Pippi", characterName: "Pippi", trackCount: 14, exists: true };

function openPage(slots = [slot]) {
  const store = createStore();
  store.set(deviceStatusAtom, { connected: true, kind: "plus" });
  store.set(deviceSlotsAtom, slots);
  render(
    <Provider store={store}>
      <MemoryRouter>
        <ToastProvider>
          <DeviceInventoryPage />
        </ToastProvider>
      </MemoryRouter>
    </Provider>
  );
}

function openPageAndClickRemove() {
  openPage();
  fireEvent.click(screen.getByTitle("Remove from device"));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(deviceService.getSlots).mockResolvedValue([]);
  vi.mocked(deviceService.getFigures).mockResolvedValue([]);
  vi.mocked(getStoredCharacters).mockResolvedValue([]);
});

describe("official figures", () => {
  const figure = (figureId: string, trackCount: number) => ({
    figureId,
    trackCount,
    nfcPayload: `02190530${figureId}00`,
  });
  const named = (name: string, figureId: string) =>
    ({ id: name, name, nfc_payload: `02190530${figureId}00` }) as Character;

  it("shows them with their registry names, without a remove button", async () => {
    vi.mocked(deviceService.getFigures).mockResolvedValue([figure("0126", 9), figure("0190", 3)]);
    vi.mocked(getStoredCharacters).mockResolvedValue([
      named("Pimpa", "0126"),
      named("FABA·ME white", "0190"),
    ]);
    openPage([]);
    expect(await screen.findByText("Pimpa")).toBeInTheDocument();
    expect(screen.getByText("FABA·ME white")).toBeInTheDocument();
    expect(screen.getByText("Figure 0126")).toBeInTheDocument();
    expect(screen.queryByTitle("Remove from device")).toBeNull();
    expect(screen.queryByText("Your device is empty")).toBeNull();
  });

  it("shows figures the registries don't know", async () => {
    vi.mocked(deviceService.getFigures).mockResolvedValue([figure("0999", 2)]);
    openPage([]);
    expect(await screen.findByText("Unknown Figure")).toBeInTheDocument();
    expect(screen.getByText(/not in your registries/)).toBeInTheDocument();
  });

  it("lists both names when an ID is used twice", async () => {
    vi.mocked(deviceService.getFigures).mockResolvedValue([figure("0191", 1)]);
    vi.mocked(getStoredCharacters).mockResolvedValue([
      named("A", "0191"), named("B", "0191"), named("A", "0191"),
    ]);
    openPage([]);
    expect(await screen.findByText("A / B")).toBeInTheDocument();
  });
});

describe("removing a character", () => {

  it("waits for the answer, then does nothing on Cancel", async () => {
    let answer!: (ok: boolean) => void;
    vi.mocked(confirm).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    openPageAndClickRemove();
    await Promise.resolve();
    expect(deviceService.deleteDeviceCharacter).not.toHaveBeenCalled();
    answer(false);
    await new Promise((resolve) => setTimeout(resolve));
    expect(deviceService.deleteDeviceCharacter).not.toHaveBeenCalled();
  });

  it("asks about the same slot it removes", async () => {
    vi.mocked(confirm).mockResolvedValue(true);
    openPageAndClickRemove();
    await waitFor(() => expect(deviceService.deleteDeviceCharacter).toHaveBeenCalledWith(1));
    expect(vi.mocked(confirm).mock.calls[0]![0]).toContain('"Pippi" from slot 1');
  });

  it("shows why it failed", async () => {
    vi.mocked(confirm).mockResolvedValue(true);
    vi.mocked(deviceService.deleteDeviceCharacter).mockRejectedValue("The card is write-protected.");
    openPageAndClickRemove();
    expect(await screen.findByText(/The card is write-protected/)).toBeInTheDocument();
  });
});
