use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use rusqlite::Connection;
use tauri::{AppHandle, Emitter};

use crate::core::error::FabaError;
use crate::db::device_db::{
    CharacterStatus, InsertCharacterParams, InsertPendingOpParams, PendingOperation,
};
use crate::db::device_db;
use crate::device::integrity;
use crate::dto::fababox::WriteProgressDto;
use crate::device::layout::{self, DeviceKind};
use crate::mki;

/// Thread-safe reference to an optional DB connection.
pub type DbHandle = Arc<Mutex<Option<Connection>>>;

/// Parameters for writing a character to a device slot.
#[derive(Debug, Clone)]
pub struct WriteCharacterParams {
    pub slot_index: usize,
    pub character_id: String,
    pub character_name: String,
    pub description: Option<String>,
    pub preview_image_blob: Option<Vec<u8>>,
    pub preview_image_url: Option<String>,
    pub registry_url: Option<String>,
    pub registry_name: Option<String>,
    pub track_paths: Vec<PathBuf>,
    pub nfc_payload: Option<String>,
    pub content_hash: Option<String>,
}

/// Two-phase commit writer for device characters.
///
/// The flow is:
/// 1. **Pre-write:** Insert character into DB with status "writing", create pending operation
/// 2. **Write:** For each track: encode to .MKI.partial → rename to .MKI → verify size
/// 3. **Post-write:** Remove pending operation, update status to "ready"
/// 4. **Rollback (on error):** Remove the tracks written so far, remove DB entries
///
/// The DB handle is locked only briefly for each DB operation (not across await points).
pub async fn write_character(
    app: &AppHandle,
    db_handle: &DbHandle,
    mountpoint: &Path,
    params: WriteCharacterParams,
) -> Result<String, FabaError> {
    let slot = params.slot_index;
    let total_tracks = params.track_paths.len();
    let nfc_payload = params
        .nfc_payload
        .clone()
        .unwrap_or_else(|| format!("K5{:03}", slot));

    let kind = DeviceKind::of(mountpoint);
    let slot_dir = kind.slot_dir(mountpoint, slot);
    fs::create_dir_all(&slot_dir)
        .map_err(|e| FabaError::card_io("Failed to create slot directory", &e))?;

    // --- Phase 1: Pre-write (DB insert with status "writing") ---
    let op_id = {
        let guard = db_handle.lock().map_err(|_| FabaError::Communication)?;
        let conn = guard.as_ref().ok_or(FabaError::NotDetected)?;

        // This write replaces whatever was in the slot, including an interrupted write
        let _ = device_db::delete_pending_ops_for_slot(conn, slot);
        let _ = device_db::delete_character(conn, slot);

        let char_params = InsertCharacterParams {
            slot_index: slot,
            status: CharacterStatus::Writing,
            character_id: params.character_id.clone(),
            character_name: params.character_name.clone(),
            description: params.description.clone(),
            preview_image_blob: params.preview_image_blob.clone(),
            preview_image_url: params.preview_image_url.clone(),
            registry_url: params.registry_url.clone(),
            registry_name: params.registry_name.clone(),
            track_count: total_tracks,
            tracks_json: Some(tracks_to_json(&params.track_paths)),
            nfc_payload: Some(nfc_payload.clone()),
            device_address: Some(slot),
            content_hash: params.content_hash.clone(),
        };

        device_db::insert_character(conn, &char_params)?;

        let op_params = InsertPendingOpParams {
            slot_index: slot,
            operation: PendingOperation::Write,
            character_id: Some(params.character_id.clone()),
            registry_url: params.registry_url.clone(),
            tracks_json: Some(tracks_to_json(&params.track_paths)),
            total_tracks,
        };

        device_db::insert_pending_op(conn, &op_params).map_err(|e| {
            FabaError::Database(format!("Failed to insert pending op: {}", e))
        })?
    };
    // Guard is dropped here — safe to .await

    // --- Phase 2: Write tracks with .partial strategy ---

    // First, clear old files from the slot (but keep the directory)
    if let Err(e) = clear_track_files(&slot_dir, kind) {
        rollback_db(db_handle, slot, op_id);
        return Err(FabaError::Custom(format!("Failed to clear slot: {}", e)));
    }

    for (i, track_path) in params.track_paths.iter().enumerate() {
        let track_num = i + 1;
        let final_name = kind.track_file_name(track_num);
        let partial_name = format!("{final_name}.partial");
        let final_path = slot_dir.join(&final_name);
        let partial_path = slot_dir.join(&partial_name);

        let track_display_name = track_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("track")
            .to_string();

        // Emit progress: encoding
        let _ = app.emit(
            "write-progress",
            WriteProgressDto {
                current: i,
                total: total_tracks,
                track_name: track_display_name.clone(),
                status: "encoding".into(),
            },
        );

        // --- Download and Encode ---
        // Check if track_path is a remote URL or local file
        let track_str = track_path.to_string_lossy();
        let is_remote = track_str.starts_with("http://") || track_str.starts_with("https://");

        let effective_src_path = if is_remote {
            let _ = app.emit(
                "write-progress",
                WriteProgressDto {
                    current: i,
                    total: total_tracks,
                    track_name: track_display_name.clone(),
                    status: "downloading".into(),
                },
            );
            crate::core::network::download_to_temp_file(&track_str).await.map_err(|e| {
                eprintln!("Download error for track {track_num}: {e}");
                abort_write(db_handle, &slot_dir, kind, slot, op_id);
                e
            })?
        } else {
            track_path.clone()
        };

        // Encode to .partial file (async — no DB lock held).
        // Classic: scramble to .MKI. FABA+: plain MP3 with ID3 tags removed.
        let encode_result = match kind {
            DeviceKind::Classic => mki::encode_using_tempfile(
                &effective_src_path,
                &partial_path,
                5000 + slot,
                track_num,
            )
            .await,
            DeviceKind::Plus => layout::copy_plus_track(&effective_src_path, &partial_path).await,
        };

        // Cleanup temporary download if needed
        if is_remote {
            let _ = fs::remove_file(&effective_src_path);
        }

        if let Err(err) = encode_result {
            eprintln!("Write error for track {track_num}: {err}");
            let _ = app.emit(
                "write-progress",
                WriteProgressDto {
                    current: i,
                    total: total_tracks,
                    track_name: track_display_name,
                    status: "error".into(),
                },
            );
            abort_write(db_handle, &slot_dir, kind, slot, op_id);
            let action = format!("Failed to write track {track_num}");
            return Err(match err.downcast_ref::<std::io::Error>() {
                Some(e) => FabaError::card_io(&action, e),
                None => FabaError::Custom(format!("{action}: {err}")),
            });
        }

        // Capture file size before rename for post-rename verification
        let expected_size = partial_path
            .metadata()
            .map(|m| m.len())
            .unwrap_or(0);

        // Rename .partial → final
        if let Err(err) = fs::rename(&partial_path, &final_path) {
            eprintln!("Rename error for track {track_num}: {err}");
            abort_write(db_handle, &slot_dir, kind, slot, op_id);
            return Err(FabaError::Custom(format!(
                "Failed to rename track {}: {}",
                track_num, err
            )));
        }

        // Post-rename verification: check file size matches
        if expected_size > 0 && !integrity::verify_file_size(&final_path, expected_size) {
            eprintln!("Post-rename size mismatch for track {track_num}");
            abort_write(db_handle, &slot_dir, kind, slot, op_id);
            return Err(FabaError::Custom(format!(
                "Post-rename integrity check failed for track {}",
                track_num
            )));
        }

        // Update pending operation progress (brief lock)
        {
            let guard = db_handle.lock().ok();
            if let Some(Some(ref conn)) = guard.as_deref() {
                let _ = device_db::update_pending_op_progress(conn, op_id, track_num);
            }
        }

        // Emit progress: track done
        let _ = app.emit(
            "write-progress",
            WriteProgressDto {
                current: i + 1,
                total: total_tracks,
                track_name: track_display_name,
                status: "writing".into(),
            },
        );
    }

    // FABA+: the info file tells the player how many tracks the figure has.
    // Written last, so an interrupted write never looks like a finished figure.
    if kind == DeviceKind::Plus {
        if let Err(e) = layout::write_plus_info(&slot_dir, slot, total_tracks) {
            abort_write(db_handle, &slot_dir, kind, slot, op_id);
            return Err(FabaError::Custom(format!("Failed to write info file: {}", e)));
        }
    }

    // --- Phase 3: Post-write (finalize) ---
    {
        let guard = db_handle.lock().map_err(|_| FabaError::Communication)?;
        if let Some(ref conn) = *guard {
            let _ = device_db::delete_pending_op(conn, op_id);
            device_db::update_character_status(conn, slot, &CharacterStatus::Ready).map_err(|e| {
                FabaError::Database(format!("Failed to finalize character status: {}", e))
            })?;
        }
    }

    // Emit done
    let _ = app.emit(
        "write-progress",
        WriteProgressDto {
            current: total_tracks,
            total: total_tracks,
            track_name: String::new(),
            status: "done".into(),
        },
    );

    Ok(nfc_payload)
}

