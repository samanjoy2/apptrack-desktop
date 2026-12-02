use std::sync::LazyLock;

use chrono::{FixedOffset, Local, NaiveDate, NaiveTime, TimeZone};
use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::{error, Result};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deadline {
    pub date: String,
    pub time: Option<String>,
    pub offset: Option<String>,
}

impl Deadline {
    pub fn timestamp(&self) -> Result<i64> {
        let date = NaiveDate::parse_from_str(&self.date, "%Y-%m-%d")
            .map_err(|_| error("Enter a valid deadline date."))?;
        let time = match &self.time {
            Some(value) => NaiveTime::parse_from_str(value, "%H:%M")
                .map_err(|_| error("Enter the deadline time as HH:MM."))?,
            None => NaiveTime::from_hms_opt(23, 59, 59).expect("valid end of day"),
        };
        let datetime = date.and_time(time);
        let timestamp = match &self.offset {
            Some(offset) => {
                if let Some(offset) = parse_offset(offset) {
                    offset
                        .from_local_datetime(&datetime)
                        .single()
                        .map(|time| time.timestamp())
                } else if let Some(zone) = named_zone(offset) {
                    match zone.from_local_datetime(&datetime) {
                        chrono::LocalResult::Single(time) => Some(time.timestamp()),
                        chrono::LocalResult::Ambiguous(_, _) => return Err(error(
                            "This time occurs twice in the selected time zone. Enter the UTC offset to choose which one."
                        )),
                        chrono::LocalResult::None => None,
                    }
                } else {
                    return Err(error(format!(
                        "Couldn’t tell which time zone “{}” means. Pick one in the Time zone field, such as +04:00 or Asia/Dubai.",
                        offset.trim()
                    )));
                }
            }
            None => Local
                .from_local_datetime(&datetime)
                .latest()
                .map(|time| time.timestamp()),
        };
        timestamp.ok_or_else(|| error("This time does not exist in the selected time zone."))
    }
}

