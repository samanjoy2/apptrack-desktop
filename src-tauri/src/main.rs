#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod providers;

use std::{
    fs::{self, File},
    io::Read,
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};

use chrono::{Local, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem},
    path::BaseDirectory,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tracker_core::{
    analyze_text, data_directory, normalize_links, read_qr, web_url, Application, ApplicationInput,
    Capture, CaptureImage, CaptureKind, CaptureSource, ChecklistItem, NewCapture, Ocr, Recommender, Status, Store,
    MAX_IMAGE_BYTES,
};

struct Desktop {
    data: PathBuf,
    models: PathBuf,
    ocr: Mutex<Option<Ocr>>,
    focus_capture: Mutex<Option<String>>,
    openrouter_requests: tauri::async_runtime::Mutex<()>,
    categorizing: tauri::async_runtime::Mutex<()>,
}

type CommandResult<T> = Result<T, String>;

impl Desktop {
    fn store(&self) -> CommandResult<Store> {
        Store::open(&self.data).map_err(message)
    }
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Dashboard {
    applications: Vec<Application>,
    pending: Vec<Capture>,
}

#[tauri::command]
fn dashboard(state: State<'_, Desktop>) -> CommandResult<Dashboard> {
    let store = state.store()?;
    Ok(Dashboard {
        applications: store.list_applications().map_err(message)?,
        pending: store.list_captures(None).map_err(message)?,
    })
}

#[tauri::command]
fn take_capture_focus(state: State<'_, Desktop>) -> CommandResult<Option<String>> {
    let mut capture = state.focus_capture.lock().map_err(message)?;
    Ok(capture.take())
}

#[tauri::command]
fn application_captures(state: State<'_, Desktop>, id: String) -> CommandResult<Vec<Capture>> {
    state.store()?.list_captures(Some(&id)).map_err(message)
}

#[tauri::command]
async fn capture_detail(app: AppHandle, id: String) -> CommandResult<Capture> {
    in_background(move || capture_analysis(&app, &id)).await
}

#[tauri::command]
async fn capture_image(app: AppHandle, id: String) -> CommandResult<String> {
    in_background(move || {
        Ok(app
            .state::<Desktop>()
            .store()?
            .capture_image(&id)
            .map_err(message)?
            .data_url())
    })
    .await
}

#[tauri::command]
fn capture_page_text(state: State<'_, Desktop>, id: String) -> CommandResult<String> {
    state
        .store()?
        .page_content(&id)
        .map(|(text, _)| text)
        .map_err(message)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum ExportKind {
    Screenshot,
    PageArchive,
}

#[tauri::command]
async fn export_capture(app: AppHandle, id: String, kind: ExportKind) -> CommandResult<bool> {
    in_background(move || {
        let store = app.state::<Desktop>().store()?;
        let (name, format, extension, bytes) = match kind {
            ExportKind::Screenshot => {
                let image = store.capture_image(&id).map_err(message)?;
                let (format, extension) = match image.mime.as_str() {
                    "image/jpeg" => ("JPEG image", "jpg"),
                    "image/webp" => ("WebP image", "webp"),
                    _ => ("PNG image", "png"),
                };
                ("application-screenshot", format, extension, image.bytes)
            }
            ExportKind::PageArchive => {
                let (format, contents) = store.page_archive(&id).map_err(message)?;
                (
                    "application-page",
                    "Saved page",
                    format.extension(),
                    contents,
                )
            }
        };
        drop(store);
        let mut picker = app
            .dialog()
            .file()
            .add_filter(format, &[extension])
            .set_file_name(format!("{name}.{extension}"));
        if let Some(window) = app.get_webview_window("main") {
            picker = picker.set_parent(&window);
        }
        let Some(path) = picker.blocking_save_file() else {
            return Ok(false);
        };
        fs::write(path.into_path().map_err(message)?, bytes).map_err(message)?;
        Ok(true)
    })
    .await
}

#[tauri::command]
async fn import_image(app: AppHandle, path: PathBuf, kind: CaptureKind) -> CommandResult<String> {
    in_background(move || {
        let mut bytes = Vec::new();
        File::open(path)
            .map_err(message)?
            .take(MAX_IMAGE_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(message)?;
        let image = CaptureImage::new(bytes).map_err(message)?;
        insert_image(&app.state::<Desktop>(), kind, CaptureSource::File, image)
    })
    .await
}

#[tauri::command]
async fn import_clipboard(app: AppHandle, kind: CaptureKind) -> CommandResult<String> {
    in_background(move || {
        let mut clipboard = arboard::Clipboard::new().map_err(message)?;
        let raw = clipboard
            .get_image()
            .map_err(|_| "Copy an image to the clipboard first.".to_string())?;
        let width = u32::try_from(raw.width).map_err(message)?;
        let height = u32::try_from(raw.height).map_err(message)?;
        let image =
            CaptureImage::from_rgba(width, height, raw.bytes.into_owned()).map_err(message)?;
        insert_image(
            &app.state::<Desktop>(),
            kind,
            CaptureSource::Clipboard,
            image,
        )
    })
    .await
}

fn insert_image(
    state: &Desktop,
    kind: CaptureKind,
    source: CaptureSource,
    image: CaptureImage,
) -> CommandResult<String> {
    let id = uuid::Uuid::new_v4().to_string();
    state
        .store()?
        .insert_capture(NewCapture {
            id: id.clone(),
            kind,
            source,
            image,
            source_title: None,
            source_url: None,
            page_text: String::new(),
            page_links: Vec::new(),
            page_archive: None,
            full_page: false,
        })
        .map_err(message)?;
    Ok(id)
}

async fn in_background<T: Send + 'static>(
    work: impl FnOnce() -> CommandResult<T> + Send + 'static,
) -> CommandResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(message)?
}

fn capture_analysis(app: &AppHandle, id: &str) -> CommandResult<Capture> {
    let state = app.state::<Desktop>();
    let store = state.store()?;
    let mut capture = store.capture(id).map_err(message)?;
    let chrome = matches!(capture.source, CaptureSource::Chrome);
    let (page_text, page_links) = store.page_content(id).map_err(message)?;
    if chrome && providers::enough_text(&page_text) {
        let mut analysis = analyze_text(page_text, Vec::new(), capture.source_title.as_deref());
        analysis.links = normalize_links(page_links.iter().map(String::as_str));
        analysis.text.clear();
        store.set_analysis(id, &analysis).map_err(message)?;
        return store.capture(id).map_err(message);
    }

    if let Some(analysis) = capture
        .analysis
        .as_mut()
        .filter(|analysis| !chrome || !analysis.text.trim().is_empty() || analysis.ocr_attempted)
    {
        if !analysis.ocr_attempted {
            let deadlines = tracker_core::deadline_suggestions(&analysis.text);
            analysis.deadline = deadlines.deadline;
            analysis.deadline_evidence = deadlines.evidence;
            analysis.ocr_attempted = true;
            store.set_analysis(id, analysis).map_err(message)?;
        }
        return Ok(capture);
    }

    let mut engine = state.ocr.lock().map_err(message)?;
    let capture = store.capture(id).map_err(message)?;
    if capture
        .analysis
        .as_ref()
        .is_some_and(|analysis| analysis.ocr_attempted)
    {
        return Ok(capture);
    }
    let image = store.capture_image(id).map_err(message)?;
    let (text, qr_codes, ocr_error) = match image.decode() {
        Ok(image) => {
            let qr_codes = read_qr(&image);
            let text = (|| {
                if engine.is_none() {
                    *engine = Some(Ocr::load(&state.models)?);
                }
                engine.as_ref().expect("OCR initialized").read(&image)
            })();
            match text {
                Ok(text) => (text, qr_codes, None),
                Err(error) => (String::new(), qr_codes, Some(message(error))),
            }
        }
        Err(error) => (String::new(), Vec::new(), Some(message(error))),
    };
    let source = capture.source_title.as_deref();
    let mut analysis = analyze_text(text, qr_codes, source);
    if chrome && !page_text.trim().is_empty() {
        let page = analyze_text(page_text, Vec::new(), source);
        analysis.title = page.title.or(analysis.title);
        analysis.organization = page.organization.or(analysis.organization);
        analysis.deadline = page.deadline.or(analysis.deadline);
        for evidence in page.deadline_evidence {
            if !analysis.deadline_evidence.contains(&evidence) {
                analysis.deadline_evidence.push(evidence);
            }
        }
    }
    if !page_links.is_empty() {
        analysis.links = normalize_links(
            page_links
                .iter()
                .chain(analysis.links.iter())
                .map(String::as_str),
        );
    }
    analysis.ocr_error = ocr_error;
    analysis.ocr_attempted = true;
    store.set_analysis(id, &analysis).map_err(message)?;
    store.capture(id).map_err(message)
}

#[tauri::command]
fn save_application(
    state: State<'_, Desktop>,
    id: Option<String>,
    capture_id: Option<String>,
    input: ApplicationInput,
) -> CommandResult<String> {
    state
        .store()?
        .save_application(id.as_deref(), capture_id.as_deref(), input)
        .map_err(message)
}

#[tauri::command]
fn attach_capture(
    state: State<'_, Desktop>,
    capture_id: String,
    application_id: String,
) -> CommandResult<()> {
    state
        .store()?
        .attach_capture(&capture_id, &application_id)
        .map_err(message)
}

#[tauri::command]
fn record_submission(
    state: State<'_, Desktop>,
    capture_id: String,
    application_id: String,
) -> CommandResult<()> {
    state
        .store()?
        .record_submission(&capture_id, &application_id)
        .map_err(message)
}

#[tauri::command]
async fn match_receipt(
    app: AppHandle,
    id: String,
    refinement: Option<providers::Refinement>,
) -> CommandResult<providers::ReceiptMatch> {
    let request = in_background(move || {
        providers::prepare_receipt(app.state::<Desktop>().store()?, &id, refinement)
    })
    .await?;
    Ok(providers::match_receipt(request).await)
}

#[tauri::command]
fn record_new_submission(
    state: State<'_, Desktop>,
    capture_id: String,
    input: ApplicationInput,
) -> CommandResult<String> {
    state
        .store()?
        .record_new_submission(&capture_id, input)
        .map_err(message)
}

/// Gives every uncategorized application a category, reusing existing ones where they fit.
#[tauri::command]
async fn categorize_missing(app: AppHandle) -> CommandResult<usize> {
    let state = app.state::<Desktop>();
    let Ok(_running) = state.categorizing.try_lock() else {
        return Ok(0);
    };
    let handle = app.clone();
    let Some(request) =
        in_background(move || providers::prepare_categories(handle.state::<Desktop>().store()?))
            .await?
    else {
        return Ok(0);
    };
    let assignments = providers::categorize(request).await;
    let handle = app.clone();
    in_background(move || {
        handle
            .state::<Desktop>()
            .store()?
            .set_categories(&assignments, false)
            .map_err(message)
    })
    .await
}

#[tauri::command]
fn set_category(state: State<'_, Desktop>, ids: Vec<String>, category: String) -> CommandResult<usize> {
    let assignments: Vec<(String, String)> = ids.into_iter().map(|id| (id, category.clone())).collect();
    state
        .store()?
        .set_categories(&assignments, true)
        .map_err(message)
}

#[tauri::command]
fn rename_category(state: State<'_, Desktop>, from: String, to: String) -> CommandResult<usize> {
    state.store()?.rename_category(&from, &to).map_err(message)
}

#[tauri::command]
fn set_checklist(state: State<'_, Desktop>, id: String, items: Vec<ChecklistItem>) -> CommandResult<()> {
    state.store()?.set_checklist(&id, &items).map_err(message)
}

#[tauri::command]
fn set_recommenders(state: State<'_, Desktop>, id: String, items: Vec<Recommender>) -> CommandResult<()> {
    state.store()?.set_recommenders(&id, &items).map_err(message)
}

#[tauri::command]
fn set_outcome(state: State<'_, Desktop>, id: String, outcome: Option<String>) -> CommandResult<()> {
    state.store()?.set_outcome(&id, outcome.as_deref()).map_err(message)
}

#[tauri::command]
async fn search_saved_text(app: AppHandle, query: String) -> CommandResult<Vec<String>> {
    in_background(move || {
        app.state::<Desktop>()
            .store()?
            .search_saved_text(&query)
            .map_err(message)
    })
    .await
}

/// Saves a full backup (database with screenshots) plus a CSV into a folder the user picks.
#[tauri::command]
async fn export_backup(app: AppHandle) -> CommandResult<Option<String>> {
    in_background(move || {
        let mut picker = app.dialog().file().set_title("Choose a folder for the backup");
        if let Some(window) = app.get_webview_window("main") {
            picker = picker.set_parent(&window);
        }
        let Some(folder) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let folder = folder.into_path().map_err(message)?;
        let stamp = Local::now().format("%Y-%m-%d-%H%M").to_string();
        let store = app.state::<Desktop>().store()?;
        store
            .backup_to(&folder.join(format!("ApplicationTracker-backup-{stamp}.sqlite3")))
            .map_err(message)?;
        fs::write(
            folder.join(format!("ApplicationTracker-applications-{stamp}.csv")),
            format!("\u{feff}{}", store.export_csv().map_err(message)?),
        )
        .map_err(message)?;
        Ok(Some(folder.display().to_string()))
    })
    .await
}

/// Replaces all data with a backup. The current data is kept as a safety copy in the data folder.
#[tauri::command]
async fn restore_backup(app: AppHandle) -> CommandResult<Option<usize>> {
    in_background(move || {
        let mut picker = app
            .dialog()
            .file()
            .set_title("Choose an Application Tracker backup")
            .add_filter("Application Tracker backup", &["sqlite3"]);
        if let Some(window) = app.get_webview_window("main") {
            picker = picker.set_parent(&window);
        }
        let Some(file) = picker.blocking_pick_file() else {
            return Ok(None);
        };
        let file = file.into_path().map_err(message)?;
        let state = app.state::<Desktop>();
        let safety = state.data.join(format!(
            "before-restore-{}.sqlite3",
            Local::now().format("%Y-%m-%d-%H%M%S")
        ));
        let count = state
            .store()?
            .restore_from(&file, &safety)
            .map_err(message)?;
        Ok(Some(count))
    })
    .await
}

/// Saves calendar events (.ics) and opens them so the default calendar app can import them.
#[tauri::command]
async fn save_calendar(app: AppHandle, file_name: String, contents: String) -> CommandResult<bool> {
    if !contents.starts_with("BEGIN:VCALENDAR") || contents.len() > 2_000_000 {
        return Err("That calendar file is not valid.".into());
    }
    in_background(move || {
        let safe: String = file_name
            .chars()
            .map(|c| if c.is_alphanumeric() || c == '-' || c == ' ' { c } else { '-' })
            .take(80)
            .collect();
        let mut picker = app
            .dialog()
            .file()
            .add_filter("Calendar event", &["ics"])
            .set_file_name(format!("{}.ics", safe.trim()));
        if let Some(window) = app.get_webview_window("main") {
            picker = picker.set_parent(&window);
        }
        let Some(path) = picker.blocking_save_file() else {
            return Ok(false);
        };
        let path = path.into_path().map_err(message)?;
        fs::write(&path, contents).map_err(message)?;
        let _ = app.opener().open_path(path.display().to_string(), None::<&str>);
        Ok(true)
    })
    .await
}

#[tauri::command]
async fn refine_analysis(
    app: AppHandle,
    id: String,
    refinement: providers::Refinement,
) -> CommandResult<providers::Suggestion> {
    let request = in_background(move || {
        providers::prepare_refine(app.state::<Desktop>().store()?, &id, refinement)
    })
    .await?;
    providers::refine_analysis(request).await
}

#[tauri::command]
async fn progress_from_capture(
    app: AppHandle,
    capture_id: String,
    application_id: String,
    refinement: Option<providers::Refinement>,
) -> CommandResult<providers::ProgressUpdate> {
    let request = in_background(move || {
        providers::prepare_progress(
            app.state::<Desktop>().store()?,
            &capture_id,
            &application_id,
            refinement,
        )
    })
    .await?;
    Ok(providers::progress_update(request).await)
}

#[tauri::command]
async fn suggest_category(
    app: AppHandle,
    ids: Vec<String>,
    instruction: String,
) -> CommandResult<String> {
    let (categories, titles, ai) = in_background(move || {
        let store = app.state::<Desktop>().store()?;
        let categories = store
            .categories()
            .map_err(message)?
            .into_iter()
            .map(|(name, _)| name)
            .collect::<Vec<_>>();
        let titles = store
            .list_applications()
            .map_err(message)?
            .into_iter()
            .filter(|item| ids.contains(&item.id))
            .map(|item| item.title)
            .collect::<Vec<_>>();
        Ok((categories, titles, providers::ai_target_for(&store)?))
    })
    .await?;
    providers::suggest_category(categories, titles, instruction, ai).await
}

#[tauri::command]
fn discard_capture(state: State<'_, Desktop>, id: String) -> CommandResult<()> {
    state.store()?.discard_capture(&id).map_err(message)
}

#[tauri::command]
fn delete_application(state: State<'_, Desktop>, id: String) -> CommandResult<()> {
    state.store()?.delete_application(&id).map_err(message)
}

#[tauri::command]
fn merge_applications(
    state: State<'_, Desktop>,
    keep: String,
    duplicates: Vec<String>,
) -> CommandResult<()> {
    state
        .store()?
        .merge_applications(&keep, &duplicates)
        .map_err(message)
}

#[tauri::command]
fn set_status(state: State<'_, Desktop>, id: String, status: Status) -> CommandResult<()> {
    state.store()?.set_status(&id, status).map_err(message)
}

#[tauri::command]
fn set_submitted(state: State<'_, Desktop>, id: String, submitted: bool) -> CommandResult<()> {
    state
        .store()?
        .set_submitted(&id, submitted)
        .map_err(message)
}

#[tauri::command]
fn open_link(app: AppHandle, url: String) -> CommandResult<()> {
    let url = web_url(&url).ok_or("This link is not a valid web address.")?;
    app.opener()
        .open_url(url.to_string(), None::<&str>)
        .map_err(message)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    ollama_model: String,
    open_router_model: String,
    start_at_sign_in: bool,
    #[serde(default)]
    has_open_router_key: bool,
    #[serde(default)]
    reminders: tracker_core::ReminderSettings,
}

#[tauri::command]
fn settings(app: AppHandle, state: State<'_, Desktop>) -> CommandResult<Settings> {
    let store = state.store()?;
    Ok(Settings {
        ollama_model: store
            .preference("ollama_model")
            .map_err(message)?
            .unwrap_or_else(|| providers::DEFAULT_OLLAMA.into()),
        open_router_model: store
            .preference("openrouter_model")
            .map_err(message)?
            .unwrap_or_else(|| providers::DEFAULT_OPEN_ROUTER.into()),
        start_at_sign_in: app.autolaunch().is_enabled().map_err(message)?,
        has_open_router_key: providers::has_key()?,
        reminders: store.reminder_settings().map_err(message)?,
    })
}

#[tauri::command]
fn test_notification(app: AppHandle) -> CommandResult<()> {
    if notify(
        &app,
        "Notifications are working",
        "Deadline reminders will look like this. Click one to open the application.",
        NotificationTarget { application_id: None, view: None },
    ) {
        Ok(())
    } else {
        Err("Windows didn't show the notification. Check that notifications are on in Windows Settings → System → Notifications.".into())
    }
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, Desktop>,
    input: Settings,
    api_key: Option<String>,
) -> CommandResult<Settings> {
    let ollama = providers::validate_model(input.ollama_model, providers::DEFAULT_OLLAMA)?;
    let router =
        providers::validate_model(input.open_router_model, providers::DEFAULT_OPEN_ROUTER)?;
    providers::save_key(api_key.as_deref())?;
    let store = state.store()?;
    store
        .set_preference("ollama_model", &ollama)
        .map_err(message)?;
    store
        .set_preference("openrouter_model", &router)
        .map_err(message)?;
    store
        .set_reminder_settings(&input.reminders)
        .map_err(message)?;
    let autostart = app.autolaunch();
    if input.start_at_sign_in != autostart.is_enabled().map_err(message)? {
        if input.start_at_sign_in {
            autostart.enable().map_err(message)?;
        } else {
            autostart.disable().map_err(message)?;
        }
    }
    settings(app, state)
}

#[tauri::command]
async fn analyze_with_provider(
    app: AppHandle,
    id: String,
    provider: providers::Provider,
) -> CommandResult<providers::Suggestion> {
    if matches!(provider, providers::Provider::OpenRouter) {
        return openrouter_suggestion(app, id, false)
            .await?
            .ok_or_else(|| "Add your OpenRouter API key in Settings first.".to_string());
    }
    let request =
        in_background(move || providers::prepare(app.state::<Desktop>().store()?, &id, provider))
            .await?;
    providers::analyze(request).await
}

#[tauri::command]
async fn analyze_automatically(
    app: AppHandle,
    id: String,
) -> CommandResult<Option<providers::Suggestion>> {
    openrouter_suggestion(app, id, true).await
}

enum OpenRouterAnalysis {
    Skip,
    Cached(providers::Suggestion),
    Request(String, providers::AnalysisRequest),
}

async fn openrouter_suggestion(
    app: AppHandle,
    id: String,
    automatic: bool,
) -> CommandResult<Option<providers::Suggestion>> {
    let state = app.state::<Desktop>();
    let _request_gate = state.openrouter_requests.lock().await;
    let handle = app.clone();
    let capture_id = id.clone();
    let work = in_background(move || {
        let store = handle.state::<Desktop>().store()?;
        if !providers::has_key()? {
            return Ok(OpenRouterAnalysis::Skip);
        }
        let model = store
            .preference("openrouter_model")
            .map_err(message)?
            .unwrap_or_else(|| providers::DEFAULT_OPEN_ROUTER.to_string());
        let cache_key = format!("text-v3:{model}");
        if automatic {
            let capture = store.capture(&capture_id).map_err(message)?;
            if capture.application_id.is_some() || !matches!(capture.kind, CaptureKind::Opportunity)
            {
                return Ok(OpenRouterAnalysis::Skip);
            }
            if let Some(cached) = store
                .ai_suggestion(&capture_id, &cache_key)
                .map_err(message)?
            {
                if let Ok(suggestion) = serde_json::from_str(&cached) {
                    return Ok(OpenRouterAnalysis::Cached(suggestion));
                }
            }
        }
        let request = providers::prepare(store, &capture_id, providers::Provider::OpenRouter)?;
        Ok(OpenRouterAnalysis::Request(cache_key, request))
    })
    .await?;
    match work {
        OpenRouterAnalysis::Skip => Ok(None),
        OpenRouterAnalysis::Cached(suggestion) => Ok(Some(suggestion)),
        OpenRouterAnalysis::Request(model, request) => {
            let suggestion = providers::analyze(request).await?;
            let serialized = serde_json::to_string(&suggestion).map_err(message)?;
            let data = state.data.clone();
            in_background(move || {
                Store::open(&data)
                    .map_err(message)?
                    .set_ai_suggestion(&id, &model, &serialized)
                    .map_err(message)
            })
            .await?;
            Ok(Some(suggestion))
        }
    }
}

fn resource_folder(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let path = app.path().resolve(name, BaseDirectory::Resource).ok()?;
    if path.is_dir() {
        return Some(path);
    }
    #[cfg(debug_assertions)]
    {
        let project = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let path = if name == "chrome-extension" {
            project.join("..").join(name)
        } else {
            project.join(name)
        };
        if path.is_dir() {
            return Some(path);
        }
    }
    None
}

#[tauri::command]
fn open_extension_folder(app: AppHandle) -> CommandResult<()> {
    let path = resource_folder(&app, "chrome-extension")
        .ok_or("The Chrome extension folder is missing. Reinstall Application Tracker.")?;
    app.opener()
        .open_path(path.display().to_string(), None::<&str>)
        .map_err(message)
}

fn requested_capture(arguments: &[String]) -> Option<String> {
    let value = arguments
        .windows(2)
        .find(|pair| pair[0] == "--capture")?
        .get(1)?;
    uuid::Uuid::parse_str(value).ok().map(|id| id.to_string())
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// What the window should show when a notification is clicked.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NotificationTarget {
    application_id: Option<String>,
    view: Option<&'static str>,
}

/// Shows a Windows toast; clicking it brings the tracker forward and opens the target.
/// Falls back to the notification plugin (not clickable) if the toast API is unavailable.
fn notify(app: &AppHandle, title: &str, body: &str, target: NotificationTarget) -> bool {
    #[cfg(windows)]
    {
        use tauri_winrt_notification::{Sound, Toast};
        // Installed builds have a registered app ID; development builds borrow PowerShell's.
        let installed = tauri::utils::platform::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|dir| dir.display().to_string()))
            .is_some_and(|dir| !dir.ends_with("target\\debug") && !dir.ends_with("target\\release"));
        let identifier = app.config().identifier.clone();
        let app_id = if installed { identifier.as_str() } else { Toast::POWERSHELL_APP_ID };
        let handle = app.clone();
        let shown = Toast::new(app_id)
            .title(title)
            .text1(body)
            .sound(Some(Sound::Default))
            .on_activated(move |_| {
                show_window(&handle);
                let _ = handle.emit("notification-open", target.clone());
                Ok(())
            })
            .show();
        if shown.is_ok() {
            return true;
        }
    }
    #[cfg(not(windows))]
    let _ = target;
    app.notification().builder().title(title).body(body).show().is_ok()
}

