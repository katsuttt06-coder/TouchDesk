//! カレンダーのデータ型と Google API 応答の変換（プラットフォーム非依存・テストあり）
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarStatus {
    pub client_configured: bool,
    pub signed_in: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarInfo {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub primary: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub calendar_id: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    /// 時刻指定: RFC3339。終日: "YYYY-MM-DD"
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub html_link: Option<String>,
    pub color: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CalendarResult {
    pub events: Vec<Event>,
    /// 取得日時（UNIX ms）
    pub fetched_at: u64,
    pub from_cache: bool,
    pub error: Option<String>,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|x| x.as_str()).map(|x| x.to_string())
}

fn trunc(t: String, n: usize) -> String {
    t.chars().take(n).collect()
}

pub fn parse_calendar_list(v: &Value) -> Vec<CalendarInfo> {
    v.get("items")
        .and_then(|i| i.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|c| {
                    Some(CalendarInfo {
                        id: s(c, "id")?,
                        name: s(c, "summaryOverride").or_else(|| s(c, "summary")).unwrap_or_default(),
                        color: s(c, "backgroundColor").unwrap_or_else(|| "#38bdf8".into()),
                        primary: c.get("primary").and_then(|p| p.as_bool()).unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_events(v: &Value, calendar_id: &str, color: &str) -> Vec<Event> {
    let Some(items) = v.get("items").and_then(|i| i.as_array()) else { return vec![] };
    items
        .iter()
        .filter(|e| s(e, "status").as_deref() != Some("cancelled"))
        .filter_map(|e| {
            let start = e.get("start")?;
            let end = e.get("end")?;
            let (start_s, end_s, all_day) = match (s(start, "dateTime"), s(end, "dateTime")) {
                (Some(a), Some(b)) => (a, b, false),
                _ => (s(start, "date")?, s(end, "date")?, true),
            };
            Some(Event {
                id: s(e, "id")?,
                calendar_id: calendar_id.to_string(),
                title: trunc(s(e, "summary").unwrap_or_else(|| "（タイトルなし）".into()), 300),
                description: s(e, "description").map(|d| trunc(d, 2000)),
                location: s(e, "location").map(|d| trunc(d, 300)),
                start: start_s,
                end: end_s,
                all_day,
                html_link: s(e, "htmlLink").filter(|l| crate::shell::is_allowed(l)),
                color: color.to_string(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_timed_allday_and_skips_cancelled() {
        let v: Value = serde_json::from_str(r#"{"items":[
          {"id":"a","summary":"会議","start":{"dateTime":"2026-12-07T10:00:00+09:00"},"end":{"dateTime":"2026-12-07T11:00:00+09:00"},"htmlLink":"https://www.google.com/calendar/event?eid=a"},
          {"id":"b","summary":"休み","start":{"date":"2026-12-08"},"end":{"date":"2026-12-09"},"htmlLink":"https://evil.example.com/"},
          {"id":"c","status":"cancelled","start":{"date":"2026-12-08"},"end":{"date":"2026-12-09"}},
          {"id":"d","start":{"dateTime":"2026-12-07T12:00:00Z"},"end":{"dateTime":"2026-12-07T13:00:00Z"}}
        ]}"#).unwrap();
        let ev = parse_events(&v, "primary", "#ff0000");
        assert_eq!(ev.len(), 3);
        assert!(!ev[0].all_day);
        assert!(ev[1].all_day);
        assert_eq!(ev[1].html_link, None); // 許可されていないリンクは捨てる
        assert_eq!(ev[2].title, "（タイトルなし）");
    }

    #[test]
    fn parses_calendar_list() {
        let v: Value = serde_json::from_str(r##"{"items":[{"id":"me@example.com","summary":"自分","backgroundColor":"#9fe1e7","primary":true},{"id":"x","summary":"祝日","summaryOverride":"日本の祝日"}]}"##).unwrap();
        let l = parse_calendar_list(&v);
        assert_eq!(l.len(), 2);
        assert!(l[0].primary);
        assert_eq!(l[1].name, "日本の祝日");
    }
}
