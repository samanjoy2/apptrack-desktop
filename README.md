<p align="center">
  <img src="docs/banner.png" alt="Application Tracker: every application, every deadline" width="100%" />
</p>

<h1 align="center">Application Tracker</h1>

<p align="center">
  <b>The calm way to manage jobs, internships, scholarships and programs on Windows.</b><br />
  Save a listing from Chrome in one click, track documents and recommendation letters,<br />
  and get reminded before every deadline. All of it stays on your PC.
</p>

<p align="center">
  <a href="https://github.com/samanjoy2/apptrack-desktop/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/samanjoy2/apptrack-desktop?style=flat-square&color=5b6bff&label=release" /></a>
  <a href="https://github.com/samanjoy2/apptrack-desktop/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/samanjoy2/apptrack-desktop/total?style=flat-square&color=7a5cff" /></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4?style=flat-square" />
  <img alt="Built with Tauri 2" src="https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61dafb?style=flat-square" />
  <img alt="Local first" src="https://img.shields.io/badge/data-stays%20on%20your%20PC-22a35a?style=flat-square" />
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/samanjoy2/apptrack-desktop?style=flat-square&color=8e8e98" /></a>
</p>

<p align="center">
  <a href="https://github.com/samanjoy2/apptrack-desktop/releases/latest"><b>⬇ Download for Windows</b></a>
  &nbsp;·&nbsp; <a href="#-features">Features</a>
  &nbsp;·&nbsp; <a href="#-screenshots">Screenshots</a>
  &nbsp;·&nbsp; <a href="#-get-started">Get started</a>
  &nbsp;·&nbsp; <a href="#-faq">FAQ</a>
</p>

<br />

<p align="center">
  <img src="docs/theme-switch.gif" alt="Application Tracker switching between dark and light mode with a circular reveal" width="100%" />
</p>

<p align="center"><sub>One click switches between dark and light. Shown with sample data.</sub></p>

---

## Why Application Tracker?

Applying to things means juggling dozens of tabs, PDFs, portals and closing dates in different time zones. Spreadsheets go stale and listings disappear the week you need them.

Application Tracker keeps **one living record per opportunity**: a full-page copy of the listing, the deadline in your time zone, the documents you still need, who's writing your letters, and what happened after you applied.

- **Capture, don't copy-paste.** One click in Chrome saves the whole page, a screenshot and an archive, and suggests the title and deadline.
- **Never miss a closing date.** Windows reminders two weeks, a week, a day or an hour before a deadline. You choose.
- **Private by design.** No account and no cloud. Your applications live in a local database on your PC.

---

## ✨ Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📥 One-click Chrome capture</h3>
      Save any listing with the toolbar button. The tracker stores a screenshot of the full page plus an MHTML archive, so you keep it even after the posting is taken down.
    </td>
    <td width="50%" valign="top">
      <h3>⏰ Deadline intelligence</h3>
      Offline OCR and QR decoding read closing dates and time zones from the page, including <i>AoE</i>. Date-only deadlines count to the end of that day.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>📊 A dashboard that tells you what's next</h3>
      Overview cards, a pipeline from <i>To apply</i> to <i>Heard back</i>, results charts, and a <b>Next up</b> panel with your most urgent application and how many documents are ready.
    </td>
    <td valign="top">
      <h3>✅ Documents and letters</h3>
      A checklist per application and recommendation-letter tracking (asked, agreed, submitted) with nudges while letters are outstanding.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>🤖 Optional AI summaries</h3>
      Bring an OpenRouter key and new captures are summarized automatically: title, deadline, eligibility and required documents. Or analyze screenshots locally with Ollama.
    </td>
    <td valign="top">
      <h3>🧾 Proof of submission</h3>
      Click <b>Record submission</b> on a confirmation page and the receipt is matched to the right application and marked submitted.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>📅 Calendar in one click</h3>
      <b>Add to Google Calendar</b> opens a ready-made event in your browser, or download an <code>.ics</code> file with reminders a week and a day before.
    </td>
    <td valign="top">
      <h3>🧠 Smart housekeeping</h3>
      Automatic categories, duplicate detection with one-click merge, search across saved page text, bulk actions, and backups to a folder or CSV.
    </td>
  </tr>
</table>

### Feels like a native app

