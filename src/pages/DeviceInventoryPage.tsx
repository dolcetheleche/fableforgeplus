import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAtom, useAtomValue } from "jotai";
import { Smartphone, Trash2, HardDrive, RefreshCw, QrCode } from "lucide-react";
import { deviceStatusAtom, deviceSlotsAtom, type DeviceFigure } from "@/stores/device";
import { deviceService } from "@/services/device";
import { useToast } from "@/components/ToastProvider";
import { confirmRemoval } from "@/lib/confirmRemoval";
import { isCardSyncingAtom } from "@/stores/cardSync";
import { NfcQrDialog } from "@/components/NfcQrDialog";
import { DeviceFigures } from "@/components/DeviceFigures";
import { getStoredCharacters } from "@/lib/store";
import type { Character } from "@/lib/schemas";

export function DeviceInventoryPage() {
  const [device] = useAtom(deviceStatusAtom);
  const [slots, setSlots] = useAtom(deviceSlotsAtom);
  const isCardSyncing = useAtomValue(isCardSyncingAtom);
  const [figures, setFigures] = useState<DeviceFigure[]>([]);
  const [registryCharacters, setRegistryCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedNfcPayload, setSelectedNfcPayload] = useState<string | null>(null);
  const { show: toast } = useToast();
  const navigate = useNavigate();

  const loadSlots = async () => {
    if (!device.connected) return;
    setLoading(true);
    try {
      const data = await deviceService.getSlots();
      setSlots(data);
    } catch (error) {
      console.error("Failed to load device slots:", error);
      toast("Failed to load device content", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (device.connected && slots.length === 0) {
      loadSlots();
    }
  }, [device.connected, slots.length]);

  const loadFigures = useCallback(async () => {
    if (!device.connected) {
      setFigures([]);
      return;
    }
    try {
      const [found, characters] = await Promise.all([
        deviceService.getFigures(),
        getStoredCharacters(),
      ]);
      setFigures(found);
      setRegistryCharacters(characters);
    } catch (error) {
      console.error("Failed to load the figures on the device:", error);
    }
  }, [device.connected]);

  useEffect(() => {
    loadFigures();
  }, [loadFigures]);

  const handleRefresh = () => {
    loadSlots();
    loadFigures();
  };

  const handleDelete = async (slotIndex: number, characterName: string) => {
    if (!(await confirmRemoval(characterName, slotIndex))) {
      return;
    }

    try {
      await deviceService.deleteDeviceCharacter(slotIndex);
      toast(`Removed "${characterName}"`, "success");
      loadSlots(); // Refresh
    } catch (error) {
      console.error("Delete failed:", error);
      toast(`Could not remove "${characterName}": ${error}`, "error");
    }
  };

  const occupiedSlots = slots.filter((s) => s.exists);

  return (
    <>
      <header className="main-content__header">
        <h1 className="main-content__title">Device Inventory</h1>
        <div className="main-content__header-actions">
          <button 
            className="btn btn--secondary btn--sm" 
            onClick={handleRefresh}
            disabled={!device.connected || loading}
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} />
            Refresh
          </button>
        </div>
      </header>

      <div className="main-content__body">
        {!device.connected ? (
          <div className="empty-state">
            <div className="empty-state__icon">
              <Smartphone size={32} />
            </div>
            <h2 className="empty-state__title">No device connected</h2>
            <p className="empty-state__description">
              Connect your FABA device via USB to manage its content.
            </p>
          </div>
        ) : loading && slots.length === 0 ? (
          <div className="loading-grid">
            {[...Array(6)].map((_, i) => (
              <div key={i} className="skeleton" style={{ height: "120px" }} />
            ))}
          </div>
        ) : occupiedSlots.length === 0 && figures.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state__icon">
              <HardDrive size={32} />
            </div>
            <h2 className="empty-state__title">Your device is empty</h2>
            <p className="empty-state__description">
              Go to the Gallery to start writing characters to your device.
            </p>
          </div>
        ) : (
          <div className="inventory-sections">
            {occupiedSlots.length > 0 && (
              <section aria-labelledby="own-characters-title">
                <h2 id="own-characters-title" className="inventory-section__title">Your characters</h2>
                <div className="inventory-grid">
                  {occupiedSlots.map((slot) => (
                    <div key={slot.index} className="card inventory-item">
                      <div 
                        className="inventory-item__info" 
                        onClick={() => navigate(`/device/${slot.index}`)}
                        style={{ cursor: "pointer" }}
                      >
                        <div className="inventory-item__slot-badge">
                          Slot {slot.index}
                        </div>

                        <h3 className="inventory-item__name">{slot.characterName || "Unknown Character"}</h3>

                        <div className="inventory-item__meta">
                          {slot.trackCount} track{slot.trackCount !== 1 ? "s" : ""}
                        </div>
                      </div>
                      <div className="inventory-item__actions">
                        {slot.nfcPayload && (
                          <button
                            className="btn btn--ghost btn--icon btn--sm"
                            onClick={() => setSelectedNfcPayload(slot.nfcPayload!)}
                            title="Show NFC QR Code"
                          >
                            <QrCode size={16} />
                          </button>
                        )}
                        <button
                          className="btn btn--ghost btn--icon btn--sm btn--danger-hover"
                          onClick={() => handleDelete(slot.index, slot.characterName || "Unknown Character")}
                          disabled={isCardSyncing}
                          title="Remove from device"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {figures.length > 0 && (
              <DeviceFigures figures={figures} characters={registryCharacters} />
            )}
          </div>
        )}
      </div>

      {selectedNfcPayload && (
        <NfcQrDialog
          open={!!selectedNfcPayload}
          onOpenChange={(open) => !open && setSelectedNfcPayload(null)}
          nfcPayload={selectedNfcPayload}
        />
      )}
    </>
  );
}