/// Delete a character from a device slot.
/// Uses two-phase commit: mark as deleting → remove files → remove from DB.
///
/// Works without a database too: the files on the card are what counts, and a
/// figure must stay removable when its entry or the whole database is missing.
pub fn delete_character_from_slot(
    conn: Option<&Connection>,
    mountpoint: &Path,
    slot_index: usize,
) -> Result<(), FabaError> {
    // Mark as deleting in DB
    if let Some(conn) = conn {
        let _ = device_db::update_character_status(conn, slot_index, &CharacterStatus::Deleting);
    }

    // Remove files
    let kind = DeviceKind::of(mountpoint);
    let slot_dir = kind.slot_dir(mountpoint, slot_index);
    if slot_dir.is_dir() {
        clear_track_files(&slot_dir, kind)
            .map_err(|e| FabaError::card_io("Failed to remove the files", &e))?;

        // Classic boxes keep their slot folders. On FABA+ an empty one is just a leftover.
        if kind == DeviceKind::Plus {
            let _ = fs::remove_dir(&slot_dir);
        }
    }

    // Remove from DB
    if let Some(conn) = conn {
        device_db::delete_character(conn, slot_index)?;
    }

    Ok(())
}

// --- Helpers ---

/// Undo a failed write: remove the tracks written so far, then the DB entries.
///
/// Without this the slot would keep half a figure that belongs to nobody.
fn abort_write(db_handle: &DbHandle, slot_dir: &Path, kind: DeviceKind, slot: usize, op_id: i64) {
    let _ = clear_track_files(slot_dir, kind);
    if kind == DeviceKind::Plus {
        let _ = fs::remove_dir(slot_dir);
    }
    rollback_db(db_handle, slot, op_id);
}

