#[derive(Debug, thiserror::Error)]
pub enum FabaError {
    #[error("Device is not detected")]
    NotDetected,
    #[error("Error during communication with device")]
    Communication,
    #[error("Database error: {0}")]
    Database(String),
    #[error("Slot {0} has inconsistent state: files found on device but not tracked by FableForge. Please clean the slot manually before proceeding.")]
    SlotInconsistent(usize),
    #[error("Slot {0} is already occupied by a different character")]
    SlotOccupied(usize),
    #[error("The card is write-protected. Check the lock switch on the SD adapter, or eject the card and insert it again.")]
    WriteProtected,
    #[error("macOS does not allow FableForge to change this card. Allow it under System Settings > Privacy & Security > Files and Folders.")]
    AccessDenied,
    #[error("{0}")]
    Custom(String),
    #[error("S3 error: {0}")]
    S3(String),
    #[error("Credential error: {0}")]
    Credential(String),
}

impl FabaError {
    /// Error for a failed change on the card, with a hint if the card can't be written at all.
    pub fn card_io(action: &str, e: &std::io::Error) -> Self {
        match e.kind() {
            std::io::ErrorKind::ReadOnlyFilesystem => FabaError::WriteProtected,
            std::io::ErrorKind::PermissionDenied => FabaError::AccessDenied,
            _ => FabaError::Custom(format!("{action}: {e}")),
        }
    }
}

impl From<rusqlite::Error> for FabaError {
    fn from(e: rusqlite::Error) -> Self {
        // Only the plain code: its extended variants have other causes, such as a moved file
        match e.sqlite_error().map(|e| e.extended_code) {
            Some(rusqlite::ffi::SQLITE_READONLY) => FabaError::WriteProtected,
            _ => FabaError::Database(e.to_string()),
        }
    }
}

// we must manually implement serde::Serialize
impl serde::Serialize for FabaError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
        where
            S: serde::ser::Serializer,
    {
        serializer.serialize_str(self.to_string().as_ref())
    }
}