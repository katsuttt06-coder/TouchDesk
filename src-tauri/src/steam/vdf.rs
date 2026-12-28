//! Valve の KeyValues（VDF / ACF）テキスト形式の最小パーサー。
//! `"key" "value"` と `"key" { ... }` だけを扱う（#include・条件式は無視）。

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Str(String),
    Obj(Vec<(String, Value)>),
}

impl Value {
    /// キーは大文字小文字を区別しない（Steam のファイルでは表記揺れがある）
    pub fn get(&self, key: &str) -> Option<&Value> {
        match self {
            Value::Obj(kv) => kv.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v),
            Value::Str(_) => None,
        }
    }
    pub fn get_str(&self, key: &str) -> Option<&str> {
        match self.get(key)? {
            Value::Str(s) => Some(s),
            Value::Obj(_) => None,
        }
    }
    pub fn children(&self) -> impl Iterator<Item = (&str, &Value)> {
        let kv: &[(String, Value)] = match self {
            Value::Obj(kv) => kv,
            Value::Str(_) => &[],
        };
        kv.iter().map(|(k, v)| (k.as_str(), v))
    }
}

enum Tok {
    S(String),
    Open,
    Close,
}

fn tokenize(s: &str) -> Option<Vec<Tok>> {
    let mut out = Vec::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '{' => out.push(Tok::Open),
            '}' => out.push(Tok::Close),
            '"' => {
                let mut v = String::new();
                loop {
                    match it.next()? {
                        '"' => break,
                        '\\' => match it.next()? {
                            'n' => v.push('\n'),
                            't' => v.push('\t'),
                            '\\' => v.push('\\'),
                            '"' => v.push('"'),
                            o => {
                                v.push('\\');
                                v.push(o)
                            }
                        },
                        o => v.push(o),
                    }
                }
                out.push(Tok::S(v));
            }
            '/' if it.peek() == Some(&'/') => {
                for c in it.by_ref() {
                    if c == '\n' {
                        break;
                    }
                }
            }
            c if c.is_whitespace() => {}
            _ => {
                // 引用符なしのトークン
                let mut v = String::from(c);
                while let Some(&n) = it.peek() {
                    if n.is_whitespace() || n == '{' || n == '}' || n == '"' {
                        break;
                    }
                    v.push(n);
                    it.next();
                }
                out.push(Tok::S(v));
            }
        }
    }
    Some(out)
}

fn obj(toks: &[Tok], i: &mut usize, depth: usize) -> Option<Vec<(String, Value)>> {
    if depth > 32 {
        return None;
    }
    let mut kv = Vec::new();
    while *i < toks.len() {
        match &toks[*i] {
            Tok::Close => {
                *i += 1;
                return Some(kv);
            }
            Tok::Open => return None,
            Tok::S(k) => {
                *i += 1;
                match toks.get(*i)? {
                    Tok::S(v) => {
                        *i += 1;
                        kv.push((k.clone(), Value::Str(v.clone())));
                    }
                    Tok::Open => {
                        *i += 1;
                        let child = obj(toks, i, depth + 1)?;
                        kv.push((k.clone(), Value::Obj(child)));
                    }
                    Tok::Close => return None,
                }
            }
        }
    }
    if depth == 0 {
        Some(kv)
    } else {
        None
    }
}

/// テキスト全体を 1 つのオブジェクトとして読む。壊れていれば None
pub fn parse(s: &str) -> Option<Value> {
    let toks = tokenize(s)?;
    let mut i = 0;
    let kv = obj(&toks, &mut i, 0)?;
    if kv.is_empty() {
        return None;
    }
    Some(Value::Obj(kv))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn basic() {
        let v = parse("\"a\" { \"b\" \"1\" // c\n \"C\" { \"d\" \"x\\\\y\" } }").unwrap();
        let a = v.get("a").unwrap();
        assert_eq!(a.get_str("b"), Some("1"));
        assert_eq!(a.get("c").unwrap().get_str("d"), Some("x\\y"));
    }
    #[test]
    fn broken() {
        assert!(parse("\"a\" { \"b\"").is_none());
        assert!(parse("\"a\" { \"b\" \"1\" ").is_none());
        assert!(parse("}").is_none());
        assert!(parse("").is_none());
        assert!(parse(&"\"a\" {".repeat(40)).is_none());
    }
}