fn when(deadline_at: i64, now: i64) -> String {
    let clock = Local
        .timestamp_opt(deadline_at, 0)
        .single()
        .map(|time| time.format("%H:%M").to_string())
        .unwrap_or_default();
    let date = Local
        .timestamp_opt(deadline_at, 0)
        .single()
        .map(|time| time.format("%a %b %e").to_string())
        .unwrap_or_default();
    let remaining = deadline_at - now;
    if remaining < 0 {
        let days = (-remaining) / 86_400;
        return if days == 0 { format!("closed today at {clock}") } else { format!("closed {days}d ago") };
    }
    let hours = (remaining + 1_799) / 3_600;
    if remaining < 90 * 60 {
        format!("due in {} min ({clock})", (remaining + 59) / 60)
    } else if remaining < 36 * 3_600 {
        format!("due in {hours} hours ({clock})")
    } else {
        format!("due in {} days ({date}, {clock})", (remaining + 43_199) / 86_400)
    }
}

fn stage_label(stage: i64) -> &'static str {
    match stage {
        20_160 => "2 weeks left",
        10_080 => "1 week left",
        4_320 => "3 days left",
        1_440 => "Due tomorrow",
        180 => "Due in 3 hours",
        60 => "Due within the hour",
        _ => "Deadline passed",
    }
}

