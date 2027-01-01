//! Backup of the whole library (all collections with their audio and covers).
//!
//! Layout in the bucket:
//! - `files/<figure>/<name> [<hash>].mp3`: audio and covers, readable without this app
//! - `versions/<time>.json`: the collections at that time and which files they use
//!
//! Nothing is ever changed or deleted, so every version can always be restored.

use std::collections::{BTreeMap, HashMap};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use aws_sdk_s3::error::{DisplayErrorContext, ProvideErrorMetadata, SdkError};
use aws_sdk_s3::primitives::ByteStream;
use aws_sdk_s3::Client;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::core::error::FabaError;
use crate::s3::config::S3Config;

const FORMAT: u32 = 1;
const HASH_LEN: usize = 16;

/// Where the backup goes. The keys are in the system keychain.
#[derive(Debug, Clone, Deserialize)]
pub struct BackupTarget {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
}

impl BackupTarget {
    pub fn client(&self, access_key: &str, secret_key: &str) -> Result<Client, FabaError> {
        let config = S3Config {
            id: String::new(),
            name: String::new(),
            endpoint: self.endpoint.clone(),
            region: self.region.clone(),
            bucket: self.bucket.clone(),
            prefix: None,
            is_public: false,
            base_url: None,
            collection_id: String::new(),
        };
        crate::s3::client::build_client(&config, access_key, secret_key)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredFile {
    pub key: String,
    pub sha256: String,
    pub size: u64,
}

/// One version of the library.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Version {
    pub format: u32,
    pub created_at: String,
    /// `collections` and `card_slots` as stored by the app.
    pub data: Value,
    /// Files used in `data`, by their path on the computer.
    pub files: BTreeMap<String, StoredFile>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupReport {
    pub uploaded_files: usize,
    /// False if nothing had changed since the last version.
    pub new_version: bool,
    /// Files that are in a collection, but neither on this computer nor in the backup.
    pub missing_files: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    pub key: String,
    pub created_at: String,
}

/// Turn an S3 error into something that says what to do.
fn explain<E, R>(target: &BackupTarget, error: SdkError<E, R>) -> FabaError
where
    E: ProvideErrorMetadata + std::error::Error + 'static,
    R: std::fmt::Debug,
{
    let message = match (&error, error.code()) {
        (SdkError::DispatchFailure(_) | SdkError::TimeoutError(_), _) => {
            let hint = if cfg!(target_os = "macos") {
                " Is the server on, and is FableForge allowed under System Settings > Privacy & Security > Local Network?"
            } else {
                " Is the server on?"
            };
            format!("Can't reach {}.{hint}", target.endpoint)
        }
        (_, Some("InvalidAccessKeyId" | "SignatureDoesNotMatch")) => {
            "The server doesn't accept the access key or secret key.".into()
        }
        (_, Some("NoSuchBucket")) => format!("There is no bucket named \"{}\".", target.bucket),
        // Garage also answers this for a wrong secret key
        (_, Some("AccessDenied")) => {
            "The secret key is wrong, or these keys are not allowed to use the bucket.".into()
        }
        (_, Some("AuthorizationHeaderMalformed" | "InvalidRegion")) => {
            format!("The server expects another region than \"{}\".", target.region)
        }
        _ => format!("Backup server error: {}", DisplayErrorContext(&error)),
    };
    FabaError::Custom(message)
}

async fn list(client: &Client, target: &BackupTarget, prefix: &str) -> Result<Vec<(String, u64)>, FabaError> {
    let mut objects = Vec::new();
    let mut pages =
        client.list_objects_v2().bucket(&target.bucket).prefix(prefix).into_paginator().send();
    while let Some(page) = pages.next().await {
        for object in page.map_err(|e| explain(target, e))?.contents() {
            if let Some(key) = object.key() {
                objects.push((key.to_string(), object.size().unwrap_or(0) as u64));
            }
        }
    }
    Ok(objects)
}

/// Check that the bucket can be read and written.
pub async fn test(client: &Client, target: &BackupTarget) -> Result<(), FabaError> {
    list(client, target, "versions/").await?;
    put(client, target, "connection-test.txt", b"FableForge can write here.\n".to_vec()).await
}

/// Upload with a checksum. Some servers keep a file that was cut off during the
/// upload as if it were complete, unless they can check it.
async fn put(client: &Client, target: &BackupTarget, key: &str, content: Vec<u8>) -> Result<(), FabaError> {
    client
        .put_object()
        .bucket(&target.bucket)
        .key(key)
        .checksum_sha256(base64::engine::general_purpose::STANDARD.encode(Sha256::digest(&content)))
        .body(ByteStream::from(content))
        .send()
        .await
        .map_err(|e| explain(target, e))?;
    Ok(())
}

async fn get(client: &Client, target: &BackupTarget, key: &str) -> Result<Vec<u8>, FabaError> {
    let object = client
        .get_object()
        .bucket(&target.bucket)
        .key(key)
        .send()
        .await
        .map_err(|e| explain(target, e))?;
    let content = object
        .body
        .collect()
        .await
        .map_err(|e| FabaError::Custom(format!("The download of {key} broke off: {e}")))?;
    Ok(content.to_vec())
}

pub async fn versions(client: &Client, target: &BackupTarget) -> Result<Vec<VersionInfo>, FabaError> {
    let mut versions: Vec<VersionInfo> = list(client, target, "versions/")
        .await?
        .into_iter()
        .filter_map(|(key, _)| {
            let created_at = time_from_key(&key)?;
            Some(VersionInfo { key, created_at })
        })
        .collect();
    versions.sort_by(|a, b| b.key.cmp(&a.key));
    Ok(versions)
}

pub async fn load_version(client: &Client, target: &BackupTarget, key: &str) -> Result<Version, FabaError> {
    let version: Version = serde_json::from_slice(&get(client, target, key).await?)
        .map_err(|e| FabaError::Custom(format!("The version {key} can't be read: {e}")))?;
    if version.format > FORMAT {
        return Err(FabaError::Custom("This backup was made by a newer FableForge.".into()));
    }
    Ok(version)
}

/// `versions/2027-01-01T05-54-42.123Z.json` → `2027-01-01T05:54:42.123Z`
fn time_from_key(key: &str) -> Option<String> {
    let name = key.strip_prefix("versions/")?.strip_suffix(".json")?;
    let (date, time) = name.split_once('T')?;
    Some(format!("{date}T{}", time.replace('-', ":")))
}

/// A local file used by a collection.
#[derive(Debug, PartialEq)]
struct Used {
    path: String,
    figure: String,
}

/// All local files in the collections: audio, covers and pictures. Skips web addresses.
fn used_files(data: &Value) -> Vec<Used> {
    let mut used: Vec<Used> = Vec::new();
    let mut add = |path: Option<&str>, figure: &str| {
        if let Some(path) = path.filter(|p| Path::new(p).is_absolute()) {
            if !used.iter().any(|u| u.path == path) {
                used.push(Used { path: path.into(), figure: figure.into() });
            }
        }
    };
    for collection in data["collections"].as_array().into_iter().flatten() {
        add(collection["cover_image"].as_str(), collection["name"].as_str().unwrap_or("Collection"));
        for character in collection["characters"].as_array().into_iter().flatten() {
            let name = character["name"].as_str().unwrap_or("Figure");
            add(character["preview_image"].as_str(), name);
            for picture in character["gallery_images"].as_array().into_iter().flatten() {
                add(picture.as_str(), name);
            }
            for track in character["tracks"].as_array().into_iter().flatten() {
                add(track["local_path"].as_str(), name);
            }
        }
    }
    used
}

/// Make a name usable as a file name on any server.
fn clean_name(name: &str) -> String {
    let mut clean = String::new();
    for c in name.chars() {
        let c = if c.is_alphanumeric() || " -_.,()!'&+".contains(c) { c } else { '_' };
        if clean.len() + c.len_utf8() > 100 {
            break;
        }
        clean.push(c);
    }
    let clean = clean.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if clean.is_empty() { "_".into() } else { clean.into() }
}

/// `files/Conni/01 [0123456789abcdef].mp3`
fn file_key(figure: &str, path: &str, sha256: &str) -> String {
    let path = Path::new(path);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    // Added files start with the time they were added, "1767225600000_"
    let stem = match stem.split_once('_') {
        Some((time, rest)) if time.len() == 13 && time.bytes().all(|b| b.is_ascii_digit()) => rest,
        _ => &stem,
    };
    let extension = path.extension().map(|e| format!(".{}", clean_name(&e.to_string_lossy())));
    format!(
        "files/{}/{} [{}]{}",
        clean_name(figure),
        clean_name(stem),
        &sha256[..HASH_LEN],
        extension.unwrap_or_default()
    )
}

fn hash_from_key(key: &str) -> Option<&str> {
    let end = key.rfind(']')?;
    let hash = key.get(end.checked_sub(HASH_LEN)?..end)?;
    hash.bytes().all(|b| b.is_ascii_hexdigit()).then_some(hash)
}

fn hash_file(path: &Path) -> std::io::Result<(String, u64)> {
    /// Hashes by path, valid while size and time of the file stay the same.
    static KNOWN: Mutex<Option<HashMap<PathBuf, (u64, SystemTime, String)>>> = Mutex::new(None);

    let meta = std::fs::metadata(path)?;
    let (size, modified) = (meta.len(), meta.modified()?);
    let mut guard = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    let known = guard.get_or_insert_with(HashMap::new);
    if let Some((s, m, hash)) = known.get(path) {
        if (*s, *m) == (size, modified) {
            return Ok((hash.clone(), size));
        }
    }
    let mut hasher = Sha256::new();
    std::io::copy(&mut std::fs::File::open(path)?, &mut hasher)?;
    let hash = format!("{:x}", hasher.finalize());
    known.insert(path.into(), (size, modified, hash.clone()));
    Ok((hash, size))
}

/// Whether two versions differ in anything but the time of the last edit.
fn is_same_data(a: &Value, b: &Value) -> bool {
    fn without_times(data: &Value) -> Value {
        let mut data = data.clone();
        for collection in data["collections"].as_array_mut().into_iter().flatten() {
            if let Some(fields) = collection.as_object_mut() {
                fields.remove("updated_at");
            }
        }
        data
    }
    without_times(a) == without_times(b)
}

/// Upload what is new and save a version of `data`, if anything changed.
pub async fn run(
    client: &Client,
    target: &BackupTarget,
    data: Value,
    progress: impl Fn(usize, usize),
) -> Result<BackupReport, FabaError> {
    let latest = match versions(client, target).await?.first() {
        Some(info) => Some(load_version(client, target, &info.key).await?),
        None => None,
    };
    let stored: HashMap<String, (String, u64)> = list(client, target, "files/")
        .await?
        .into_iter()
        .filter_map(|(key, size)| Some((hash_from_key(&key)?.to_string(), (key, size))))
        .collect();

    let mut report = BackupReport::default();
    let mut files = BTreeMap::new();
    let mut uploaded: HashMap<String, StoredFile> = HashMap::new();
    let used = used_files(&data);
    for (index, file) in used.iter().enumerate() {
        progress(index + 1, used.len());
        let path = PathBuf::from(&file.path);
        let hashed = tokio::task::spawn_blocking(move || hash_file(&path)).await;
        let Ok(Ok((sha256, size))) = hashed else {
            // Keep the copy from before if the file got lost on this computer
            match latest.as_ref().and_then(|v| v.files.get(&file.path)) {
                Some(known) => drop(files.insert(file.path.clone(), known.clone())),
                None => report.missing_files.push(file.path.clone()),
            }
            continue;
        };
        if let Some(same) = uploaded.get(&sha256) {
            files.insert(file.path.clone(), same.clone());
            continue;
        }
        let key = match stored.get(&sha256[..HASH_LEN]) {
            Some((key, stored_size)) if *stored_size == size => key.clone(),
            _ => {
                let key = file_key(&file.figure, &file.path, &sha256);
                let content = tokio::fs::read(&file.path)
                    .await
                    .map_err(|e| FabaError::Custom(format!("Can't read {}: {e}", file.path)))?;
                if format!("{:x}", Sha256::digest(&content)) != sha256 {
                    return Err(FabaError::Custom(format!("{} is being changed.", file.path)));
                }
                put(client, target, &key, content).await?;
                report.uploaded_files += 1;
                key
            }
        };
        let entry = StoredFile { key, sha256: sha256.clone(), size };
        uploaded.insert(sha256, entry.clone());
        files.insert(file.path.clone(), entry);
    }

    if latest.is_some_and(|v| v.files == files && is_same_data(&v.data, &data)) {
        return Ok(report);
    }
    let created_at = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let key = format!("versions/{}.json", created_at.replace(':', "-"));
    let version = Version { format: FORMAT, created_at, data, files };
    let content = serde_json::to_vec_pretty(&version).map_err(|e| FabaError::Custom(e.to_string()))?;
    put(client, target, &key, content).await?;
    report.new_version = true;
    Ok(report)
}

/// Where a file is put when it is restored: at its old place below `collections`,
/// also if the home folder has another name now.
fn restore_path(collections_dir: &Path, original: &str, file: &StoredFile) -> PathBuf {
    let parts: Vec<Component> = Path::new(original).components().collect();
    if let Some(index) = parts.iter().rposition(|c| c.as_os_str() == "collections") {
        let rest = &parts[index + 1..];
        if !rest.is_empty() && rest.iter().all(|c| matches!(c, Component::Normal(_))) {
            return collections_dir.join(rest.iter().collect::<PathBuf>());
        }
    }
    other_path(collections_dir, original, file)
}

fn other_path(collections_dir: &Path, original: &str, file: &StoredFile) -> PathBuf {
    let name = Path::new(original).file_name().unwrap_or_default().to_string_lossy();
    collections_dir.join("restored").join(format!("{}_{}", &file.sha256[..HASH_LEN], clean_name(&name)))
}

fn is_same_file(path: &Path, file: &StoredFile) -> bool {
    hash_file(path).is_ok_and(|(sha256, _)| sha256 == file.sha256)
}

/// Bring the files of a version back and return its data with paths that are
/// valid on this computer. Existing files are never replaced.
pub async fn restore(
    client: &Client,
    target: &BackupTarget,
    key: &str,
    collections_dir: &Path,
    progress: impl Fn(usize, usize),
) -> Result<Value, FabaError> {
    let version = load_version(client, target, key).await?;
    let mut paths: HashMap<String, String> = HashMap::new();
    for (index, (original, file)) in version.files.iter().enumerate() {
        progress(index + 1, version.files.len());
        if file.sha256.len() != 64 || !file.sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(FabaError::Custom(format!("The version {key} is damaged.")));
        }
        if is_same_file(Path::new(original), file) {
            continue;
        }
        let mut path = restore_path(collections_dir, original, file);
        if path.exists() && !is_same_file(&path, file) {
            path = other_path(collections_dir, original, file);
        }
        if !is_same_file(&path, file) {
            let content = get(client, target, &file.key).await?;
            if format!("{:x}", Sha256::digest(&content)) != file.sha256 {
                return Err(FabaError::Custom(format!("{} is damaged on the server.", file.key)));
            }
            write_file(&path, &content)
                .map_err(|e| FabaError::Custom(format!("Can't write {}: {e}", path.display())))?;
        }
        paths.insert(original.clone(), path.to_string_lossy().into_owned());
    }
    let mut data = version.data;
    replace_paths(&mut data, &paths);
    Ok(data)
}

/// Write under a temporary name first, so that an interruption leaves no half file.
fn write_file(path: &Path, content: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut partial = path.as_os_str().to_owned();
    partial.push(".partial");
    std::fs::write(&partial, content)?;
    std::fs::rename(&partial, path)
}

fn replace_paths(value: &mut Value, paths: &HashMap<String, String>) {
    match value {
        Value::String(text) => {
            if let Some(path) = paths.get(text.as_str()) {
                *text = path.clone();
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|v| replace_paths(v, paths)),
        Value::Object(fields) => fields.values_mut().for_each(|v| replace_paths(v, paths)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::{tempdir, TempDir};

    #[test]
    fn keys_are_readable_and_safe() {
        let hash = "0123456789abcdef".repeat(4);
        assert_eq!(
            file_key("Conni & Kater Mau?", "/a/1767225600000_01: Für dich.mp3", &hash),
            "files/Conni & Kater Mau_/01_ Für dich [0123456789abcdef].mp3"
        );
        assert_eq!(file_key("../..", "/a/..mp3", &hash).matches("..").count(), 0);
        assert_eq!(hash_from_key("files/a [b]/c [0123456789abcdef].mp3"), Some("0123456789abcdef"));
        assert_eq!(hash_from_key("files/a/ü].mp3"), None);
        assert!(clean_name(&"ü".repeat(300)).len() <= 100);
    }

    #[test]
    fn version_times() {
        assert_eq!(
            time_from_key("versions/2027-01-01T05-54-42.123Z.json").as_deref(),
            Some("2027-01-01T05:54:42.123Z")
        );
        assert_eq!(time_from_key("versions/other.txt"), None);
    }

    #[test]
    fn restores_only_below_the_collections_folder() {
        let file = StoredFile { key: "k".into(), sha256: "a".repeat(64), size: 1 };
        let dir = Path::new("/new/collections");
        let path = |original| restore_path(dir, original, &file);
        assert_eq!(path("/old/collections/c1/tracks/1.mp3"), dir.join("c1/tracks/1.mp3"));
        assert_eq!(path("/music/1.mp3"), dir.join("restored/aaaaaaaaaaaaaaaa_1.mp3"));
        assert_eq!(path("/old/collections/../../etc/x"), dir.join("restored/aaaaaaaaaaaaaaaa_x"));
    }

    struct Setup {
        client: Client,
        target: BackupTarget,
        computer: TempDir,
    }

    /// Uses a real server with an empty bucket, see docs/FABA_PLUS.md.
    fn setup() -> Setup {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set"));
        let target = BackupTarget {
            endpoint: var("S3_TEST_ENDPOINT"),
            region: var("S3_TEST_REGION"),
            bucket: var("S3_TEST_BUCKET"),
        };
        let client = target.client(&var("S3_TEST_ACCESS_KEY"), &var("S3_TEST_SECRET_KEY")).unwrap();
        Setup { client, target, computer: tempdir().unwrap() }
    }

    impl Setup {
        fn file(&self, path: &str, content: &[u8]) -> String {
            let path = self.computer.path().join("collections").join(path);
            write_file(&path, content).unwrap();
            path.to_string_lossy().into_owned()
        }

        async fn run(&self, data: &Value) -> BackupReport {
            run(&self.client, &self.target, data.clone(), |_, _| ()).await.unwrap()
        }
    }

    fn library(name: &str, tracks: &[&String], cover: &str) -> Value {
        let tracks: Vec<Value> = tracks.iter().map(|t| json!({ "title": "t", "local_path": t })).collect();
        json!({
            "collections": [{ "id": "c", "name": "Kids", "updated_at": name, "characters": [
                { "id": "x", "name": name, "preview_image": cover, "tracks": tracks },
                { "id": "y", "name": "Web", "preview_image": "https://example.com/a.jpg", "tracks": [] }
            ]}],
            "card_slots": { "x": 1 }
        })
    }

    #[tokio::test]
    #[ignore = "needs an S3 server"]
    async fn backs_up_and_restores() {
        let s = setup();
        test(&s.client, &s.target).await.unwrap();

        let big: Vec<u8> = (0..20_000_000u32).map(|i| (i * 31 % 251) as u8).collect();
        let (one, two) = (s.file("c/tracks/1767225600000_01 Für dich.mp3", &big), s.file("c/tracks/2.mp3", b"two"));
        let copy = s.file("c/tracks/copy of 2.mp3", b"two");
        let cover = s.file("c/previews/x.jpg", b"cover 1");

        let first = library("Conni", &[&one, &two, &copy], &cover);
        let report = s.run(&first).await;
        assert_eq!((report.uploaded_files, report.new_version), (3, true));

        // Nothing changed except the time of the last edit
        let mut same = first.clone();
        same["collections"][0]["updated_at"] = json!("later");
        let report = s.run(&same).await;
        assert_eq!((report.uploaded_files, report.new_version), (0, false));

        // New cover under the same name, renamed, one track lost, one that never existed
        s.file("c/previews/x.jpg", b"cover number 2");
        std::fs::remove_file(&two).unwrap();
        let never = "/nowhere/collections/c/tracks/9.mp3".to_string();
        let second = library("Conni neu", &[&one, &two, &copy, &never], &cover);
        let report = s.run(&second).await;
        assert_eq!((report.uploaded_files, report.new_version), (1, true));
        assert_eq!(report.missing_files, [never.clone()]);

        let versions = versions(&s.client, &s.target).await.unwrap();
        assert_eq!(versions.len(), 2);

        // Old version on the same computer: brings back the track, keeps today's cover
        let dir = s.computer.path().join("collections");
        let data = restore(&s.client, &s.target, &versions[1].key, &dir, |_, _| ()).await.unwrap();
        assert_eq!(std::fs::read(&two).unwrap(), b"two");
        assert_eq!(std::fs::read(&cover).unwrap(), b"cover number 2");
        let figure = &data["collections"][0]["characters"][0];
        assert_eq!(figure["name"], "Conni");
        assert_eq!(std::fs::read(figure["preview_image"].as_str().unwrap()).unwrap(), b"cover 1");
        assert_eq!(data["card_slots"]["x"], 1);

        // Newest version on a new computer
        let other = tempdir().unwrap();
        std::fs::rename(&dir, s.computer.path().join("gone")).unwrap();
        let data = restore(&s.client, &s.target, &versions[0].key, other.path(), |_, _| ()).await.unwrap();
        let track = data["collections"][0]["characters"][0]["tracks"][0]["local_path"].as_str().unwrap();
        assert!(track.starts_with(other.path().to_str().unwrap()));
        assert_eq!(std::fs::read(track).unwrap(), big);
    }

    #[tokio::test]
    #[ignore = "needs an S3 server"]
    async fn explains_problems() {
        let s = setup();
        let message = |target: BackupTarget, secret: Option<&'static str>| async move {
            let secret = secret.map(String::from).unwrap_or_else(|| std::env::var("S3_TEST_SECRET_KEY").unwrap());
            let client = target.client(&std::env::var("S3_TEST_ACCESS_KEY").unwrap(), &secret).unwrap();
            test(&client, &target).await.unwrap_err().to_string()
        };
        let t = &s.target;
        for (target, secret, expected) in [
            (t.clone(), Some("wrong"), "secret key"),
            (BackupTarget { bucket: "missing-bucket".into(), ..t.clone() }, None, "bucket"),
            (BackupTarget { region: "elsewhere".into(), ..t.clone() }, None, "region"),
            (BackupTarget { endpoint: "http://127.0.0.1:9".into(), ..t.clone() }, None, "Can't reach"),
        ] {
            let text = message(target, secret).await;
            println!("{text}");
            assert!(text.contains(expected), "{text}");
        }
    }
}
