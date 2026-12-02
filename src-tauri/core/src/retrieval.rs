//! Lexical retrieval (BM25) over saved applications, used to pick candidates before the
//! language model decides which one a submission receipt belongs to.

use std::collections::{HashMap, HashSet};

use crate::{web_url, Application};

const STOPWORDS: &[&str] = &[
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have", "in", "is", "it", "of",
    "on", "or", "our", "that", "the", "this", "to", "was", "we", "will", "with", "you", "your", "thank",
    "thanks", "application", "applications", "apply", "applying", "applied", "submitted", "submission",
    "received", "has", "been", "www", "http", "https", "com", "org", "html", "page",
];

fn tokens(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.chars().count() >= 2 && !STOPWORDS.contains(word))
        .map(str::to_owned)
        .collect()
}

fn host(value: &str) -> Option<String> {
    web_url(value).and_then(|url| url.host_str().map(|host| host.trim_start_matches("www.").to_owned()))
}

fn bare_link(value: &str) -> Option<String> {
    web_url(value).map(|url| {
        format!(
            "{}{}",
            url.host_str().unwrap_or_default().trim_start_matches("www."),
            url.path().trim_end_matches('/')
        )
    })
}

#[derive(Debug, Clone)]
pub struct Retrieved {
    pub index: usize,
    pub score: f64,
    pub reason: &'static str,
}

/// Scores each document against the receipt. `documents` pairs an application with the text of its saved pages.
pub fn retrieve(
    documents: &[(Application, String)],
    receipt_text: &str,
    receipt_links: &[String],
    limit: usize,
) -> Vec<Retrieved> {
    // Weighted bag of words per document: title x3, organization x2, links/notes x1, saved page text x1.
    let bags: Vec<HashMap<String, f64>> = documents
        .iter()
        .map(|(application, body)| {
            let mut bag = HashMap::new();
            let mut add = |text: &str, weight: f64| {
                for token in tokens(text) {
                    *bag.entry(token).or_insert(0.0) += weight;
                }
            };
            add(&application.title, 3.0);
            add(application.organization.as_deref().unwrap_or_default(), 2.0);
            for link in [&application.application_url, &application.source_url].into_iter().flatten() {
                add(link, 1.0);
            }
            add(application.notes.as_deref().unwrap_or_default(), 1.0);
            add(&body.chars().take(12_000).collect::<String>(), 1.0);
            bag
        })
        .collect();
    let count = bags.len().max(1) as f64;
    let average = bags.iter().map(|bag| bag.values().sum::<f64>()).sum::<f64>() / count;
    let mut frequency: HashMap<&str, usize> = HashMap::new();
    for bag in &bags {
        for token in bag.keys() {
            *frequency.entry(token).or_insert(0) += 1;
        }
    }
    let query: HashSet<String> = tokens(receipt_text).into_iter().collect();
    let links: HashSet<String> = receipt_links.iter().filter_map(|link| bare_link(link)).collect();
    let hosts: HashSet<String> = receipt_links.iter().filter_map(|link| host(link)).collect();
    let (k1, b) = (1.4, 0.6);
    let mut ranked: Vec<Retrieved> = bags
        .iter()
        .enumerate()
        .map(|(index, bag)| {
            let length = bag.values().sum::<f64>();
            let mut score: f64 = query
                .iter()
                .filter_map(|term| bag.get(term).map(|tf| (term, tf)))
                .map(|(term, tf)| {
                    let df = *frequency.get(term.as_str()).unwrap_or(&0) as f64;
                    let idf = ((count - df + 0.5) / (df + 0.5) + 1.0).ln();
                    idf * tf * (k1 + 1.0) / (tf + k1 * (1.0 - b + b * length / average.max(1.0)))
                })
                .sum();
            let (application, _) = &documents[index];
            let app_links: Vec<&String> =
                [&application.application_url, &application.source_url].into_iter().flatten().collect();
            let mut reason = "Similar wording";
            if app_links.iter().any(|link| bare_link(link).is_some_and(|link| links.contains(&link))) {
                score += 12.0;
                reason = "Same page link";
            } else if app_links.iter().any(|link| host(link).is_some_and(|host| hosts.contains(&host))) {
                score += 3.0;
                reason = "Same website";
            }
            Retrieved { index, score, reason }
        })
        .filter(|item| item.score > 0.5)
        .collect();
    ranked.sort_by(|a, b| b.score.total_cmp(&a.score));
    ranked.truncate(limit);
    ranked
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Status;

    fn app(id: &str, title: &str, organization: &str, link: &str) -> Application {
        Application {
            id: id.into(),
            title: title.into(),
            organization: Some(organization.into()),
            source_url: Some(link.into()),
            application_url: None,
            deadline: None,
            deadline_at: None,
            status: Status::ToApply,
            submitted_at: None,
            created_at: 0,
            updated_at: 0,
            capture_count: 0,
            notes: None,
            category: None,
            checklist: Vec::new(),
            recommenders: Vec::new(),
            outcome: None,
        }
    }

    #[test]
    fn finds_the_program_named_on_the_receipt() {
        let docs = vec![
            (app("phd", "PhD in Machine Learning", "MBZUAI", "https://mbzuai.ac.ae/phd-ml"), String::new()),
            (app("msc", "Master of Science in Artificial Intelligence", "MBZUAI", "https://mbzuai.ac.ae/msc-ai"),
                "Natural Language Processing concentration".into()),
            (app("res", "Product Design Residency", "Fieldwork Studio", "https://fieldwork.example"), String::new()),
        ];
        let receipt = "MBZUAI admissions. Thank you for applying to the MSc in Artificial Intelligence (NLP).";
        let ranked = retrieve(&docs, receipt, &[], 5);
        assert_eq!(docs[ranked[0].index].0.id, "msc");
        assert!(ranked.iter().all(|item| docs[item.index].0.id != "res"));
        let linked = retrieve(&docs, "Confirmation", &["https://www.fieldwork.example/".into()], 5);
        assert_eq!(docs[linked[0].index].0.id, "res");
        assert_eq!(linked[0].reason, "Same page link");
    }
}