fn send_deadline_reminders(app: AppHandle) {
    std::thread::spawn(move || loop {
        if let Ok(mut store) = app.state::<Desktop>().store() {
            let now = Utc::now().timestamp();
            let settings = store.reminder_settings().unwrap_or_default();
            if let Ok(alerts) = store.claim_alerts(now, &settings) {
                if alerts.len() > 3 {
                    // Several at once (e.g. right after install): one grouped toast instead of a flood.
                    let lines: Vec<String> = alerts
                        .iter()
                        .take(4)
                        .map(|alert| format!("{} · {}", alert.title, when(alert.deadline_at, now)))
                        .collect();
                    let shown = notify(
                        &app,
                        &format!("{} application deadlines need attention", alerts.len()),
                        &lines.join("\n"),
                        NotificationTarget { application_id: None, view: Some("week") },
                    );
                    if !shown {
                        alerts.iter().for_each(|alert| { let _ = store.drop_alert(alert); });
                    }
                } else {
                    for alert in alerts {
                        let overdue = alert.stage_minutes == tracker_core::OVERDUE_STAGE;
                        let body = if overdue {
                            format!("{} · {}. Mark it submitted if you applied.", alert.title, when(alert.deadline_at, now))
                        } else {
                            format!("{} · {}", alert.title, when(alert.deadline_at, now))
                        };
                        let shown = notify(
                            &app,
                            stage_label(alert.stage_minutes),
                            &body,
                            NotificationTarget { application_id: Some(alert.application_id.clone()), view: None },
                        );
                        if !shown {
                            let _ = store.drop_alert(&alert);
                        }
                    }
                }
            }
            if let Ok(nudges) = store.claim_recommender_nudges(now) {
                for (alert, names) in nudges {
                    let who = match names.as_slice() {
                        [one] => one.clone(),
                        [first, second] => format!("{first} and {second}"),
                        [first, rest @ ..] => format!("{first} and {} others", rest.len()),
                        [] => continue,
                    };
                    let shown = notify(
                        &app,
                        "Recommendation letters pending",
                        &format!("Nudge {who}: {} is {}.", alert.title, when(alert.deadline_at, now)),
                        NotificationTarget { application_id: Some(alert.application_id.clone()), view: None },
                    );
                    if !shown {
                        let _ = store.drop_alert(&alert);
                    }
                }
            }
            send_daily_summary(&app, &store, &settings, now);
        }
        std::thread::sleep(Duration::from_secs(30));
    });
}

