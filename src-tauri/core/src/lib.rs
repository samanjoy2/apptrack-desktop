mod dates;
mod image_analysis;
mod retrieval;
mod store;

pub use dates::{canonical_time_zone, deadline_suggestions, Deadline, DeadlineSuggestions};
pub use image_analysis::*;
pub use retrieval::{retrieve, Retrieved};
pub use store::*;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Message(String),
    #[error("Couldn't access the local database: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("Couldn't access a local file: {0}")]
    Io(#[from] std::io::Error),
    #[error("Couldn't read saved data: {0}")]
    Json(#[from] serde_json::Error),
}

pub type Result<T> = std::result::Result<T, Error>;

pub fn error(message: impl Into<String>) -> Error {
    Error::Message(message.into())
}

pub fn data_directory() -> Result<std::path::PathBuf> {
    let local_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| error("Windows did not provide a local application data folder."))?;
    Ok(std::path::PathBuf::from(local_data).join("ApplicationTracker"))
}

pub fn web_url(value: &str) -> Option<url::Url> {
    let url = url::Url::parse(value.trim()).ok()?;
    (matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none())
    .then_some(url)
}
