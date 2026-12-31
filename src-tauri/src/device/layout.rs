//! On-card layout for the two supported FABA generations.
//!
//! **Classic** (original red box, USB mass storage):
//! ```text
//! MKI01/K5001/CP01.MKI   (scrambled MP3, ID3 title "K5001CP01")
//! ```
//!
//! **Plus** (FABA+, microSD card read on a computer):
//! ```text
//! PLAYER/K5001/00.faba   (plain MP3, ID3 tags removed)
//! PLAYER/K5001/01.faba
//! PLAYER/K5001/info      {"totalTracks":2,"characterDir":"02190530500100"}
//! UI/...                 (system sounds, never touched)
//! ```
//!
//! The FABA+ layout was verified on a real device: a folder built this way and
//! an NTAG213 tag holding the text record `02190530XXXX00` play as a figure.
//! See wansors/myfaba-hacks `createFigureFabaPlus.sh` for the reference script.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Which FABA generation a mounted volume belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceKind {
    Classic,
    Plus,
}

impl DeviceKind {
    /// Detect the layout of a mounted volume, if it looks like a FABA.
    ///
    /// Classic boxes expose an `MKI01` folder. FABA+ cards have both a
    /// `PLAYER` and a `UI` folder at the root (requiring both avoids
    /// matching unrelated drives that happen to have a `PLAYER` folder).
    pub fn detect(mountpoint: &Path) -> Option<Self> {
        if mountpoint.join("MKI01").is_dir() {
            Some(DeviceKind::Classic)
        } else if mountpoint.join("PLAYER").is_dir() && mountpoint.join("UI").is_dir() {
            Some(DeviceKind::Plus)
        } else {
            None
        }
    }

    /// Like [`detect`], but falls back to Classic (the original behaviour).
    pub fn of(mountpoint: &Path) -> Self {
        Self::detect(mountpoint).unwrap_or(DeviceKind::Classic)
    }

    /// Folder holding the tracks of a slot. Slot 1 is figure ID 5001.
    pub fn slot_dir(&self, mountpoint: &Path, slot_index: usize) -> PathBuf {
        match self {
            DeviceKind::Classic => mountpoint.join(format!("MKI01/K5{slot_index:03}")),
            DeviceKind::Plus => mountpoint.join(format!("PLAYER/K5{slot_index:03}")),
        }
    }

    /// Folder holding all figures.
    fn figures_dir(&self, mountpoint: &Path) -> PathBuf {
        mountpoint.join(match self {
            DeviceKind::Classic => "MKI01",
            DeviceKind::Plus => "PLAYER",
        })
    }

    /// Figures outside FableForge's own slots, such as the official ones, by ID.
    ///
    /// Leaves out empty folders and anything that isn't a figure (`KTEST`,
    /// playlists like `P0002`).
    pub fn other_figures(&self, mountpoint: &Path) -> std::io::Result<Vec<Figure>> {
        let mut figures = Vec::new();
        for entry in fs::read_dir(self.figures_dir(mountpoint))? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(id) = name.to_str().and_then(parse_figure_folder) else { continue };
            if is_own_slot(id) {
                continue;
            }
            let track_count = fs::read_dir(entry.path())
                .into_iter()
                .flatten()
                .flatten()
                .filter(|f| self.parse_track_num(&f.file_name().to_string_lossy()).is_some())
                .count();
            if track_count > 0 {
                figures.push(Figure {
                    figure_id: id.to_string(),
                    nfc_payload: figure_payload(id),
                    track_count,
                });
            }
        }
        figures.sort_by(|a, b| a.figure_id.cmp(&b.figure_id));
        Ok(figures)
    }

    /// File name of a track. `track_num` is 1-based, as in the writer.
    pub fn track_file_name(&self, track_num: usize) -> String {
        match self {
            DeviceKind::Classic => format!("CP{track_num:02}.MKI"),
            DeviceKind::Plus => format!("{:02}.faba", track_num - 1),
        }
    }

    /// 1-based track number of a finished track file, or `None` for other files
    /// (partials, `info`, macOS `._` files, ...).
    pub fn parse_track_num(&self, file_name: &str) -> Option<usize> {
        match self {
            DeviceKind::Classic => {
                let digits = file_name.strip_prefix("CP")?.strip_suffix(".MKI")?;
                parse_two_digits(digits)
            }
            DeviceKind::Plus => {
                let digits = file_name.strip_suffix(".faba")?;
                parse_two_digits(digits).map(|n| n + 1)
            }
        }
    }

    /// Files the writer owns in a slot folder and may remove when clearing it.
    pub fn is_managed_file(&self, file_name: &str) -> bool {
        if file_name.ends_with(".partial") {
            return true;
        }
        match self {
            DeviceKind::Classic => file_name.ends_with(".MKI"),
            DeviceKind::Plus => {
                file_name == "info" || self.parse_track_num(file_name).is_some()
            }
        }
    }
}

