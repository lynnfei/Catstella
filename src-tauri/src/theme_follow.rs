//! Overlay metadata lives in the managed ledger, outside host JSON and exported ZIPs.
use super::*;

#[cfg(test)]
const FIELDS: [&str; 5] = ["background", "primary", "home", "chat", "column"];

pub(super) fn records(dir: &Path) -> Result<Map<String, Value>, String> {
    let path = dir.join(MANAGED_LEDGER_FILE);
    if fs::symlink_metadata(&path).is_err_and(|e| e.kind() == io::ErrorKind::NotFound) {
        return Ok(Map::new());
    }
    let bytes = read_plain(&path, 1024 * 1024).ok_or("无法安全读取主题覆盖记录")?;
    let ledger: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    match ledger.get("overrides") {
        None => Ok(Map::new()),
        Some(Value::Object(items)) => Ok(items.clone()),
        _ => Err("主题覆盖记录损坏，已停止写入".into()),
    }
}

#[cfg(test)]
fn color(doc: &Value, key: &str, light: bool) -> String {
    if let Some((r, g, b)) = doc["seeds"][key].as_str().and_then(parse_hex_rgb) {
        return fmt_rgb(r, g, b);
    }
    match (key, light) {
        ("primary", true) => "#6949be",
        ("primary", false) => "#beabff",
        (_, true) => "#f5f4fa",
        _ => "#191827",
    }
    .into()
}

#[cfg(test)]
fn defaults(doc: &Value) -> Value {
    let light = doc["mode"]
        .as_str()
        .is_some_and(|v| v.eq_ignore_ascii_case("light"));
    json!({"background":color(doc,"background",light),"primary":color(doc,"primary",light),
        "home":surface_opacity(doc,"home"),"chat":surface_opacity(doc,"chat"),
        "column":surface_opacity(doc,"chatColumn")})
}

// Passive checks use file metadata. Startup and explicit scans verify actual bytes.
#[cfg(test)]
fn file_stamp(dir: &Path, doc: &Value) -> String {
    let mut stamp = revision(doc);
    for slot in ["home", "chat", "chatColumn"] {
        if let Some((_, path)) = slot_path(dir, doc, slot) {
            if let Ok(m) = fs::symlink_metadata(path) {
                stamp.push_str(&format!(
                    "{slot}:{}:{:?}:{}",
                    m.len(),
                    m.modified(),
                    is_redirected(&m)
                ));
            }
        }
    }
    theme_digest(stamp.as_bytes())
}

// Include replaced image bytes even when theme JSON and filenames have not changed.
#[cfg(test)]
fn fingerprint(dir: &Path, doc: &Value) -> String {
    let mut stamp = revision(doc);
    for slot in ["home", "chat", "chatColumn"] {
        if let Some((_, bytes)) = raster_for_slot(dir, doc, slot) {
            stamp.push_str(slot);
            stamp.push_str(&theme_digest(&bytes));
        }
    }
    theme_digest(stamp.as_bytes())
}

#[cfg(test)]
pub(super) fn record(dir: &Path, doc: &Value, p: &Value, label: &str) -> Value {
    let base = defaults(doc);
    let mut fields = Map::new();
    for key in FIELDS {
        if key == "column" && p["smart"] == true {
            continue;
        }
        // A prior override may now equal an upstream value. Preserve its intent
        // unless the editor explicitly unpins the field.
        let pin = p["pins"].as_array().map(|a| a.iter().any(|v| v == key));
        if pin.unwrap_or(p[key] != base[key]) {
            fields.insert(key.into(), p[key].clone());
        }
    }
    json!({"plugin":p["plugin"],"file":p["file"],"sourceId":doc["id"],"label":label,
        "meta":file_stamp(dir,doc),
        "fields":fields,"smart":p["smart"]==true,"source":fingerprint(dir,doc)})
}

#[cfg(test)]
fn target_stamp(dir: &Path, id: &str) -> Result<String, String> {
    if !crate::third_party::plain_dir(dir)
        || !crate::third_party::plain_dir(&dir.join("themes"))
        || !crate::third_party::plain_dir(&dir.join("assets"))
    {
        return Err("托管目录不可用".into());
    }
    let file = dir.join("themes").join(format!("{id}.json"));
    let bytes = read_plain(&file, MAX_THEME_JSON_BYTES).ok_or("托管预设缺失")?;
    let doc = parse_theme_json(bytes.clone())?;
    if doc["id"] != id {
        return Err("托管主题编号已变化".into());
    }
    let mut hash = theme_digest(&bytes);
    for slot in ["home", "chat", "chatColumn"] {
        if let Some(src) = doc["wallpapers"][slot]["src"].as_str() {
            if !is_allowed_relative_asset(src) || !src.starts_with(&format!("assets/{id}-")) {
                return Err("托管资源不属于当前主题".into());
            }
            let file =
                read_plain(&dir.join(src), MAX_RASTER_BYTES).ok_or("托管资源丢失或不可读")?;
            hash.push_str(&theme_digest(&file));
        }
    }
    Ok(theme_digest(hash.as_bytes()))
}

