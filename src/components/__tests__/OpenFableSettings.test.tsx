import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "jotai";
import { OpenFableSettings } from "@/components/OpenFableSettings";
import { NfcQrDialog } from "@/components/NfcQrDialog";
import { ToastProvider } from "@/components/ToastProvider";

function setup() {
  render(
    <Provider>
      <ToastProvider>
        <OpenFableSettings />
      </ToastProvider>
    </Provider>
  );
  return {
    input: screen.getByLabelText("Address"),
    save: screen.getByRole("button", { name: "Save" }),
  };
}

describe("OpenFableSettings", () => {
  beforeEach(() => localStorage.clear());

  it("saves a valid address", () => {
    const { input, save } = setup();
    expect(save).toBeDisabled();
    fireEvent.change(input, { target: { value: "faba.example.com/" } });
    fireEvent.click(save);
    expect(input).toHaveValue("https://faba.example.com");
    expect(localStorage.getItem("fableforge-openfable-url")).toBe("https://faba.example.com");
  });

  it("does not save something that isn't an address", () => {
    const { input, save } = setup();
    fireEvent.change(input, { target: { value: "foo bar" } });
    expect(save).toBeDisabled();
  });

  it("warns that phones need https", () => {
    const { input } = setup();
    fireEvent.change(input, { target: { value: "192.168.30.90:3000" } });
    expect(screen.getByRole("status")).toHaveTextContent(/only write tags from https/);
  });
});

describe("NfcQrDialog", () => {
  it("still renders a QR code", () => {
    render(<NfcQrDialog open onOpenChange={() => {}} nfcPayload="02190530500100" />);
    expect(document.querySelector(".nfc-qr-container svg")).not.toBeNull();
  });
});