/// Rollback DB state on error — delete pending op and character entry.
fn rollback_db(db_handle: &DbHandle, slot: usize, op_id: i64) {
    if let Ok(guard) = db_handle.lock() {
        if let Some(ref conn) = *guard {
            let _ = device_db::delete_pending_op(conn, op_id);
            let _ = device_db::delete_character(conn, slot);
        }
    }
}

fn clear_track_files(dir: &Path, kind: DeviceKind) -> std::io::Result<()> {
    if !dir.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if kind.is_managed_file(&name) {
            match fs::remove_file(entry.path()) {
                // macOS removes "._name" companions together with "name"
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                result => result?,
            }
        }
    }
    Ok(())
}

fn tracks_to_json(paths: &[PathBuf]) -> String {
    let track_names: Vec<String> = paths
        .iter()
        .map(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_string()
        })
        .collect();
    serde_json::to_string(&track_names).unwrap_or_else(|_| "[]".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::{tempdir, TempDir};

    fn plus_card() -> (TempDir, PathBuf) {
        let card = tempdir().unwrap();
        fs::create_dir(card.path().join("UI")).unwrap();
        let slot = card.path().join("PLAYER/K5001");
        fs::create_dir_all(&slot).unwrap();
        for name in ["00.faba", "01.faba", "info", "02.faba.partial"] {
            fs::write(slot.join(name), "x").unwrap();
        }
        let official = card.path().join("PLAYER/K0126");
        fs::create_dir(&official).unwrap();
        fs::write(official.join("00.faba"), "x").unwrap();
        (card, slot)
    }

    fn insert(conn: &Connection, slot_index: usize) {
        device_db::insert_character(
            conn,
            &InsertCharacterParams {
                slot_index,
                status: CharacterStatus::Ready,
                character_id: "c1".into(),
                character_name: "Test".into(),
                description: None,
                preview_image_blob: None,
                preview_image_url: None,
                registry_url: None,
                registry_name: None,
                track_count: 2,
                tracks_json: None,
                nfc_payload: None,
                device_address: Some(slot_index),
                content_hash: None,
            },
        )
        .unwrap();
    }

    #[test]
    fn deletes_figure_and_entry() {
        let (card, slot) = plus_card();
        let conn = device_db::open_device_db(card.path()).unwrap();
        insert(&conn, 1);

        delete_character_from_slot(Some(&conn), card.path(), 1).unwrap();

        assert!(!slot.exists());
        assert!(device_db::get_character_by_slot(&conn, 1).unwrap().is_none());
        assert!(card.path().join("PLAYER/K0126/00.faba").exists(), "official figures stay");
    }

    #[test]
    fn deletes_figure_without_entry() {
        let (card, slot) = plus_card();
        let conn = device_db::open_device_db(card.path()).unwrap();
        delete_character_from_slot(Some(&conn), card.path(), 1).unwrap();
        assert!(!slot.exists());
    }

    #[test]
    fn deletes_figure_without_database() {
        let (card, slot) = plus_card();
        delete_character_from_slot(None, card.path(), 1).unwrap();
        assert!(!slot.exists());
    }

    #[test]
    fn keeps_unknown_files() {
        let (card, slot) = plus_card();
        fs::write(slot.join("notes.txt"), "mine").unwrap();
        delete_character_from_slot(None, card.path(), 1).unwrap();
        assert!(slot.join("notes.txt").exists());
        assert!(!slot.join("00.faba").exists());
    }

    #[test]
    fn explains_a_write_protected_card() {
        let e = std::io::Error::from(std::io::ErrorKind::ReadOnlyFilesystem);
        assert!(matches!(FabaError::card_io("x", &e), FabaError::WriteProtected));
        let e = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert!(matches!(FabaError::card_io("x", &e), FabaError::AccessDenied));
    }
}
