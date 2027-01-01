import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { BackupSettings, parseEndpoint } from "@/components/BackupSettings";
import { ToastProvider } from "@/components/ToastProvider";
import { useBackup } from "@/hooks/useBackup";
import { backupService } from "@/services/backup";
import { mergeLibraryData, getLibraryData } from "@/lib/store";
import { backupStateAtom, backupTargetAtom } from "@/stores/backup";
import type { Collection } from "@/lib/schemas";

const saved = vi.hoisted(() => new Map<string, unknown>());

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async (key: string) => saved.get(key),
    set: async (key: string, value: unknown) => void saved.set(key, value),
    delete: async (key: string) => saved.delete(key),
  }),
}));

vi.mock("@/services/backup", () => ({
  backupService: {
    connect: vi.fn(),
    disconnect: vi.fn(),
    run: vi.fn(),
    getVersions: vi.fn(),
    restore: vi.fn(),
    onProgress: vi.fn(async () => () => {}),
  },
}));

const collection = (id: string, name: string) => ({ id, name, characters: [] }) as unknown as Collection;

beforeEach(() => {
  saved.clear();
  vi.clearAllMocks();
});

describe("parseEndpoint", () => {
  it("completes an address", () => {
    expect(parseEndpoint(" 192.168.1.35:7070/ ")).toBe("http://192.168.1.35:7070");
    expect(parseEndpoint("https://s3.example.com")).toBe("https://s3.example.com");
    expect(parseEndpoint("not an address")).toBeNull();
    expect(parseEndpoint("")).toBeNull();
  });
});

describe("mergeLibraryData", () => {
  it("replaces and adds collections and keeps the others", async () => {
    saved.set("collections", [collection("a", "old"), collection("b", "mine")]);
    saved.set("card_slots", { x: 1, y: 2 });

    await mergeLibraryData({
      collections: [collection("a", "restored"), collection("c", "added")],
      card_slots: { x: 3 },
    });

    const data = await getLibraryData();
    expect(data.collections.map((c) => c.name)).toEqual(["restored", "mine", "added"]);
    expect(data.card_slots).toEqual({ x: 3, y: 2 });
  });
});

function connect() {
  render(
    <Provider>
      <ToastProvider>
        <BackupSettings />
      </ToastProvider>
    </Provider>
  );
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  type("Server address", "192.168.1.35:7070");
  type("Access key", "key");
  type("Secret key", "secret");
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
}

describe("BackupSettings", () => {
  it("saves the server once it was reached, without the keys", async () => {
    vi.mocked(backupService.connect).mockResolvedValue();
    connect();

    await screen.findByText("http://192.168.1.35:7070");
    expect(saved.get("backup_target")).toEqual({
      endpoint: "http://192.168.1.35:7070",
      bucket: "fableforge",
      region: "us-east-1",
    });
    expect(JSON.stringify([...saved])).not.toContain("secret");
  });

  it("shows why it could not connect", async () => {
    vi.mocked(backupService.connect).mockRejectedValue("Can't reach the server.");
    connect();

    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the server.");
    expect(saved.has("backup_target")).toBe(false);
  });
});

describe("useBackup", () => {
  const target = { endpoint: "http://nas:7070", bucket: "fableforge", region: "us-east-1" };

  function start() {
    saved.set("backup_target", target);
    const store = createStore();
    renderHook(() => useBackup(), {
      wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>,
    });
    return store;
  }

  it("backs up at the start", async () => {
    saved.set("collections", [collection("a", "Kids")]);
    vi.mocked(backupService.run).mockResolvedValue({ uploadedFiles: 1, newVersion: true, missingFiles: [] });
    const store = start();

    await waitFor(() => expect(store.get(backupStateAtom).status).toBe("ok"));
    expect(store.get(backupTargetAtom)).toEqual(target);
    expect(saved.get("last_backup")).toBeTypeOf("number");
  });

  it("reports a failure", async () => {
    saved.set("collections", [collection("a", "Kids")]);
    vi.mocked(backupService.run).mockRejectedValue("Server off");
    const store = start();

    await waitFor(() => expect(store.get(backupStateAtom)).toEqual({ status: "failed", reason: "Server off" }));
    expect(saved.has("last_backup")).toBe(false);
  });

  it("does not back up an empty library", async () => {
    const store = start();

    await waitFor(() => expect(store.get(backupTargetAtom)).toEqual(target));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(backupService.run).not.toHaveBeenCalled();
  });
});
