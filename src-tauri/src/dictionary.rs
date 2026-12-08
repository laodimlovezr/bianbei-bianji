use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fields {
    pub meaning: String,
    pub pos_cn: String,
    pub phonetic: String,
    pub audio: String,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lookup {
    pub term: String,
    #[serde(flatten)]
    pub fields: Fields,
    pub sources: HashMap<String, String>,
    pub usable: bool,
}
pub struct Dictionary {
    client: reqwest::Client,
    slots: Semaphore,
    cache: Mutex<HashMap<String, (Instant, Lookup)>>,
}
impl Dictionary {
    pub fn new() -> Result<Self, reqwest::Error> {
        Ok(Self {
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .redirect(reqwest::redirect::Policy::none())
                .user_agent("BianbeiBianji/0.4")
                .build()?,
            slots: Semaphore::new(3),
            cache: Mutex::new(HashMap::new()),
        })
    }
    async fn fetch(&self, url: reqwest::Url) -> Result<Value, String> {
        let mut response = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            if bytes.len() + chunk.len() > 1_000_000 {
                return Err("词典响应过大".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())
    }
    pub async fn lookup(&self, term: &str) -> Result<Lookup, String> {
        let key = normalize(term)?;
        if let Some((at, data)) = self.cache.lock().map_err(|e| e.to_string())?.get(&key) {
            if at.elapsed() < Duration::from_secs(86400) {
                return Ok(data.clone());
            }
        }
        let _permit = tokio::time::timeout(Duration::from_secs(4), self.slots.acquire())
            .await
            .map_err(|_| "查词繁忙，请稍后重试")?
            .map_err(|e| e.to_string())?;
        let mut youdao = reqwest::Url::parse("https://dict.youdao.com/jsonapi").unwrap();
        youdao.query_pairs_mut().append_pair("q", &key);
        let mut baidu = reqwest::Url::parse("https://fanyi.baidu.com/sug").unwrap();
        baidu.query_pairs_mut().append_pair("kw", &key);
        let mut memory = reqwest::Url::parse("https://api.mymemory.translated.net/get").unwrap();
        memory
            .query_pairs_mut()
            .append_pair("q", &key)
            .append_pair("langpair", "en|zh-CN");
        let mut dict =
            reqwest::Url::parse("https://api.dictionaryapi.dev/api/v2/entries/en/").unwrap();
        dict.path_segments_mut().unwrap().push(&key);
        let (y, b, m, d) = tokio::join!(
            self.fetch(youdao),
            self.fetch(baidu),
            self.fetch(memory),
            self.fetch(dict)
        );
        let sources = [
            ("youdao", &y),
            ("baidu", &b),
            ("mymemory", &m),
            ("dictionary", &d),
        ]
        .iter()
        .map(|(n, r)| {
            (
                n.to_string(),
                if r.is_ok() { "ok" } else { "error" }.to_string(),
            )
        })
        .collect();
        if [&y, &b, &m, &d].iter().all(|r| r.is_err()) {
            return Err("查词上游暂时不可用，请检查网络或手动填写".into());
        }
        let y = y.map(|v| parse_youdao(&v, &key)).unwrap_or_default();
        let b = b.map(|v| parse_baidu(&v, &key)).unwrap_or_default();
        let m = m.map(|v| parse_memory(&v)).unwrap_or_default();
        let d = d.map(|v| parse_dictionary(&v)).unwrap_or_default();
        let fields = Fields {
            meaning: first(&[&y.meaning, &b.meaning, &m.meaning]),
            pos_cn: first(&[&y.pos_cn, &b.pos_cn, &d.pos_cn]),
            phonetic: first(&[&y.phonetic, &d.phonetic]),
            audio: first(&[&y.audio, &d.audio]),
        };
        let usable = [
            &fields.meaning,
            &fields.pos_cn,
            &fields.phonetic,
            &fields.audio,
        ]
        .iter()
        .any(|s| !s.is_empty());
        let data = Lookup {
            term: key.clone(),
            fields,
            sources,
            usable,
        };
        if usable {
            let mut cache = self.cache.lock().map_err(|e| e.to_string())?;
            if cache.len() >= 500 {
                cache.clear();
            }
            cache.insert(key, (Instant::now(), data.clone()));
        }
        Ok(data)
    }
}
pub fn normalize(term: &str) -> Result<String, String> {
    let term = term
        .nfkc()
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    if term.len() > 40
        || !term.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        || !term
            .bytes()
            .all(|b| b.is_ascii_alphabetic() || b"'- .".contains(&b))
    {
        return Err("只支持英文单词或短语，最多40字符".into());
    }
    Ok(term)
}
fn first(values: &[&String]) -> String {
    values
        .iter()
        .find(|s| !s.is_empty())
        .map(|s| (*s).clone())
        .unwrap_or_default()
}
fn string(v: &Value) -> String {
    v.as_str().unwrap_or("").trim().to_string()
}
fn pos(s: &str) -> &str {
    match s.trim_end_matches('.') {
        "n" | "noun" => "名词",
        "v" | "vt" | "vi" | "verb" => "动词",
        "adj" | "adjective" => "形容词",
        "adv" | "adverb" => "副词",
        "prep" | "preposition" => "介词",
        "pron" | "pronoun" => "代词",
        "conj" | "conjunction" => "连词",
        "num" => "数词",
        "art" | "article" => "冠词",
        "int" | "interjection" => "感叹词",
        other => other,
    }
}
fn pos_from(s: &str) -> String {
    let re =
        regex::Regex::new(r"(?:^|[;；,，\s])((?:n|vt|vi|v|adj|adv|prep|pron|conj|num|art|int)\.)")
            .unwrap();
    let mut out = Vec::new();
    for c in re.captures_iter(s) {
        let p = pos(&c[1]).to_string();
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out.join(" / ")
}
fn parse_youdao(v: &Value, key: &str) -> Fields {
    let w = &v["ec"]["word"][0];
    let mut lines = Vec::new();
    if let Some(groups) = w["trs"].as_array() {
        for g in groups {
            if let Some(trs) = g["tr"].as_array() {
                for tr in trs {
                    if let Some(items) = tr["l"]["i"].as_array() {
                        for i in items {
                            let text = string(i);
                            if !text.is_empty() && !lines.contains(&text) {
                                lines.push(text);
                            }
                        }
                    }
                }
            }
        }
    }
    let meaning = lines.join("；").chars().take(1000).collect::<String>();
    let phone = first(&[&string(&w["ukphone"]), &string(&w["usphone"])])
        .trim_matches('/')
        .to_string();
    let mut url = reqwest::Url::parse("https://dict.youdao.com/dictvoice").unwrap();
    url.query_pairs_mut()
        .append_pair("audio", key)
        .append_pair("type", "2");
    Fields {
        pos_cn: pos_from(&meaning),
        audio: if meaning.is_empty() {
            String::new()
        } else {
            url.to_string()
        },
        meaning,
        phonetic: if phone.is_empty() {
            String::new()
        } else {
            format!("/{phone}/")
        },
    }
}
fn parse_baidu(v: &Value, key: &str) -> Fields {
    let rows = v["data"].as_array();
    let row = rows.and_then(|r| r.iter().find(|r| string(&r["k"]).to_lowercase() == key));
    let meaning = row.map(|r| string(&r["v"])).unwrap_or_default();
    Fields {
        pos_cn: pos_from(&meaning),
        meaning,
        ..Default::default()
    }
}
fn parse_memory(v: &Value) -> Fields {
    let text = string(&v["responseData"]["translatedText"]);
    let valid =
        text.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c)) && text.chars().count() < 120;
    Fields {
        meaning: if valid { text } else { String::new() },
        ..Default::default()
    }
}
fn parse_dictionary(v: &Value) -> Fields {
    let e = &v[0];
    let mut parts = Vec::new();
    if let Some(ms) = e["meanings"].as_array() {
        for m in ms {
            let p = pos(m["partOfSpeech"].as_str().unwrap_or("")).to_string();
            if !p.is_empty() && !parts.contains(&p) && parts.len() < 4 {
                parts.push(p);
            }
        }
    }
    let mut f = Fields {
        pos_cn: parts.join(" / "),
        phonetic: string(&e["phonetic"]),
        ..Default::default()
    };
    if let Some(ps) = e["phonetics"].as_array() {
        for p in ps {
            if f.phonetic.is_empty() {
                f.phonetic = string(&p["text"]);
            }
            let a = string(&p["audio"]);
            if f.audio.is_empty() && a.starts_with("https://") {
                f.audio = a;
            }
        }
    }
    f
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn validates_terms() {
        assert_eq!(normalize(" Ice  cream ").unwrap(), "ice cream");
        for term in ["", "苹果", "http://x", "a1", "a/b"] {
            assert!(normalize(term).is_err());
        }
    }
    #[test]
    fn parses_chinese_sources() {
        let y = parse_youdao(
            &json!({"ec":{"word":[{"ukphone":"test","trs":[{"tr":[{"l":{"i":["n. 测试","v. 检验"]}}]}]}]}}),
            "test",
        );
        assert_eq!(y.meaning, "n. 测试；v. 检验");
        assert_eq!(y.pos_cn, "名词 / 动词");
        assert_eq!(y.phonetic, "/test/");
        assert!(y.audio.contains("audio=test"));
        assert!(
            parse_baidu(&json!({"data":[{"k":"other","v":"错误"}]}), "test")
                .meaning
                .is_empty()
        );
    }
    #[test]
    fn parses_dictionary() {
        let f = parse_dictionary(
            &json!([{"phonetics":[{"text":"/a/","audio":"https://example.com/a.mp3"}],"meanings":[{"partOfSpeech":"noun"}]}]),
        );
        assert_eq!(f.pos_cn, "名词");
        assert_eq!(f.phonetic, "/a/");
        assert!(!f.audio.is_empty());
    }
}