- **Built for Windows 11:** a custom title bar, rounded corners, tray icon, notifications, and it can start at sign-in.
- **Light and dark mode** with a circular reveal when you switch, plus your choice of accent color.
- **Smooth everywhere:** cards ease in, numbers count up, charts draw themselves, and highlights slide between tabs. It respects Windows' *reduce animations* setting.
- **Panels that get out of the way:** hide the sidebar or the Next up panel, and on smaller windows they become slide-in drawers.
- **Keyboard friendly:** <kbd>Ctrl</kbd>+<kbd>N</kbd> new, <kbd>Ctrl</kbd>+<kbd>I</kbd> import, <kbd>Ctrl</kbd>+<kbd>F</kbd> search, <kbd>Ctrl</kbd>+<kbd>V</kbd> paste a screenshot, <kbd>Del</kbd> delete, plus right-click menus on everything.

---

## 📸 Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dashboard-light.png" alt="Dashboard in light mode" /></td>
    <td width="50%"><img src="docs/screenshots/dashboard-dark.png" alt="Dashboard in dark mode" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Dashboard:</b> overview, pipeline, results and what's next</sub></td>
    <td align="center"><sub><b>Dark mode</b> with your choice of accent color</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/list-dark.png" alt="Application list in dark mode" /></td>
    <td width="50%"><img src="docs/screenshots/details.png" alt="Application details with document checklist and letters" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Every application at a glance:</b> deadlines, readiness and status</sub></td>
    <td align="center"><sub><b>Details:</b> checklist, letters, links and calendar</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/drawer.png" alt="Next up panel as a drawer on a smaller window" /></td>
    <td>
      <p align="center">
        <img src="docs/screenshots/popup-light.png" alt="Chrome extension popup, light" width="47%" />
        &nbsp;
        <img src="docs/screenshots/popup-dark.png" alt="Chrome extension popup, dark" width="47%" />
      </p>
    </td>
  </tr>
  <tr>
    <td align="center"><sub><b>Small window?</b> Panels slide in as drawers</sub></td>
    <td align="center"><sub><b>Chrome extension:</b> save a listing or a receipt</sub></td>
  </tr>
</table>

---

## 🔄 How it works

| 1. Capture | 2. Review | 3. Track |
| :-- | :-- | :-- |
| Open a listing in Chrome and click **Save opportunity**. Or import a screenshot, paste one, or add an application by hand. | The tracker suggests the title, organization, link and deadline from the page. Confirm or correct it, or ask the AI to fix something. | Work through the checklist, chase letters, mark it submitted and record the result. Reminders handle the rest. |

---

## 🚀 Get started

### Install

