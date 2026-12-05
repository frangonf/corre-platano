//! Consent-aware context construction.
//!
//! Each request reconstructs allowed history locally. Provider-owned threads
//! are never consulted, and revoked categories cannot reappear through
//! messages or tool results.

use super::contract::{COACH_MAX_CONTEXT_CHARS, ConsentCategory, ConsentSnapshot};
use super::records::{CoachMessage, MessageRole, MessageStatus};

/// Input for storing one user or assistant message.
#[derive(Debug, Clone, PartialEq)]
pub struct NewMessage {
    pub conversation_id: String,
    pub run_id: Option<String>,
    pub role: MessageRole,
    pub status: MessageStatus,
    pub content: String,
    pub consent_revision: i64,
    pub categories: Vec<ConsentCategory>,
    pub dataset_revision: i64,
    pub calendar_revision: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ContextMessage {
    pub role: MessageRole,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ContextWindow {
    pub messages: Vec<ContextMessage>,
    /// Complete permitted messages dropped only because of the context budget.
    pub omitted_messages: usize,
    /// Union of categories present in the retained history.
    pub categories: Vec<ConsentCategory>,
}

pub fn union_categories(values: &[ConsentCategory]) -> Vec<ConsentCategory> {
    ConsentCategory::ALL
        .iter()
        .copied()
        .filter(|category| values.contains(category))
        .collect()
}

/// A message is replayable when its lineage is established and fully enabled.
pub fn is_replayable(message: &CoachMessage, consent: &ConsentSnapshot) -> bool {
    if !message.status.is_replayable() {
        return false;
    }
    match message.role {
        // Owner-authored text carries no retrieved-data dependency.
        MessageRole::User => true,
        MessageRole::Assistant => {
            if message.categories.is_empty() {
                // Pure conversation with no tool-derived lineage is safe.
                true
            } else {
                message
                    .categories
                    .iter()
                    .all(|category| consent.is_enabled(*category))
            }
        }
    }
}

/// Builds the bounded chronological window of permitted prior messages.
///
/// `newest_first` input comes from the repository's newest-first query; the
/// returned window is chronological. The newest permitted messages are kept
/// until the character budget is exhausted.
pub fn build_context_window(
    newest_first: &[CoachMessage],
    consent: &ConsentSnapshot,
) -> ContextWindow {
    let mut kept: Vec<ContextMessage> = Vec::new();
    let mut used_chars = 0usize;
    let mut omitted_messages = 0usize;
    let mut categories: Vec<ConsentCategory> = Vec::new();

    for message in newest_first {
        if !is_replayable(message, consent) {
            continue;
        }
        let chars = message.content.chars().count();
        if used_chars + chars > COACH_MAX_CONTEXT_CHARS {
            omitted_messages += 1;
            continue;
        }
        used_chars += chars;
        categories = union_categories(
            &categories
                .iter()
                .copied()
                .chain(message.categories.iter().copied())
                .collect::<Vec<_>>(),
        );
        kept.push(ContextMessage {
            role: message.role,
            content: message.content.clone(),
        });
    }
    kept.reverse();
    ContextWindow {
        messages: kept,
        omitted_messages,
        categories,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(
        role: MessageRole,
        status: MessageStatus,
        content: &str,
        categories: Vec<ConsentCategory>,
    ) -> CoachMessage {
        CoachMessage {
            id: "m".to_owned(),
            conversation_id: "c".to_owned(),
            run_id: Some("r".to_owned()),
            ordinal: 0,
            role,
            status,
            content: content.to_owned(),
            consent_revision: 1,
            categories,
            dataset_revision: 0,
            calendar_revision: 0,
            created_at_utc: 0,
        }
    }

    #[test]
    fn user_messages_are_always_replayable_but_incomplete_content_is_not() {
        let consent = ConsentSnapshot::initial();
        let user = message(
            MessageRole::User,
            MessageStatus::Complete,
            "hola",
            Vec::new(),
        );
        assert!(is_replayable(&user, &consent));
        let cancelled = message(
            MessageRole::Assistant,
            MessageStatus::Cancelled,
            "partial",
            Vec::new(),
        );
        assert!(!is_replayable(&cancelled, &consent));
    }

    #[test]
    fn assistant_messages_depend_on_enabled_categories() {
        let mut consent = ConsentSnapshot::initial();
        consent.enabled = vec![ConsentCategory::ActivityFacts];
        let allowed = message(
            MessageRole::Assistant,
            MessageStatus::Complete,
            "last run",
            vec![ConsentCategory::ActivityFacts],
        );
        let blocked = message(
            MessageRole::Assistant,
            MessageStatus::Complete,
            "your note",
            vec![ConsentCategory::Notes],
        );
        let mixed = message(
            MessageRole::Assistant,
            MessageStatus::Complete,
            "mixed",
            vec![
                ConsentCategory::ActivityFacts,
                ConsentCategory::DeterministicMetrics,
            ],
        );
        assert!(is_replayable(&allowed, &consent));
        assert!(!is_replayable(&blocked, &consent));
        assert!(!is_replayable(&mixed, &consent));
    }

    #[test]
    fn window_is_chronological_and_bounded() {
        let consent = ConsentSnapshot::initial();
        let long = "x".repeat(COACH_MAX_CONTEXT_CHARS);
        let newest_first = vec![
            message(
                MessageRole::Assistant,
                MessageStatus::Complete,
                &long,
                Vec::new(),
            ),
            message(
                MessageRole::User,
                MessageStatus::Complete,
                "older",
                Vec::new(),
            ),
        ];
        let window = build_context_window(&newest_first, &consent);
        assert_eq!(window.messages.len(), 1);
        assert_eq!(
            window.messages[0].content,
            "x".repeat(COACH_MAX_CONTEXT_CHARS)
        );
        assert_eq!(window.omitted_messages, 1);
    }
}
