# Application Tracker

A Windows desktop tracker for jobs, internships, programs, and other applications. The tracker stores applications, page text, and screenshots on this device.

## Install and capture

1. Run the Windows installer. It installs Application Tracker for the current Windows user and registers its Chrome capture bridge. Start Application Tracker from the Start menu.
2. In **Settings → Chrome capture**, click **Open extension folder**. In Chrome, open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**. Select the extension folder and pin **Application Tracker Capture** to Chrome’s toolbar.
3. Open a listing and choose **Save opportunity**. The tracker saves a screenshot of the full loaded page and a Chrome MHTML archive, which includes the page and its loaded resources. Chrome may briefly show a debugging banner while it captures. **Page text** shows what the tracker used to suggest a deadline. When an application link is unavailable, it uses the page URL.
4. After submitting, choose **Record submission** on the confirmation page. Select the matching application and confirm to attach the receipt. You can also toggle the **Submitted** checkbox in the application list.

For a saved image, choose **Import image**, drag a PNG, JPEG, or WebP into the tracker, or paste a copied screenshot. Use **Import image → Submission receipt** when the image is proof of submission. Choose **Use link** beside a QR result to fill the application URL. You can save any application with just a title.

If a capture arrives while you are editing another item, find it in **Pending review**. If Chrome cannot reach the desktop app after an install, re-run the installer and check that the extension was loaded from its latest folder.

Use **Save screenshot** or **Save page archive** from a review or a saved capture. Chrome scrolls through the page or its main scrollable area and joins the screenshots, then restores the scroll position. If Chrome cannot capture the whole page, the tracker labels the screenshot as the visible area.

The tracker checks links and similar titles while you review a capture or enter an application. You can attach a capture to the existing record or save a separate application.

Open an application and select **Delete application** to remove it, its saved captures, and its reminders after confirming.

When upgrading from an earlier version, close the old tracker using **Quit** in the tray menu before installing, then reload **Application Tracker Capture** on Chrome’s Extensions page. If your extension was loaded from another folder, load the updated folder shown in Settings.
## Extraction and reminders

- English OCR and QR decoding work offline with the models included in the installer. For an application window, the tracker suggests the closing date and time. A date-only deadline uses end of day in its stated time zone or the Windows time zone if no zone is given. **AoE** uses UTC−12.
- Add your OpenRouter API key in **Settings** to analyze opportunity captures automatically. Requests contain page text and any locally extracted OCR text. OpenRouter retries up to five times for empty or temporary failures. Use **openrouter/free** or choose another model. Windows Credential Manager stores the key. **Analyze with AI** also offers local screenshot analysis with Ollama.
- Unfinished applications can trigger a Windows notification in the final 24 hours before a deadline. Closing the window leaves the tracker in the tray. **Quit** in the tray menu stops reminders. Enable **Start Application Tracker at sign-in** in Settings to run reminders automatically.

The local database lives under **%LOCALAPPDATA%\ApplicationTracker**. Uninstall keeps the database so a reinstall can recover your records.

## Build from source

On x64 Windows, install the stable **x86_64-pc-windows-msvc** Rust toolchain, Microsoft C++ Build Tools with the Windows SDK, WebView2, and Node.js 22 or later. Then run:

```powershell
npm.cmd ci
npm.cmd run installer
```

The installer appears under **src-tauri\target\release\bundle\nsis**. The build fetches and verifies the two OCR model files. Model attribution is included in the installed `models` directory.

For development, run `npm.cmd run desktop`. To test Chrome capture from an installed build, load the packaged extension folder from Settings. Run the automated checks with:

```powershell
npm.cmd run models
cargo test --release -p tracker-core --features ocr --manifest-path src-tauri/Cargo.toml
node --test scripts/chrome-source.test.mjs
npm.cmd run build
```
