use std::{fs, path::Path, time::Duration};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};

use crate::{error, nonempty, normalize_links, web_url, Analysis, CaptureImage, Deadline, Result};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS applications (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, organization TEXT, source_url TEXT,
    application_url TEXT, deadline_json TEXT, deadline_at INTEGER,
    status TEXT NOT NULL CHECK (status IN ('toApply', 'inProgress', 'submitted')),
    submitted_at INTEGER, previous_status TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    notes TEXT, category TEXT, checklist TEXT, recommenders TEXT, outcome TEXT
);
CREATE TABLE IF NOT EXISTS captures (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, source TEXT NOT NULL, source_title TEXT,
    source_url TEXT, mime TEXT NOT NULL, image BLOB, created_at INTEGER NOT NULL,
    page_text TEXT NOT NULL, page_links TEXT NOT NULL,
    page_archive BLOB, archive_format TEXT, full_page INTEGER NOT NULL DEFAULT 0,
    ai_model TEXT, ai_suggestion TEXT,
    application_id TEXT REFERENCES applications(id), analysis TEXT,
    dismissed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS capture_application ON captures(application_id);
CREATE TABLE IF NOT EXISTS reminders (
    application_id TEXT NOT NULL REFERENCES applications(id),
    deadline_at INTEGER NOT NULL, notified_at INTEGER NOT NULL,
    PRIMARY KEY (application_id, deadline_at)
);
CREATE TABLE IF NOT EXISTS preferences (
    name TEXT PRIMARY KEY, value TEXT NOT NULL
);";

const DISMISS_CAPTURE: &str = "UPDATE captures SET application_id = NULL, dismissed = 1,
    image = NULL, analysis = NULL, source_url = NULL, source_title = NULL,
    page_text = '', page_links = '[]', page_archive = NULL, archive_format = NULL,
    full_page = 0, ai_model = NULL, ai_suggestion = NULL";

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    ToApply,
    InProgress,
    Submitted,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Self::ToApply => "toApply",
            Self::InProgress => "inProgress",
            Self::Submitted => "submitted",
        }
    }

    fn parse(value: &str) -> Self {
        match value {
            "inProgress" => Self::InProgress,
            "submitted" => Self::Submitted,
            _ => Self::ToApply,
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CaptureKind {
    Opportunity,
    Submission,
}

impl CaptureKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Opportunity => "opportunity",
            Self::Submission => "submission",
        }
    }
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CaptureSource {
    Chrome,
    File,
    Clipboard,
}

