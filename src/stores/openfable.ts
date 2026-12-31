import { atom } from "jotai";

/** Public OpenFable site, used until the user sets their own. */
export const DEFAULT_OPENFABLE_URL = "https://openfable.d71.dev";

const STORAGE_KEY = "fableforge-openfable-url";

/**
 * Turn what the user typed into a base URL without trailing slash.
 * Without a scheme, IP addresses get http and host names get https.
 * Returns null if it isn't a usable web address.
 */
export function parseOpenFableUrl(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  const isIp = /^\d{1,3}(\.\d{1,3}){3}(?=[:/]|$)/.test(text);
  try {
    const url = new URL(hasScheme ? text : `${isIp ? "http" : "https"}://${text}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Address behind the QR code that opens OpenFable's "write tag" page. */
export function nfcWriteUrl(baseUrl: string, payload: string): string {
  return `${baseUrl}/nfc-write?payl=${encodeURIComponent(payload)}`;
}

const urlAtom = atom<string>(
  parseOpenFableUrl(localStorage.getItem(STORAGE_KEY) ?? "") ?? DEFAULT_OPENFABLE_URL
);

/** Base URL of the OpenFable site that QR codes point to. Remembered on this computer. */
export const openFableUrlAtom = atom(
  (get) => get(urlAtom),
  (_get, set, url: string) => {
    set(urlAtom, url);
    localStorage.setItem(STORAGE_KEY, url);
  }
);
