pub(crate) mod markers;
use std::{collections::HashMap, fmt};

use chrono::{DateTime, FixedOffset, TimeZone as _, Utc};
use fitparser::{
    FitDataField, FitDataRecord, Value,
    de::{FitObject, FitStreamProcessor},
    profile::MesgNum,
};
use sha2::{Digest as _, Sha256};

pub const PARSER_VERSION: &str = "fitparser-0.12.0/normalizer-2";

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LocalDateSource {
    FitOffset { offset_minutes: i32 },
    PhoneOffset { offset_minutes: i32 },
    LibraryTimezone { timezone: String },
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedFit {
    pub bytes: usize,
    pub sha256: String,
    pub parser_version: String,
    pub manufacturer: Option<String>,
    pub product_name: Option<String>,
    pub sessions: Vec<DecodedSession>,
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedSession {
    pub ordinal: usize,
    pub message_index: Option<i64>,
    pub start_time_utc: i64,
    pub end_time_utc: i64,
    pub local_date: String,
    pub local_date_source: LocalDateSource,
    pub sport: String,
    pub sub_sport: Option<String>,
    pub distance_m: Option<f64>,
    pub timer_seconds: Option<f64>,
    pub elapsed_seconds: Option<f64>,
    pub moving_seconds: Option<f64>,
    pub source_avg_speed_mps: Option<f64>,
    pub avg_heart_rate_bpm: Option<i64>,
    pub max_heart_rate_bpm: Option<i64>,
    pub calories: Option<i64>,
    pub total_ascent_m: Option<i64>,
    pub total_descent_m: Option<i64>,
    pub raw_avg_cadence: Option<i64>,
    pub raw_max_cadence: Option<i64>,
    pub raw_fields_json: String,
    pub laps: Vec<DecodedLap>,
    pub samples: Vec<DecodedSample>,
    pub timer_events: Vec<DecodedTimerEvent>,
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedLap {
    pub ordinal: usize,
    pub message_index: Option<i64>,
    pub start_time_utc: Option<i64>,
    pub end_time_utc: Option<i64>,
    pub distance_m: Option<f64>,
    pub timer_seconds: Option<f64>,
    pub elapsed_seconds: Option<f64>,
    pub avg_speed_mps: Option<f64>,
    pub avg_heart_rate_bpm: Option<i64>,
    pub trigger: Option<String>,
    pub raw_fields_json: String,
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedSample {
    pub ordinal: usize,
    pub timestamp_utc: i64,
    pub heart_rate_bpm: Option<i64>,
    pub speed_mps: Option<f64>,
    pub raw_cadence: Option<i64>,
    pub altitude_m: Option<f64>,
    pub position_lat_semicircles: Option<i64>,
    pub position_long_semicircles: Option<i64>,
    pub distance_m: Option<f64>,
    pub step_length_mm: Option<f64>,
    pub raw_fields_json: String,
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedTimerEvent {
    pub ordinal: usize,
    pub timestamp_utc: i64,
    pub event: Option<String>,
    pub event_type: Option<String>,
    pub raw_fields_json: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FitDecodeErrorCode {
    InvalidCrc,
    Truncated,
    InvalidStructure,
}

#[derive(Debug, PartialEq, Eq)]
pub struct FitDecodeError {
    code: FitDecodeErrorCode,
    message: String,
}

impl FitDecodeError {
    fn new(message: impl Into<String>) -> Self {
        Self::with_code(FitDecodeErrorCode::InvalidStructure, message)
    }

    fn with_code(code: FitDecodeErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn from_parser(error: fitparser::Error) -> Self {
        let code = match error.as_ref() {
            fitparser::ErrorKind::InvalidCrc(_) => FitDecodeErrorCode::InvalidCrc,
            fitparser::ErrorKind::UnexpectedEof(_) => FitDecodeErrorCode::Truncated,
            _ => FitDecodeErrorCode::InvalidStructure,
        };
        Self::with_code(code, error.to_string())
    }

    pub fn code(&self) -> FitDecodeErrorCode {
        self.code
    }
}

impl fmt::Display for FitDecodeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for FitDecodeError {}

pub fn decode_fit(bytes: &[u8], library_timezone: &str) -> Result<DecodedFit, FitDecodeError> {
    let timezone = library_timezone.parse::<chrono_tz::Tz>().map_err(|_| {
        FitDecodeError::new(format!("unknown library timezone: {library_timezone}"))
    })?;
    let (records, source_offset_minutes) = parse_records(bytes)?;

    let manufacturer = records
        .iter()
        .find(|record| record.kind() == MesgNum::FileId)
        .and_then(|record| string_field(record, "manufacturer"));
    let product_name = records
        .iter()
        .find(|record| record.kind() == MesgNum::FileId)
        .and_then(|record| string_field(record, "product_name"));

    let session_records: Vec<&FitDataRecord> = records
        .iter()
        .filter(|record| record.kind() == MesgNum::Session)
        .collect();
    if session_records.is_empty() {
        return Err(FitDecodeError::new("FIT contains no activity sessions"));
    }

    let mut session_bounds = Vec::with_capacity(session_records.len());
    for record in &session_records {
        let start = timestamp_field(record, "start_time")
            .ok_or_else(|| FitDecodeError::new("FIT session has no start_time"))?;
        let end = timestamp_field(record, "timestamp")
            .ok_or_else(|| FitDecodeError::new("FIT session has no end timestamp"))?;
        if end < start {
            return Err(FitDecodeError::new("FIT session ends before it starts"));
        }
        session_bounds.push((start, end));
    }
    ensure_unambiguous_bounds(&session_bounds)?;

    let mut laps_by_session = vec![Vec::new(); session_records.len()];
    let mut samples_by_session = vec![Vec::new(); session_records.len()];
    let mut events_by_session = vec![Vec::new(); session_records.len()];

    for record in &records {
        match record.kind() {
            MesgNum::Lap => {
                let timestamp = timestamp_field(record, "timestamp")
                    .or_else(|| timestamp_field(record, "start_time"));
                let owner = owner_for(timestamp, &session_bounds)?;
                laps_by_session[owner].push(record);
            }
            MesgNum::Record => {
                let timestamp = timestamp_field(record, "timestamp")
                    .ok_or_else(|| FitDecodeError::new("FIT record has no timestamp"))?;
                let owner = owner_for(Some(timestamp), &session_bounds)?;
                samples_by_session[owner].push(record);
            }
            MesgNum::Event if string_field(record, "event").as_deref() == Some("timer") => {
                let timestamp = timestamp_field(record, "timestamp")
                    .ok_or_else(|| FitDecodeError::new("FIT timer event has no timestamp"))?;
                let owner = owner_for(Some(timestamp), &session_bounds)?;
                events_by_session[owner].push(record);
            }
            _ => {}
        }
    }

    let sessions = session_records
        .into_iter()
        .enumerate()
        .map(|(ordinal, record)| {
            let (start_time_utc, end_time_utc) = session_bounds[ordinal];
            let (local_date, local_date_source) = local_date(
                start_time_utc,
                source_offset_minutes,
                timezone,
                library_timezone,
            )?;
            let laps = laps_by_session[ordinal]
                .iter()
                .enumerate()
                .map(|(lap_ordinal, lap)| decode_lap(lap_ordinal, lap))
                .collect::<Result<Vec<_>, _>>()?;
            let samples = samples_by_session[ordinal]
                .iter()
                .enumerate()
                .map(|(sample_ordinal, sample)| decode_sample(sample_ordinal, sample))
                .collect::<Result<Vec<_>, _>>()?;
            let timer_events = events_by_session[ordinal]
                .iter()
                .enumerate()
                .map(|(event_ordinal, event)| decode_event(event_ordinal, event))
                .collect::<Result<Vec<_>, _>>()?;

            Ok(DecodedSession {
                ordinal,
                message_index: integer_field(record, "message_index"),
                start_time_utc,
                end_time_utc,
                local_date,
                local_date_source,
                sport: string_field(record, "sport").unwrap_or_else(|| "unknown".to_string()),
                sub_sport: string_field(record, "sub_sport"),
                distance_m: number_field(record, "total_distance"),
                timer_seconds: number_field(record, "total_timer_time"),
                elapsed_seconds: number_field(record, "total_elapsed_time"),
                moving_seconds: number_field(record, "total_moving_time"),
                source_avg_speed_mps: number_field_any(
                    record,
                    &["enhanced_avg_speed", "avg_speed"],
                ),
                avg_heart_rate_bpm: integer_field(record, "avg_heart_rate"),
                max_heart_rate_bpm: integer_field(record, "max_heart_rate"),
                calories: integer_field(record, "total_calories"),
                total_ascent_m: integer_field(record, "total_ascent"),
                total_descent_m: integer_field(record, "total_descent"),
                raw_avg_cadence: integer_field(record, "avg_running_cadence")
                    .or_else(|| integer_field(record, "avg_cadence")),
                raw_max_cadence: integer_field(record, "max_running_cadence")
                    .or_else(|| integer_field(record, "max_cadence")),
                raw_fields_json: markers::session_json(
                    &records,
                    &laps_by_session[ordinal],
                    record,
                    session_bounds.len() == 1,
                )?,
                laps,
                samples,
                timer_events,
            })
        })
        .collect::<Result<Vec<_>, FitDecodeError>>()?;

    Ok(DecodedFit {
        bytes: bytes.len(),
        sha256: sha256(bytes),
        parser_version: format!("{PARSER_VERSION}/profile-{}", fitparser::profile::VERSION),
        manufacturer,
        product_name,
        sessions,
    })
}

fn parse_records(bytes: &[u8]) -> Result<(Vec<FitDataRecord>, Option<i32>), FitDecodeError> {
    let mut processor = FitStreamProcessor::new();
    let mut remaining = bytes;
    let mut records = Vec::new();
    let mut source_offset_minutes = None;

    while !remaining.is_empty() {
        let (next, object) = processor
            .deserialize_next(remaining)
            .map_err(FitDecodeError::from_parser)?;
        match object {
            FitObject::Crc(_) => processor.reset(),
            FitObject::DataMessage(message) => {
                if message.global_message_number() == MesgNum::Activity.as_u16() {
                    source_offset_minutes = raw_local_offset_minutes(message.fields());
                }
                records.push(
                    processor
                        .decode_message(message)
                        .map_err(FitDecodeError::from_parser)?,
                );
            }
            FitObject::Header(_) | FitObject::DefinitionMessage(_) => {}
        }
        if next.len() >= remaining.len() {
            return Err(FitDecodeError::new("FIT parser made no progress"));
        }
        remaining = next;
    }

    Ok((records, source_offset_minutes))
}

fn raw_local_offset_minutes(fields: &HashMap<u8, Value>) -> Option<i32> {
    let utc = raw_integer(fields.get(&253)?)?;
    let local = raw_integer(fields.get(&5)?)?;
    let seconds = local.checked_sub(utc)?;
    if seconds % 60 != 0 || seconds.abs() > 24 * 60 * 60 {
        return None;
    }
    i32::try_from(seconds / 60).ok()
}

fn ensure_unambiguous_bounds(bounds: &[(i64, i64)]) -> Result<(), FitDecodeError> {
    for (index, left) in bounds.iter().enumerate() {
        for right in &bounds[index + 1..] {
            if left.0 <= right.1 && right.0 <= left.1 {
                return Err(FitDecodeError::new(
                    "FIT session boundaries overlap and ownership is ambiguous",
                ));
            }
        }
    }
    Ok(())
}

fn owner_for(timestamp: Option<i64>, bounds: &[(i64, i64)]) -> Result<usize, FitDecodeError> {
    let timestamp = timestamp.ok_or_else(|| {
        FitDecodeError::new("FIT lap or record has no timestamp for session ownership")
    })?;
    let owners: Vec<usize> = bounds
        .iter()
        .enumerate()
        .filter_map(|(index, (start, end))| {
            (*start <= timestamp && timestamp <= *end).then_some(index)
        })
        .collect();
    match owners.as_slice() {
        [owner] => Ok(*owner),
        [] => Err(FitDecodeError::new(
            "FIT lap or record is outside every session boundary",
        )),
        _ => Err(FitDecodeError::new(
            "FIT lap or record belongs to multiple sessions",
        )),
    }
}

pub(super) fn local_date(
    start_time_utc: i64,
    source_offset_minutes: Option<i32>,
    timezone: chrono_tz::Tz,
    timezone_name: &str,
) -> Result<(String, LocalDateSource), FitDecodeError> {
    let utc = DateTime::<Utc>::from_timestamp(start_time_utc, 0)
        .ok_or_else(|| FitDecodeError::new("FIT session timestamp is out of range"))?;
    if let Some(offset_minutes) = source_offset_minutes {
        let offset = FixedOffset::east_opt(offset_minutes * 60)
            .ok_or_else(|| FitDecodeError::new("FIT local offset is out of range"))?;
        return Ok((
            utc.with_timezone(&offset).date_naive().to_string(),
            LocalDateSource::FitOffset { offset_minutes },
        ));
    }
    Ok((
        timezone
            .from_utc_datetime(&utc.naive_utc())
            .date_naive()
            .to_string(),
        LocalDateSource::LibraryTimezone {
            timezone: timezone_name.to_string(),
        },
    ))
}

fn decode_lap(ordinal: usize, record: &FitDataRecord) -> Result<DecodedLap, FitDecodeError> {
    Ok(DecodedLap {
        ordinal,
        message_index: integer_field(record, "message_index"),
        start_time_utc: timestamp_field(record, "start_time"),
        end_time_utc: timestamp_field(record, "timestamp"),
        distance_m: number_field(record, "total_distance"),
        timer_seconds: number_field(record, "total_timer_time"),
        elapsed_seconds: number_field(record, "total_elapsed_time"),
        avg_speed_mps: number_field_any(record, &["enhanced_avg_speed", "avg_speed"]),
        avg_heart_rate_bpm: integer_field(record, "avg_heart_rate"),
        trigger: string_field(record, "lap_trigger"),
        raw_fields_json: raw_json(record)?,
    })
}

fn decode_sample(ordinal: usize, record: &FitDataRecord) -> Result<DecodedSample, FitDecodeError> {
    Ok(DecodedSample {
        ordinal,
        timestamp_utc: timestamp_field(record, "timestamp")
            .ok_or_else(|| FitDecodeError::new("FIT record has no timestamp"))?,
        heart_rate_bpm: integer_field(record, "heart_rate"),
        speed_mps: number_field_any(record, &["enhanced_speed", "speed"]),
        raw_cadence: integer_field(record, "cadence"),
        altitude_m: number_field_any(record, &["enhanced_altitude", "altitude"]),
        position_lat_semicircles: integer_field(record, "position_lat"),
        position_long_semicircles: integer_field(record, "position_long"),
        distance_m: number_field(record, "distance"),
        step_length_mm: number_field(record, "step_length"),
        raw_fields_json: raw_json(record)?,
    })
}

fn decode_event(
    ordinal: usize,
    record: &FitDataRecord,
) -> Result<DecodedTimerEvent, FitDecodeError> {
    Ok(DecodedTimerEvent {
        ordinal,
        timestamp_utc: timestamp_field(record, "timestamp")
            .ok_or_else(|| FitDecodeError::new("FIT timer event has no timestamp"))?,
        event: string_field(record, "event"),
        event_type: string_field(record, "event_type"),
        raw_fields_json: raw_json(record)?,
    })
}

fn field<'a>(record: &'a FitDataRecord, name: &str) -> Option<&'a FitDataField> {
    record.fields().iter().find(|field| field.name() == name)
}

fn timestamp_field(record: &FitDataRecord, name: &str) -> Option<i64> {
    match field(record, name)?.value() {
        Value::Timestamp(value) => Some(value.timestamp()),
        value => raw_integer(value),
    }
}

fn integer_field(record: &FitDataRecord, name: &str) -> Option<i64> {
    raw_integer(field(record, name)?.value())
}

fn raw_integer(value: &Value) -> Option<i64> {
    match value {
        Value::Byte(value) | Value::Enum(value) | Value::UInt8(value) | Value::UInt8z(value) => {
            Some(i64::from(*value))
        }
        Value::SInt8(value) => Some(i64::from(*value)),
        Value::SInt16(value) => Some(i64::from(*value)),
        Value::UInt16(value) | Value::UInt16z(value) => Some(i64::from(*value)),
        Value::SInt32(value) => Some(i64::from(*value)),
        Value::UInt32(value) | Value::UInt32z(value) => Some(i64::from(*value)),
        Value::SInt64(value) => Some(*value),
        Value::UInt64(value) | Value::UInt64z(value) => i64::try_from(*value).ok(),
        Value::Timestamp(value) => Some(value.timestamp()),
        Value::Float32(_)
        | Value::Float64(_)
        | Value::String(_)
        | Value::Array(_)
        | Value::Invalid => None,
    }
}

fn number_field(record: &FitDataRecord, name: &str) -> Option<f64> {
    number(field(record, name)?.value())
}

fn number_field_any(record: &FitDataRecord, names: &[&str]) -> Option<f64> {
    names.iter().find_map(|name| number_field(record, name))
}

fn number(value: &Value) -> Option<f64> {
    match value {
        Value::Float32(value) => Some(f64::from(*value)),
        Value::Float64(value) => Some(*value),
        value => raw_integer(value).map(|value| value as f64),
    }
}

fn string_field(record: &FitDataRecord, name: &str) -> Option<String> {
    match field(record, name)?.value() {
        Value::String(value) => Some(value.clone()),
        value if !matches!(value, Value::Invalid) => Some(value.to_string()),
        _ => None,
    }
}

fn raw_json(record: &FitDataRecord) -> Result<String, FitDecodeError> {
    serde_json::to_string(record).map_err(|error| {
        FitDecodeError::new(format!("could not retain FIT source fields: {error}"))
    })
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}
