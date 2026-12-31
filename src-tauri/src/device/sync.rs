//! Compares collections with the card and decides what has to be written.
//!
//! Nothing is ever deleted, and slots holding anything else are left alone.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, Result as SqliteResult};
use serde::{Deserialize, Serialize};

use crate::db::device_db::{self, CharacterStatus, DeviceCharacter};
use crate::device::integrity;

const SLOTS: std::ops::RangeInclusive<usize> = 1..=500;

/// A character that should be on the card.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCharacter {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub registry_url: Option<String>,
    pub tracks: Vec<PathBuf>,
    /// Slot it had before. Its NFC tag only works with this one.
    pub known_slot: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncAction {
    /// Not on the card yet, or its first write was interrupted.
    New,
    /// On the card, but with other content or incomplete.
    Changed,
    Unchanged,
    /// Audio files are missing on this computer.
    MissingFiles,
    /// The slot its tag points to holds something else.
    SlotTaken,
    /// All slots are in use.
    CardFull,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStep {
    pub character_id: String,
    pub action: SyncAction,
    pub slot: Option<usize>,
    pub content_hash: Option<String>,
}

/// Decide what to do with each character. Characters without tracks are skipped.
pub fn plan(
    conn: &Connection,
    mountpoint: &Path,
    characters: &[SyncCharacter],
) -> SqliteResult<Vec<SyncStep>> {
    let on_card = device_db::get_all_characters(conn)?;
    let mut taken: HashSet<usize> = on_card.iter().map(|c| c.slot_index).collect();
    // Keep the slots of figures that are not on this card yet free for them
    let reserved: HashSet<usize> = characters.iter().filter_map(|c| c.known_slot).collect();

    let mut steps = Vec::new();
    for character in characters.iter().filter(|c| !c.tracks.is_empty()) {
        let (action, slot) = if character.tracks.iter().any(|t| is_missing(t)) {
            (SyncAction::MissingFiles, None)
        } else if let Some(existing) = on_card.iter().find(|c| is_same(c, character)) {
            // An interrupted write never finished, so to the user the figure is still new
            let is_ready = existing.status == CharacterStatus::Ready.as_str();
            let action = if is_ready { SyncAction::Changed } else { SyncAction::New };
            (action, Some(existing.slot_index))
        } else {
            let is_free = |slot: &usize| {
                !taken.contains(slot) && !integrity::has_files(mountpoint, *slot)
            };
            match character.known_slot {
                Some(slot) if is_free(&slot) => (SyncAction::New, Some(slot)),
                Some(slot) => (SyncAction::SlotTaken, Some(slot)),
                None => match SLOTS.filter(|s| !reserved.contains(s)).find(is_free) {
                    Some(slot) => (SyncAction::New, Some(slot)),
                    None => (SyncAction::CardFull, None),
                },
            }
        };

        let mut step = SyncStep { character_id: character.id.clone(), action, slot, content_hash: None };
        if let (SyncAction::New | SyncAction::Changed, Some(slot)) = (action, slot) {
            taken.insert(slot);
            let hash = integrity::compute_content_hash(
                &character.tracks,
                &character.name,
                character.description.as_deref(),
            );
            if on_card.iter().any(|c| c.slot_index == slot && is_complete(c, &hash, mountpoint)) {
                step.action = SyncAction::Unchanged;
            }
            step.content_hash = Some(hash);
        }
        steps.push(step);
    }
    Ok(steps)
}

fn is_missing(track: &Path) -> bool {
    let is_remote = track.to_str().is_some_and(|t| t.starts_with("http://") || t.starts_with("https://"));
    !is_remote && !track.is_file()
}

fn is_same(on_card: &DeviceCharacter, character: &SyncCharacter) -> bool {
    on_card.character_id == character.id && on_card.registry_url == character.registry_url
}

fn is_complete(on_card: &DeviceCharacter, hash: &str, mountpoint: &Path) -> bool {
    on_card.content_hash.as_deref() == Some(hash)
        && on_card.status == CharacterStatus::Ready.as_str()
        && integrity::count_mki_files(mountpoint, on_card.slot_index) == on_card.track_count
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::device_db::{open_device_db, InsertCharacterParams};
    use std::fs;
    use tempfile::{tempdir, TempDir};

    struct Setup {
        card: TempDir,
        computer: TempDir,
        conn: Connection,
    }

    impl Setup {
        fn new() -> Self {
            let card = tempdir().unwrap();
            fs::create_dir_all(card.path().join("PLAYER")).unwrap();
            fs::create_dir_all(card.path().join("UI")).unwrap();
            let conn = open_device_db(card.path()).unwrap();
            Setup { card, computer: tempdir().unwrap(), conn }
        }

        fn character(&self, id: &str, known_slot: Option<usize>) -> SyncCharacter {
            let track = self.computer.path().join(format!("{id}.mp3"));
            fs::write(&track, id).unwrap();
            SyncCharacter {
                id: id.into(),
                name: id.into(),
                description: None,
                registry_url: None,
                tracks: vec![track],
                known_slot,
            }
        }

        fn add_files(&self, slot: usize) {
            let dir = self.card.path().join(format!("PLAYER/K{}", 5000 + slot));
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("00.faba"), "x").unwrap();
        }

        /// Put a character on the card the way the writer does.
        fn write(&self, id: &str, slot: usize, status: CharacterStatus, hash: Option<String>) {
            self.add_files(slot);
            device_db::insert_character(
                &self.conn,
                &InsertCharacterParams {
                    slot_index: slot,
                    status,
                    character_id: id.into(),
                    character_name: id.into(),
                    description: None,
                    preview_image_blob: None,
                    preview_image_url: None,
                    registry_url: None,
                    registry_name: None,
                    track_count: 1,
                    tracks_json: None,
                    nfc_payload: None,
                    device_address: Some(slot),
                    content_hash: hash,
                },
            )
            .unwrap();
        }

        fn plan(&self, characters: &[SyncCharacter]) -> Vec<(SyncAction, Option<usize>)> {
            let steps = plan(&self.conn, self.card.path(), characters).unwrap();
            steps.into_iter().map(|s| (s.action, s.slot)).collect()
        }
    }

    fn hash(c: &SyncCharacter) -> Option<String> {
        Some(integrity::compute_content_hash(&c.tracks, &c.name, None))
    }

    #[test]
    fn new_characters_get_free_slots() {
        let s = Setup::new();
        s.add_files(1); // unknown files
        s.write("other", 2, CharacterStatus::Ready, None);
        // 3 belongs to a figure that comes later in the list
        let characters = [s.character("a", None), s.character("b", None), s.character("c", Some(3))];
        assert_eq!(
            s.plan(&characters),
            [(SyncAction::New, Some(4)), (SyncAction::New, Some(5)), (SyncAction::New, Some(3))]
        );
    }

    #[test]
    fn only_changes_are_written() {
        let s = Setup::new();
        let same = s.character("same", Some(1));
        s.write("same", 1, CharacterStatus::Ready, hash(&same));
        let edited = s.character("edited", Some(2));
        s.write("edited", 2, CharacterStatus::Ready, hash(&edited));
        fs::write(&edited.tracks[0], "new audio").unwrap();
        let interrupted = s.character("interrupted", Some(3));
        s.write("interrupted", 3, CharacterStatus::Writing, hash(&interrupted));
        let incomplete = s.character("incomplete", None);
        s.write("incomplete", 4, CharacterStatus::Ready, hash(&incomplete));
        fs::remove_file(s.card.path().join("PLAYER/K5004/00.faba")).unwrap();

        assert_eq!(
            s.plan(&[same, edited, interrupted, incomplete]),
            [
                (SyncAction::Unchanged, Some(1)),
                (SyncAction::Changed, Some(2)),
                (SyncAction::New, Some(3)),
                (SyncAction::Changed, Some(4)),
            ]
        );
    }

    #[test]
    fn never_replaces_something_else() {
        let s = Setup::new();
        s.add_files(1);
        s.write("other", 2, CharacterStatus::Ready, None);
        assert_eq!(
            s.plan(&[s.character("a", Some(1)), s.character("b", Some(2))]),
            [(SyncAction::SlotTaken, Some(1)), (SyncAction::SlotTaken, Some(2))]
        );
    }

    #[test]
    fn skips_missing_audio() {
        let s = Setup::new();
        let gone = s.character("gone", Some(1));
        s.write("gone", 1, CharacterStatus::Ready, hash(&gone));
        fs::remove_file(&gone.tracks[0]).unwrap();
        let empty = SyncCharacter { tracks: vec![], ..s.character("empty", None) };
        assert_eq!(s.plan(&[gone, empty]), [(SyncAction::MissingFiles, None)]);
    }
}
