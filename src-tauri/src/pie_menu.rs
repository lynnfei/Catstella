use serde_json::{json, Map, Value};

pub const SETTING_KEYS: &[&str] = &[
    "pieMenuEnabled",
    "pieMenuShortcut",
    "pieModelStrategy",
    "pieAutoSend",
    "pieSlashCommands",
    "piePromptPresets",
    "reducedMotion",
];

const INSTALL: &str = include_str!("pie-menu-host.js");
const READ: &str = "window.__catstellaPieMenu?.poll() ?? null";
const REMOVE: &str = "(() => { window.__catstellaPieMenu?.destroy(); return true; })()";

const THINKING: &[&str] = &[
    "off",
    "minimal",
    "low",
    "medium",
    "high",
    "very-high",
    "max",
    "auto",
];

pub fn normalize_model(key: &str) -> Option<String> {
    let clean = key
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    (!clean.is_empty() && clean.chars().count() <= 96 && !clean.chars().any(char::is_control))
        .then_some(clean)
}

fn normalize_presets(raw: Option<&Value>) -> Value {
    let mut out = Vec::new();
    for item in raw.and_then(Value::as_array).into_iter().flatten() {
        if out.len() == 24 {
            break;
        }
        let (Some(title), Some(body)) = (item["title"].as_str(), item["body"].as_str()) else {
            continue;
        };
        let title = title.trim();
        if title.is_empty()
            || body.trim().is_empty()
            || title.chars().count() > 48
            || body.chars().count() > 6000
            || title.chars().any(char::is_control)
            || body
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
        {
            continue;
        }
        let entry = json!({"title": title, "body": body});
        if !out.contains(&entry) {
            out.push(entry);
        }
    }
    json!(out)
}

fn normalize_slash(raw: Option<&Value>) -> Value {
    let mut out = Vec::new();
    for command in raw
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if out.len() == 16 {
            break;
        }
        let command = command.trim();
        let word = command.split_whitespace().next().unwrap_or("");
        let Some(name) = word.strip_prefix('/') else {
            continue;
        };
        if !name.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
            || !name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            || command.chars().count() > 160
            || command.chars().any(char::is_control)
        {
            continue;
        }
        if !out.contains(&command) {
            out.push(command);
        }
    }
    json!(out)
}

pub fn sanitize(settings: &mut Map<String, Value>) {
    for (key, allowed, default) in [
        ("pieMenuShortcut", &["KeyQ", "Space", "KeyG"][..], "KeyQ"),
        (
            "pieModelStrategy",
            &["pair", "keep", "restore"][..],
            "restore",
        ),
    ] {
        let value = settings
            .get(key)
            .and_then(Value::as_str)
            .filter(|s| allowed.contains(s))
            .unwrap_or(default);
        settings.insert(key.into(), json!(value));
    }
    settings.insert(
        "pieAutoSend".into(),
        json!(settings.get("pieAutoSend").and_then(Value::as_bool) == Some(true)),
    );
    settings.insert(
        "pieSlashCommands".into(),
        normalize_slash(settings.get("pieSlashCommands")),
    );
    settings.insert(
        "piePromptPresets".into(),
        normalize_presets(settings.get("piePromptPresets")),
    );
    let mut history = Map::new();
    if let Some(raw) = settings
        .get("lastThinkingByModel")
        .and_then(Value::as_object)
    {
        for (model, thinking) in raw.iter().take(32) {
            if let (Some(model), Some(thinking)) = (
                normalize_model(model),
                thinking.as_str().filter(|s| THINKING.contains(s)),
            ) {
                history.insert(model, json!(thinking));
            }
        }
    }
    settings.insert("lastThinkingByModel".into(), Value::Object(history));
}

pub fn config(settings: &Map<String, Value>) -> Option<Value> {
    (settings.get("pieMenuEnabled").and_then(Value::as_bool) == Some(true)).then(|| {
        json!({
            "shortcut": settings.get("pieMenuShortcut"),
            "strategy": settings.get("pieModelStrategy"),
            "autoSend": settings.get("pieAutoSend"),
            "slash": settings.get("pieSlashCommands"),
            "prompts": settings.get("piePromptPresets"),
            "history": settings.get("lastThinkingByModel"),
            "reducedMotion": settings.get("reducedMotion"),
        })
    })
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Action {
    Settings,
    Wallpaper,
    Quota,
    Skin,
}

pub struct Events {
    pub actions: Vec<Action>,
    pub observed: Vec<(String, String)>,
}

impl Events {
    fn from_value(value: &Value) -> Self {
        let actions = value["actions"]
            .as_array()
            .into_iter()
            .flatten()
            .take(4)
            .filter_map(|action| match action.as_str()? {
                "settings" => Some(Action::Settings),
                "wallpaper" => Some(Action::Wallpaper),
                "quota" => Some(Action::Quota),
                "skin" => Some(Action::Skin),
                _ => None,
            })
            .collect();
        let observed = value["observed"]
            .as_array()
            .into_iter()
            .flatten()
            .take(8)
            .filter_map(|item| {
                let model = item["model"].as_str().and_then(normalize_model)?;
                let thinking = item["thinking"]
                    .as_str()
                    .filter(|value| THINKING.contains(value))?;
                Some((model, thinking.to_owned()))
            })
            .collect();
        Self { actions, observed }
    }
}

#[derive(Default)]
pub struct Link {
    attempted: bool,
    config: Option<Value>,
}

impl Link {
    pub fn disconnected(&mut self) {
        self.config = None;
    }

    pub fn sync(
        &mut self,
        config: Option<&Value>,
        mut eval: impl FnMut(&str) -> Result<Value, String>,
    ) -> Option<Events> {
        let Some(config) = config else {
            if self.attempted && eval(REMOVE).ok() == Some(Value::Bool(true)) {
                *self = Self::default();
            }
            return None;
        };
        if self.config.as_ref() == Some(config) {
            match eval(READ) {
                Ok(value) if value.is_object() => return Some(Events::from_value(&value)),
                Ok(_) => {}
                Err(_) => return None,
            }
        }
        if self.config.is_some() {
            let expression = format!(
                "(() => {{ const pie = window.__catstellaPieMenu; if (!pie) return false; pie.configure({config}); return true; }})()"
            );
            if eval(&expression).ok() == Some(Value::Bool(true)) {
                self.config = Some(config.clone());
                return None;
            }
        }
        self.attempted = true;
        self.config = None;
        let expression = format!("({INSTALL})({config})");
        if eval(&expression).ok() == Some(Value::Bool(true)) {
            self.config = Some(config.clone());
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_sends_zero_bytes_and_enabled_install_shutdown_are_explicit() {
        let mut link = Link::default();
        assert!(link
            .sync(None, |_| panic!("disabled CDP must not evaluate"))
            .is_none());
        let profile = json!({"shortcut":"KeyQ","prompts":[]});
        link.sync(Some(&profile), |expression| {
            assert!(expression.contains("function installCatstellaPie"));
            Ok(json!(true))
        });
        let events = link.sync(Some(&profile), |expression| {
            assert_eq!(expression, READ);
            Ok(json!({"actions":["quota","unsupported"],"observed":[{"model":"Gemini   Pro","thinking":"high"}]}))
        }).unwrap();
        assert_eq!(events.actions, vec![Action::Quota]);
        assert_eq!(events.observed, vec![("gemini pro".into(), "high".into())]);
        link.disconnected();
        link.sync(None, |expression| {
            assert_eq!(expression, REMOVE);
            Ok(json!(true))
        });
        link.sync(None, |_| panic!("no residual evaluation"));
    }
}