impl CaptureSource {
    fn as_str(self) -> &'static str {
        match self {
            Self::Chrome => "chrome",
            Self::File => "file",
            Self::Clipboard => "clipboard",
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Application {
    pub id: String,
    pub title: String,
    pub organization: Option<String>,
    pub source_url: Option<String>,
    pub application_url: Option<String>,
    pub deadline: Option<Deadline>,
    pub deadline_at: Option<i64>,
    pub status: Status,
    pub submitted_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub capture_count: i64,
    pub notes: Option<String>,
    pub category: Option<String>,
    pub checklist: Vec<ChecklistItem>,
    pub recommenders: Vec<Recommender>,
    pub outcome: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub label: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recommender {
    pub name: String,
    #[serde(default)]
    pub contact: Option<String>,
    /// asked, agreed, submitted or declined
    pub status: String,
    #[serde(default)]
    pub asked_at: Option<i64>,
}

/// Outcomes after submitting, shown in place of "Submitted".
pub const OUTCOMES: [&str; 4] = ["interview", "accepted", "waitlisted", "rejected"];
const RECOMMENDER_STATUSES: [&str; 4] = ["asked", "agreed", "submitted", "declined"];
/// Reminder-log stages for recommendation-letter nudges.
pub const NUDGE_WEEK_STAGE: i64 = -1_007;
pub const NUDGE_LATE_STAGE: i64 = -1_002;

fn clean_checklist(items: &[ChecklistItem]) -> Option<String> {
    let mut cleaned: Vec<ChecklistItem> = Vec::new();
    for item in items.iter().take(40) {
        if let Some(label) = nonempty(&item.label, 200) {
            if !cleaned.iter().any(|existing| existing.label.eq_ignore_ascii_case(&label)) {
                cleaned.push(ChecklistItem { label, done: item.done });
            }
        }
    }
    (!cleaned.is_empty()).then(|| serde_json::to_string(&cleaned).unwrap_or_default())
}

fn clean_recommenders(items: &[Recommender]) -> Result<Option<String>> {
    let mut cleaned = Vec::new();
    for item in items.iter().take(10) {
        let Some(name) = nonempty(&item.name, 120) else { continue };
        if !RECOMMENDER_STATUSES.contains(&item.status.as_str()) {
            return Err(error("Choose a status for each recommender."));
        }
        cleaned.push(Recommender {
            name,
            contact: item.contact.as_deref().and_then(|value| nonempty(value, 200)),
            status: item.status.clone(),
            asked_at: item.asked_at,
        });
    }
    Ok((!cleaned.is_empty()).then(|| serde_json::to_string(&cleaned).unwrap_or_default()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationInput {
    pub title: String,
    pub organization: Option<String>,
    pub application_url: Option<String>,
    pub deadline: Option<Deadline>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    /// `None` keeps the existing checklist when editing.
    #[serde(default)]
    pub checklist: Option<Vec<ChecklistItem>>,
}

pub struct NewCapture {
    pub id: String,
    pub kind: CaptureKind,
    pub source: CaptureSource,
    pub source_title: Option<String>,
    pub source_url: Option<String>,
    pub image: CaptureImage,
    pub page_text: String,
    pub page_links: Vec<String>,
    pub page_archive: Option<PageArchive>,
    pub full_page: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ArchiveFormat {
    Mhtml,
    Html,
}

impl ArchiveFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Mhtml => "mhtml",
            Self::Html => "html",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "mhtml" => Some(Self::Mhtml),
            "html" => Some(Self::Html),
            _ => None,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct PageArchive {
    pub format: ArchiveFormat,
    pub contents: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    pub id: String,
    pub kind: CaptureKind,
    pub source: CaptureSource,
    pub source_title: Option<String>,
    pub source_url: Option<String>,
    pub created_at: i64,
    pub application_id: Option<String>,
    pub analysis: Option<Analysis>,
    pub full_page: bool,
    pub archive_format: Option<ArchiveFormat>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub id: String,
    pub title: String,
    pub deadline_at: i64,
}

pub struct Store(Connection);

/// Reminder stages (minutes before the deadline) the user can choose from.
pub const REMINDER_STAGES: [i64; 6] = [20_160, 10_080, 4_320, 1_440, 180, 60];
/// Stage recorded for the one-off "deadline passed" alert.
pub const OVERDUE_STAGE: i64 = -1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReminderSettings {
    pub offsets_minutes: Vec<i64>,
    pub overdue: bool,
    pub daily_summary: bool,
    pub summary_hour: u32,
}

impl Default for ReminderSettings {
    fn default() -> Self {
        Self { offsets_minutes: vec![10_080, 4_320, 1_440, 180], overdue: true, daily_summary: false, summary_hour: 9 }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Alert {
    pub application_id: String,
    pub title: String,
    pub deadline_at: i64,
    /// Minutes before the deadline, or `OVERDUE_STAGE`.
    pub stage_minutes: i64,
}

#[derive(Debug, Clone)]
pub struct DigestItem {
    pub application_id: String,
    pub title: String,
    pub deadline_at: i64,
}

#[derive(Debug, Clone)]
pub struct Digest {
    pub upcoming: Vec<DigestItem>,
    pub overdue: Vec<DigestItem>,
}

const SCHEMA_VERSION: i64 = 6;
const NOTES_LIMIT: usize = 8_000;

const APPLICATIONS: &str = "SELECT a.id, a.title, a.organization, a.source_url, a.application_url,
    a.deadline_json, a.deadline_at, a.status, a.submitted_at, a.created_at, a.updated_at,
    (SELECT COUNT(*) FROM captures WHERE application_id = a.id AND dismissed = 0), a.notes, a.category,
    a.checklist, a.recommenders, a.outcome
    FROM applications a";
const CAPTURES: &str = "SELECT id, kind, source, source_title, source_url, created_at,
    application_id, analysis, full_page, archive_format FROM captures";

impl Store {
    pub fn open(data_dir: &Path) -> Result<Self> {
        fs::create_dir_all(data_dir)?;
        let mut connection = Connection::open(data_dir.join("tracker.sqlite3"))?;
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.pragma_update(None, "foreign_keys", true)?;
        let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version < SCHEMA_VERSION {
            if version == 0 {
                connection.pragma_update(None, "journal_mode", "WAL")?;
            }
            let migration = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let version: i64 =
                migration.pragma_query_value(None, "user_version", |row| row.get(0))?;
            match version {
                0 => migration.execute_batch(SCHEMA)?,
                1 => migration.execute_batch(
                    "
                    ALTER TABLE captures ADD COLUMN page_archive BLOB;
                    ALTER TABLE captures ADD COLUMN archive_format TEXT;
                    ALTER TABLE captures ADD COLUMN full_page INTEGER NOT NULL DEFAULT 0;
                    UPDATE captures SET analysis = NULL
                        WHERE source = 'chrome' AND application_id IS NULL AND dismissed = 0;
                ",
                )?,
                2..=5 => {}
                _ => {
                    return Err(error(
                        "This database was created with a newer version of the tracker.",
                    ))
                }
            }
            if matches!(version, 1 | 2) {
                migration.execute_batch(
                    "ALTER TABLE captures ADD COLUMN ai_model TEXT;
                    ALTER TABLE captures ADD COLUMN ai_suggestion TEXT;",
                )?;
            }
            let has_applications: bool = migration.query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'applications')",
                [],
                |row| row.get(0),
            )?;
            if matches!(version, 1..=3) && has_applications {
                migration.execute_batch("ALTER TABLE applications ADD COLUMN notes TEXT;")?;
            }
            if matches!(version, 1..=4) && has_applications {
                migration.execute_batch("ALTER TABLE applications ADD COLUMN category TEXT;")?;
            }
            if matches!(version, 1..=5) && has_applications {
                migration.execute_batch(
                    "ALTER TABLE applications ADD COLUMN checklist TEXT;
                    ALTER TABLE applications ADD COLUMN recommenders TEXT;
                    ALTER TABLE applications ADD COLUMN outcome TEXT;",
                )?;
            }
            migration.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            migration.commit()?;
        } else if version != SCHEMA_VERSION {
            return Err(error(
                "This database was created with a newer version of the tracker.",
            ));
        }
        connection.execute_batch(
            "CREATE TABLE IF NOT EXISTS reminder_log (
                application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
                deadline_at INTEGER NOT NULL, stage INTEGER NOT NULL, notified_at INTEGER NOT NULL,
                PRIMARY KEY (application_id, deadline_at, stage)
            );",
        )?;
        Ok(Self(connection))
    }

    pub fn list_applications(&self) -> Result<Vec<Application>> {
        let mut statement = self
            .0
            .prepare(&format!("{APPLICATIONS} ORDER BY a.updated_at DESC, a.id"))?;
        let rows = statement.query_map([], application_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn list_captures(&self, application_id: Option<&str>) -> Result<Vec<Capture>> {
        let mut statement = self.0.prepare(&format!(
            "{CAPTURES} WHERE application_id IS ?1 AND dismissed = 0 ORDER BY created_at DESC, rowid DESC"
        ))?;
        let rows = statement.query_map([application_id], capture_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn capture(&self, id: &str) -> Result<Capture> {
        self.0
            .query_row(
                &format!("{CAPTURES} WHERE id = ?1 AND dismissed = 0"),
                [id],
                capture_from_row,
            )
            .optional()?
            .ok_or_else(|| error("This capture is no longer available."))
    }

    pub fn capture_image(&self, id: &str) -> Result<CaptureImage> {
        self.0
            .query_row(
                "SELECT mime, image FROM captures WHERE id = ?1 AND dismissed = 0",
                [id],
                |row| {
                    Ok(CaptureImage {
                        mime: row.get(0)?,
                        bytes: row.get(1)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| error("This capture is no longer available."))
    }

    pub fn page_content(&self, id: &str) -> Result<(String, Vec<String>)> {
        self.0
            .query_row(
                "SELECT page_text, page_links FROM captures WHERE id = ?1 AND dismissed = 0",
                [id],
                |row| Ok((row.get(0)?, json_from_row(row, 1)?.unwrap_or_default())),
            )
            .optional()?
            .ok_or_else(|| error("This capture is no longer available."))
    }

    pub fn page_archive(&self, id: &str) -> Result<(ArchiveFormat, Vec<u8>)> {
        self.0
            .query_row(
                "SELECT archive_format, page_archive FROM captures WHERE id = ?1 AND dismissed = 0
                AND page_archive IS NOT NULL",
                [id],
                |row| Ok((row.get::<_, String>(0)?, row.get(1)?)),
            )
            .optional()?
            .and_then(|(format, contents)| Some((ArchiveFormat::parse(&format)?, contents)))
            .ok_or_else(|| error("This capture does not contain a saved page archive."))
    }

    pub fn insert_capture(&self, capture: NewCapture) -> Result<()> {
        let id = uuid::Uuid::parse_str(&capture.id)
            .map_err(|_| error("The capture has an invalid request ID."))?
            .to_string();
        let source_title = capture
            .source_title
            .as_deref()
            .and_then(|value| nonempty(value, 240));
        let source_url = checked_url(capture.source_url.as_deref())?;
        let archive = capture
            .page_archive
            .filter(|archive| !archive.contents.is_empty());
        if archive
            .as_ref()
            .is_some_and(|archive| archive.contents.len() > 24 * 1024 * 1024)
        {
            return Err(error("The page archive exceeded 24 MB."));
        }
        self.0.execute(
            "INSERT INTO captures (id, kind, source, source_title, source_url, mime, image, created_at,
                page_text, page_links, page_archive, archive_format, full_page)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) ON CONFLICT(id) DO NOTHING",
            params![id, capture.kind.as_str(), capture.source.as_str(), source_title, source_url,
                capture.image.mime, capture.image.bytes, Utc::now().timestamp(),
                nonempty(&capture.page_text, 180_000).unwrap_or_default(),
                serde_json::to_string(&normalize_links(capture.page_links.iter().take(30).map(String::as_str)))?,
                archive.as_ref().map(|item| item.contents.as_bytes()),
                archive.as_ref().map(|item| item.format.extension()), capture.full_page],
        )?;
        Ok(())
    }

    pub fn set_analysis(&self, id: &str, analysis: &Analysis) -> Result<()> {
        self.0.execute(
            "UPDATE captures SET analysis = ?2 WHERE id = ?1 AND dismissed = 0",
            params![id, serde_json::to_string(analysis)?],
        )?;
        Ok(())
    }

    pub fn ai_suggestion(&self, id: &str, model: &str) -> Result<Option<String>> {
        Ok(self.0.query_row(
            "SELECT ai_suggestion FROM captures WHERE id = ?1 AND ai_model = ?2 AND dismissed = 0",
            params![id, model],
            |row| row.get(0),
        ).optional()?.flatten())
    }

    pub fn set_ai_suggestion(&self, id: &str, model: &str, suggestion: &str) -> Result<()> {
        self.0.execute(
            "UPDATE captures SET ai_model = ?2, ai_suggestion = ?3 WHERE id = ?1 AND dismissed = 0",
            params![id, model, suggestion],
        )?;
        Ok(())
    }

    pub fn save_application(
        &mut self,
        id: Option<&str>,
        capture_id: Option<&str>,
        input: ApplicationInput,
    ) -> Result<String> {
        self.write_application(id, capture_id, input, false)
    }

    /// Creates a new application that is already submitted, with the receipt capture attached as proof.
    pub fn record_new_submission(
        &mut self,
        capture_id: &str,
        input: ApplicationInput,
    ) -> Result<String> {
        self.write_application(None, Some(capture_id), input, true)
    }

    /// Every saved application with the text of its saved captures, for searching by content.
    pub fn application_documents(&self) -> Result<Vec<(Application, String)>> {
        let applications = self.list_applications()?;
        let mut statement = self.0.prepare(
            "SELECT application_id, substr(page_text, 1, 4000)
                || ' ' || substr(COALESCE(json_extract(analysis, '$.text'), ''), 1, 2000)
                || ' ' || COALESCE(source_title, '')
             FROM captures WHERE application_id IS NOT NULL AND dismissed = 0",
        )?;
        let mut text: std::collections::HashMap<String, String> = std::collections::HashMap::new();
        for row in statement.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))? {
            let (id, body) = row?;
            let entry = text.entry(id).or_default();
            if entry.len() < 12_000 {
                entry.push(' ');
                entry.push_str(&body);
            }
        }
        Ok(applications
            .into_iter()
            .map(|application| {
                let body = text.remove(&application.id).unwrap_or_default();
                (application, body)
            })
            .collect())
    }

    fn write_application(
        &mut self,
        id: Option<&str>,
        capture_id: Option<&str>,
        input: ApplicationInput,
        submitted: bool,
    ) -> Result<String> {
        if submitted && (id.is_some() || capture_id.is_none()) {
            return Err(error("A new submission needs its receipt capture."));
        }
        let title =
            nonempty(&input.title, 240).ok_or_else(|| error("Enter an application title."))?;
        let organization = input
            .organization
            .as_deref()
            .and_then(|value| nonempty(value, 240));
        let application_url = checked_url(input.application_url.as_deref())?;
        let notes = input
            .notes
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(|value| value.chars().take(NOTES_LIMIT).collect::<String>());
        let category = input.category.as_deref().and_then(clean_category);
        let replace_checklist = input.checklist.is_some();
        let checklist = input.checklist.as_deref().and_then(clean_checklist);
        let deadline_at = input
            .deadline
            .as_ref()
            .map(Deadline::timestamp)
            .transpose()?;
        let deadline_json = input
            .deadline
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = Utc::now().timestamp();
        let transaction = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let capture = capture_id
            .map(|id| pending_capture(&transaction, id))
            .transpose()?;
        if !submitted
            && capture
                .as_ref()
                .is_some_and(|item| item.kind != CaptureKind::Opportunity)
        {
            return Err(error(
                "Select an existing application for this submission screenshot.",
            ));
        }
        let id = match id {
            Some(id) => {
                let count = transaction.execute(
                    "UPDATE applications SET title = ?2, organization = ?3, application_url = ?4,
                        deadline_json = ?5, deadline_at = ?6, updated_at = ?7, notes = ?8, category = ?9,
                        checklist = CASE WHEN ?10 THEN ?11 ELSE checklist END WHERE id = ?1",
                    params![
                        id,
                        title,
                        organization,
                        application_url,
                        deadline_json,
                        deadline_at,
                        now,
                        notes,
                        category,
                        replace_checklist,
                        checklist
                    ],
                )?;
                found_application(count)?;
                id.to_string()
            }
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                let source_url = capture.as_ref().and_then(|item| item.source_url.as_deref());
                let (status, submitted_at) = if submitted {
                    ("submitted", Some(capture.as_ref().map_or(now, |item| item.created_at)))
                } else {
                    ("toApply", None)
                };
                transaction.execute(
                    "INSERT INTO applications (id, title, organization, source_url, application_url,
                        deadline_json, deadline_at, status, submitted_at, created_at, updated_at, notes, category, checklist)
                        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, ?12, ?13)",
                    params![id, title, organization, source_url, application_url, deadline_json, deadline_at,
                        status, submitted_at, now, notes, category, checklist],
                )?;
                id
            }
        };
        if let Some(capture) = capture {
            transaction.execute(
                "UPDATE captures SET application_id = ?2,
                    kind = CASE WHEN ?3 THEN 'submission' ELSE kind END WHERE id = ?1",
                params![capture.id, id, submitted],
            )?;
        }
        transaction.commit()?;
        Ok(id)
    }

    pub fn attach_capture(&mut self, capture_id: &str, application_id: &str) -> Result<()> {
        let transaction = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let capture = pending_capture(&transaction, capture_id)?;
        let now = Utc::now().timestamp();
        let count = if capture.kind == CaptureKind::Submission {
            transaction.execute(
                "UPDATE applications SET previous_status = CASE WHEN status != 'submitted' THEN status ELSE previous_status END,
                    status = 'submitted',
                    submitted_at = COALESCE(submitted_at, ?2), updated_at = ?3 WHERE id = ?1",
                params![application_id, capture.created_at, now],
            )?
        } else {
            transaction.execute(
                "UPDATE applications SET source_url = COALESCE(source_url, ?2), updated_at = ?3 WHERE id = ?1",
                params![application_id, capture.source_url, now],
            )?
        };
        found_application(count)?;
        transaction.execute(
            "UPDATE captures SET application_id = ?2 WHERE id = ?1",
            params![capture_id, application_id],
        )?;
        transaction.commit()?;
        Ok(())
    }

    /// Records a pending capture as proof of submission, even if it was saved as an opportunity,
    /// and marks the application as submitted.
    pub fn record_submission(&mut self, capture_id: &str, application_id: &str) -> Result<()> {
        let exists: bool = self.0.query_row(
            "SELECT EXISTS (SELECT 1 FROM applications WHERE id = ?1)",
            [application_id],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(error("The application could not be found."));
        }
        let count = self.0.execute(
            "UPDATE captures SET kind = 'submission'
                WHERE id = ?1 AND application_id IS NULL AND dismissed = 0",
            [capture_id],
        )?;
        if count == 0 {
            return Err(error("This capture has already been reviewed or discarded."));
        }
        self.attach_capture(capture_id, application_id)
    }

    pub fn discard_capture(&self, capture_id: &str) -> Result<()> {
        self.0.execute(
            &format!("{DISMISS_CAPTURE} WHERE id = ?1 AND application_id IS NULL"),
            [capture_id],
        )?;
        Ok(())
    }

    pub fn delete_application(&mut self, id: &str) -> Result<()> {
        let transaction = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        transaction.execute("DELETE FROM reminders WHERE application_id = ?1", [id])?;
        // Retain the request IDs so Chrome retries cannot restore deleted captures.
        transaction.execute(
            &format!("{DISMISS_CAPTURE} WHERE application_id = ?1"),
            [id],
        )?;
        found_application(transaction.execute("DELETE FROM applications WHERE id = ?1", [id])?)?;
        transaction.commit()?;
        Ok(())
    }

    /// Folds duplicate applications into `keep`. Captures move to the kept record, its empty
    /// fields are filled from the duplicates, the more advanced status wins, notes are combined,
    /// and the duplicates are removed.
    pub fn merge_applications(&mut self, keep: &str, duplicates: &[String]) -> Result<()> {
        let transaction = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let exists = |id: &str| -> Result<bool> {
            Ok(transaction.query_row(
                "SELECT EXISTS (SELECT 1 FROM applications WHERE id = ?1)",
                [id],
                |row| row.get(0),
            )?)
        };
        if !exists(keep)? {
            return Err(error("The application could not be found."));
        }
        let now = Utc::now().timestamp();
        let rank = |column: &str| {
            format!("(CASE {column} WHEN 'submitted' THEN 2 WHEN 'inProgress' THEN 1 ELSE 0 END)")
        };
        let other = |column: &str| format!("(SELECT {column} FROM applications WHERE id = ?2)");
        let advanced = format!("{} > {}", rank(&other("status")), rank("status"));
        let merge = format!(
            "UPDATE applications SET
                organization = COALESCE(organization, {org}),
                category = COALESCE(category, {category}),
                checklist = COALESCE(checklist, {checklist}),
                recommenders = COALESCE(recommenders, {recommenders}),
                outcome = COALESCE(outcome, {outcome}),
                source_url = COALESCE(source_url, {source}),
                application_url = COALESCE(application_url, {link}),
                deadline_json = CASE WHEN deadline_json IS NULL THEN {deadline_json} ELSE deadline_json END,
                deadline_at = CASE WHEN deadline_json IS NULL THEN {deadline_at} ELSE deadline_at END,
                notes = CASE
                    WHEN {notes} IS NULL OR {notes} = notes THEN notes
                    WHEN notes IS NULL THEN {notes}
                    ELSE substr(notes || char(10) || char(10) || {notes}, 1, {NOTES_LIMIT}) END,
                status = CASE WHEN {advanced} THEN {status} ELSE status END,
                submitted_at = CASE WHEN {advanced} THEN {submitted_at} ELSE submitted_at END,
                previous_status = CASE WHEN {advanced} THEN {previous_status} ELSE previous_status END,
                created_at = MIN(created_at, {created_at}),
                updated_at = ?3
            WHERE id = ?1",
            org = other("organization"),
            category = other("category"),
            checklist = other("checklist"),
            recommenders = other("recommenders"),
            outcome = other("outcome"),
            source = other("source_url"),
            link = other("application_url"),
            deadline_json = other("deadline_json"),
            deadline_at = other("deadline_at"),
            notes = other("notes"),
            status = other("status"),
            submitted_at = other("submitted_at"),
            previous_status = other("previous_status"),
            created_at = other("created_at"),
        );
        for duplicate in duplicates.iter().filter(|id| id.as_str() != keep) {
            if !exists(duplicate)? {
                return Err(error("One of the duplicate applications no longer exists."));
            }
            transaction.execute(&merge, params![keep, duplicate, now])?;
            transaction.execute(
                "UPDATE captures SET application_id = ?1 WHERE application_id = ?2",
                params![keep, duplicate],
            )?;
            transaction.execute(
                "DELETE FROM reminders WHERE application_id = ?1",
                [duplicate],
            )?;
            transaction.execute("DELETE FROM applications WHERE id = ?1", [duplicate])?;
        }
        transaction.commit()?;
        Ok(())
    }

    pub fn set_status(&self, id: &str, status: Status) -> Result<()> {
        let now = Utc::now().timestamp();
        found_application(self.0.execute(
            "UPDATE applications SET previous_status = CASE WHEN ?2 = 'submitted' AND status != 'submitted' THEN status ELSE previous_status END,
                status = ?2, updated_at = ?3,
                outcome = CASE WHEN ?2 = 'submitted' THEN outcome END,
                submitted_at = CASE WHEN ?2 = 'submitted' THEN COALESCE(submitted_at, ?3) END WHERE id = ?1",
            params![id, status.as_str(), now],
        )?)
    }

    pub fn set_checklist(&self, id: &str, items: &[ChecklistItem]) -> Result<()> {
        found_application(self.0.execute(
            "UPDATE applications SET checklist = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, clean_checklist(items), Utc::now().timestamp()],
        )?)
    }

    pub fn set_recommenders(&self, id: &str, items: &[Recommender]) -> Result<()> {
        found_application(self.0.execute(
            "UPDATE applications SET recommenders = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, clean_recommenders(items)?, Utc::now().timestamp()],
        )?)
    }

    /// Records a result after submitting; setting one also marks the application submitted.
    pub fn set_outcome(&self, id: &str, outcome: Option<&str>) -> Result<()> {
        if outcome.is_some_and(|value| !OUTCOMES.contains(&value)) {
            return Err(error("Choose interview, accepted, waitlisted or rejected."));
        }
        let now = Utc::now().timestamp();
        found_application(self.0.execute(
            "UPDATE applications SET outcome = ?2, updated_at = ?3,
                previous_status = CASE WHEN ?2 IS NOT NULL AND status != 'submitted' THEN status ELSE previous_status END,
                status = CASE WHEN ?2 IS NOT NULL THEN 'submitted' ELSE status END,
                submitted_at = CASE WHEN ?2 IS NOT NULL THEN COALESCE(submitted_at, ?3) ELSE submitted_at END
             WHERE id = ?1",
            params![id, outcome, now],
        )?)
    }

    /// Recommendation letters still outstanding close to a deadline: one nudge a week out, one two days out.
    pub fn claim_recommender_nudges(&mut self, now: i64) -> Result<Vec<(Alert, Vec<String>)>> {
        let transaction = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let rows: Vec<(String, String, i64, Option<String>)> = {
            let mut statement = transaction.prepare(
                "SELECT id, title, deadline_at, recommenders FROM applications
                 WHERE recommenders IS NOT NULL AND deadline_at BETWEEN ?1 AND ?2 ORDER BY deadline_at",
            )?;
            let rows = statement.query_map(params![now, now + 7 * 86_400], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let mut nudges = Vec::new();
        for (id, title, deadline_at, recommenders) in rows {
            let people: Vec<Recommender> = recommenders
                .and_then(|value| serde_json::from_str(&value).ok())
                .unwrap_or_default();
            let waiting: Vec<String> = people
                .into_iter()
                .filter(|person| person.status == "asked" || person.status == "agreed")
                .map(|person| person.name)
                .collect();
            if waiting.is_empty() {
                continue;
            }
            let stage = if deadline_at - now <= 2 * 86_400 { NUDGE_LATE_STAGE } else { NUDGE_WEEK_STAGE };
            let inserted = transaction.execute(
                "INSERT INTO reminder_log (application_id, deadline_at, stage, notified_at)
                    VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING",
                params![id, deadline_at, stage, now],
            )?;
            if inserted == 1 {
                nudges.push((Alert { application_id: id, title, deadline_at, stage_minutes: stage }, waiting));
            }
        }
        transaction.commit()?;
        Ok(nudges)
    }

    /// Writes a consistent copy of the whole database (including screenshots) to `path`.
    pub fn backup_to(&self, path: &Path) -> Result<()> {
        if path.exists() {
            fs::remove_file(path)?;
        }
        self.0.execute("VACUUM INTO ?1", [path.to_string_lossy()])?;
        Ok(())
    }

    /// Replaces all records with those in a backup file. The backup is migrated on a copy first,
    /// and the current data is saved to `safety_copy` before anything changes.
    pub fn restore_from(&mut self, backup: &Path, safety_copy: &Path) -> Result<usize> {
        let staging = tempfile_path(backup)?;
        fs::copy(backup, &staging)?;
        let staged = (|| -> Result<usize> {
            {
                let check = Connection::open(&staging)?;
                let has_applications: bool = check.query_row(
                    "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'applications')",
                    [],
                    |row| row.get(0),
                )?;
                if !has_applications {
                    return Err(error("That file is not an Application Tracker backup."));
                }
            }
            let staging_dir = staging.parent().ok_or_else(|| error("Invalid backup location."))?;
            let migrated = staging_dir.join("tracker.sqlite3");
            if migrated != staging {
                fs::rename(&staging, &migrated)?;
            }
            let count = Store::open(staging_dir)?.list_applications()?.len();
            self.backup_to(safety_copy)?;
            let transaction = self.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
            transaction.execute("ATTACH DATABASE ?1 AS incoming", [migrated.to_string_lossy()])?;
            let copy = (|| -> Result<()> {
                for table in ["reminder_log", "reminders", "captures", "applications", "preferences"] {
                    transaction.execute(&format!("DELETE FROM main.{table}"), [])?;
                }
                for table in ["applications", "captures", "reminders", "reminder_log", "preferences"] {
                    let columns: Vec<String> = {
                        let mut statement = transaction.prepare(&format!("PRAGMA main.table_info({table})"))?;
                        let names = statement.query_map([], |row| row.get::<_, String>(1))?;
                        names.collect::<rusqlite::Result<_>>()?
                    };
                    let list = columns.iter().map(|name| format!("\"{name}\"")).collect::<Vec<_>>().join(", ");
                    transaction.execute(
                        &format!("INSERT INTO main.{table} ({list}) SELECT {list} FROM incoming.{table}"),
                        [],
                    )?;
                }
                Ok(())
            })();
            match copy {
                Ok(()) => {
                    transaction.commit()?;
                    self.0.execute("DETACH DATABASE incoming", [])?;
                    Ok(count)
                }
                Err(problem) => {
                    drop(transaction);
                    let _ = self.0.execute("DETACH DATABASE incoming", []);
                    Err(problem)
                }
            }
        })();
        if let Some(dir) = staging.parent() {
            let _ = fs::remove_dir_all(dir);
        }
        staged
    }

    /// All applications as CSV for spreadsheets.
    pub fn export_csv(&self) -> Result<String> {
        fn cell(value: &str) -> String {
            let value = if value.starts_with(['=', '+', '-', '@']) { format!("'{value}") } else { value.to_owned() };
            format!("\"{}\"", value.replace('"', "\"\""))
        }
        let mut out = String::from("Title,Organization,Category,Status,Outcome,Deadline,Deadline zone,Application link,Source link,Submitted at,Checklist,Recommenders,Notes\n");
        for item in self.list_applications()? {
            let status = serde_json::to_value(item.status).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default();
            let done = item.checklist.iter().filter(|entry| entry.done).count();
            let checklist = if item.checklist.is_empty() { String::new() } else { format!("{done}/{}", item.checklist.len()) };
            let recommenders = item.recommenders.iter().map(|person| format!("{} ({})", person.name, person.status)).collect::<Vec<_>>().join("; ");
            let submitted = item.submitted_at.and_then(|at| chrono::DateTime::from_timestamp(at, 0)).map(|at| at.format("%Y-%m-%d").to_string()).unwrap_or_default();
            let fields = [
                item.title,
                item.organization.unwrap_or_default(),
                item.category.unwrap_or_default(),
                status,
                item.outcome.unwrap_or_default(),
                item.deadline.as_ref().map(|deadline| format!("{} {}", deadline.date, deadline.time.as_deref().unwrap_or(""))).unwrap_or_default().trim().to_owned(),
                item.deadline.and_then(|deadline| deadline.offset).unwrap_or_default(),
                item.application_url.unwrap_or_default(),
                item.source_url.unwrap_or_default(),
                submitted,
                checklist,
                recommenders,
                item.notes.unwrap_or_default(),
            ];
            out.push_str(&fields.iter().map(|value| cell(value)).collect::<Vec<_>>().join(","));
            out.push('\n');
        }
        Ok(out)
    }

    /// Ids of applications whose saved page text or notes contain every word of the query.
    pub fn search_saved_text(&self, query: &str) -> Result<Vec<String>> {
        let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).filter(|word| word.chars().count() >= 2).collect();
        if words.is_empty() {
            return Ok(Vec::new());
        }
        Ok(self
            .application_documents()?
            .into_iter()
            .filter(|(item, body)| {
                let haystack = format!("{} {} {}", body, item.notes.as_deref().unwrap_or_default(),
                    item.checklist.iter().map(|entry| entry.label.as_str()).collect::<Vec<_>>().join(" ")).to_lowercase();
                words.iter().all(|word| haystack.contains(word.as_str()))
            })
            .map(|(item, _)| item.id)
            .collect())
    }

    pub fn set_submitted(&self, id: &str, submitted: bool) -> Result<()> {
        if submitted {
            return self.set_status(id, Status::Submitted);
        }
        found_application(self.0.execute(
            "UPDATE applications SET updated_at = ?2,
                status = CASE WHEN status = 'submitted' THEN COALESCE(previous_status, 'toApply') ELSE status END,
                outcome = NULL, submitted_at = NULL WHERE id = ?1",
            params![id, Utc::now().timestamp()],
        )?)
    }

    pub fn claim_reminders(&mut self, now: i64) -> Result<Vec<Reminder>> {
        let transaction = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let reminders = {
            let mut statement = transaction.prepare(
                "SELECT a.id, a.title, a.deadline_at FROM applications a
                    WHERE a.status != 'submitted' AND a.deadline_at BETWEEN ?1 AND ?2
                    AND NOT EXISTS (SELECT 1 FROM reminders r
                        WHERE r.application_id = a.id AND r.deadline_at = a.deadline_at)
                    ORDER BY a.deadline_at",
            )?;
            let rows = statement.query_map(params![now, now + 86400], |row| {
                Ok(Reminder {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    deadline_at: row.get(2)?,
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for reminder in &reminders {
            transaction.execute(
                "INSERT INTO reminders (application_id, deadline_at, notified_at) VALUES (?1, ?2, ?3)",
                params![reminder.id, reminder.deadline_at, now],
            )?;
        }
        transaction.commit()?;
        Ok(reminders)
    }

    /// Finds deadline alerts that are due now and records them so each fires once.
    /// For every unsubmitted application it only reports the most urgent reminder stage reached,
    /// so a computer that was off for days gets one alert, not a burst of stale ones.
    pub fn claim_alerts(&mut self, now: i64, settings: &ReminderSettings) -> Result<Vec<Alert>> {
        let mut stages: Vec<i64> = settings
            .offsets_minutes
            .iter()
            .copied()
            .filter(|minutes| *minutes > 0)
            .collect();
        stages.sort_unstable();
        stages.dedup();
        let horizon = stages.last().copied().unwrap_or(0) * 60;
        let transaction = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let rows: Vec<(String, String, i64, i64, bool)> = {
            let mut statement = transaction.prepare(
                "SELECT a.id, a.title, a.deadline_at, a.created_at,
                    EXISTS (SELECT 1 FROM reminders r WHERE r.application_id = a.id AND r.deadline_at = a.deadline_at)
                 FROM applications a
                 WHERE a.status != 'submitted' AND a.deadline_at IS NOT NULL
                    AND a.deadline_at BETWEEN ?1 AND ?2
                 ORDER BY a.deadline_at",
            )?;
            let rows = statement.query_map(params![now - 3 * 86_400, now + horizon], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?))
            })?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let mut alerts = Vec::new();
        for (id, title, deadline_at, created_at, legacy_day_notice) in rows {
            let remaining = deadline_at - now;
            let stage = if remaining < 0 {
                if !settings.overdue || created_at >= deadline_at {
                    continue;
                }
                OVERDUE_STAGE
            } else {
                match stages.iter().find(|minutes| remaining <= **minutes * 60) {
                    Some(minutes) => *minutes,
                    None => continue,
                }
            };
            // Earlier versions sent a single notice 24 hours ahead; treat that as covering day-or-longer stages.
            if legacy_day_notice && stage >= 1440 {
                continue;
            }
            let inserted = transaction.execute(
                "INSERT INTO reminder_log (application_id, deadline_at, stage, notified_at)
                    VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING",
                params![id, deadline_at, stage, now],
            )?;
            if inserted == 1 {
                alerts.push(Alert { application_id: id, title, deadline_at, stage_minutes: stage });
            }
        }
        transaction.commit()?;
        Ok(alerts)
    }

    /// Forgets an alert that could not be shown so the next check retries it.
    pub fn drop_alert(&self, alert: &Alert) -> Result<()> {
        self.0.execute(
            "DELETE FROM reminder_log WHERE application_id = ?1 AND deadline_at = ?2 AND stage = ?3",
            params![alert.application_id, alert.deadline_at, alert.stage_minutes],
        )?;
        Ok(())
    }

    /// Unsubmitted deadlines in the next week, plus ones that passed in the last two weeks.
    pub fn digest(&self, now: i64) -> Result<Digest> {
        let mut statement = self.0.prepare(
            "SELECT id, title, deadline_at FROM applications
             WHERE status != 'submitted' AND deadline_at BETWEEN ?1 AND ?2 ORDER BY deadline_at",
        )?;
        let rows = statement.query_map(params![now - 14 * 86_400, now + 7 * 86_400], |row| {
            Ok(DigestItem { application_id: row.get(0)?, title: row.get(1)?, deadline_at: row.get(2)? })
        })?;
        let (overdue, upcoming) = rows
            .collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .partition(|item| item.deadline_at < now);
        Ok(Digest { upcoming, overdue })
    }

    pub fn reminder_settings(&self) -> Result<ReminderSettings> {
        Ok(self
            .preference("reminders")?
            .and_then(|value| serde_json::from_str(&value).ok())
            .unwrap_or_default())
    }

    pub fn set_reminder_settings(&self, settings: &ReminderSettings) -> Result<()> {
        if settings.summary_hour > 23
            || settings.offsets_minutes.len() > 8
            || settings
                .offsets_minutes
                .iter()
                .any(|minutes| !REMINDER_STAGES.contains(minutes))
        {
            return Err(error("Choose reminder times from the list."));
        }
        self.set_preference("reminders", &serde_json::to_string(settings)?)
    }

    pub fn drop_reminder_claim(&self, reminder: &Reminder) -> Result<()> {
        self.0.execute(
            "DELETE FROM reminders WHERE application_id = ?1 AND deadline_at = ?2",
            params![reminder.id, reminder.deadline_at],
        )?;
        Ok(())
    }

    /// Distinct categories in use, with how many applications each holds.
    pub fn categories(&self) -> Result<Vec<(String, i64)>> {
        let mut statement = self.0.prepare(
            "SELECT category, COUNT(*) FROM applications WHERE category IS NOT NULL
                GROUP BY category ORDER BY COUNT(*) DESC, category",
        )?;
        let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Applications that still need a category.
    pub fn uncategorized(&self) -> Result<Vec<Application>> {
        Ok(self
            .list_applications()?
            .into_iter()
            .filter(|item| item.category.is_none())
            .collect())
    }

    /// Assigns categories; only fills applications that are still uncategorized unless `overwrite`.
    pub fn set_categories(&mut self, assignments: &[(String, String)], overwrite: bool) -> Result<usize> {
        let transaction = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut changed = 0;
        for (id, name) in assignments {
            let Some(name) = clean_category(name) else { continue };
            changed += transaction.execute(
                "UPDATE applications SET category = ?2 WHERE id = ?1 AND (?3 OR category IS NULL)",
                params![id, name, overwrite],
            )?;
        }
        transaction.commit()?;
        Ok(changed)
    }

    pub fn rename_category(&self, from: &str, to: &str) -> Result<usize> {
        let to = clean_category(to).ok_or_else(|| error("Enter a category name."))?;
        Ok(self.0.execute(
            "UPDATE applications SET category = ?2 WHERE category = ?1",
            params![from, to],
        )?)
    }

    pub fn preference(&self, name: &str) -> Result<Option<String>> {
        Ok(self
            .0
            .query_row(
                "SELECT value FROM preferences WHERE name = ?1",
                [name],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn set_preference(&self, name: &str, value: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO preferences VALUES (?1, ?2)
            ON CONFLICT(name) DO UPDATE SET value = excluded.value",
            params![name, value],
        )?;
        Ok(())
    }
}

fn tempfile_path(backup: &Path) -> Result<std::path::PathBuf> {
    let dir = std::env::temp_dir().join(format!("tracker-restore-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir)?;
    let name = backup.file_name().ok_or_else(|| error("Choose a backup file."))?;
    Ok(dir.join(name))
}

/// Trims a category name to a tidy label, or `None` when it is empty.
pub fn clean_category(value: &str) -> Option<String> {
    let words: Vec<&str> = value.split_whitespace().collect();
    let joined = words.join(" ");
    let trimmed = joined.trim_matches(|c: char| !c.is_alphanumeric() && c != ')' && c != '\'');
    (!trimmed.is_empty()).then(|| trimmed.chars().take(40).collect())
}

fn checked_url(input: Option<&str>) -> Result<Option<String>> {
    let Some(input) = input.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if input.len() > 16_384 {
        return Err(error("The link is too long."));
    }
    web_url(input)
        .map(|url| Some(url.to_string()))
        .ok_or_else(|| error("Enter a valid HTTP or HTTPS link."))
}

fn found_application(count: usize) -> Result<()> {
    if count == 0 {
        Err(error("The application could not be found."))
    } else {
        Ok(())
    }
}

fn pending_capture(connection: &Connection, id: &str) -> Result<Capture> {
    connection
        .query_row(
            &format!("{CAPTURES} WHERE id = ?1 AND application_id IS NULL AND dismissed = 0"),
            [id],
            capture_from_row,
        )
        .optional()?
        .ok_or_else(|| error("This capture has already been reviewed or discarded."))
}

fn json_from_row<T: serde::de::DeserializeOwned>(
    row: &Row,
    index: usize,
) -> rusqlite::Result<Option<T>> {
    row.get::<_, Option<String>>(index)?
        .map(|value| {
            serde_json::from_str(&value).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    index,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })
        })
        .transpose()
}

fn application_from_row(row: &Row) -> rusqlite::Result<Application> {
    Ok(Application {
        id: row.get(0)?,
        title: row.get(1)?,
        organization: row.get(2)?,
        source_url: row.get(3)?,
        application_url: row.get(4)?,
        deadline: json_from_row(row, 5)?,
        deadline_at: row.get(6)?,
        status: Status::parse(&row.get::<_, String>(7)?),
        submitted_at: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        capture_count: row.get(11)?,
        notes: row.get(12)?,
        category: row.get(13)?,
        checklist: json_from_row(row, 14)?.unwrap_or_default(),
        recommenders: json_from_row(row, 15)?.unwrap_or_default(),
        outcome: row.get(16)?,
    })
}

fn capture_from_row(row: &Row) -> rusqlite::Result<Capture> {
    let kind = match row.get::<_, String>(1)?.as_str() {
        "submission" => CaptureKind::Submission,
        _ => CaptureKind::Opportunity,
    };
    let source = match row.get::<_, String>(2)?.as_str() {
        "chrome" => CaptureSource::Chrome,
        "clipboard" => CaptureSource::Clipboard,
        _ => CaptureSource::File,
    };
    Ok(Capture {
        id: row.get(0)?,
        kind,
        source,
        source_title: row.get(3)?,
        source_url: row.get(4)?,
        created_at: row.get(5)?,
        application_id: row.get(6)?,
        analysis: json_from_row(row, 7)?,
        full_page: row.get(8)?,
        archive_format: row
            .get::<_, Option<String>>(9)?
            .as_deref()
            .and_then(ArchiveFormat::parse),
    })
}
