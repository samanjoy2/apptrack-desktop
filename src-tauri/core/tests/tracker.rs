use std::{io::Cursor, path::Path};

use chrono::{TimeZone, Utc};
use image::{DynamicImage, ImageFormat, Luma, Rgb};
use qrcode::QrCode;
use tempfile::tempdir;
use tracker_core::{
    analyze_text, deadline_suggestions, read_qr, ApplicationInput, ArchiveFormat, CaptureImage,
    CaptureKind, CaptureSource, Deadline, NewCapture, PageArchive, ReminderSettings, Status, Store,
    OVERDUE_STAGE, ChecklistItem, Recommender, NUDGE_LATE_STAGE, NUDGE_WEEK_STAGE,
};

const POSTER: &[u8] = include_bytes!("fixtures/opportunity.png");
const APPLICATION_LINK: &str = "https://example.org/green-lake/apply";

#[test]
fn deadline_uses_clear_evidence_and_omits_ambiguity() {
    let result = deadline_suggestions(
        "Application deadline: 2026-12-18T17:30:00+06:00\nApply by: December 18, 2026\nOrientation: January 10, 2027",
    );
    let deadline = result.deadline.unwrap();
    assert_eq!(deadline.date, "2026-12-18");
    assert_eq!(deadline.time.as_deref(), Some("17:30"));
    assert_eq!(deadline.offset.as_deref(), Some("+06:00"));
    assert_eq!(
        deadline.timestamp().unwrap(),
        Utc.with_ymd_and_hms(2026, 12, 18, 11, 30, 0)
            .unwrap()
            .timestamp()
    );
    assert_eq!(result.evidence.len(), 2);
    for text in [
        "Apply by: 04/05/2027",
        "Deadline: 5 May",
        "Deadline: May 5, 2027 at 17:00 CST",
        "Application deadline: May 5, 2027\nApply by: May 9, 2027",
        "Interviews: May 5, 2027",
    ] {
        assert!(deadline_suggestions(text).deadline.is_none(), "{text}");
    }
}

#[test]
fn reads_extended_reversed_and_split_page_deadlines() {
    for (text, date, time, offset) in [
        ("The deadline was extended from Dec 1, 2026 to Dec 18, 2026 at 5 p.m. BDT", "2026-12-18", Some("17:00"), Some("+06:00")),
        ("Friday, December 18, 2026 is the final application deadline", "2026-12-18", None, None),
        ("Apply no later than\n18 December, 2026\nInterview dates will be posted", "2026-12-18", None, None),
        ("See the deadline rules.\nApplications are accepted through 2026/12/18\n5:00 PM (GMT+6)", "2026-12-18", Some("17:00"), Some("+06:00")),
    ] {
        let result = deadline_suggestions(text);
        let deadline = result.deadline.unwrap_or_else(|| panic!("{text}: {:?}", result.evidence));
        assert_eq!(deadline.date, date);
        assert_eq!(deadline.time.as_deref(), time);
        assert_eq!(deadline.offset.as_deref(), offset);
    }
}

#[test]
fn application_window_uses_the_closing_date_and_timezone() {
    let range = "23 November 2026 (09:00 UTC+2) to 12 January 2027 (15:00 UTC+2)";
    for evidence in [
        format!("Application deadline: {range}"),
        format!("Application period:\n{}", range.replace(" to ", "\nto\n")),
        "Applications are open between 23 November 2026 and 12 January 2027 at 15:00 UTC+2".into(),
        "The next application period starts on 23 November 2026 and ends on 12 January 2027 at 15:00 UTC+2".into(),
    ] {
        let result = deadline_suggestions(&evidence);
        let deadline = result
            .deadline
            .unwrap_or_else(|| panic!("{evidence}: {:?}", result.evidence));
        assert_eq!(deadline.date, "2027-01-12");
        assert_eq!(deadline.time.as_deref(), Some("15:00"));
        assert_eq!(deadline.offset.as_deref(), Some("+02:00"));
        assert_eq!(
            deadline.timestamp().unwrap(),
            Utc.with_ymd_and_hms(2027, 1, 12, 13, 0, 0)
                .unwrap()
                .timestamp()
        );
    }
    assert!(
        deadline_suggestions("Application period: 12 January 2027 to 23 November 2026")
            .deadline
            .is_none()
    );
}

