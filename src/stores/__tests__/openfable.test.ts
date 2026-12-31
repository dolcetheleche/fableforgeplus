import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "jotai";
import { nfcWriteUrl, parseOpenFableUrl } from "@/stores/openfable";

describe("parseOpenFableUrl", () => {
  it.each([
    ["https://faba.example.com/", "https://faba.example.com"],
    ["faba.example.com", "https://faba.example.com"],
    ["  https://example.com/faba/ ", "https://example.com/faba"],
    ["192.168.30.90:3000", "http://192.168.30.90:3000"],
    ["http://192.168.30.90:3000", "http://192.168.30.90:3000"],
    ["https://faba.example.com/?a=1#b", "https://faba.example.com"],
  ])("accepts %s", (input, expected) => {
    expect(parseOpenFableUrl(input)).toBe(expected);
  });

  it.each(["", "   ", "foo bar", "ftp://example.com", "https://"])("rejects '%s'", (input) => {
    expect(parseOpenFableUrl(input)).toBeNull();
  });
});

describe("nfcWriteUrl", () => {
  it("builds the address for the QR code", () => {
    expect(nfcWriteUrl("https://faba.example.com", "02190530500100")).toBe(
      "https://faba.example.com/nfc-write?payl=02190530500100"
    );
  });
});

describe("openFableUrlAtom", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("uses the public site until an address is set, then remembers it", async () => {
    const first = await import("@/stores/openfable");
    const store = createStore();
    expect(store.get(first.openFableUrlAtom)).toBe(first.DEFAULT_OPENFABLE_URL);
    store.set(first.openFableUrlAtom, "https://faba.example.com");
    expect(store.get(first.openFableUrlAtom)).toBe("https://faba.example.com");

    vi.resetModules();
    const afterRestart = await import("@/stores/openfable");
    expect(createStore().get(afterRestart.openFableUrlAtom)).toBe("https://faba.example.com");
  });
});