#[cfg(test)]
pub(super) fn save(
    dir: &Path,
    themes: &BTreeSet<String>,
    assets: &BTreeSet<String>,
    id: &str,
    record: &Value,
) -> Result<(), String> {
    let mut entry = record.clone();
    entry["target"] = json!(target_stamp(dir, id)?);
    let mut all = records(dir)?;
    all.insert(id.to_string(), entry);
    write_ledger(dir, themes, assets, all)
}

#[cfg(test)]
fn refresh_one(
    root: &Path,
    id: &str,
    entry: &Value,
    reply: &Value,
    ask: bool,
) -> Result<Value, String> {
    let plugin = entry["plugin"].as_str().ok_or("缺少原插件")?;
    let file = entry["file"].as_str().ok_or("缺少原文件")?;
    if id != copy_id(plugin, file) {
        return Err("来源与托管编号不符".into());
    }
    let doc = external_doc(root, plugin, file).ok_or("原插件缺失或格式已变")?;
    if doc["id"] != entry["sourceId"] {
        return Err("原主题编号已改变".into());
    }
    if !doc["seeds"].is_object() && !doc["wallpapers"].is_object() {
        return Err("原主题内容不完整".into());
    }
    let dir = root.join(plugin);
    if reply["passive"] == true && entry["meta"] == file_stamp(&dir, &doc) {
        return Ok(Value::Null);
    }
    let stamp = fingerprint(&dir, &doc);
    if entry["source"] == stamp {
        return Ok(Value::Null);
    }
    let managed = root.join(MANAGED_PLUGIN_DIR);
    let output = target_stamp(&managed, id)?;
    if entry["target"] != output {
        return Err("托管文件被外部修改".into());
    }
    let mut p = defaults(&doc);
    let fields = entry["fields"].as_object().ok_or("覆盖项无效")?;
    for key in FIELDS {
        if let Some(value) = fields.get(key) {
            p[key] = value.clone();
        }
    }
    p["pins"] = json!(fields.keys().collect::<Vec<_>>());
    p["plugin"] = json!(plugin);
    p["file"] = json!(file);
    p["revision"] = json!(revision(&doc));
    let owned = managed.join("themes").join(format!("{id}.json"));
    p["expected"] = parse_theme_summary(&owned)?["revision"].clone();
    p["label"] = entry["label"].clone();
    p["smart"] = entry["smart"].clone();
    let smart = p["smart"] == true;
    let column = raster_for_slot(&dir, &doc, "chatColumn").is_some();
    p["keepColumn"] = json!(column && !smart);
    if !smart && p["column"] != 0 && !column && !doc["wallpapers"]["chatColumn"].is_null() {
        let layer = &doc["wallpapers"]["chatColumn"];
        if !layer
            .as_str()
            .or_else(|| layer["src"].as_str())
            .is_some_and(|s| s.to_ascii_lowercase().ends_with(".svg"))
        {
            return Err("原阅读层资源不可用".into());
        }
    }
    if smart && p["chat"] != 0 {
        let token = theme_digest(format!("{id}{stamp}{output}{}", revision(entry)).as_bytes());
        if reply["token"] != token {
            if reply["skip"]
                .as_array()
                .is_some_and(|v| v.iter().any(|t| t == &token))
            {
                return Ok(Value::Null);
            }
            if !ask {
                return Ok(json!({"deferred":true}));
            }
            let preview = plugin_preview(root, plugin, file, Some("chat")).ok_or("新壁纸不可用")?;
            return Ok(json!({"token":token,"preview":preview,"chat":p["chat"],
                "light":doc["mode"].as_str().is_some_and(|m|m.eq_ignore_ascii_case("light"))}));
        }
        p["column"] = json!(reply["column"]
            .as_u64()
            .filter(|v| *v <= 100)
            .ok_or("壁纸调光采样失败")?);
    }
    if smart && p["chat"] == 0 {
        p["column"] = json!(0);
    }
    p["sourceStamp"] = json!(stamp);
    customize(root, &p)?;
    Ok(json!({"updated":true}))
}

#[cfg(test)]
pub(super) fn refresh(root: &Path, reply: &Value) -> Result<Value, String> {
    let dir = root.join(MANAGED_PLUGIN_DIR);
    let mut issues = Vec::new();
    let mut updated = 0;
    let mut pending = Value::Null;
    if crate::third_party::plain_dir(root) && crate::third_party::plain_dir(&dir) {
        let all = records(&dir)?;
        if !all.is_empty() {
            let LedgerLoad::Ok { themes, .. } = load_managed_ledger_strict(&dir) else {
                return Err("受管清单不可用".into());
            };
            for (id, entry) in all.iter().take(MAX_THEMES_PER_PLUGIN) {
                if !themes.contains(&format!("{id}.json")) {
                    continue;
                }
                match refresh_one(root, id, entry, reply, pending.is_null()) {
                    Ok(v) if v["updated"] == true => updated += 1,
                    Ok(v) if v["token"].is_string() => pending = v,
                    Ok(_) => (),
                    Err(reason) => issues.push(format!(
                        "{} · {}，保留当前版本",
                        entry["label"].as_str().unwrap_or(id),
                        reason
                    )),
                }
            }
        }
    }
    Ok(json!({"updated":updated,"pending":pending,"issues":issues}))
}
