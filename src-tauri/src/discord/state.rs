#![cfg_attr(not(windows), allow(dead_code))]
//! Discord RPC の状態（プラットフォーム非依存・テストあり）。
//! RPC から届いたメッセージを状態に反映する純粋関数を集める。
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub enum RpcStatus {
    /// Client ID 未設定（RPC を使わない）
    #[default]
    Disabled,
    Connecting,
    /// Discord が起動していない、または IPC に接続できない
    NotRunning,
    /// Discord 上で許可待ち
    Authorizing,
    Connected,
    Error,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Participant {
    pub id: String,
    pub name: String,
    pub avatar_url: Option<String>,
    pub muted: bool,
    pub deafened: bool,
    pub speaking: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VoiceChannel {
    pub id: String,
    pub name: String,
    pub guild_id: Option<String>,
    pub guild_name: Option<String>,
    pub participants: Vec<Participant>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RpcState {
    pub status: RpcStatus,
    pub message: Option<String>,
    /// None = 状態不明
    pub self_mute: Option<bool>,
    pub self_deaf: Option<bool>,
    /// None = 状態不明、Some(None) は「未接続（ボイスチャンネルにいない）」を表すため Option<Option<>> を使わず connected フラグで表現
    pub in_voice: Option<bool>,
    pub channel: Option<VoiceChannel>,
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|x| x.as_str()).map(|x| x.to_string())
}

pub fn avatar_url(user: &Value) -> Option<String> {
    let id = s(user, "id")?;
    let hash = s(user, "avatar")?;
    if !id.chars().all(|c| c.is_ascii_digit()) || !hash.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return None;
    }
    Some(format!("https://cdn.discordapp.com/avatars/{id}/{hash}.png?size=64"))
}

pub fn participant(vs: &Value) -> Option<Participant> {
    let user = vs.get("user")?;
    let st = vs.get("voice_state").cloned().unwrap_or(Value::Null);
    let b = |k: &str| st.get(k).and_then(|x| x.as_bool()).unwrap_or(false);
    Some(Participant {
        id: s(user, "id")?,
        name: s(vs, "nick")
            .or_else(|| s(user, "global_name"))
            .or_else(|| s(user, "username"))
            .unwrap_or_default(),
        avatar_url: avatar_url(user),
        muted: b("mute") || b("self_mute"),
        deafened: b("deaf") || b("self_deaf"),
        speaking: false,
    })
}

/// GET_SELECTED_VOICE_CHANNEL の data（null の場合は未接続）
pub fn channel_from(data: &Value) -> Option<VoiceChannel> {
    if data.is_null() {
        return None;
    }
    Some(VoiceChannel {
        id: s(data, "id")?,
        name: s(data, "name").unwrap_or_default(),
        guild_id: s(data, "guild_id"),
        guild_name: None,
        participants: data
            .get("voice_states")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(participant).collect())
            .unwrap_or_default(),
    })
}

/// DISPATCH イベントを状態に反映する。戻り値: 状態が変わったか
pub fn apply_event(st: &mut RpcState, evt: &str, data: &Value) -> bool {
    match evt {
        "VOICE_SETTINGS_UPDATE" => {
            st.self_mute = data.get("mute").and_then(|v| v.as_bool());
            st.self_deaf = data.get("deaf").and_then(|v| v.as_bool());
            true
        }
        "VOICE_STATE_CREATE" | "VOICE_STATE_UPDATE" => {
            let (Some(ch), Some(p)) = (st.channel.as_mut(), participant(data)) else { return false };
            match ch.participants.iter_mut().find(|x| x.id == p.id) {
                Some(x) => {
                    let speaking = x.speaking;
                    *x = Participant { speaking, ..p };
                }
                None => ch.participants.push(p),
            }
            true
        }
        "VOICE_STATE_DELETE" => {
            let Some(ch) = st.channel.as_mut() else { return false };
            let id = data.get("user").and_then(|u| s(u, "id"));
            ch.participants.retain(|x| Some(&x.id) != id.as_ref());
            true
        }
        "SPEAKING_START" | "SPEAKING_STOP" => {
            let Some(ch) = st.channel.as_mut() else { return false };
            let id = s(data, "user_id");
            for x in &mut ch.participants {
                if Some(&x.id) == id.as_ref() {
                    x.speaking = evt == "SPEAKING_START";
                }
            }
            true
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn chan() -> Value {
        json!({"id":"10","name":"雑談","guild_id":"1","voice_states":[
            {"nick":"たろう","user":{"id":"100","username":"taro","avatar":"abc"},"voice_state":{"self_mute":true}},
            {"user":{"id":"200","username":"hana","global_name":"はな"},"voice_state":{}}]})
    }

    #[test]
    fn builds_channel_and_participants() {
        let c = channel_from(&chan()).unwrap();
        assert_eq!(c.participants.len(), 2);
        assert_eq!(c.participants[0].name, "たろう");
        assert!(c.participants[0].muted);
        assert_eq!(c.participants[0].avatar_url.as_deref(), Some("https://cdn.discordapp.com/avatars/100/abc.png?size=64"));
        assert_eq!(c.participants[1].name, "はな");
        assert!(channel_from(&Value::Null).is_none());
    }

    #[test]
    fn applies_events() {
        let mut st = RpcState { channel: channel_from(&chan()), ..Default::default() };
        assert!(apply_event(&mut st, "SPEAKING_START", &json!({"user_id":"200"})));
        assert!(st.channel.as_ref().unwrap().participants[1].speaking);
        apply_event(&mut st, "VOICE_STATE_UPDATE", &json!({"user":{"id":"200","username":"hana"},"voice_state":{"self_deaf":true}}));
        let p = &st.channel.as_ref().unwrap().participants[1];
        assert!(p.deafened && p.speaking, "発話状態は保持される");
        apply_event(&mut st, "VOICE_STATE_DELETE", &json!({"user":{"id":"100"}}));
        assert_eq!(st.channel.as_ref().unwrap().participants.len(), 1);
        apply_event(&mut st, "VOICE_SETTINGS_UPDATE", &json!({"mute":true,"deaf":false}));
        assert_eq!((st.self_mute, st.self_deaf), (Some(true), Some(false)));
    }

    #[test]
    fn rejects_odd_avatar_values() {
        assert_eq!(avatar_url(&json!({"id":"1","avatar":"../x"})), None);
    }
}