/// A figure on the device that FableForge did not write.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Figure {
    pub figure_id: String,
    pub nfc_payload: String,
    pub track_count: usize,
}

/// `K0126` → `0126`
fn parse_figure_folder(name: &str) -> Option<&str> {
    let id = name.strip_prefix('K')?;
    (id.len() == 4 && id.bytes().all(|b| b.is_ascii_digit())).then_some(id)
}

/// IDs 5001 to 5500 are FableForge's slots.
fn is_own_slot(figure_id: &str) -> bool {
    ("5001"..="5500").contains(&figure_id)
}

fn parse_two_digits(s: &str) -> Option<usize> {
    if s.len() == 2 && s.bytes().all(|b| b.is_ascii_digit()) {
        s.parse().ok()
    } else {
        None
    }
}

/// Figure ID used for a slot (slot 1 → 5001).
pub fn figure_id(slot_index: usize) -> String {
    format!("5{slot_index:03}")
}

/// NFC text record to write on the tag for a slot, e.g. `02190530500100`.
pub fn nfc_payload(slot_index: usize) -> String {
    figure_payload(&figure_id(slot_index))
}

fn figure_payload(figure_id: &str) -> String {
    format!("02190530{figure_id}00")
}

/// JSON written to `PLAYER/K5xxx/info` on a FABA+ card.
pub fn plus_info_json(slot_index: usize, total_tracks: usize) -> String {
    format!(
        "{{\"totalTracks\":{},\"characterDir\":\"{}\"}}",
        total_tracks,
        nfc_payload(slot_index)
    )
}

/// Write the FABA+ `info` file atomically (write `.partial`, then rename).
pub fn write_plus_info(slot_dir: &Path, slot_index: usize, total_tracks: usize) -> std::io::Result<()> {
    let partial = slot_dir.join("info.partial");
    fs::write(&partial, plus_info_json(slot_index, total_tracks))?;
    fs::rename(&partial, slot_dir.join("info"))
}