fn parse_offset(value: &str) -> Option<FixedOffset> {
    let value = value.trim().replace('−', "-").to_ascii_uppercase();
    let minutes = match value.as_str() {
        "UTC" | "GMT" | "Z" | "WET" | "WESTERN EUROPEAN TIME" => Some(0),
        "AOE"
        | "ANYWHERE ON EARTH"
        | "ANYWHERE ON EARTH (AOE)"
        | "AOE (ANYWHERE ON EARTH)"
        | "IDLW" => Some(-720),
        "WEST" | "CET" | "WESTERN EUROPEAN SUMMER TIME" | "CENTRAL EUROPEAN TIME" => Some(60),
        "CEST" | "EET" | "CENTRAL EUROPEAN SUMMER TIME" | "EASTERN EUROPEAN TIME" => Some(120),
        "EEST" | "EASTERN EUROPEAN SUMMER TIME" => Some(180),
        "NPT" => Some(345),
        "BDT" | "BANGLADESH STANDARD TIME" => Some(360),
        "ICT" => Some(420),
        "HKT" | "SGT" | "AWST" => Some(480),
        "JST" | "KST" => Some(540),
        "ACST" => Some(570),
        "AEST" => Some(600),
        "ACDT" => Some(630),
        "AEDT" => Some(660),
        "NZST" => Some(720),
        "NZDT" => Some(780),
        // Common abbreviations whose everyday meaning is unambiguous in application listings.
        "GST" | "GULF STANDARD TIME" | "GULF TIME" | "UAE TIME" => Some(240),
        "MSK" | "MOSCOW TIME" | "EAT" | "EAST AFRICA TIME" | "TRT" | "ARABIA STANDARD TIME" => Some(180),
        "SAST" | "SOUTH AFRICA STANDARD TIME" | "CAT" | "CENTRAL AFRICA TIME" => Some(120),
        "WAT" | "WEST AFRICA TIME" => Some(60),
        "IRST" | "IRAN STANDARD TIME" => Some(210),
        "AFT" => Some(270),
        "PKT" | "PAKISTAN STANDARD TIME" => Some(300),
        "IST" | "INDIA STANDARD TIME" | "INDIAN STANDARD TIME" => Some(330),
        "WIB" => Some(420),
        "MYT" | "PHT" | "PHST" | "WITA" | "SINGAPORE TIME" | "CHINA STANDARD TIME" | "BEIJING TIME" => Some(480),
        "WIT" => Some(540),
        "EST" | "EASTERN STANDARD TIME" => Some(-300),
        "EDT" | "EASTERN DAYLIGHT TIME" => Some(-240),
        "CDT" | "CENTRAL DAYLIGHT TIME" => Some(-300),
        "MDT" | "MOUNTAIN DAYLIGHT TIME" => Some(-360),
        "MST" | "MOUNTAIN STANDARD TIME" | "PDT" | "PACIFIC DAYLIGHT TIME" => Some(-420),
        "PST" | "PACIFIC STANDARD TIME" => Some(-480),
        "AKST" => Some(-540),
        "HST" => Some(-600),
        "BRT" | "ART" | "BRASILIA TIME" => Some(-180),
        _ => None,
    };
    if let Some(minutes) = minutes {
        return FixedOffset::east_opt(minutes * 60);
    }
    let value = value
        .trim_start_matches("UTC")
        .trim_start_matches("GMT")
        .trim();
    let (sign, rest) = value.split_at_checked(1)?;
    let (hours, minutes) = match rest.split_once(':') {
        Some(parts) => parts,
        None if rest.len() == 4 => rest.split_at_checked(2)?,
        None => (rest, "00"),
    };
    if !(1..=2).contains(&hours.len())
        || minutes.len() != 2
        || !hours
            .bytes()
            .chain(minutes.bytes())
            .all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    let hours: i32 = hours.parse().ok()?;
    let minutes: i32 = minutes.parse().ok()?;
    if !(0..=14).contains(&hours) || !(0..60).contains(&minutes) || (hours == 14 && minutes != 0) {
        return None;
    }
    let seconds = (hours * 60 + minutes) * 60;
    match sign {
        "+" => FixedOffset::east_opt(seconds),
        "-" => FixedOffset::west_opt(seconds),
        _ => None,
    }
}

fn named_zone(value: &str) -> Option<chrono_tz::Tz> {
    let value = value.trim();
    // Region names that follow daylight saving, so they map to a real zone instead of a fixed offset.
    let alias = match value.to_ascii_uppercase().as_str() {
        "ET" | "EASTERN TIME" | "US EASTERN" | "NEW YORK TIME" => Some("America/New_York"),
        "CT" | "CENTRAL TIME" | "US CENTRAL" => Some("America/Chicago"),
        "MT" | "MOUNTAIN TIME" | "US MOUNTAIN" => Some("America/Denver"),
        "PT" | "PACIFIC TIME" | "US PACIFIC" => Some("America/Los_Angeles"),
        "UK TIME" | "LONDON TIME" | "BRITISH TIME" => Some("Europe/London"),
        "CET/CEST" | "CENTRAL EUROPEAN" => Some("Europe/Berlin"),
        _ => None,
    };
    if let Some(alias) = alias {
        return alias.parse().ok();
    }
    if !value.contains('/') {
        return None;
    }
    value.parse().ok().or_else(|| {
        chrono_tz::TZ_VARIANTS
            .iter()
            .copied()
            .find(|zone| zone.name().eq_ignore_ascii_case(value))
    })
}

