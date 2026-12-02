#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    env, fs,
    io::{self, Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
};

use serde::Deserialize;
use serde_json::{json, Value};
use tracker_core::{
    data_directory, error, CaptureImage, CaptureKind, CaptureSource, NewCapture, PageArchive,
    Result, Store,
};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

const HOST: &str = "com.applicationtracker.capture";
const EXTENSION_ORIGIN: &str = "chrome-extension://kpmghbndhbkfdlpgpdlnilmpkjekkodp/";
const MAX_MESSAGE: usize = 62 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    id: String,
    kind: CaptureKind,
    url: String,
    title: String,
    image: String,
    #[serde(default)]
    page_text: String,
    #[serde(default)]
    page_links: Vec<String>,
    #[serde(default)]
    page_archive: Option<PageArchive>,
    #[serde(default)]
    full_page: bool,
}

fn main() -> std::process::ExitCode {
    let argument = env::args().nth(1);
    let result = match argument.as_deref() {
        Some("--register") => register(),
        Some("--unregister") => unregister(),
        Some(origin) if origin == EXTENSION_ORIGIN => serve(),
        _ => Err(error(
            "This process accepts captures from Application Tracker Capture.",
        )),
    };
    match result {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            std::process::ExitCode::FAILURE
        }
    }
}

fn registry_path() -> String {
    format!(r"Software\Google\Chrome\NativeMessagingHosts\{HOST}")
}

fn host_manifest() -> Result<PathBuf> {
    Ok(data_directory()?.join("chrome-native-host.json"))
}

fn register() -> Result<()> {
    let directory = data_directory()?;
    fs::create_dir_all(directory)?;
    let executable = env::current_exe()?;
    let manifest = host_manifest()?;
    let json = json!({
        "name": HOST,
        "description": "Application Tracker screenshot receiver",
        "path": executable,
        "type": "stdio",
        "allowed_origins": [EXTENSION_ORIGIN]
    });
    fs::write(&manifest, serde_json::to_vec_pretty(&json)?)?;
    let registry = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = registry.create_subkey(registry_path())?;
    key.set_value("", &manifest.display().to_string())?;
    Ok(())
}

fn unregister() -> Result<()> {
    let registry = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(key) = registry.open_subkey(registry_path()) else {
        return Ok(());
    };
    let registered: String = key.get_value("")?;
    let manifest = host_manifest()?;
    let Ok(contents) = fs::read(&manifest) else {
        return Ok(());
    };
    let stored: Value = serde_json::from_slice(&contents)?;
    let current = env::current_exe()?;
    if PathBuf::from(registered) == manifest
        && stored["path"]
            .as_str()
            .is_some_and(|path| PathBuf::from(path) == current)
    {
        registry.delete_subkey(registry_path())?;
        fs::remove_file(manifest)?;
    }
    Ok(())
}

fn serve() -> Result<()> {
    let mut input = io::stdin().lock();
    let response = match read_and_save(&mut input) {
        Ok((id, pending)) => json!({
            "saved": true,
            "id": id,
            "opened": pending && open_review(&id).is_ok()
        }),
        Err(message) => json!({ "saved": false, "error": message.to_string() }),
    };
    let response = serde_json::to_vec(&response)?;
    let mut output = io::stdout().lock();
    output.write_all(&(response.len() as u32).to_le_bytes())?;
    output.write_all(&response)?;
    output.flush()?;
    Ok(())
}

fn read_and_save(input: &mut impl Read) -> Result<(String, bool)> {
    let mut header = [0; 4];
    input.read_exact(&mut header)?;
    let length = u32::from_le_bytes(header) as usize;
    if length > MAX_MESSAGE || length == 0 {
        return Err(error("The capture is too large. Try a smaller screenshot."));
    }
    let mut message = vec![0; length];
    input.read_exact(&mut message)?;
    let request: Request = serde_json::from_slice(&message)?;
    let id = uuid::Uuid::parse_str(&request.id)
        .map_err(|_| error("The capture has an invalid request ID."))?
        .to_string();
    let store = Store::open(&data_directory()?)?;
    store.insert_capture(NewCapture {
        id: id.clone(),
        kind: request.kind,
        source: CaptureSource::Chrome,
        source_title: Some(request.title),
        source_url: Some(request.url),
        image: CaptureImage::from_data_url(&request.image)?,
        page_text: request.page_text,
        page_links: request.page_links,
        page_archive: request.page_archive,
        full_page: request.full_page,
    })?;
    let pending = store
        .capture(&id)
        .is_ok_and(|capture| capture.application_id.is_none());
    Ok((id, pending))
}

fn open_review(id: &str) -> Result<()> {
    let executable = env::current_exe()?.with_file_name("application-tracker.exe");
    Command::new(executable)
        .args(["--capture", id])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    Ok(())
}