fn send_daily_summary(app: &AppHandle, store: &Store, settings: &tracker_core::ReminderSettings, now: i64) {
    use chrono::Timelike;
    if !settings.daily_summary {
        return;
    }
    let local = Local::now();
    let today = local.format("%Y-%m-%d").to_string();
    if local.hour() < settings.summary_hour
        || store.preference("summary_sent").ok().flatten().as_deref() == Some(today.as_str())
    {
        return;
    }
    let Ok(digest) = store.digest(now) else { return };
    let _ = store.set_preference("summary_sent", &today);
    if digest.upcoming.is_empty() && digest.overdue.is_empty() {
        return;
    }
    let mut title = match digest.upcoming.len() {
        0 => String::from("No deadlines this week"),
        1 => String::from("1 deadline this week"),
        count => format!("{count} deadlines this week"),
    };
    if !digest.overdue.is_empty() {
        title.push_str(&format!(" · {} overdue", digest.overdue.len()));
    }
    let lines: Vec<String> = digest
        .upcoming
        .iter()
        .chain(digest.overdue.iter())
        .take(4)
        .map(|item| format!("{} · {}", item.title, when(item.deadline_at, now)))
        .collect();
    if !notify(app, &title, &lines.join("\n"), NotificationTarget { application_id: None, view: Some("week") }) {
        let _ = store.set_preference("summary_sent", "");
    }
}