pub fn canonical_time_zone(value: &str) -> Option<String> {
    if let Some(offset) = parse_offset(value) {
        return Some(if offset.local_minus_utc() == 0 {
            "UTC".to_string()
        } else {
            offset.to_string()
        });
    }
    named_zone(value).map(|zone| zone.name().to_string())
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeadlineSuggestions {
    pub deadline: Option<Deadline>,
    pub evidence: Vec<String>,
}

static LABEL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:deadlines?|call\s+clos(?:es?|ure)|(?:applications?|submissions?|registration|enrollment|applications?\s+windows?)\s+(?:(?:will|are|is)\s+)?(?:closes?|due|ends?|(?:accepted|open)\s+(?:until|through|from|between))|(?:applications?|submissions?|registration|enrollment)\s+(?:period|window)|(?:apply|submit|register)\s+(?:by|before|until|no later than)|(?:closing|due)\s+date|last\s+(?:date|day)(?:\s+(?:to\s+(?:apply|submit|register)|for\s+(?:applications?|submission|registration)))?)\b").unwrap()
});
const MONTH: &str = r"Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";

static ISO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\b|T)").unwrap());
static NUMERIC: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})\b").unwrap());
static DAY_FIRST: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"(?i)\b(\d{{1,2}})(?:st|nd|rd|th)?[\s-]+({MONTH})[.,\s-]+(\d{{4}})\b"
    ))
    .unwrap()
});
static MONTH_FIRST: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"(?i)\b({MONTH})\.?[\s-]+(\d{{1,2}})(?:st|nd|rd|th)?[,\s-]+(\d{{4}})\b"
    ))
    .unwrap()
});
static TIME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^[\s,T(]*(?:(?:at|by)\s+)?(\d{1,2})(?::(\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*(am\b|pm\b|a\.m\.|p\.m\.)?").unwrap()
});
static TIME_ZONE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[\s,(]*(?:(?i:(?:UTC|GMT)?\s*[+\-−](?:\d{1,2}:\d{2}|\d{4}|\d{1,2})\b|(?:Anywhere on Earth|Bangladesh Standard Time|(?:Western|Central|Eastern) European (?:Summer )?Time)\b|(?:UTC|GMT|Z|AOE|IDLW|WET|WEST|CET|CEST|EET|EEST|NPT|BDT|ICT|HKT|SGT|AWST|JST|KST|ACST|ACDT|AEST|AEDT|NZST|NZDT)\b)|[A-Za-z_]+(?:/[A-Za-z0-9_+-]+)+|[A-Z]{2,5}\b)").unwrap()
});
static AOE_PREFIX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^[\s,(]*(?:AoE|Anywhere on Earth|IDLW)\b[)]?").unwrap());
static DATE_FRAGMENT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"(?i)\b(?:(?:{MONTH})\.?\s+\d{{1,2}}|\d{{1,2}}(?:st|nd|rd|th)?\s+(?:{MONTH})|\d{{1,4}}[./-]\d{{1,2}})\b")).unwrap()
});
static EXTENSION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:extend(?:ed|s)?|moved|changed|postponed)(?:\s+from\s+.{1,90}?)?\s+(?:to|until)\b").unwrap()
});
static RANGE_SEPARATOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:and\s+(?:will\s+)?(?:ends?|closes?)|to|through|until|and)\b|[–—]|\s-\s")
        .unwrap()
});
static RANGE_CONTINUATION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:to\b|through\b|until\b|and\b|[–—-])").unwrap());

