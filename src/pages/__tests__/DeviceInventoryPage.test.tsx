import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { createStore, Provider } from "jotai";
import { confirm } from "@tauri-apps/plugin-dialog";
import { DeviceInventoryPage } from "@/pages/DeviceInventoryPage";
import { ToastProvider } from "@/components/ToastProvider";
import { deviceService } from "@/services/device";
import { deviceSlotsAtom, deviceStatusAtom } from "@/stores/device";

vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@/services/device", () => ({
  deviceService: { getSlots: vi.fn(), deleteDeviceCharacter: vi.fn() },
}));

const slot = { index: 1, name: "Pippi", characterName: "Pippi", trackCount: 14, exists: true };

function openPageAndClickRemove() {
  const store = createStore();
  store.set(deviceStatusAtom, { connected: true, kind: "plus" });
  store.set(deviceSlotsAtom, [slot]);
  render(
    <Provider store={store}>
      <MemoryRouter>
        <ToastProvider>
          <DeviceInventoryPage />
        </ToastProvider>
      </MemoryRouter>
    </Provider>
  );
  fireEvent.click(screen.getByTitle("Remove from device"));
}

describe("removing a character", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(deviceService.getSlots).mockResolvedValue([]);
  });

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
