import { confirm } from "@tauri-apps/plugin-dialog";

/**
 * Asks before removing a character from the device.
 *
 * Always await this. Tauri replaces `window.confirm` with an async version, so
 * `if (!confirm(...))` never stops: the promise itself counts as "yes".
 */
export function confirmRemoval(characterName: string, slotIndex: number): Promise<boolean> {
  return confirm(
    `Remove "${characterName}" from slot ${slotIndex}? Its audio files are deleted from the device.`,
    { title: "Remove character", kind: "warning", okLabel: "Remove", cancelLabel: "Cancel" }
  );
}