#[test]
fn page_table_uses_call_closure_and_resolves_wet() {
    let suggestions = deadline_suggestions(
        "Call Opening\n24 November 2026 (00:00 WET)\nCall Closure\t29 January 2027 (23:59 WET)",
    );
    let deadline = suggestions.deadline.unwrap();
    assert_eq!(deadline.date, "2027-01-29");
    assert_eq!(deadline.time.as_deref(), Some("23:59"));
    assert_eq!(deadline.offset.as_deref(), Some("UTC"));
}

#[test]
fn aoe_deadlines_use_utc_minus_twelve_with_or_without_a_time() {
    for (text, time, second) in [
        ("Deadline: 29 January 2027 (23:59 AoE)", Some("23:59"), 0),
        ("Deadline: 29 January 2027 AoE 23:59", Some("23:59"), 0),
        ("Deadline: 29 January 2027 (Anywhere on Earth)", None, 59),
        ("Deadline (AoE): January 29, 2027", None, 59),
        ("Deadline: 29 January 2027\nAoE", None, 59),
    ] {
        let deadline = deadline_suggestions(text)
            .deadline
            .unwrap_or_else(|| panic!("{text}"));
        assert_eq!(deadline.time.as_deref(), time, "{text}");
        assert_eq!(deadline.offset.as_deref(), Some("-12:00"), "{text}");
        assert_eq!(
            deadline.timestamp().unwrap(),
            Utc.with_ymd_and_hms(2027, 1, 30, 11, 59, second)
                .unwrap()
                .timestamp(),
            "{text}"
        );
    }
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    let mut input = draft("AoE application");
    input.deadline = Some(Deadline {
        date: "2027-01-29".into(),
        time: None,
        offset: Some("AoE".into()),
    });
    store.save_application(None, None, input).unwrap();
    let saved = store.list_applications().unwrap().pop().unwrap();
    assert_eq!(
        saved.deadline_at,
        Some(
            Utc.with_ymd_and_hms(2027, 1, 30, 11, 59, 59)
                .unwrap()
                .timestamp()
        )
    );
}

#[test]
fn poster_qr_and_ocr_suggest_details_without_a_page_url() {
    let mut poster = CaptureImage::new(POSTER.to_vec())
        .unwrap()
        .decode()
        .unwrap()
        .to_rgb8();
    let qr = QrCode::new(APPLICATION_LINK)
        .unwrap()
        .render::<Luma<u8>>()
        .min_dimensions(155, 155)
        .build();
    let plain_qr = QrCode::new("Green Lake Lab registration")
        .unwrap()
        .render::<Luma<u8>>()
        .min_dimensions(125, 125)
        .build();
    for (image, left) in [(&qr, 92), (&plain_qr, 300)] {
        for (x, y, pixel) in image.enumerate_pixels() {
            poster.put_pixel(x + left, y + 378, Rgb([pixel.0[0]; 3]));
        }
    }
    let poster = DynamicImage::ImageRgb8(poster);
    let qr_codes = read_qr(&poster);
    assert!(qr_codes.contains(&APPLICATION_LINK.to_string()));
    assert!(qr_codes.contains(&"Green Lake Lab registration".to_string()));

    #[cfg(feature = "ocr")]
    {
        let models = Path::new(env!("CARGO_MANIFEST_DIR")).join("../models");
        let ocr = tracker_core::Ocr::load(&models).unwrap();
        let text = ocr.read(&poster).unwrap();
        let analysis = analyze_text(text, qr_codes, None);
        assert_eq!(
            analysis.title.as_deref(),
            Some("Field Research Internship"),
            "{:?}",
            analysis.text
        );
        assert_eq!(analysis.organization.as_deref(), Some("Green Lake Lab"));
        assert_eq!(analysis.deadline.unwrap().date, "2026-12-18");
    }

    if let Some(output) = std::env::var_os("TRACKER_TEST_POSTER") {
        poster.save(output).unwrap();
    }
}

