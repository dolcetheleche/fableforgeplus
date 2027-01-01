use keyring::Entry;

use crate::core::error::FabaError;

const SERVICE_NAME: &str = "fableforge-s3";

/// Builds the keyring key for an access key.
fn access_key_id(config_id: &str) -> String {
    format!("{}-access-key", config_id)
}

/// Builds the keyring key for a secret key.
fn secret_key_id(config_id: &str) -> String {
    format!("{}-secret-key", config_id)
}



/// Retrieve S3 credentials from the OS keyring.
/// Returns (access_key, secret_key).
pub fn get_credentials(config_id: &str) -> Result<(String, String), FabaError> {
    let ak_entry = Entry::new(SERVICE_NAME, &access_key_id(config_id))
        .map_err(|e| FabaError::Credential(format!("Secure storage access error (access key): {}", e)))?;
    let access_key = ak_entry
        .get_password()
        .map_err(|e| FabaError::Credential(format!("Failed to retrieve access key: {}. Are credentials initialized?", e)))?;

    let sk_entry = Entry::new(SERVICE_NAME, &secret_key_id(config_id))
        .map_err(|e| FabaError::Credential(format!("Secure storage access error (secret key): {}", e)))?;
    let secret_key = sk_entry
        .get_password()
        .map_err(|e| FabaError::Credential(format!("Failed to retrieve secret key: {}. Are credentials initialized?", e)))?;

    Ok((access_key, secret_key))
}

pub fn set_access_key(config_id: &str, access_key: &str) -> Result<(), FabaError> {
    let entry = Entry::new(SERVICE_NAME, &access_key_id(config_id))
        .map_err(|e| FabaError::Credential(format!("Failed to create keyring entry: {}", e)))?;
    entry
        .set_password(access_key)
        .map_err(|e| FabaError::Credential(format!("Failed to store access key: {}", e)))
}

pub fn set_secret_key(config_id: &str, secret_key: &str) -> Result<(), FabaError> {
    let entry = Entry::new(SERVICE_NAME, &secret_key_id(config_id))
        .map_err(|e| FabaError::Credential(format!("Failed to create keyring entry: {}", e)))?;
    entry
        .set_password(secret_key)
        .map_err(|e| FabaError::Credential(format!("Failed to store secret key: {}", e)))
}

/// Delete S3 credentials from the OS keyring.
/// Ignores errors if the credentials don't exist.
pub fn delete_credentials(config_id: &str) -> Result<(), FabaError> {
    if let Ok(ak_entry) = Entry::new(SERVICE_NAME, &access_key_id(config_id)) {
        let _ = ak_entry.delete_credential();
    }
    if let Ok(sk_entry) = Entry::new(SERVICE_NAME, &secret_key_id(config_id)) {
        let _ = sk_entry.delete_credential();
    }
    Ok(())
}

const BACKUP_ENTRY: &str = "library-backup";

/// Keys of the backup, kept after the first use so that macOS asks only once.
static BACKUP_KEYS: std::sync::Mutex<Option<(String, String)>> = std::sync::Mutex::new(None);

/// Store the keys of the library backup. One entry for both, so that macOS
/// asks for permission once and not twice.
pub fn set_backup_keys(access_key: &str, secret_key: &str) -> Result<(), FabaError> {
    Entry::new(SERVICE_NAME, BACKUP_ENTRY)
        .and_then(|entry| entry.set_password(&format!("{access_key}\n{secret_key}")))
        .map_err(|e| FabaError::Credential(format!("The keys could not be saved: {e}")))?;
    *BACKUP_KEYS.lock().unwrap_or_else(|e| e.into_inner()) =
        Some((access_key.into(), secret_key.into()));
    Ok(())
}

pub fn get_backup_keys() -> Result<(String, String), FabaError> {
    let mut known = BACKUP_KEYS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(keys) = known.as_ref() {
        return Ok(keys.clone());
    }
    let stored = Entry::new(SERVICE_NAME, BACKUP_ENTRY)
        .and_then(|entry| entry.get_password())
        .map_err(|e| FabaError::Credential(format!("The keys of the backup could not be read: {e}")))?;
    let (access_key, secret_key) = stored
        .split_once('\n')
        .ok_or_else(|| FabaError::Credential("The keys of the backup are damaged.".into()))?;
    Ok(known.insert((access_key.into(), secret_key.into())).clone())
}

pub fn delete_backup_keys() {
    if let Ok(entry) = Entry::new(SERVICE_NAME, BACKUP_ENTRY) {
        let _ = entry.delete_credential();
    }
    *BACKUP_KEYS.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes to the real keychain, so it only runs on request.
    #[test]
    #[ignore = "uses the system keychain"]
    fn keys_are_really_stored() {
        set_backup_keys("access", "secret").unwrap();
        // Forget the copy in memory, the next read has to come from the keychain
        *BACKUP_KEYS.lock().unwrap() = None;
        assert_eq!(get_backup_keys().unwrap(), ("access".into(), "secret".into()));
        delete_backup_keys();
        assert!(get_backup_keys().is_err());
    }
}