pub fn deadline_suggestions(text: &str) -> DeadlineSuggestions {
    let lines: Vec<_> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let mut suggestions = DeadlineSuggestions::default();
    let mut candidates = Vec::new();
    let mut unresolved = false;
    for (index, line) in lines.iter().enumerate() {
        let Some(label) = LABEL.find(line) else {
            continue;
        };
        let after_label = &line[label.end()..];
        if label.as_str().eq_ignore_ascii_case("last date")
            && after_label
                .trim_start()
                .to_ascii_lowercase()
                .starts_with("updated")
        {
            continue;
        }
        let remainder = EXTENSION
            .find(after_label)
            .map_or(after_label, |revision| &after_label[revision.end()..]);
        let next = lines
            .get(index + 1)
            .filter(|line| LABEL.find(line).is_none() && line.len() <= 170);
        let leading_context = &line[..label.start()];
        let continuation = if DATE_FRAGMENT.is_match(remainder) {
            next.filter(|line| {
                (TIME
                    .captures(line)
                    .is_some_and(|time| time.get(2).is_some() || time.get(3).is_some())
                    || AOE_PREFIX.is_match(line))
                    && !DATE_FRAGMENT.is_match(line)
            })
        } else if remainder
            .trim_matches(|c: char| c.is_whitespace() || ":–-".contains(c))
            .is_empty()
        {
            next.filter(|line| DATE_FRAGMENT.is_match(line))
        } else {
            None
        };
        let mut parse_text = match continuation {
            Some(next) => format!("{remainder} {next}"),
            None if DATE_FRAGMENT.is_match(remainder) => remainder.to_string(),
            None if DATE_FRAGMENT.is_match(leading_context) => leading_context.to_string(),
            None => continue,
        };
        if label.as_str().to_ascii_lowercase().ends_with("between") {
            parse_text.insert_str(0, "between ");
        }
        let mut evidence =
            continuation.map_or_else(|| line.to_string(), |next| format!("{line} {next}"));
        let next_index = index + 1 + usize::from(continuation.is_some());
        if let Some(following) = lines
            .get(next_index)
            .filter(|line| RANGE_CONTINUATION.is_match(line))
        {
            for input in [&mut parse_text, &mut evidence] {
                input.push(' ');
                input.push_str(following);
                if !DATE_FRAGMENT.is_match(following) {
                    if let Some(date) = lines
                        .get(next_index + 1)
                        .filter(|line| DATE_FRAGMENT.is_match(line))
                    {
                        input.push(' ');
                        input.push_str(date);
                    }
                }
            }
        }
        if suggestions.evidence.contains(&evidence) {
            continue;
        }
        let (parsed, ambiguous) = parse_deadline_dates(&parse_text);
        unresolved |= ambiguous || parsed.is_empty();
        for deadline in parsed {
            if !candidates.contains(&deadline) {
                candidates.push(deadline);
            }
        }
        suggestions.evidence.push(evidence);
    }
    if !unresolved && !candidates.is_empty() {
        let strongest = candidates
            .iter()
            .max_by_key(|item| (item.time.is_some(), item.offset.is_some()));
        if let Some(strongest) = strongest {
            if candidates.iter().all(|item| {
                item.date == strongest.date
                    && (item.time.is_none() || item.time == strongest.time)
                    && (item.offset.is_none() || item.offset == strongest.offset)
            }) {
                suggestions.deadline = Some(strongest.clone());
            }
        }
    }
    suggestions
}

fn parse_deadline_dates(text: &str) -> (Vec<Deadline>, bool) {
    for connector in RANGE_SEPARATOR.find_iter(text) {
        let (opening, closing) = (&text[..connector.start()], &text[connector.end()..]);
        if connector.as_str().eq_ignore_ascii_case("and")
            && !opening.to_ascii_lowercase().contains("between ")
        {
            continue;
        }
        if !DATE_FRAGMENT.is_match(opening) || !DATE_FRAGMENT.is_match(closing) {
            continue;
        }
        let (starts, _) = parse_dates(opening);
        let (ends, ambiguous) = parse_dates(closing);
        if !ambiguous && ends.len() == 1 && starts.len() <= 1 {
            let end = &ends[0];
            if starts.first().is_none_or(|start| start.date <= end.date) {
                return (ends, false);
            }
        }
        return (Vec::new(), true);
    }
    parse_dates(text)
}