#[test]
fn capture_replay_submission_and_status_survive_reopening_the_store() {
    let temp = tempdir().unwrap();
    let original = "https://example.org/green-lake/listing";
    let id = uuid::Uuid::new_v4().to_string();
    let submission_id = uuid::Uuid::new_v4().to_string();
    let make_capture = |id: &str, kind, url: &str| NewCapture {
        id: id.into(),
        kind,
        source: CaptureSource::Chrome,
        source_title: Some("Field Research Internship".into()),
        source_url: Some(url.into()),
        image: CaptureImage::new(POSTER.to_vec()).unwrap(),
        page_text: "Application deadline: December 18, 2026".into(),
        page_links: vec![APPLICATION_LINK.into()],
        page_archive: Some(PageArchive {
            format: ArchiveFormat::Mhtml,
            contents: "MIME-Version: 1.0\r\n\r\n<html>Full page</html>".into(),
        }),
        full_page: true,
    };
    let application_id = {
        let mut store = Store::open(temp.path()).unwrap();
        store
            .insert_capture(make_capture(&id, CaptureKind::Opportunity, original))
            .unwrap();
        store
            .insert_capture(make_capture(&id, CaptureKind::Opportunity, original))
            .unwrap();
        assert_eq!(store.list_captures(None).unwrap().len(), 1);
        store
            .set_ai_suggestion(&id, "openrouter/free", r#"{"title":"AI draft"}"#)
            .unwrap();
        assert!(store
            .ai_suggestion(&id, "different-model")
            .unwrap()
            .is_none());
        assert_eq!(store.page_content(&id).unwrap().1, vec![APPLICATION_LINK]);
        let mut input = draft("Field Research Internship");
        input.application_url = Some(APPLICATION_LINK.into());
        let app_id = store.save_application(None, Some(&id), input).unwrap();
        store.set_status(&app_id, Status::InProgress).unwrap();
        let receipt = "https://forms.example.org/receipt";
        store
            .insert_capture(make_capture(
                &submission_id,
                CaptureKind::Submission,
                receipt,
            ))
            .unwrap();
        store.attach_capture(&submission_id, &app_id).unwrap();
        assert!(store.attach_capture(&submission_id, &app_id).is_err());
        app_id
    };
    let store = Store::open(temp.path()).unwrap();
    let mut saved = store.list_applications().unwrap();
    let application = saved.pop().unwrap();
    assert_eq!(application.source_url.as_deref(), Some(original));
    assert_eq!(
        application.application_url.as_deref(),
        Some(APPLICATION_LINK)
    );
    assert_eq!(application.status, Status::Submitted);
    assert!(application.submitted_at.is_some());
    assert_eq!(application.capture_count, 2);
    assert!(store.list_captures(None).unwrap().is_empty());
    assert_eq!(store.capture_image(&submission_id).unwrap().bytes, POSTER);
    assert!(store.capture(&id).unwrap().full_page);
    assert_eq!(
        store
            .ai_suggestion(&id, "openrouter/free")
            .unwrap()
            .as_deref(),
        Some(r#"{"title":"AI draft"}"#)
    );
    let (format, contents) = store.page_archive(&id).unwrap();
    assert_eq!(format, ArchiveFormat::Mhtml);
    assert!(String::from_utf8(contents)
        .unwrap()
        .contains("<html>Full page</html>"));
    store.set_submitted(&application_id, false).unwrap();
    assert_eq!(
        store.list_applications().unwrap()[0].status,
        Status::InProgress
    );
}

#[test]
fn migrates_old_captures_and_rechecks_pending_chrome_analysis() {
    let temp = tempdir().unwrap();
    let db = rusqlite::Connection::open(temp.path().join("tracker.sqlite3")).unwrap();
    db.execute_batch(
        "
        CREATE TABLE captures (id TEXT PRIMARY KEY, kind TEXT, source TEXT, source_title TEXT,
            source_url TEXT, mime TEXT, image BLOB, created_at INTEGER, page_text TEXT,
            page_links TEXT, application_id TEXT, analysis TEXT, dismissed INTEGER);
        INSERT INTO captures VALUES ('old', 'opportunity', 'chrome', 'Old listing',
            'https://example.org/listing', 'image/png', X'00', 10,
            'Apply by January 15, 2027', '[]', NULL, '{}', 0);
        PRAGMA user_version = 1;
    ",
    )
    .unwrap();
    drop(db);
    let store = Store::open(temp.path()).unwrap();
    let capture = store.capture("old").unwrap();
    assert!(!capture.full_page);
    assert_eq!(capture.archive_format, None);
    assert!(capture.analysis.is_none());
    assert_eq!(
        store.page_content("old").unwrap().0,
        "Apply by January 15, 2027"
    );
}

#[test]
fn reminders_are_due_once_and_skip_submitted_items() {
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    let deadline = Deadline {
        date: "2026-12-18".into(),
        time: Some("16:30".into()),
        offset: Some("UTC".into()),
    };
    let due = deadline.timestamp().unwrap();
    let mut open = draft("Open application");
    open.deadline = Some(deadline.clone());
    let open = store.save_application(None, None, open).unwrap();
    let mut submitted = draft("Already submitted");
    submitted.deadline = Some(deadline);
    let submitted = store.save_application(None, None, submitted).unwrap();
    store.set_submitted(&submitted, true).unwrap();
    store
        .save_application(None, None, draft("No deadline"))
        .unwrap();

    assert!(store.claim_reminders(due - 86_401).unwrap().is_empty());
    let reminders = store.claim_reminders(due - 86_400).unwrap();
    assert_eq!(reminders.len(), 1);
    assert_eq!(reminders[0].id, open);
    drop(store);
    let mut store = Store::open(temp.path()).unwrap();
    assert!(store.claim_reminders(due - 100).unwrap().is_empty());
    assert!(store.claim_reminders(due + 1).unwrap().is_empty());
}

#[test]
fn deleting_an_application_clears_its_captures_and_reminders_without_reviving_replays() {
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    let id = uuid::Uuid::new_v4().to_string();
    let pending = uuid::Uuid::new_v4().to_string();
    let capture = |id: &str| NewCapture {
        id: id.into(),
        kind: CaptureKind::Opportunity,
        source: CaptureSource::Chrome,
        source_title: Some("Sample listing".into()),
        source_url: Some("https://example.org/listing".into()),
        image: CaptureImage::new(POSTER.to_vec()).unwrap(),
        page_text: "Application deadline: 29 January 2027 AoE".into(),
        page_links: vec![APPLICATION_LINK.into()],
        page_archive: Some(PageArchive {
            format: ArchiveFormat::Html,
            contents: "<p>Sample</p>".into(),
        }),
        full_page: true,
    };
    store.insert_capture(capture(&id)).unwrap();
    store.insert_capture(capture(&pending)).unwrap();
    let mut input = draft("Delete me");
    input.deadline = deadline_suggestions("Apply by: 29 January 2027 AoE").deadline;
    let due = input.deadline.as_ref().unwrap().timestamp().unwrap();
    let application = store.save_application(None, Some(&id), input).unwrap();
    let other = store
        .save_application(None, None, draft("Keep me"))
        .unwrap();
    store
        .set_ai_suggestion(&id, "text:openrouter/free", "{}")
        .unwrap();
    assert_eq!(store.claim_reminders(due - 1).unwrap()[0].id, application);
    store.delete_application(&application).unwrap();
    store.insert_capture(capture(&id)).unwrap();
    drop(store);

    let mut store = Store::open(temp.path()).unwrap();
    assert_eq!(store.list_applications().unwrap()[0].id, other);
    assert_eq!(store.list_applications().unwrap().len(), 1);
    let pending_list = store.list_captures(None).unwrap();
    assert_eq!(pending_list.len(), 1);
    assert_eq!(pending_list[0].id, pending);
    assert!(store.capture(&id).is_err());
    assert!(store.capture_image(&id).is_err());
    assert!(store.page_archive(&id).is_err());
    assert!(store.page_content(&id).is_err());
    assert!(store
        .ai_suggestion(&id, "text:openrouter/free")
        .unwrap()
        .is_none());
    assert!(store.claim_reminders(due - 1).unwrap().is_empty());
    assert!(store.delete_application(&application).is_err());
}

#[test]
fn clipboard_rgba_yields_a_png() {
    let image = CaptureImage::from_rgba(16, 16, vec![127; 16 * 16 * 4]).unwrap();
    assert_eq!(image.mime, "image/png");
    let mut encoded = Cursor::new(Vec::new());
    image
        .decode()
        .unwrap()
        .write_to(&mut encoded, ImageFormat::WebP)
        .unwrap();
    assert_eq!(
        CaptureImage::new(encoded.into_inner()).unwrap().mime,
        "image/webp"
    );
}

fn draft(title: &str) -> ApplicationInput {
    ApplicationInput {
        title: title.into(),
        organization: None,
        application_url: None,
        deadline: None,
        notes: None,
        category: None,
        checklist: None,
    }
}

#[test]
fn version_three_databases_gain_notes_and_keep_records() {
    let temp = tempdir().unwrap();
    let db = rusqlite::Connection::open(temp.path().join("tracker.sqlite3")).unwrap();
    db.execute_batch(
        "
        CREATE TABLE applications (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, organization TEXT, source_url TEXT,
            application_url TEXT, deadline_json TEXT, deadline_at INTEGER,
            status TEXT NOT NULL, submitted_at INTEGER, previous_status TEXT,
            created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE captures (id TEXT PRIMARY KEY, kind TEXT NOT NULL, source TEXT NOT NULL,
            source_title TEXT, source_url TEXT, mime TEXT NOT NULL, image BLOB,
            created_at INTEGER NOT NULL, page_text TEXT NOT NULL, page_links TEXT NOT NULL,
            page_archive BLOB, archive_format TEXT, full_page INTEGER NOT NULL DEFAULT 0,
            ai_model TEXT, ai_suggestion TEXT, application_id TEXT, analysis TEXT,
            dismissed INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE reminders (application_id TEXT NOT NULL, deadline_at INTEGER NOT NULL,
            notified_at INTEGER NOT NULL, PRIMARY KEY (application_id, deadline_at));
        CREATE TABLE preferences (name TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO applications (id, title, status, created_at, updated_at)
            VALUES ('kept', 'Existing application', 'toApply', 1, 1);
        PRAGMA user_version = 3;
    ",
    )
    .unwrap();
    drop(db);
    let mut store = Store::open(temp.path()).unwrap();
    let list = store.list_applications().unwrap();
    assert_eq!(list[0].title, "Existing application");
    assert!(list[0].notes.is_none());
    let mut input = draft("Existing application");
    input.notes = Some("  Bring transcripts  ".into());
    store.save_application(Some("kept"), None, input).unwrap();
    assert_eq!(
        store.list_applications().unwrap()[0].notes.as_deref(),
        Some("Bring transcripts")
    );
}

#[test]
fn merging_duplicates_keeps_captures_fills_gaps_and_prefers_progress() {
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    let capture_id = uuid::Uuid::new_v4().to_string();
    store
        .insert_capture(NewCapture {
            id: capture_id.clone(),
            kind: CaptureKind::Opportunity,
            source: CaptureSource::Chrome,
            source_title: Some("Listing".into()),
            source_url: Some("https://example.org/listing".into()),
            image: CaptureImage::new(POSTER.to_vec()).unwrap(),
            page_text: "Listing".into(),
            page_links: Vec::new(),
            page_archive: None,
            full_page: false,
        })
        .unwrap();
    let keep = store
        .save_application(None, None, draft("Data Science Internship"))
        .unwrap();
    let mut other = draft("Data Science Internship 2027");
    other.organization = Some("Northwind Labs".into());
    other.notes = Some("Bring a CV".into());
    other.deadline = deadline_suggestions("Apply by: 29 January 2027 AoE").deadline;
    let duplicate = store
        .save_application(None, Some(&capture_id), other)
        .unwrap();
    store.set_status(&duplicate, Status::InProgress).unwrap();

    store
        .merge_applications(&keep, &[duplicate.clone(), keep.clone()])
        .unwrap();
    let list = store.list_applications().unwrap();
    assert_eq!(list.len(), 1);
    let merged = &list[0];
    assert_eq!(merged.id, keep);
    assert_eq!(merged.title, "Data Science Internship");
    assert_eq!(merged.organization.as_deref(), Some("Northwind Labs"));
    assert_eq!(merged.notes.as_deref(), Some("Bring a CV"));
    assert!(merged.deadline_at.is_some());
    assert_eq!(merged.status, Status::InProgress);
    assert_eq!(merged.capture_count, 1);
    assert_eq!(store.capture(&capture_id).unwrap().application_id.as_deref(), Some(keep.as_str()));
    assert!(store.merge_applications(&keep, &[duplicate]).is_err());
}

#[test]
fn an_opportunity_capture_can_be_recorded_as_a_submission_receipt() {
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    let receipt = uuid::Uuid::new_v4().to_string();
    store
        .insert_capture(NewCapture {
            id: receipt.clone(),
            kind: CaptureKind::Opportunity,
            source: CaptureSource::Clipboard,
            source_title: None,
            source_url: None,
            image: CaptureImage::new(POSTER.to_vec()).unwrap(),
            page_text: "Thank you for applying".into(),
            page_links: Vec::new(),
            page_archive: None,
            full_page: false,
        })
        .unwrap();
    let application = store
        .save_application(None, None, draft("MSc in AI"))
        .unwrap();
    store.record_submission(&receipt, &application).unwrap();
    let saved = &store.list_applications().unwrap()[0];
    assert_eq!(saved.status, Status::Submitted);
    assert!(saved.submitted_at.is_some());
    let capture = store.capture(&receipt).unwrap();
    assert_eq!(capture.kind, CaptureKind::Submission);
    assert_eq!(capture.application_id.as_deref(), Some(application.as_str()));
    assert!(store.record_submission(&receipt, &application).is_err());
}

#[test]
fn a_receipt_without_a_match_creates_a_submitted_application() {
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    for kind in [CaptureKind::Opportunity, CaptureKind::Submission] {
        let receipt = uuid::Uuid::new_v4().to_string();
        store
            .insert_capture(NewCapture {
                id: receipt.clone(),
                kind,
                source: CaptureSource::Clipboard,
                source_title: None,
                source_url: Some("https://portal.example.org/done".into()),
                image: CaptureImage::new(POSTER.to_vec()).unwrap(),
                page_text: "Thank you for applying to the Climate Fellowship".into(),
                page_links: Vec::new(),
                page_archive: None,
                full_page: false,
            })
            .unwrap();
        let id = store
            .record_new_submission(&receipt, draft("Climate Fellowship"))
            .unwrap();
        let saved = store
            .list_applications()
            .unwrap()
            .into_iter()
            .find(|item| item.id == id)
            .unwrap();
        assert_eq!(saved.status, Status::Submitted);
        assert!(saved.submitted_at.is_some());
        assert_eq!(saved.capture_count, 1);
        assert_eq!(store.capture(&receipt).unwrap().kind, CaptureKind::Submission);
        let documents = store.application_documents().unwrap();
        assert!(documents
            .iter()
            .any(|(item, text)| item.id == id && text.contains("Climate Fellowship")));
    }
    assert!(store
        .save_application(None, None, draft("Plain"))
        .is_ok());
}

#[test]
fn staged_alerts_fire_once_each_and_skip_stale_stages() {
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    let settings = ReminderSettings::default();
    let deadline = Deadline {
        date: "2027-03-20".into(),
        time: Some("12:00".into()),
        offset: Some("UTC".into()),
    };
    let due = deadline.timestamp().unwrap();
    let mut input = draft("Fellowship");
    input.deadline = Some(deadline);
    let id = store.save_application(None, None, input).unwrap();
    let day = 86_400;

    assert!(store.claim_alerts(due - 8 * day, &settings).unwrap().is_empty());
    let week = store.claim_alerts(due - 7 * day, &settings).unwrap();
    assert_eq!(week.len(), 1);
    assert_eq!((week[0].application_id.as_str(), week[0].stage_minutes), (id.as_str(), 10_080));
    assert!(store.claim_alerts(due - 6 * day, &settings).unwrap().is_empty());
    // The computer was off from 6 days out until 2 hours before: only the most urgent stage fires.
    let late = store.claim_alerts(due - 2 * 3_600, &settings).unwrap();
    assert_eq!(late.len(), 1);
    assert_eq!(late[0].stage_minutes, 180);
    assert!(store.claim_alerts(due - 3_600, &settings).unwrap().is_empty());
    // A failed toast is retried.
    store.drop_alert(&late[0]).unwrap();
    assert_eq!(store.claim_alerts(due - 3_000, &settings).unwrap().len(), 1);

    let overdue = store.claim_alerts(due + 3_600, &settings).unwrap();
    assert_eq!(overdue[0].stage_minutes, OVERDUE_STAGE);
    assert!(store.claim_alerts(due + 7_200, &settings).unwrap().is_empty());
    let digest = store.digest(due + 7_200).unwrap();
    assert_eq!(digest.overdue.len(), 1);
    assert!(digest.upcoming.is_empty());

    store.set_submitted(&id, true).unwrap();
    assert!(store.digest(due + 7_200).unwrap().overdue.is_empty());
    let quiet = ReminderSettings { overdue: false, ..ReminderSettings::default() };
    assert!(store.claim_alerts(due + 9_000, &quiet).unwrap().is_empty());
    store.delete_application(&id).unwrap();

    assert!(store
        .set_reminder_settings(&ReminderSettings { offsets_minutes: vec![7], ..ReminderSettings::default() })
        .is_err());
    let custom = ReminderSettings { offsets_minutes: vec![60], daily_summary: true, summary_hour: 8, overdue: true };
    store.set_reminder_settings(&custom).unwrap();
    assert_eq!(store.reminder_settings().unwrap(), custom);
}

#[test]
fn categories_fill_only_gaps_and_can_be_renamed() {
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    let a = store.save_application(None, None, draft("Data Intern")).unwrap();
    let mut chosen = draft("MSc AI");
    chosen.category = Some("  Master's   Programs ".into());
    let b = store.save_application(None, None, chosen).unwrap();
    assert_eq!(store.uncategorized().unwrap().len(), 1);
    let changed = store
        .set_categories(&[(a.clone(), "Internships".into()), (b.clone(), "Jobs".into())], false)
        .unwrap();
    assert_eq!(changed, 1, "an existing category is kept");
    assert!(store.uncategorized().unwrap().is_empty());
    assert_eq!(
        store.categories().unwrap(),
        vec![("Internships".to_string(), 1), ("Master's Programs".to_string(), 1)]
    );
    assert_eq!(store.rename_category("Internships", "Internships & Co-ops").unwrap(), 1);
    assert!(store.rename_category("Internships & Co-ops", "   ").is_err());
}

#[test]
fn checklist_letters_outcomes_backup_and_search() {
    let temp = tempdir().unwrap();
    let mut store = Store::open(temp.path()).unwrap();
    let deadline = Deadline { date: "2027-05-10".into(), time: Some("12:00".into()), offset: Some("UTC".into()) };
    let due = deadline.timestamp().unwrap();
    let mut input = draft("Graduate Fellowship");
    input.deadline = Some(deadline);
    input.notes = Some("Needs a research statement".into());
    input.checklist = Some(vec![
        ChecklistItem { label: " CV ".into(), done: true },
        ChecklistItem { label: "cv".into(), done: false },
        ChecklistItem { label: "Transcript".into(), done: false },
    ]);
    let id = store.save_application(None, None, input).unwrap();
    let saved = &store.list_applications().unwrap()[0];
    assert_eq!(saved.checklist.len(), 2, "duplicates and blanks are dropped");

    // Editing without a checklist keeps it; an explicit list replaces it.
    let mut edit = draft("Graduate Fellowship");
    edit.deadline = saved.deadline.clone();
    edit.notes = saved.notes.clone();
    store.save_application(Some(&id), None, edit).unwrap();
    assert_eq!(store.list_applications().unwrap()[0].checklist.len(), 2);
    store.set_checklist(&id, &[ChecklistItem { label: "CV".into(), done: true }]).unwrap();
    assert_eq!(store.list_applications().unwrap()[0].checklist.len(), 1);

    let people = vec![
        Recommender { name: "Dr. Rahman".into(), contact: None, status: "agreed".into(), asked_at: None },
        Recommender { name: "Prof. Lee".into(), contact: Some("lee@example.org".into()), status: "submitted".into(), asked_at: None },
    ];
    store.set_recommenders(&id, &people).unwrap();
    assert!(store
        .set_recommenders(&id, &[Recommender { name: "X".into(), contact: None, status: "maybe".into(), asked_at: None }])
        .is_err());
    let week = store.claim_recommender_nudges(due - 6 * 86_400).unwrap();
    assert_eq!(week.len(), 1);
    assert_eq!(week[0].0.stage_minutes, NUDGE_WEEK_STAGE);
    assert_eq!(week[0].1, vec!["Dr. Rahman".to_string()]);
    assert!(store.claim_recommender_nudges(due - 5 * 86_400).unwrap().is_empty());
    assert_eq!(store.claim_recommender_nudges(due - 86_400).unwrap()[0].0.stage_minutes, NUDGE_LATE_STAGE);

    store.set_outcome(&id, Some("interview")).unwrap();
    let item = &store.list_applications().unwrap()[0];
    assert_eq!((item.status, item.outcome.as_deref()), (Status::Submitted, Some("interview")));
    assert!(store.set_outcome(&id, Some("ghosted")).is_err());
    store.set_status(&id, Status::InProgress).unwrap();
    assert!(store.list_applications().unwrap()[0].outcome.is_none(), "leaving submitted clears the result");
    store.set_outcome(&id, Some("accepted")).unwrap();

    assert_eq!(store.search_saved_text("research statement").unwrap(), vec![id.clone()]);
    assert!(store.search_saved_text("nothing like this").unwrap().is_empty());
    let csv = store.export_csv().unwrap();
    assert!(csv.lines().nth(1).unwrap().contains("\"accepted\""));
    assert!(csv.contains("Dr. Rahman (agreed)"));

    // Back up, change things, then restore the backup.
    let backup = temp.path().join("backup.sqlite3");
    store.backup_to(&backup).unwrap();
    store.save_application(None, None, draft("Added later")).unwrap();
    store.delete_application(&id).unwrap();
    let safety = temp.path().join("before-restore.sqlite3");
    assert_eq!(store.restore_from(&backup, &safety).unwrap(), 1);
    let restored = store.list_applications().unwrap();
    assert_eq!(restored.len(), 1);
    assert_eq!(restored[0].title, "Graduate Fellowship");
    assert_eq!(restored[0].recommenders.len(), 2);
    assert!(safety.exists());
    let junk = temp.path().join("junk.sqlite3");
    rusqlite::Connection::open(&junk).unwrap().execute_batch("CREATE TABLE t (x);").unwrap();
    assert!(store.restore_from(&junk, &temp.path().join("safety2.sqlite3")).is_err());
    assert_eq!(store.list_applications().unwrap().len(), 1, "a bad file changes nothing");
}