/// Copy an MP3 to a FABA+ track file, removing its ID3v1/ID3v2 tags.
///
/// The FABA+ plays plain MP3s; stray tags (cover art, titles) are the
/// usual cause of a figure that blinks instead of playing.
pub async fn copy_plus_track(src: &Path, dest: &Path) -> anyhow::Result<()> {
    tokio::fs::copy(src, dest).await?;
    id3::v1v2::remove_from_path(dest)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn detects_layouts() {
        let classic = tempdir().unwrap();
        fs::create_dir(classic.path().join("MKI01")).unwrap();
        assert_eq!(DeviceKind::detect(classic.path()), Some(DeviceKind::Classic));

        let plus = tempdir().unwrap();
        fs::create_dir(plus.path().join("PLAYER")).unwrap();
        assert_eq!(DeviceKind::detect(plus.path()), None, "PLAYER alone is not enough");
        fs::create_dir(plus.path().join("UI")).unwrap();
        assert_eq!(DeviceKind::detect(plus.path()), Some(DeviceKind::Plus));

        let other = tempdir().unwrap();
        assert_eq!(DeviceKind::detect(other.path()), None);
    }

    #[test]
    fn slot_dirs() {
        let mp = Path::new("/mnt/faba");
        assert_eq!(DeviceKind::Classic.slot_dir(mp, 1), PathBuf::from("/mnt/faba/MKI01/K5001"));
        assert_eq!(DeviceKind::Plus.slot_dir(mp, 1), PathBuf::from("/mnt/faba/PLAYER/K5001"));
        assert_eq!(DeviceKind::Plus.slot_dir(mp, 500), PathBuf::from("/mnt/faba/PLAYER/K5500"));
    }

    #[test]
    fn lists_official_figures() {
        let card = tempdir().unwrap();
        let add = |path: &str| {
            let file = card.path().join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "x").unwrap();
        };
        for file in [
            "PLAYER/K0190/00.faba", "PLAYER/K0190/01.faba", "PLAYER/K0190/info", "PLAYER/K0190/._00.faba",
            "PLAYER/K0126/00.faba",
            "PLAYER/K5001/00.faba", "PLAYER/K5500/00.faba", // own slots
            "PLAYER/K0300/info",                            // no tracks
            "PLAYER/KTEST/00.faba", "PLAYER/P0002/00.faba", "PLAYER/.DS_Store",
        ] {
            add(file);
        }

        let figures = DeviceKind::Plus.other_figures(card.path()).unwrap();
        let found: Vec<_> = figures.iter().map(|f| (f.figure_id.as_str(), f.track_count)).collect();
        assert_eq!(found, [("0126", 1), ("0190", 2)]);
        assert_eq!(figures[0].nfc_payload, "02190530012600");

        add("MKI01/K0007/CP01.MKI");
        let classic = DeviceKind::Classic.other_figures(card.path()).unwrap();
        assert_eq!(classic.len(), 1);
        assert_eq!(classic[0].figure_id, "0007");
    }

    #[test]
    fn track_names_round_trip() {
        assert_eq!(DeviceKind::Classic.track_file_name(1), "CP01.MKI");
        assert_eq!(DeviceKind::Plus.track_file_name(1), "00.faba");
        assert_eq!(DeviceKind::Plus.track_file_name(12), "11.faba");
        for n in 1..=99 {
            for kind in [DeviceKind::Classic, DeviceKind::Plus] {
                assert_eq!(kind.parse_track_num(&kind.track_file_name(n)), Some(n));
            }
        }
    }

    #[test]
    fn ignores_foreign_files() {
        let k = DeviceKind::Plus;
        assert_eq!(k.parse_track_num("._00.faba"), None);
        assert_eq!(k.parse_track_num("info"), None);
        assert_eq!(k.parse_track_num("00.faba.partial"), None);
        assert!(k.is_managed_file("info"));
        assert!(k.is_managed_file("03.faba"));
        assert!(k.is_managed_file("03.faba.partial"));
        assert!(!k.is_managed_file(".DS_Store"));
        assert!(!k.is_managed_file("._03.faba"));
    }

    #[test]
    fn payload_matches_tested_format() {
        // Same shape as the official figures read from real tags,
        // e.g. 02190530012600 for K0126.
        assert_eq!(nfc_payload(1), "02190530500100");
        assert_eq!(nfc_payload(42), "02190530504200");
        assert_eq!(
            plus_info_json(1, 2),
            r#"{"totalTracks":2,"characterDir":"02190530500100"}"#
        );
    }

    #[test]
    fn writes_info_file() {
        let dir = tempdir().unwrap();
        write_plus_info(dir.path(), 7, 3).unwrap();
        let s = fs::read_to_string(dir.path().join("info")).unwrap();
        assert_eq!(s, r#"{"totalTracks":3,"characterDir":"02190530500700"}"#);
        assert!(!dir.path().join("info.partial").exists());
    }

    #[tokio::test]
    async fn plus_track_has_no_id3_tags() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("in.mp3");
        let dest = dir.path().join("00.faba");
        fs::write(&src, include_bytes!("../../res/audio/not-found.mp3")).unwrap();
        let mut tag = id3::Tag::new();
        id3::TagLike::set_title(&mut tag, "Some song");
        tag.write_to_path(&src, id3::Version::Id3v24).unwrap();

        copy_plus_track(&src, &dest).await.unwrap();

        let bytes = fs::read(&dest).unwrap();
        assert_ne!(&bytes[..3], b"ID3", "ID3v2 header must be removed");
        assert!(id3::Tag::read_from_path(&dest).is_err());
        assert!(id3::Tag::read_from_path(&src).is_ok(), "source file is left alone");
    }
}