fn parse_dates(text: &str) -> (Vec<Deadline>, bool) {
    let mut results = Vec::new();
    let mut ambiguous = false;
    for (pattern, style) in [
        (&*ISO, 0),
        (&*DAY_FIRST, 1),
        (&*MONTH_FIRST, 2),
        (&*NUMERIC, 3),
    ] {
        for groups in pattern.captures_iter(text) {
            let full_match = groups.get(0).expect("full regex match");
            let (first, second, third) = (&groups[1], &groups[2], &groups[3]);
            let number = |part: &str| part.parse::<u32>().unwrap_or(0);
            let (year, month, day) = match style {
                0 => (number(first), number(second), number(third)),
                1 => (number(third), month_number(second), number(first)),
                2 => (number(third), month_number(first), number(second)),
                _ => {
                    let (first, second) = (number(first), number(second));
                    if third.len() != 4 || (first <= 12 && second <= 12 && first != second) {
                        ambiguous = true;
                        continue;
                    }
                    if first > 12 {
                        (number(third), second, first)
                    } else {
                        (number(third), first, second)
                    }
                }
            };
            let Some(date) = NaiveDate::from_ymd_opt(year as i32, month, day) else {
                ambiguous = true;
                continue;
            };
            let end = full_match.end() - usize::from(full_match.as_str().ends_with('T'));
            let (time, mut offset) = match parse_time(&text[end..]) {
                Ok(parts) => parts,
                Err(()) => {
                    ambiguous = true;
                    continue;
                }
            };
            if offset.is_none()
                && AOE_PREFIX.is_match(text[..full_match.start()].trim_start_matches(':'))
            {
                offset = Some("-12:00".to_string());
            }
            results.push(Deadline {
                date: date.to_string(),
                time,
                offset,
            });
        }
    }
    (results, ambiguous)
}

fn month_number(month: &str) -> u32 {
    let prefix = month[..3].to_ascii_lowercase();
    [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ]
    .iter()
    .position(|candidate| *candidate == prefix)
    .map_or(0, |index| index as u32 + 1)
}

fn parse_time(text: &str) -> std::result::Result<(Option<String>, Option<String>), ()> {
    let aoe = AOE_PREFIX.find(text);
    let text = aoe.map_or(text, |label| &text[label.end()..]);
    let aoe_offset = aoe.map(|_| "-12:00".to_string());
    let Some(captures) = TIME.captures(text) else {
        return Ok((None, aoe_offset));
    };
    let (minute, period) = (captures.get(2), captures.get(3));
    if minute.is_none() && period.is_none() {
        return Ok((None, aoe_offset));
    }
    let mut hour = captures[1].parse::<u32>().map_err(|_| ())?;
    if let Some(period) = period {
        if !(1..=12).contains(&hour) {
            return Err(());
        }
        hour = (hour % 12)
            + if period.as_str().to_ascii_lowercase().starts_with('p') {
                12
            } else {
                0
            };
    }
    let minute = minute.map_or(0, |value| value.as_str().parse().unwrap_or(60));
    NaiveTime::from_hms_opt(hour, minute, 0).ok_or(())?;
    let end = captures.get(0).expect("full regex match").end();
    let offset = TIME_ZONE
        .find(&text[end..])
        .map(|zone| {
            canonical_time_zone(
                zone.as_str()
                    .trim_start_matches(|ch: char| ch.is_whitespace() || ch == '(' || ch == ','),
            )
            .ok_or(())
        })
        .transpose()?;
    if aoe_offset.is_some() && offset.is_some() && aoe_offset != offset {
        return Err(());
    }
    Ok((
        Some(format!("{hour:02}:{minute:02}")),
        offset.or(aoe_offset),
    ))
}

#[cfg(test)]
mod abbreviation_tests {
    use super::*;

    #[test]
    fn common_listing_abbreviations_resolve() {
        for (zone, expected) in [("GST", "+04:00"), ("IST", "+05:30"), ("EST", "-05:00"), ("EDT", "-04:00"),
            ("CDT", "-05:00"), ("PDT", "-07:00"), ("PKT", "+05:00"), ("Gulf Standard Time", "+04:00")] {
            assert_eq!(canonical_time_zone(zone).as_deref(), Some(expected), "{zone}");
        }
        assert_eq!(canonical_time_zone("PT").as_deref(), Some("America/Los_Angeles"));
        assert_eq!(canonical_time_zone("CST"), None);
        let deadline = Deadline { date: "2026-12-15".into(), time: Some("17:00".into()), offset: Some("GST".into()) };
        // 15 Dec 2026 17:00 at UTC+4 is 13:00 UTC.
        assert_eq!(deadline.timestamp().unwrap(), 1_797_339_600);
    }
}