fn main() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, arguments, _| {
            let capture = requested_capture(&arguments);
            if let Some(id) = capture {
                if let Ok(mut focus) = app.state::<Desktop>().focus_capture.lock() {
                    *focus = Some(id);
                }
                let _ = app.emit("capture-ready", ());
            }
            if !arguments.iter().any(|argument| argument == "--background") {
                show_window(app);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .args(["--background"])
                .build(),
        )
        .setup(|app| {
            let arguments: Vec<_> = std::env::args().collect();
            let models = resource_folder(app.handle(), "models").unwrap_or_default();
            app.manage(Desktop {
                data: data_directory()?,
                models,
                ocr: Mutex::new(None),
                focus_capture: Mutex::new(requested_capture(&arguments)),
                openrouter_requests: tauri::async_runtime::Mutex::new(()),
                categorizing: tauri::async_runtime::Mutex::new(()),
            });
            let open =
                MenuItem::with_id(app, "open", "Open Application Tracker", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::with_id("application-tracker")
                .menu(&menu)
                .tooltip("Application Tracker")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        show_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            tray.build(app)?;
            if !arguments.iter().any(|argument| argument == "--background") {
                show_window(app.handle());
            }
            send_deadline_reminders(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            dashboard,
            take_capture_focus,
            application_captures,
            capture_detail,
            capture_image,
            capture_page_text,
            export_capture,
            import_image,
            import_clipboard,
            save_application,
            attach_capture,
            discard_capture,
            delete_application,
            merge_applications,
            record_submission,
            record_new_submission,
            match_receipt,
            test_notification,
            categorize_missing,
            set_category,
            rename_category,
            set_checklist,
            set_recommenders,
            set_outcome,
            search_saved_text,
            export_backup,
            restore_backup,
            save_calendar,
            refine_analysis,
            progress_from_capture,
            suggest_category,
            set_status,
            set_submitted,
            open_link,
            settings,
            save_settings,
            analyze_with_provider,
            analyze_automatically,
            open_extension_folder,
        ])
        .run(tauri::generate_context!());
    if let Err(error) = result {
        eprintln!("{error}");
    }
}