1. Download **`Application Tracker_x.y.z_x64-setup.exe`** from the [latest release](https://github.com/samanjoy2/apptrack-desktop/releases/latest) and run it. It installs for your Windows user only, with no admin rights needed, and registers the Chrome capture bridge.
2. Start **Application Tracker** from the Start menu.

> Upgrading? Right-click the tray icon and choose **Quit** before installing, then reload the extension in Chrome (step 3 below).

### Connect Chrome

1. In the app, open **Settings → Chrome capture** and click **Open extension folder**.
2. In Chrome, go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select that folder.
3. Pin **Application Tracker Capture** to the toolbar. When you upgrade the app, click the extension's reload button on this page.

Now open any listing and click **Save opportunity**. After you apply, open the confirmation page and click **Record submission**.

### Add AI (optional)

Paste an [OpenRouter](https://openrouter.ai) API key in **Settings → AI analysis**. The key is stored in Windows Credential Manager. Use `openrouter/free` for free routing; other models may cost money. Requests contain the page text and any OCR text. To analyze screenshots locally instead, install [Ollama](https://ollama.com) with a vision model and choose **Analyze with AI → Ollama**.

---

## 🔒 Privacy

- **No account and no telemetry.** Applications, screenshots, page archives and settings are stored in `%LOCALAPPDATA%\ApplicationTracker` on your PC.
- **OCR and QR decoding run offline,** using models bundled with the installer.
- **AI is opt-in.** Nothing is sent anywhere unless you add an OpenRouter key or use a local Ollama model.
- **Uninstalling keeps your database,** so reinstalling brings your records back. **Settings → Backup** exports everything plus a CSV for Excel or Google Sheets.

---

## ❓ FAQ

<details>
<summary><b>Chrome says it can't reach the desktop app.</b></summary>

Re-run the installer (it re-registers the Chrome bridge) and make sure the extension was loaded from the folder shown in **Settings → Chrome capture**. If you loaded it from somewhere else before, load the folder shown there instead.
</details>

<details>
<summary><b>A capture arrived while I was editing something. Where did it go?</b></summary>

It waits in **Pending review**. Open it there whenever you're ready.
</details>

<details>
<summary><b>The screenshot only shows part of the page.</b></summary>

Chrome scrolls through the page, or its main scrollable area, and joins the pieces. If it can't capture the whole page, the tracker labels the screenshot as the visible area. The MHTML archive still has the full page.
</details>

<details>
<summary><b>How are deadlines without a time handled?</b></summary>

A date-only deadline counts until the end of that day in its stated time zone, or your Windows time zone if none is given. **AoE** (Anywhere on Earth) is treated as UTC−12.
</details>

<details>
<summary><b>When do reminders appear?</b></summary>

As Windows notifications, at the times you choose in **Settings → Reminders** (2 weeks, 1 week, 3 days, 1 day, 3 hours or 1 hour before), plus an optional morning summary. Closing the window keeps the tracker in the tray; **Quit** in the tray menu stops reminders. Turn on **Start Application Tracker at sign-in** so reminders always run. If the PC was off, you get only the most urgent reminder, not a backlog. Submitted applications are never reminded.
</details>

<details>
<summary><b>I saved the same opportunity twice.</b></summary>

The tracker checks links and similar titles. When it spots a likely duplicate it shows a banner. Choose which one to keep, and merging moves every capture onto it and fills in missing details.
</details>

<details>
<summary><b>How do I delete an application?</b></summary>

Open it and choose **Delete application**, or select rows and press <kbd>Del</kbd>. This removes its captures and reminders too, after you confirm.
</details>

---

## 🛠 Build from source

**Requirements (x64 Windows):** the stable `x86_64-pc-windows-msvc` Rust toolchain, Microsoft C++ Build Tools with the Windows SDK, WebView2, and Node.js 22 or later.

```powershell
npm.cmd ci
npm.cmd run installer      # fetches and verifies the OCR models, then builds the NSIS installer
```

The installer appears in `src-tauri\target\release\bundle\nsis`. Model attribution is included in the installed `models` folder.

| Task | Command |
| :-- | :-- |
| Run the desktop app in development | `npm.cmd run desktop` |
| Preview the UI in a browser with sample data | `npm.cmd run dev`, then open http://127.0.0.1:1420 |
| Rust tests | `npm.cmd run models` then `cargo test --release -p tracker-core --features ocr --manifest-path src-tauri/Cargo.toml` |
| JavaScript tests | `node --test scripts/*.test.mjs` |
| Type-check and build the UI | `npm.cmd run build` |
| Redraw the logo and all icons | `python scripts/logo.py` |
| Redraw the installer artwork | `python scripts/installer-art.py <version>` |

To test Chrome capture from an installed build, load the packaged extension folder shown in Settings.

<details>
<summary><b>Project layout</b></summary>

```
src/                 React UI (dashboard, dialogs, settings, animations)
src-tauri/           Tauri app: commands, database, reminders, tray, installer config
src-tauri/core/      tracker-core: OCR, QR, deadline parsing, retrieval
chrome-extension/    Application Tracker Capture (Manifest V3)
scripts/             Tests, model fetcher, logo and installer artwork generators
docs/                README images
```
</details>

## 🤝 Contributing

Bug reports and ideas are welcome. [Open an issue](https://github.com/samanjoy2/apptrack-desktop/issues) with what you expected and what happened (a screenshot helps). For code changes, open a pull request and run the checks in the table above first.

**Built with** [Tauri 2](https://tauri.app) · [React 19](https://react.dev) · [TypeScript](https://www.typescriptlang.org) · [Vite](https://vite.dev) · [Lucide icons](https://lucide.dev) · Rust

---

## 📄 License

[MIT](LICENSE) © 2026 samanjoy2. You're free to use, change and share it; please keep the copyright notice.

The OCR models bundled with the installer come from [ocrs-models](https://github.com/robertknight/ocrs-models) and are licensed separately under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See `src-tauri/models/ATTRIBUTION.txt`.

---

<p align="center">
  <img src="src-tauri/icons/icon.png" width="44" alt="" /><br />
  <sub>Made for everyone with too many tabs open and a deadline on Friday.</sub>
</p>
