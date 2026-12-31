import { useState, type FormEvent } from "react";
import { useAtom } from "jotai";
import { Smartphone } from "lucide-react";
import {
  DEFAULT_OPENFABLE_URL,
  openFableUrlAtom,
  parseOpenFableUrl,
} from "@/stores/openfable";
import { useToast } from "@/components/ToastProvider";

const hintStyle = {
  color: "var(--color-text-secondary)",
  fontSize: "var(--text-sm)",
  marginBottom: "var(--space-4)",
};

/** Settings card: which OpenFable site the "write NFC tag" QR codes open. */
export function OpenFableSettings() {
  const [url, setUrl] = useAtom(openFableUrlAtom);
  const [draft, setDraft] = useState(url);
  const { show } = useToast();

  const parsed = parseOpenFableUrl(draft);

  const save = (value: string) => {
    setUrl(value);
    setDraft(value);
    show("OpenFable address saved", "success");
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (parsed) save(parsed);
  };

  return (
    <section className="card">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-2)",
          marginBottom: "var(--space-4)",
        }}
      >
        <Smartphone size={18} style={{ color: "var(--color-primary)" }} />
        <h2
          style={{
            fontSize: "var(--text-lg)",
            fontWeight: "var(--font-weight-semibold)",
          }}
        >
          OpenFable
        </h2>
      </div>
      <p style={hintStyle}>
        The QR codes for writing NFC tags open this site on your phone. Enter your own
        OpenFable address if you host it yourself.
      </p>
      <form onSubmit={handleSubmit} className="form-group">
        <label className="form-label" htmlFor="openfable-url">
          Address
        </label>
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <input
            id="openfable-url"
            className="form-input"
            style={{ flex: 1 }}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={DEFAULT_OPENFABLE_URL}
            aria-describedby="openfable-url-status"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            type="submit"
            className="btn btn--primary btn--sm"
            disabled={!parsed || parsed === url}
          >
            Save
          </button>
          {url !== DEFAULT_OPENFABLE_URL && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => save(DEFAULT_OPENFABLE_URL)}
            >
              Reset
            </button>
          )}
        </div>
        <p id="openfable-url-status" role="status" style={{ ...hintStyle, margin: 0 }}>
          {!parsed
            ? "Enter a web address, for example https://faba.example.com"
            : parsed.startsWith("http:")
              ? "Phones only write tags from https addresses. With this one, the page shows the code to copy instead."
              : ""}
        </p>
      </form>
    </section>
  );
}
