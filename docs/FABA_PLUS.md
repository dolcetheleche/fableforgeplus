# FABA+ support

FableForge Plus adds support for the **FABA+** (the Wi-Fi model) on top of the
original FableForge, which only handles the classic box. Everything else works
as before: registries, OpenFable's "Open in FableForge" link, the local
library and S3 sync.

## How the FABA+ is different

The FABA+ USB port only charges the box. Its content lives on a **microSD
card**: you open the box, take the card out and plug it into your Mac. Its
layout is different from the classic box:

| | Classic box | FABA+ |
|---|---|---|
| Detected by | `MKI01/` folder | `PLAYER/` **and** `UI/` folders |
| Figure folder | `MKI01/K5001/` | `PLAYER/K5001/` |
| Track files | `CP01.MKI`, `CP02.MKI`… (scrambled) | `00.faba`, `01.faba`… (plain MP3) |
| Track tags | ID3 title `K5001CP01` | all ID3 tags removed |
| Extra file | – | `info`: `{"totalTracks":2,"characterDir":"02190530500100"}` |
| NFC tag text | `02190530500100` | `02190530500100` (same) |

The type is detected automatically, and the sidebar shows **"FABA+ card
connected"** when a FABA+ card is mounted.

The layout was confirmed on a real FABA+ by inspecting an original card and
then playing a figure built this way. That figure came from
[`createFigureFabaPlus.sh`](https://github.com/wansors/myfaba-hacks/blob/main/createFigureFabaPlus.sh),
plus renaming the tracks to the `00.faba` style used on the card, and an
NTAG213 tag with the text record `02190530XXXX00`.

## Workflow

1. **Back up the card first**, for example
   `cp -R "/Volumes/NO NAME" ~/faba-backup-$(date +%F)` in Terminal.
2. Plug the card into the Mac. FableForge detects it within a couple of seconds.
3. Create or import a character, then write it to a free slot. Slot *N* becomes
   folder `PLAYER/K5NNN` and figure ID `5NNN`.
4. FableForge shows the NFC text to write, `02190530` + `5NNN` + `00`. Write it
   as a single **Text** record on an NTAG213 tag, with NFC Tools on Android or
   with OpenFable's QR code / WebNFC page.
5. Eject the card, put it back in the FABA+ and place the tag on the box.

## Notes and limits

- **Your own OpenFable:** the QR codes open `openfable.d71.dev` unless you enter
  another address under **Settings > OpenFable**. It must be an `https` address,
  because phones only write tags from secure pages.
- **Sync to card:** switch it on in the editor of a collection, and its figures are
  written whenever you insert the card, or a few seconds after an edit if it is already
  in. You can build the collection without the card.
  - Only new and changed figures are written. An interrupted write is repaired next time.
  - Every figure keeps its slot, also on a second card, so NFC tags stay valid.
  - Nothing is deleted: figures you remove from the collection stay on the card until you
    remove them in the **Device** tab. A synced figure removed only there comes back.
  - A slot that holds anything else is never overwritten; you get a message instead.
- **Official figures:** the **Device** tab also lists other figures on the card,
  such as official ones. Their names come from your registries, matched by
  figure ID. They are only shown, never changed or removed.
- **Use MP3 files.** On the FABA+, tracks are copied as they are, with their
  ID3 tags removed. There is no re-encoding. The original card inspected
  used 96 kbps / 44.1 kHz MP3. Other bitrates have not been tested systematically.
- **Don't reuse IDs of official figures.** The 5001–5500 range used by
  FableForge is not used by any figure in the merged registry in openfableplus
  (its IDs run from 0010 up into the 1000s, plus 9999). A figure
  written by FableForge in this range has been played on a real FABA+.
- **FABA+ and tags:** the myfaba-hacks FAQ reports that the FABA+ can link a
  tag's serial number to the first figure ID it saw. Rewriting an official tag
  worked in testing, but use blank NTAG213 tags where you can.
- FableForge keeps its bookkeeping in `.fableforge.db` (plus `-wal`/`-shm`
  files) at the card root, the same as on the classic box. A FABA+
  played a figure with these files on the card.
- The `UI/` folder (system sounds) and existing official `K0xxx` folders are
  never touched.

## Backup to your own server

Under **Settings > Backup**, FableForge saves all collections with their audio and
covers to an S3 server at home. It runs at the start, a few seconds after an edit, and
every 10 minutes. The sidebar shows the time of the last backup, or that it failed.

- Only new or changed files are uploaded, each with a checksum.
- Every change to the library becomes a **version**. Nothing on the server is deleted or
  overwritten, so the bucket only grows.
- **Restore…** puts the collections of a version back. Collections that are not in it
  stay, existing files are not replaced, and the current state is backed up first.
- The keys are stored in the system keychain. With this ad-hoc signed app, macOS may ask
  for access again after an update.
- The first time, macOS asks whether FableForge may find devices on your local network.
  Allow it (or see **System Settings > Privacy & Security > Local Network**).
- It is meant for one computer. Two computers can restore each other's versions, but
  nothing is merged automatically.

### Server: VersityGW in Proxmox

In the Proxmox node's **Shell**:

```bash
var_versitygw_webgui=y bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/versitygw.sh)"
```

In the new container's **Console**, create the bucket and show the keys:

```bash
mkdir /opt/versitygw-data/fableforge
grep '^ROOT_' /etc/versitygw.d/gateway.conf
```

In FableForge, enter `http://<container address>:7070`, bucket `fableforge`, region
`us-east-1` and the two keys. Give the container a fixed address, and restart
`versitygw@gateway` if the address changes. Keep it on your home network, and include
the container in your Proxmox backups.

Other S3 servers work too; the tests were also run against Garage (region `garage`).

### Testing against a server

With an **empty** bucket, in a **terminal** in `src-tauri`:

```bash
S3_TEST_ENDPOINT=http://127.0.0.1:7070 S3_TEST_REGION=us-east-1 S3_TEST_BUCKET=fableforge \
S3_TEST_ACCESS_KEY=… S3_TEST_SECRET_KEY=… \
cargo test --lib s3::backup -- --include-ignored --test-threads 1
```

## Releases (universal macOS DMG)

`.github/workflows/plus-release.yml` (on `main`) checks
[fableworld/fableforge](https://github.com/fableworld/fableforge) every day.
When upstream publishes a new tag `X.Y.Z`, the workflow:

1. merges that tag into `faba-plus` and runs the Rust tests,
2. builds a universal DMG (Apple Silicon + Intel, ad-hoc signed),
3. publishes it as release **`X.Y.Z-plus`** with a SHA-256 checksum.

If the merge conflicts, it opens an issue and builds nothing. To build by
hand, go to **Actions → FableForge Plus: universal macOS DMG → Run workflow**,
optionally with a tag and *force*.

The DMG isn't notarized. After installing it, run
`xattr -dr com.apple.quarantine /Applications/FableForge.app` once.
FableForge Plus keeps the upstream app ID (`dev.d71.fableforge`), so it
replaces the official FableForge app and keeps its library, settings and
the OpenFable "Open in FableForge" link.
