//! Unified declarative content pack (`catstella-pack.json` v1) export & import.
//!
//! Pure Rust, store-ZIP only (zero new crates), fail-closed security:
//! - Strictly static media (PNG/JPEG/WebP) + declarative JSON manifest.
//! - Rejects path traversal, backslashes, control chars, scripts/executables, and symlinks.
//! - Verifies CRC32 on every ZIP entry and SHA-256 on every declared integrity entry.

use crate::agy_theme_plugin::{crc32, write_store_zip};
use crate::assets::{is_valid_slug, probe_image, sha256_hex};
use crate::state::SharedApp;
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const MAX_PACK_ZIP_BYTES: usize = 24 * 1024 * 1024;
const MAX_ENTRY_BYTES: usize = 10 * 1024 * 1024;
const MAX_CHAR_TOTAL_BYTES: usize = 8 * 1024 * 1024;
const MAX_ENTRIES: usize = 32;

const FORBIDDEN_EXTS: &[&str] = &[
    ".js", ".cjs", ".mjs", ".bat", ".cmd", ".ps1", ".py", ".exe", ".dll", ".sh", ".html", ".htm",
    ".vbs", ".msi", ".asar", ".vsix", ".crx", ".xpi",
];

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

fn is_safe_entry_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 160 {
        return false;
    }
    if name.starts_with('/') || name.starts_with('\\') || name.contains('\\') || name.contains('\0') {
        return false;
    }
    if name.chars().any(|c| c.is_control()) {
        return false;
    }
    let parts: Vec<&str> = name.split('/').collect();
    if parts.iter().any(|p| p.is_empty() || *p == "." || *p == "..") {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    if FORBIDDEN_EXTS.iter().any(|ext| lower.ends_with(ext)) {
        return false;
    }
    if name == "catstella-pack.json" {
        return true;
    }
    let is_image = lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".webp");
    if !is_image {
        return false;
    }
    (parts.len() == 2 && parts[0] == "assets")
        || (parts.len() == 3 && parts[0] == "character" && parts[1] == "frames")
}

fn read_u16(buf: &[u8], offset: usize) -> Result<u16, String> {
    let slice = buf
        .get(offset..offset + 2)
        .ok_or_else(|| "ZIP 文件意外截断".to_string())?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32(buf: &[u8], offset: usize) -> Result<u32, String> {
    let slice = buf
        .get(offset..offset + 4)
        .ok_or_else(|| "ZIP 文件意外截断".to_string())?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// Parse a Store-only (method 0) ZIP archive with strict bounds, path, and CRC32 checks.
pub fn read_store_zip(buf: &[u8]) -> Result<BTreeMap<String, Vec<u8>>, String> {
    if buf.len() < 22 || buf.len() > MAX_PACK_ZIP_BYTES {
        return Err("内容包 ZIP 大小超出允许范围（最大 24 MiB）".into());
    }
    let search_start = buf.len().saturating_sub(65_557);
    let mut eocd = None;
    for i in (search_start..=buf.len() - 22).rev() {
        if read_u32(buf, i)? == 0x0605_4b50 {
            eocd = Some(i);
            break;
        }
    }
    let eocd_pos = eocd.ok_or_else(|| "不是有效的 ZIP 内容包".to_string())?;
    let entry_count = read_u16(buf, eocd_pos + 10)? as usize;
    if entry_count == 0 || entry_count > MAX_ENTRIES {
        return Err(format!("内容包条目数量异常（允许 1–{MAX_ENTRIES}）"));
    }
    let cd_size = read_u32(buf, eocd_pos + 12)? as usize;
    let cd_offset = read_u32(buf, eocd_pos + 16)? as usize;
    let cd_end = cd_offset
        .checked_add(cd_size)
        .ok_or_else(|| "ZIP 中央目录偏移溢出".to_string())?;
    if cd_end > eocd_pos {
        return Err("ZIP 中央目录越界".into());
    }

    let mut out = BTreeMap::new();
    let mut pos = cd_offset;
    for _ in 0..entry_count {
        if pos + 46 > cd_end || read_u32(buf, pos)? != 0x0201_4b50 {
            return Err("ZIP 中央目录头损坏".into());
        }
        let method = read_u16(buf, pos + 10)?;
        let expected_crc = read_u32(buf, pos + 16)?;
        let comp_size = read_u32(buf, pos + 20)? as usize;
        let uncomp_size = read_u32(buf, pos + 24)? as usize;
        let name_len = read_u16(buf, pos + 28)? as usize;
        let extra_len = read_u16(buf, pos + 30)? as usize;
        let comment_len = read_u16(buf, pos + 32)? as usize;
        let lh_offset = read_u32(buf, pos + 42)? as usize;

        let name_end = pos + 46 + name_len;
        let name_bytes = buf
            .get(pos + 46..name_end)
            .ok_or_else(|| "ZIP 文件名越界".to_string())?;
        let name = std::str::from_utf8(name_bytes)
            .map_err(|_| "ZIP 文件名不是有效 UTF-8".to_string())?
            .to_string();

        pos = pos
            .checked_add(46 + name_len + extra_len + comment_len)
            .ok_or_else(|| "ZIP 记录偏移溢出".to_string())?;

        if method != 0 {
            return Err(format!("暂仅支持无压缩 Store ZIP 条目（发现压缩方法 {method}: {name}）"));
        }
        if comp_size != uncomp_size || uncomp_size > MAX_ENTRY_BYTES {
            return Err(format!("内容包条目大小不合法: {name}"));
        }
        if !is_safe_entry_name(&name) {
            return Err(format!("内容包包含不安全或不允许的路径: {name}"));
        }
        if out.contains_key(&name) {
            return Err(format!("内容包包含重复条目: {name}"));
        }

        if lh_offset + 30 > buf.len() || read_u32(buf, lh_offset)? != 0x0403_4b50 {
            return Err(format!("ZIP 本地文件头损坏: {name}"));
        }
        let lh_name_len = read_u16(buf, lh_offset + 26)? as usize;
        let lh_extra_len = read_u16(buf, lh_offset + 28)? as usize;
        let data_start = lh_offset
            .checked_add(30 + lh_name_len + lh_extra_len)
            .ok_or_else(|| "ZIP 数据起始偏移溢出".to_string())?;
        let data_end = data_start
            .checked_add(uncomp_size)
            .ok_or_else(|| "ZIP 数据结束偏移溢出".to_string())?;
        let data = buf
            .get(data_start..data_end)
            .ok_or_else(|| format!("ZIP 数据越界: {name}"))?;
        if crc32(data) != expected_crc {
            return Err(format!("ZIP 条目 CRC32 校验失败: {name}"));
        }
        out.insert(name, data.to_vec());
    }
    Ok(out)
}

fn sanitize_pack_slug(raw: &str, fallback: &str) -> String {
    let mut s = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().chars() {
        let low = ch.to_ascii_lowercase();
        if low.is_ascii_lowercase() || low.is_ascii_digit() {
            s.push(low);
            prev_dash = false;
        } else if (low == '-' || low == '_' || low == ' ') && !s.is_empty() && !prev_dash {
            s.push('-');
            prev_dash = true;
        }
        if s.len() >= 48 {
            break;
        }
    }
    while s.ends_with('-') {
        s.pop();
    }
    if s.is_empty() || !s.as_bytes()[0].is_ascii_lowercase() || !is_valid_slug(&s) {
        fallback.to_string()
    } else {
        s
    }
}

fn is_valid_hex_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn ext_for_mime(mime: &str) -> Option<&'static str> {
    match mime {
        "image/png" => Some("png"),
        "image/jpeg" => Some("jpg"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

// Keep pack-level credit separate from each included work. Unknown is not a license.
fn credit(source: &Value) -> Value {
    let author = &source["author"];
    let clean = |v: &Value| v.as_str().map(str::trim).filter(|s| !s.is_empty())
        .map(|s| s.chars().take(512).collect::<String>());
    json!({
        "name": clean(&author["name"]).or_else(|| clean(author)),
        "license": clean(&author["license"]).or_else(|| clean(&source["license"]))
    })
}

fn read_credit(file: &Path) -> Value {
    fs::read(file).ok().and_then(|raw| serde_json::from_slice::<Value>(&raw).ok())
        .map(|m| credit(&m)).unwrap_or_else(|| credit(&Value::Null))
}

pub fn export_current_pack(
    state: &SharedApp,
    out_dir: &Path,
    req: Option<&Value>,
) -> Result<(PathBuf, Value), String> {
    let (ds, settings, walls, chars) = {
        let rt = state.runtime.lock().unwrap();
        (
            rt.dream_skin.clone(),
            rt.settings.clone(),
            rt.wallpapers.clone(),
            rt.character_packs.clone(),
        )
    };
    let preset = ds
        .get("themePreset")
        .and_then(|v| v.as_str())
        .unwrap_or("violet")
        .to_string();
    let raw_id = req
        .and_then(|v| v.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let pack_id = sanitize_pack_slug(raw_id, &format!("catstella-pack-{preset}"));
    let pack_name = req
        .and_then(|v| v.get("name"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(60).collect::<String>())
        .unwrap_or_else(|| format!("Catstella {preset} 搭配包"));

    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut integrity = Map::new();
    let mut capabilities = vec![json!("palette-agy"), json!("palette-web")];

    let wall_id = ds.get("wallpaperId").and_then(|v| v.as_str()).unwrap_or("");
    let mut wall_ref = Value::Null;
    if let Some(wall) = walls.iter().find(|w| w.id == wall_id || w.aliases.iter().any(|a| a == wall_id)) {
        if let Some(src) = wall.file.as_ref().filter(|p| p.is_file()) {
            let bytes = fs::read(src).map_err(|e| format!("读取壁纸失败: {e}"))?;
            if bytes.len() <= MAX_ENTRY_BYTES {
                if let Some(ext) = probe_image(&bytes).and_then(|p| ext_for_mime(p.mime)) {
                    let rel = format!("assets/wallpaper.{ext}");
                    integrity.insert(rel.clone(), json!(sha256_hex(&bytes)));
                    files.push((rel.clone(), bytes));
                    wall_ref = json!({ "home": rel, "chat": rel, "sourceId": wall.id,
                        "author": read_credit(&src.with_extension("credit.json")) });
                    capabilities.push(json!("wallpaper-static"));
                }
            }
        }
    }

    let char_id = settings
        .get("characterPack")
        .and_then(|v| v.as_str())
        .unwrap_or("gemini-star-v1");
    let mut char_obj = json!({ "id": char_id, "bundled": false });
    if let Some(pack) = chars.iter().find(|c| c.id == char_id) {
        if pack.is_user {
            let mut total = 0usize;
            let mut char_files = Vec::new();
            for name in ["idle", "blink", "proud", "sad", "shy", "angry"] {
                let Some(path) = crate::assets::find_character_frame(&pack.dir, name, true) else { continue };
                let bytes = fs::read(&path).map_err(|e| format!("读取角色帧 {name} 失败: {e}"))?;
                total += bytes.len();
                if total > MAX_CHAR_TOTAL_BYTES { return Err("角色帧总计超过 8 MiB，未导出".into()); }
                let ext = probe_image(&bytes).and_then(|p| ext_for_mime(p.mime))
                    .filter(|ext| matches!(*ext, "png" | "webp"))
                    .ok_or_else(|| format!("角色帧 {name} 不是 PNG 或 WebP"))?;
                char_files.push((format!("character/frames/{name}.{ext}"), bytes));
            }
            if char_files.iter().any(|(rel, _)| rel.starts_with("character/frames/idle.")) {
                for (rel, bytes) in char_files {
                    integrity.insert(rel.clone(), json!(sha256_hex(&bytes)));
                    files.push((rel, bytes));
                }
                char_obj = json!({
                    "id": pack.id,
                    "name": pack.name,
                    "description": pack.description,
                    "author": read_credit(&pack.dir.join("manifest.json")),
                    "bundled": true
                });
                capabilities.push(json!("character"));
            }
        }
    }

    let manifest = json!({
        "schemaVersion": 1,
        "id": pack_id,
        "name": pack_name,
        "version": "1.0.0",
        "author": credit(req.unwrap_or(&Value::Null)),
        "capabilities": capabilities,
        "palette": {
            "themePreset": preset,
            "chatTint": ds.get("chatTint").and_then(|v| v.as_str()).unwrap_or(""),
            "chatOpacity": ds.get("chatOpacity").cloned().unwrap_or(Value::Null),
            "replyOpacity": ds.get("replyOpacity").cloned().unwrap_or(Value::Null),
            "wallpaperOpacity": ds.get("opacity").cloned().unwrap_or(json!(55)),
            "wallpaperScrim": ds.get("scrim").cloned().unwrap_or(json!(12))
        },
        "wallpapers": wall_ref,
        "character": char_obj,
        "targets": {
            "antigravityNativeTheme": true,
            "antigravityDreamSkin": true,
            "geminiWeb": true
        },
        "integrity": Value::Object(integrity)
    });

    let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    files.insert(0, ("catstella-pack.json".to_string(), manifest_bytes));

    fs::create_dir_all(out_dir).map_err(|e| format!("无法创建导出目录: {e}"))?;
    let zip_path = out_dir.join(format!("{pack_id}.catstella-pack.zip"));
    write_store_zip(&zip_path, &files).map_err(|e| format!("写入统一内容包失败: {e}"))?;
    Ok((zip_path, manifest))
}

#[cfg(test)]
fn import_pack_bytes(state: &SharedApp, bytes: &[u8], apply: bool) -> Result<Value, String> {
    process_pack(state, bytes, apply, false, &Value::Null)
}

fn process_pack(
    state: &SharedApp,
    zip_bytes: &[u8],
    apply: bool,
    preview: bool,
    options: &Value,
) -> Result<Value, String> {
    process_pack_with_hooks(
        state,
        zip_bytes,
        apply,
        preview,
        options,
        save_pack_receipt,
        crate::state::atomic_write_json,
    )
}

fn process_pack_with_hooks<FR, FW>(
    state: &SharedApp,
    zip_bytes: &[u8],
    apply: bool,
    preview: bool,
    options: &Value,
    receipt_writer: FR,
    json_writer: FW,
) -> Result<Value, String>
where
    FR: Fn(&crate::state::RuntimeData, &Map<String, Value>) -> Result<(), String>,
    FW: FnMut(&Path, &Map<String, Value>) -> Result<(), String>,
{
    let entries = read_store_zip(zip_bytes)?;
    let manifest_raw = entries
        .get("catstella-pack.json")
        .ok_or_else(|| "内容包缺少 catstella-pack.json".to_string())?;
    let manifest: Value =
        serde_json::from_slice(manifest_raw).map_err(|e| format!("清单 JSON 无效: {e}"))?;

    if manifest.get("schemaVersion").and_then(|v| v.as_u64()) != Some(1) {
        return Err("不支持的内容包 schemaVersion（仅支持 1）".into());
    }
    let id = manifest
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| is_valid_slug(s))
        .ok_or_else(|| "内容包 id 不合法".to_string())?
        .to_string();
    let name = manifest
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "内容包缺少 name".to_string())?
        .chars()
        .take(60)
        .collect::<String>();

    // Fail-closed SHA-256 verification for every declared integrity entry.
    if let Some(integrity) = manifest.get("integrity").and_then(|v| v.as_object()) {
        for (rel, expected_val) in integrity {
            let expected = expected_val
                .as_str()
                .filter(|s| is_valid_hex_sha256(s))
                .ok_or_else(|| format!("完整性摘要格式无效: {rel}"))?;
            let data = entries
                .get(rel)
                .ok_or_else(|| format!("内容包缺少声明的文件: {rel}"))?;
            let actual = sha256_hex(data);
            if !actual.eq_ignore_ascii_case(expected) {
                return Err(format!("文件 SHA-256 校验失败: {rel}"));
            }
        }
    }

    // Verify magic bytes for every image entry before writing anything to disk.
    for (rel, data) in &entries {
        if rel == "catstella-pack.json" {
            continue;
        }
        if probe_image(data).is_none() {
            return Err(format!("文件不是有效的 PNG/JPEG/WebP 图片: {rel}"));
        }
    }

    let wall_entries: Vec<_> = entries.iter().filter(|(key, _)| key.starts_with("assets/wallpaper.")).collect();
    if wall_entries.len() > 1 {
        return Err("内容包包含多个重复壁纸文件，已拒绝导入".into());
    }
    let wall = wall_entries.first().copied();
    let mut frames = Vec::new();
    let mut seen_frame_stems = std::collections::HashSet::new();
    let mut total = 0;
    for (path, data) in &entries {
        let Some(file) = path.strip_prefix("character/frames/") else { continue };
        let (stem, ext) = file.rsplit_once('.').ok_or("无效角色帧")?;
        if !matches!(stem, "idle" | "blink" | "proud" | "proud-v3" | "sad" | "shy" | "angry")
            || !matches!(ext, "png" | "webp")
            || probe_image(data).and_then(|p| ext_for_mime(p.mime)) != Some(ext)
        {
            return Err(format!("暂不支持此角色帧: {file}"));
        }
        let canonical = if stem == "proud-v3" { "proud" } else { stem };
        if !seen_frame_stems.insert(canonical) {
            return Err(format!("角色包包含重复或歧义的帧: {file}"));
        }
        total += data.len();
        if total > MAX_CHAR_TOTAL_BYTES { return Err("角色帧超过 8 MiB".into()); }
        frames.push((file, data));
    }
    let has_char = frames.iter().any(|(file, _)| file.starts_with("idle."));
    let raw_cid = manifest["character"]["id"].as_str().filter(|s| is_valid_slug(s)).unwrap_or(&id);
    // Keep user content-pack characters out of the store-reserved `online-*` namespace.
    let owned_cid: String = if raw_cid.to_ascii_lowercase().starts_with("online-") {
        let stripped = &raw_cid[7..];
        let prefixed = format!("local-{stripped}");
        sanitize_pack_slug(&prefixed, "local-character")
    } else {
        raw_cid.to_string()
    };
    let cid = owned_cid.as_str();
    let wid = format!("pack-{id}");
    let mut palette = Map::new();
    for (source, target) in [
        ("themePreset", "themePreset"), ("chatTint", "chatTint"),
        ("chatOpacity", "chatOpacity"), ("replyOpacity", "replyOpacity"),
        ("wallpaperOpacity", "opacity"), ("wallpaperScrim", "scrim"),
    ] {
        if let Some(v) = manifest["palette"].get(source) {
            palette.insert(target.into(), v.clone());
        }
    }
    let mut rt = state.runtime.lock().unwrap();
    let wall_dir = rt.user_wallpapers_dir.clone();
    let char_dir = rt.user_characters_dir.clone();
    let wall_taken = |key: &str| {
        rt.wallpapers.iter().any(|w| w.id.eq_ignore_ascii_case(key)
            || w.aliases.iter().any(|a| a.eq_ignore_ascii_case(key)))
            || ["png", "webp", "jpg", "jpeg", "credit.json"].iter()
                .any(|ext| wall_dir.join(format!("{key}.{ext}")).symlink_metadata().is_ok())
            || wall_dir.join(key).symlink_metadata().is_ok()
    };
    let char_taken = |key: &str| {
        key == "gemini-star-v1" || rt.character_packs.iter().any(|c| c.id == key)
            || char_dir.join(key).symlink_metadata().is_ok()
    };
    let wall_conflict = wall.is_some() && wall_taken(&wid);
    let char_conflict = has_char && char_taken(cid);
    let asset_credit = |slot: &str| {
        if manifest[slot].get("author").is_some() || manifest[slot].get("license").is_some() {
            credit(&manifest[slot])
        } else { credit(&manifest) }
    };
    if preview {
        return Ok(json!({
            "name": name, "author": credit(&manifest),
            "wallpaper": wall.is_some(), "character": has_char, "palette": !palette.is_empty(),
            "wallpaperConflict": wall_conflict, "characterConflict": char_conflict,
            "wallpaperAuthor": asset_credit("wallpapers"), "characterAuthor": asset_credit("character"),
            "characterId": cid, "wallpaperId": wid, "frameCount": frames.len(),
            "preset": palette.get("themePreset").and_then(Value::as_str),
        }));
    }
    let slots = options.get("slots");
    if slots.is_some_and(|v| !v.is_object()) { return Err("内容包选项无效".into()); }
    let selected = |slot: &str| slots.is_none_or(|v| v[slot] == true);
    let import_wall = wall.is_some() && selected("wallpaper");
    let import_char = has_char && selected("character");
    if !selected("palette") { palette.clear(); }
    if !import_wall && !import_char && (palette.is_empty() || !apply) {
        return Err("请选择可导入的内容".into());
    }
    // Check again under the lock. Only the explicit copy option may resolve a collision.
    let choose_id = |base: &str, conflict: bool, flag: &str, taken: &dyn Fn(&str) -> bool| -> Result<String, String> {
        if !conflict { return Ok(base.to_string()); }
        if options[flag] != true { return Err(format!("本地已有 {base}，请取消勾选或另存副本")); }
        let prefix = &base[..base.len().min(56)];
        (2..=9999).map(|n| format!("{prefix}-{n}")).find(|key| !taken(key))
            .ok_or_else(|| "找不到空闲的副本名称".into())
    };
    let wall_key = import_wall.then(|| choose_id(&wid, wall_conflict, "copyWallpaper", &wall_taken)).transpose()?;
    let char_key = import_char.then(|| choose_id(cid, char_conflict, "copyCharacter", &char_taken)).transpose()?;

    let mut created = CreatedAssets::default();
    let mut notes = Vec::new();
    let mut wall_name = None;
    if let (Some(key), Some((_, bytes))) = (&wall_key, wall) {
        let ext = probe_image(bytes).and_then(|p| ext_for_mime(p.mime)).ok_or("壁纸格式错误")?;
        fs::create_dir_all(&wall_dir).map_err(|e| e.to_string())?;
        let file = format!("{key}.{ext}");
        created.write(wall_dir.join(&file), bytes)?;
        let author = asset_credit("wallpapers");
        if author["name"].is_string() || author["license"].is_string() {
            created.write(wall_dir.join(format!("{key}.credit.json")), json!({"author": author}).to_string().as_bytes())?;
        }
        notes.push(format!("壁纸 {key}"));
        wall_name = Some(file);
    }
    if let Some(key) = &char_key {
        fs::create_dir_all(&char_dir).map_err(|e| e.to_string())?;
        let target = char_dir.join(key);
        let dir = target.join("frames");
        created.mkdir(&target)?;
        created.mkdir(&dir)?;
        for (file, data) in frames { created.write(dir.join(file), data)?; }
        let meta = json!({
            "name": manifest["character"]["name"].as_str().unwrap_or(&name),
            "description": manifest["character"]["description"].as_str().unwrap_or(""),
            "revision": manifest["version"].as_str().unwrap_or("1.0.0"),
            "source": "content-pack",
            "author": asset_credit("character")
        });
        created.write(target.join("manifest.json"), meta.to_string().as_bytes())?;
        notes.push(format!("角色 {key}"));
    }
    let walls = import_wall.then(|| crate::assets::list_wallpaper_packs(rt.bundled_wallpapers_dir.as_deref(), &wall_dir));
    let chars = import_char.then(|| crate::assets::list_character_packs(rt.bundled_characters_dir.as_deref(), &char_dir));
    if let (Some(key), Some(list)) = (&char_key, &chars) {
        if !list.iter().any(|c| c.is_user && c.id == *key) { return Err("新角色未能加载".into()); }
    }
    let mut applied_palette = false;
    let mut applied_wall_id: Option<String> = None;
    let mut applied_char_id: Option<String> = None;
    if apply {
        let had_palette = !palette.is_empty();
        if had_palette {
            notes.push("配色".to_string());
            applied_palette = true;
        }
        let mut wall_applied = false;
        if let (Some(key), Some(list)) = (&wall_key, &walls) {
            let wall = list.iter().find(|w| w.id == *key || w.aliases.contains(key)).ok_or("未找到新壁纸")?;
            let file = wall.file.as_ref().ok_or("壁纸无法读取")?;
            palette.insert("wallpaperId".into(), json!(wall.id));
            palette.insert("wallpaperFile".into(), json!(file.to_string_lossy()));
            wall_applied = true;
            applied_wall_id = Some(wall.id.clone());
        }
        if let Some(key) = &char_key {
            applied_char_id = Some(key.clone());
        }
        let prev_skin = rt.dream_skin.clone();
        let prev_settings = rt.settings.clone();
        match apply_selection_and_receipt(
            &mut rt,
            palette,
            char_key.as_deref(),
            &id,
            &name,
            wall_applied,
            had_palette,
            receipt_writer,
            json_writer,
        ) {
            Ok(()) => {}
            Err(ApplyOutcomeErr::CleanRollback(msg)) => return Err(msg),
            Err(ApplyOutcomeErr::DirtyRestoreFailed { cause, restore_err }) => {
                // Config on disk still references newly created assets — MUST NOT delete them or claim rolled back!
                created.committed = true;
                if let Some(list) = walls { rt.wallpapers = list; }
                if let Some(list) = chars {
                    rt.character_packs = list;
                    rt.art_version = crate::assets::compute_art_version(rt.bundled_characters_dir.as_deref(), &char_dir);
                }
                let recovery_note = write_pack_recovery_snapshot(
                    &rt,
                    &prev_skin,
                    &prev_settings,
                    &created.files,
                    &cause,
                    &restore_err,
                );
                return Err(format!("{cause}；恢复旧配置失败（{restore_err}），已保留新增资源且未删除；{recovery_note}"));
            }
        }
    }
    if let Some(list) = walls { rt.wallpapers = list; }
    if let Some(list) = chars {
        rt.character_packs = list;
        rt.art_version = crate::assets::compute_art_version(rt.bundled_characters_dir.as_deref(), &char_dir);
    }
    created.committed = true;
    Ok(json!({
        "ok": true, "id": id, "name": name,
        "importedWallpaperId": wall_name, "importedCharacterId": char_key, "notes": notes,
        "slotSummary": {
            "wallpaper": { "imported": import_wall, "applied": applied_wall_id.is_some(), "id": applied_wall_id.or(wall_key) },
            "character": { "imported": import_char, "applied": applied_char_id.is_some(), "id": applied_char_id.or(char_key) },
            "palette": { "applied": applied_palette }
        }
    }))
}

// Only roll back files created by this import, never an existing directory tree.
#[derive(Default)]
struct CreatedAssets {
    files: Vec<PathBuf>,
    dirs: Vec<PathBuf>,
    committed: bool,
}

impl CreatedAssets {
    fn mkdir(&mut self, path: &Path) -> Result<(), String> {
        fs::create_dir(path).map_err(|e| format!("无法新建目录: {e}"))?;
        self.dirs.push(path.to_owned());
        Ok(())
    }

    fn write(&mut self, path: PathBuf, data: &[u8]) -> Result<(), String> {
        let mut file = fs::File::create_new(&path).map_err(|e| format!("无法新建文件: {e}"))?;
        self.files.push(path);
        file.write_all(data).map_err(|e| format!("写入内容包资源失败: {e}"))
    }
}

impl Drop for CreatedAssets {
    fn drop(&mut self) {
        if !self.committed {
            for path in &self.files { let _ = fs::remove_file(path); }
            for dir in self.dirs.iter().rev() { let _ = fs::remove_dir(dir); }
        }
    }
}

fn pack_receipt_path(rt: &crate::state::RuntimeData) -> PathBuf {
    rt.settings_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(std::env::temp_dir)
        .join("last-pack-import.json")
}

fn save_pack_receipt(rt: &crate::state::RuntimeData, receipt: &Map<String, Value>) -> Result<(), String> {
    crate::state::atomic_write_json(&pack_receipt_path(rt), receipt)
}

fn load_pack_receipt(rt: &crate::state::RuntimeData) -> Option<Value> {
    let raw = fs::read(pack_receipt_path(rt)).ok()?;
    let val: Value = serde_json::from_slice(&raw).ok()?;
    val.is_object().then_some(val)
}

fn can_restore_wallpaper(rt: &crate::state::RuntimeData, before_id: &Value, before_file: &Value) -> bool {
    let id = before_id.as_str().unwrap_or("").trim();
    if id.is_empty() || id == crate::dream_skin::DEFAULT_WALLPAPER_ID {
        return true;
    }
    if rt.wallpapers.iter().any(|w| (w.id == id || w.aliases.iter().any(|a| a == id)) && w.file.is_some()) {
        return true;
    }
    before_file.as_str().filter(|s| !s.trim().is_empty()).is_some_and(|p| Path::new(p).is_file())
}

fn can_restore_character(rt: &crate::state::RuntimeData, before_id: &Value) -> bool {
    let id = before_id.as_str().unwrap_or("").trim();
    id.is_empty() || id == "gemini-star-v1" || rt.character_packs.iter().any(|c| c.id == id)
}

fn inspect_receipt_conflicts(rt: &crate::state::RuntimeData, rec: &Value) -> (Vec<&'static str>, Vec<String>) {
    let mut slots = Vec::new();
    let mut conflicts = Vec::new();
    if let Some(w) = rec.get("wallpaper").and_then(Value::as_object) {
        slots.push("wallpaper");
        let cur_id = rt.dream_skin.get("wallpaperId").cloned().unwrap_or(Value::Null);
        let cur_file = rt.dream_skin.get("wallpaperFile").cloned().unwrap_or(Value::Null);
        let before_id = w.get("beforeId").cloned().unwrap_or(Value::Null);
        let before_file = w.get("beforeFile").cloned().unwrap_or(Value::Null);
        if cur_id != w.get("afterId").cloned().unwrap_or(Value::Null)
            || cur_file != w.get("afterFile").cloned().unwrap_or(Value::Null)
        {
            conflicts.push("静态壁纸（已在别处修改，保留当前设置）".into());
        } else if !can_restore_wallpaper(rt, &before_id, &before_file) {
            conflicts.push("静态壁纸（原文件已移除，保留当前设置）".into());
        }
    }
    if let Some(c) = rec.get("character").and_then(Value::as_object) {
        slots.push("character");
        let cur = rt.settings.get("characterPack").cloned().unwrap_or(Value::Null);
        let before = c.get("before").cloned().unwrap_or(Value::Null);
        if cur != c.get("after").cloned().unwrap_or(Value::Null) {
            conflicts.push("角色（已在别处修改，保留当前设置）".into());
        } else if !can_restore_character(rt, &before) {
            conflicts.push("角色（原角色已移除，保留当前设置）".into());
        }
    }
    if let Some(p) = rec.get("palette").and_then(Value::as_object) {
        if let Some(after) = p.get("after").and_then(Value::as_object) {
            slots.push("palette");
            let drifted = after.iter().any(|(k, v)| rt.dream_skin.get(k) != Some(v));
            if drifted {
                conflicts.push("配色与透明度（已在别处修改，保留当前设置）".into());
            }
        }
    }
    (slots, conflicts)
}

fn revert_last_pack(state: &SharedApp) -> Result<Value, String> {
    use crate::state::atomic_write_json;
    let mut rt = state.runtime.lock().unwrap();
    let Some(rec) = load_pack_receipt(&rt) else {
        return Err("没有可撤回的最近导入记录".into());
    };
    let pack_name = rec.get("packName").and_then(Value::as_str).unwrap_or("上次内容包").to_string();
    let mut skin_patch = Map::new();
    let mut char_restore: Option<Value> = None;
    let mut reverted = Vec::new();
    let mut conflicts = Vec::new();

    if let Some(w) = rec.get("wallpaper").and_then(Value::as_object) {
        let cur_id = rt.dream_skin.get("wallpaperId").cloned().unwrap_or(Value::Null);
        let cur_file = rt.dream_skin.get("wallpaperFile").cloned().unwrap_or(Value::Null);
        let before_id = w.get("beforeId").cloned().unwrap_or(Value::Null);
        let before_file = w.get("beforeFile").cloned().unwrap_or(Value::Null);
        if cur_id != w.get("afterId").cloned().unwrap_or(Value::Null)
            || cur_file != w.get("afterFile").cloned().unwrap_or(Value::Null)
        {
            conflicts.push("静态壁纸（已在别处修改，保留当前设置）".to_string());
        } else if !can_restore_wallpaper(&rt, &before_id, &before_file) {
            conflicts.push("静态壁纸（原文件已移除，保留当前设置）".to_string());
        } else {
            skin_patch.insert("wallpaperId".into(), before_id);
            skin_patch.insert("wallpaperFile".into(), before_file);
            reverted.push("静态壁纸".to_string());
        }
    }

    if let Some(c) = rec.get("character").and_then(Value::as_object) {
        let cur = rt.settings.get("characterPack").cloned().unwrap_or(Value::Null);
        let before = c.get("before").cloned().unwrap_or_else(|| json!("gemini-star-v1"));
        if cur != c.get("after").cloned().unwrap_or(Value::Null) {
            conflicts.push("角色（已在别处修改，保留当前设置）".to_string());
        } else if !can_restore_character(&rt, &before) {
            conflicts.push("角色（原角色已移除，保留当前设置）".to_string());
        } else {
            char_restore = Some(before);
            reverted.push("角色".to_string());
        }
    }

    if let Some(p) = rec.get("palette").and_then(Value::as_object) {
        if let (Some(before), Some(after)) = (
            p.get("before").and_then(Value::as_object),
            p.get("after").and_then(Value::as_object),
        ) {
            let drifted = after.iter().any(|(k, v)| rt.dream_skin.get(k) != Some(v));
            if !drifted {
                for (k, v) in before {
                    skin_patch.insert(k.clone(), v.clone());
                }
                reverted.push("配色与透明度".to_string());
            } else {
                conflicts.push("配色与透明度（已在别处修改，保留当前设置）".to_string());
            }
        }
    }

    if reverted.is_empty() {
        let _ = fs::remove_file(pack_receipt_path(&rt));
        return Ok(json!({
            "ok": true,
            "packName": pack_name,
            "reverted": [],
            "conflicts": conflicts,
            "hasReceipt": false
        }));
    }

    let mut next_skin = rt.dream_skin.clone();
    let mut next_settings = rt.settings.clone();
    if !skin_patch.is_empty() {
        next_skin.extend(skin_patch);
        next_skin = crate::dream_skin::sanitize_dream_skin(&next_skin);
        atomic_write_json(&rt.dream_skin_path, &next_skin)?;
    }
    if let Some(prev_char) = char_restore {
        next_settings.insert("characterPack".into(), prev_char);
        if let Err(e) = atomic_write_json(&rt.settings_path, &next_settings) {
            if next_skin != rt.dream_skin {
                let _ = atomic_write_json(&rt.dream_skin_path, &rt.dream_skin);
            }
            return Err(e);
        }
    }
    if next_skin["wallpaperId"] != rt.dream_skin["wallpaperId"] {
        rt.slideshow_gen = rt.slideshow_gen.wrapping_add(1);
    }
    rt.dream_skin = next_skin;
    rt.settings = next_settings;
    let _ = fs::remove_file(pack_receipt_path(&rt));

    Ok(json!({
        "ok": true,
        "packName": pack_name,
        "reverted": reverted,
        "conflicts": conflicts,
        "hasReceipt": false
    }))
}

enum ApplyOutcomeErr {
    CleanRollback(String),
    DirtyRestoreFailed { cause: String, restore_err: String },
}

fn write_pack_recovery_snapshot(
    rt: &crate::state::RuntimeData,
    prev_skin: &Map<String, Value>,
    prev_settings: &Map<String, Value>,
    new_files: &[PathBuf],
    cause: &str,
    restore_err: &str,
) -> String {
    let dir = rt
        .settings_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(std::env::temp_dir);
    let path = dir.join(format!("pack-recovery-{}.json", crate::state::now_ms()));
    let payload = json!({
        "cause": cause,
        "restoreError": restore_err,
        "previousDreamSkin": prev_skin,
        "previousSettings": prev_settings,
        "createdAssets": new_files.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>(),
    });
    match serde_json::to_vec_pretty(&payload)
        .map_err(|e| e.to_string())
        .and_then(|b| fs::write(&path, b).map_err(|e| e.to_string()))
    {
        Ok(()) => format!("已保存恢复快照: {}", path.display()),
        Err(e) => format!("恢复快照写入也失败（{e}），请手动检查目录: {}", dir.display()),
    }
}

// Keep both snapshots under one lock. Publish them only after both writes AND receipt persist cleanly.
// Never delete newly created assets or claim rollback if restoring prior config fails.
fn apply_selection_and_receipt<FR, FW>(
    rt: &mut crate::state::RuntimeData,
    patch: Map<String, Value>,
    character: Option<&str>,
    pack_id: &str,
    pack_name: &str,
    wall_applied: bool,
    palette_applied: bool,
    receipt_writer: FR,
    mut json_writer: FW,
) -> Result<(), ApplyOutcomeErr>
where
    FR: Fn(&crate::state::RuntimeData, &Map<String, Value>) -> Result<(), String>,
    FW: FnMut(&Path, &Map<String, Value>) -> Result<(), String>,
{
    let prev_skin = rt.dream_skin.clone();
    let prev_settings = rt.settings.clone();
    let mut skin = prev_skin.clone();
    let mut settings = prev_settings.clone();
    let palette_keys: Vec<String> = patch
        .keys()
        .filter(|k| k.as_str() != "wallpaperId" && k.as_str() != "wallpaperFile")
        .cloned()
        .collect();
    let before_wall_id = prev_skin.get("wallpaperId").cloned().unwrap_or(Value::Null);
    let before_wall_file = prev_skin.get("wallpaperFile").cloned().unwrap_or(Value::Null);
    let before_char = prev_settings.get("characterPack").cloned().unwrap_or_else(|| json!("gemini-star-v1"));
    let mut before_palette = Map::new();
    for k in &palette_keys {
        before_palette.insert(k.clone(), prev_skin.get(k).cloned().unwrap_or(Value::Null));
    }

    let mut skin_written = false;
    if !patch.is_empty() {
        skin.extend(patch);
        skin = crate::dream_skin::sanitize_dream_skin(&skin);
        if let Err(e) = json_writer(&rt.dream_skin_path, &skin) {
            return Err(ApplyOutcomeErr::CleanRollback(e));
        }
        skin_written = true;
    }

    let mut settings_written = false;
    if let Some(id) = character {
        settings.insert("characterPack".into(), json!(id));
        if let Err(e) = json_writer(&rt.settings_path, &settings) {
            if skin_written && skin != prev_skin {
                if let Err(restore_err) = json_writer(&rt.dream_skin_path, &prev_skin) {
                    rt.dream_skin = skin;
                    return Err(ApplyOutcomeErr::DirtyRestoreFailed { cause: e, restore_err });
                }
            }
            return Err(ApplyOutcomeErr::CleanRollback(e));
        }
        settings_written = true;
    }

    let mut receipt = Map::new();
    receipt.insert("packId".into(), json!(pack_id));
    receipt.insert("packName".into(), json!(pack_name));
    if wall_applied {
        receipt.insert("wallpaper".into(), json!({
            "beforeId": before_wall_id,
            "beforeFile": before_wall_file,
            "afterId": skin.get("wallpaperId").cloned().unwrap_or(Value::Null),
            "afterFile": skin.get("wallpaperFile").cloned().unwrap_or(Value::Null),
        }));
    }
    if character.is_some() {
        receipt.insert("character".into(), json!({
            "before": before_char,
            "after": settings.get("characterPack").cloned().unwrap_or(Value::Null),
        }));
    }
    if palette_applied && !palette_keys.is_empty() {
        let mut after_palette = Map::new();
        for k in &palette_keys {
            after_palette.insert(k.clone(), skin.get(k).cloned().unwrap_or(Value::Null));
        }
        receipt.insert("palette".into(), json!({
            "before": before_palette,
            "after": after_palette,
        }));
    }

    if wall_applied || character.is_some() || (palette_applied && !palette_keys.is_empty()) {
        if let Err(err) = receipt_writer(rt, &receipt) {
            let mut restore_errs = Vec::new();
            let mut skin_restored = true;
            let mut settings_restored = true;
            if settings_written && settings != prev_settings {
                if let Err(re) = json_writer(&rt.settings_path, &prev_settings) {
                    restore_errs.push(format!("settings: {re}"));
                    settings_restored = false;
                }
            }
            if skin_written && skin != prev_skin {
                if let Err(re) = json_writer(&rt.dream_skin_path, &prev_skin) {
                    restore_errs.push(format!("dream_skin: {re}"));
                    skin_restored = false;
                }
            }
            if restore_errs.is_empty() {
                return Err(ApplyOutcomeErr::CleanRollback(format!(
                    "写入撤回凭据失败，已恢复旧配置: {err}"
                )));
            }
            if !skin_restored {
                rt.dream_skin = skin;
            }
            if !settings_restored {
                rt.settings = settings;
            }
            return Err(ApplyOutcomeErr::DirtyRestoreFailed {
                cause: format!("写入撤回凭据失败: {err}"),
                restore_err: restore_errs.join("; "),
            });
        }
    }

    if skin["wallpaperId"] != prev_skin["wallpaperId"] {
        rt.slideshow_gen = rt.slideshow_gen.wrapping_add(1);
    }
    rt.dream_skin = skin;
    rt.settings = settings;
    Ok(())
}

pub fn handle_action(
    state: &SharedApp,
    action: &str,
    payload: Option<Value>,
) -> Result<Value, String> {
    match action {
        "pack-export" => {
            let out_dir = home_dir()
                .map(|h| h.join("Downloads"))
                .filter(|d| d.is_dir())
                .unwrap_or_else(|| {
                    state
                        .runtime
                        .lock()
                        .unwrap()
                        .settings_path
                        .parent()
                        .map(Path::to_path_buf)
                        .unwrap_or_else(std::env::temp_dir)
                        .join("exports")
                });
            let (zip_path, manifest) = export_current_pack(state, &out_dir, payload.as_ref())?;
            crate::online::open_directory(&out_dir);
            Ok(json!({
                "ok": true,
                "path": zip_path.to_string_lossy(),
                "id": manifest["id"],
                "name": manifest["name"]
            }))
        }
        "pack-preview" | "pack-import" => {
            let p = payload.ok_or_else(|| "缺少导入参数".to_string())?;
            let b64 = p
                .get("zipBase64")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "缺少 zipBase64 数据".to_string())?;
            if b64.len() > (MAX_PACK_ZIP_BYTES / 3 + 4) * 4 {
                return Err("内容包超过 24 MiB 限制".into());
            }
            let bytes = B64.decode(b64).map_err(|_| "Base64 解码失败".to_string())?;
            let apply = p.get("apply").and_then(|v| v.as_bool()).unwrap_or(true);
            process_pack(state, &bytes, apply, action == "pack-preview", &p)
        }
        "pack-revert-status" => {
            let rt = state.runtime.lock().unwrap();
            if let Some(rec) = load_pack_receipt(&rt) {
                let (slots, conflicts) = inspect_receipt_conflicts(&rt, &rec);
                Ok(json!({
                    "ok": true,
                    "hasReceipt": true,
                    "packName": rec.get("packName").and_then(Value::as_str).unwrap_or(""),
                    "slots": slots,
                    "conflicts": conflicts
                }))
            } else {
                Ok(json!({ "ok": true, "hasReceipt": false, "slots": [], "conflicts": [] }))
            }
        }
        "pack-revert" => revert_last_pack(state),
        _ => Err(format!("unknown content pack action: {action}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny_png() -> Vec<u8> {
        let mut b = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89,
        ];
        b.extend_from_slice(&[0x00, 0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82]);
        b
    }

    fn make_app(dir: &Path) -> std::sync::Arc<SharedApp> {
        SharedApp::new(
            dir.join("data"),
            dir.join("skin"),
            dir.join("wv2"),
            None,
            false,
            "low-mem".into(),
            String::new(),
            false,
            true,
            None,
            vec![],
        )
    }

    #[test]
    fn export_and_import_roundtrip_verifies_sha256_and_installs_assets() {
        let root = std::env::temp_dir().join(format!("catstella-pack-rt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let src_app = make_app(&root.join("src"));
        let (wall_dir, char_dir) = {
            let rt = src_app.runtime.lock().unwrap();
            (rt.user_wallpapers_dir.clone(), rt.user_characters_dir.clone())
        };
        fs::create_dir_all(&wall_dir).unwrap();
        fs::write(wall_dir.join("sample.png"), tiny_png()).unwrap();
        let custom_char = char_dir.join("genai-test/frames");
        fs::create_dir_all(&custom_char).unwrap();
        fs::write(custom_char.join("idle.png"), tiny_png()).unwrap();
        src_app.refresh_assets();

        let wall_id = src_app
            .runtime
            .lock()
            .unwrap()
            .wallpapers
            .iter()
            .find(|w| w.file_name == "sample.png")
            .unwrap()
            .id
            .clone();
        let mut ds_patch = Map::new();
        ds_patch.insert("themePreset".into(), json!("ocean"));
        ds_patch.insert("wallpaperId".into(), json!(wall_id));
        src_app.update_dream_skin_transactional(&ds_patch).unwrap();
        let mut s_patch = Map::new();
        s_patch.insert("characterPack".into(), json!("genai-test"));
        src_app.update_settings_transactional(&s_patch, false).unwrap();

        let out_dir = root.join("exports");
        let (zip_path, manifest) = export_current_pack(
            &src_app,
            &out_dir,
            Some(&json!({"id": "ocean-demo", "name": "Ocean Demo"})),
        )
        .unwrap();
        assert_eq!(manifest["schemaVersion"], 1);
        assert!(manifest["integrity"]["assets/wallpaper.png"].is_string());
        assert!(manifest["integrity"]["character/frames/idle.png"].is_string());

        let zip_bytes = fs::read(&zip_path).unwrap();
        let dst_app = make_app(&root.join("dst"));
        let res = import_pack_bytes(&dst_app, &zip_bytes, true).unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(res["importedCharacterId"], "genai-test");
        assert!(res["importedWallpaperId"].as_str().unwrap().starts_with("pack-ocean-demo."));
        assert_eq!(dst_app.runtime.lock().unwrap().dream_skin["themePreset"], "ocean");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn preview_copy_and_apply_one_slot_survive_restart() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let src = make_app(&root.join("src"));
        let dir = root.join("src/data/character-packs/demo");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("idle.png"), tiny_png()).unwrap();
        fs::write(dir.join("idle.webp"), b"must not win").unwrap();
        fs::write(dir.join("proud-v3.png"), tiny_png()).unwrap();
        fs::write(dir.join("manifest.json"), r#"{"author":"Artist","license":"Sample only"}"#).unwrap();
        let walls = root.join("src/skin/wallpapers");
        fs::create_dir_all(&walls).unwrap();
        fs::write(walls.join("sample.png"), tiny_png()).unwrap();
        src.refresh_assets();
        src.update_settings_transactional(json!({"characterPack":"demo"}).as_object().unwrap(), false).unwrap();
        src.update_dream_skin_transactional(json!({"themePreset":"ocean","wallpaperId":"sample"}).as_object().unwrap()).unwrap();
        let (zip, manifest) = export_current_pack(&src, &root, Some(&json!({"id":"demo"}))).unwrap();
        assert!(manifest["author"]["license"].is_null());
        assert!(manifest["integrity"]["character/frames/idle.png"].is_string());
        assert!(manifest["integrity"]["character/frames/proud.png"].is_string());
        let data = B64.encode(fs::read(zip).unwrap());
        let dst = root.join("dst");
        let app = make_app(&dst);
        let existing = dst.join("skin/wallpapers/pack-demo.png");
        fs::create_dir_all(existing.parent().unwrap()).unwrap();
        fs::write(&existing, b"keep original").unwrap();
        let mut args = json!({"zipBase64":data,"slots":{"wallpaper":true}});
        let preview = handle_action(&app, "pack-preview", Some(args.clone())).unwrap();
        assert_eq!(preview["wallpaperConflict"], true);
        assert_eq!(preview["characterAuthor"]["name"], "Artist");
        assert_eq!(preview["frameCount"], 2);
        let before = app.runtime.lock().unwrap().settings.clone();
        let theme = app.runtime.lock().unwrap().dream_skin["themePreset"].clone();
        assert!(handle_action(&app, "pack-import", Some(args.clone())).is_err());
        assert!(!dst.join("skin/wallpapers/pack-demo-2.png").exists());
        args["copyWallpaper"] = json!(true);
        handle_action(&app, "pack-import", Some(args.clone())).unwrap();
        assert_eq!(fs::read(&existing).unwrap(), b"keep original");
        assert!(!dst.join("data/character-packs/demo").exists());
        assert_eq!(app.runtime.lock().unwrap().settings, before);
        drop(app);
        let app = make_app(&dst);
        assert_eq!(app.runtime.lock().unwrap().dream_skin["wallpaperId"], "pack-demo-2");
        assert_eq!(app.runtime.lock().unwrap().dream_skin["themePreset"], theme);
        args["slots"] = json!({"character":true});
        handle_action(&app, "pack-import", Some(args.clone())).unwrap();
        assert_eq!(app.runtime.lock().unwrap().settings["characterPack"], "demo");
        assert_eq!(app.runtime.lock().unwrap().dream_skin["wallpaperId"], "pack-demo-2");
        let (_, exported) = export_current_pack(&app, &root.join("again"), None).unwrap();
        assert_eq!(exported["character"]["author"], manifest["character"]["author"]);
        assert!(handle_action(&app, "pack-import", Some(args.clone())).is_err());
        args["copyCharacter"] = json!(true);
        handle_action(&app, "pack-import", Some(args.clone())).unwrap();
        assert_eq!(app.runtime.lock().unwrap().settings["characterPack"], "demo-2");
        args["slots"] = json!({"palette":true});
        handle_action(&app, "pack-import", Some(args.clone())).unwrap();
        assert_eq!(app.runtime.lock().unwrap().dream_skin["themePreset"], "ocean");
        assert_eq!(app.runtime.lock().unwrap().dream_skin["wallpaperId"], "pack-demo-2");
        assert!(!dst.join("skin/wallpapers/pack-demo-3.png").exists());
        args["slots"] = json!({});
        assert!(handle_action(&app, "pack-import", Some(args)).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn settings_write_failure_removes_only_new_assets() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let app = make_app(&root);
        let zip = root.join("test.zip");
        let manifest = json!({"schemaVersion":1,"name":"Test","id":"demo","palette":{"themePreset":"ocean"}});
        write_store_zip(&zip, &[
            ("catstella-pack.json".into(), manifest.to_string().into_bytes()),
            ("assets/wallpaper.png".into(), tiny_png()),
            ("character/frames/idle.png".into(), tiny_png()),
        ]).unwrap();
        let skin = app.runtime.lock().unwrap().dream_skin.clone();
        app.runtime.lock().unwrap().settings_path = zip.join("invalid.json");
        assert!(import_pack_bytes(&app, &fs::read(&zip).unwrap(), true).is_err());
        assert!(!root.join("skin/wallpapers/pack-demo.png").exists());
        assert!(!root.join("data/character-packs/demo").exists());
        assert_eq!(app.runtime.lock().unwrap().dream_skin, skin);
        let saved = fs::read(root.join("skin/settings.json")).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), json!(skin));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn import_rejects_tampered_sha256_traversal_and_scripts() {
        let root = std::env::temp_dir().join(format!("catstella-pack-sec-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let app = make_app(&root.join("dst"));

        // 1. Tampered SHA-256
        let bad_manifest = json!({
            "schemaVersion": 1,
            "id": "bad-sha",
            "name": "Bad SHA",
            "integrity": { "assets/wallpaper.png": "0".repeat(64) }
        });
        let z1 = root.join("bad-sha.zip");
        write_store_zip(
            &z1,
            &[
                ("catstella-pack.json".into(), serde_json::to_vec(&bad_manifest).unwrap()),
                ("assets/wallpaper.png".into(), tiny_png()),
            ],
        )
        .unwrap();
        assert!(import_pack_bytes(&app, &fs::read(&z1).unwrap(), true).is_err());

        // 2. Path traversal entry
        let z2 = root.join("traversal.zip");
        write_store_zip(
            &z2,
            &[
                ("catstella-pack.json".into(), serde_json::to_vec(&json!({"schemaVersion":1,"id":"trav","name":"Trav"})).unwrap()),
                ("../evil.png".into(), tiny_png()),
            ],
        )
        .unwrap();
        assert!(import_pack_bytes(&app, &fs::read(&z2).unwrap(), true).is_err());

        // 3. Embedded script entry
        let z3 = root.join("script.zip");
        write_store_zip(
            &z3,
            &[
                ("catstella-pack.json".into(), serde_json::to_vec(&json!({"schemaVersion":1,"id":"scr","name":"Scr"})).unwrap()),
                ("assets/evil.js".into(), b"alert(1)".to_vec()),
            ],
        )
        .unwrap();
        assert!(import_pack_bytes(&app, &fs::read(&z3).unwrap(), true).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn revert_restores_unchanged_slots_and_preserves_later_external_edits() {
        let root = std::env::temp_dir().join(format!("catstella-pack-revert-{}", uuid::Uuid::new_v4()));
        let app = make_app(&root);
        let orig_wall = app.runtime.lock().unwrap().dream_skin["wallpaperId"].clone();
        let orig_theme = app.runtime.lock().unwrap().dream_skin["themePreset"].clone();
        let orig_char = app.runtime.lock().unwrap().settings["characterPack"].clone();

        let zip = root.join("sample.zip");
        let manifest = json!({
            "schemaVersion": 1,
            "id": "revdemo",
            "name": "Revert Demo",
            "palette": { "themePreset": "ocean", "wallpaperOpacity": 40 }
        });
        write_store_zip(&zip, &[
            ("catstella-pack.json".into(), manifest.to_string().into_bytes()),
            ("assets/wallpaper.png".into(), tiny_png()),
        ]).unwrap();
        let b64 = B64.encode(fs::read(&zip).unwrap());

        // Import wallpaper + palette, reopen app, then simulate user changing themePreset elsewhere.
        handle_action(&app, "pack-import", Some(json!({
            "zipBase64": b64,
            "apply": true,
            "slots": { "wallpaper": true, "palette": true }
        }))).unwrap();
        assert_eq!(app.runtime.lock().unwrap().dream_skin["wallpaperId"], "pack-revdemo");
        assert_eq!(app.runtime.lock().unwrap().dream_skin["themePreset"], "ocean");
        drop(app);

        let app2 = make_app(&root);
        let status = handle_action(&app2, "pack-revert-status", None).unwrap();
        assert_eq!(status["hasReceipt"], true);
        assert_eq!(status["conflicts"].as_array().unwrap().len(), 0);

        // User edits palette elsewhere after reopen
        app2.update_dream_skin_transactional(json!({"themePreset": "pink"}).as_object().unwrap()).unwrap();
        let status2 = handle_action(&app2, "pack-revert-status", None).unwrap();
        assert_eq!(status2["conflicts"].as_array().unwrap().len(), 1);

        // Revert must restore unmodified wallpaper while keeping user's newer "pink" palette!
        let rev = handle_action(&app2, "pack-revert", None).unwrap();
        assert_eq!(rev["ok"], true);
        assert_eq!(rev["reverted"], json!(["静态壁纸"]));
        assert_eq!(rev["conflicts"].as_array().unwrap().len(), 1);
        assert_eq!(app2.runtime.lock().unwrap().dream_skin["wallpaperId"], orig_wall);
        assert_eq!(app2.runtime.lock().unwrap().dream_skin["themePreset"], "pink");
        assert_eq!(app2.runtime.lock().unwrap().settings["characterPack"], orig_char);
        assert_ne!(orig_theme, json!("pink"));
        assert_eq!(handle_action(&app2, "pack-revert-status", None).unwrap()["hasReceipt"], false);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn revert_guards_deleted_previous_wallpaper_and_character() {
        let root = std::env::temp_dir().join(format!("catstella-pack-delguard-{}", uuid::Uuid::new_v4()));
        let app = make_app(&root);
        {
            let mut rt = app.runtime.lock().unwrap();
            let missing_wall = root.join("deleted-prev.png");
            rt.dream_skin.insert("wallpaperId".into(), json!("deleted-prev"));
            rt.dream_skin.insert("wallpaperFile".into(), json!(missing_wall.to_string_lossy()));
            rt.settings.insert("characterPack".into(), json!("deleted-char"));
            let _ = crate::state::atomic_write_json(&rt.dream_skin_path, &rt.dream_skin);
            let _ = crate::state::atomic_write_json(&rt.settings_path, &rt.settings);
        }
        let zip = root.join("guard.zip");
        let manifest = json!({
            "schemaVersion": 1,
            "id": "revguard",
            "name": "Revert Guard",
            "character": { "id": "revguard" },
            "palette": { "themePreset": "ocean" }
        });
        write_store_zip(&zip, &[
            ("catstella-pack.json".into(), manifest.to_string().into_bytes()),
            ("assets/wallpaper.png".into(), tiny_png()),
            ("character/frames/idle.png".into(), tiny_png()),
        ]).unwrap();
        let b64 = B64.encode(fs::read(&zip).unwrap());
        handle_action(&app, "pack-import", Some(json!({
            "zipBase64": b64,
            "apply": true,
            "slots": { "wallpaper": true, "character": true, "palette": true }
        }))).unwrap();

        let status = handle_action(&app, "pack-revert-status", None).unwrap();
        assert_eq!(status["conflicts"].as_array().unwrap().len(), 2);

        let rev = handle_action(&app, "pack-revert", None).unwrap();
        assert_eq!(rev["reverted"], json!(["配色与透明度"]));
        let conflicts = rev["conflicts"].as_array().unwrap();
        assert_eq!(conflicts.len(), 2);
        assert!(conflicts.iter().any(|c| c.as_str().unwrap_or("").contains("原文件已移除")));
        assert!(conflicts.iter().any(|c| c.as_str().unwrap_or("").contains("原角色已移除")));
        assert_eq!(app.runtime.lock().unwrap().dream_skin["wallpaperId"], "pack-revguard");
        assert_eq!(app.runtime.lock().unwrap().settings["characterPack"], "revguard");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn import_rejects_ambiguous_or_duplicate_frames_and_returns_slot_summary() {
        let root = std::env::temp_dir().join(format!("catstella-pack-dupframe-{}", uuid::Uuid::new_v4()));
        let app = make_app(&root);
        let zip = root.join("dup.zip");
        let manifest = json!({ "schemaVersion": 1, "id": "dupchar", "name": "Dup Char" });
        write_store_zip(&zip, &[
            ("catstella-pack.json".into(), manifest.to_string().into_bytes()),
            ("character/frames/idle.png".into(), tiny_png()),
            ("character/frames/proud.png".into(), tiny_png()),
            ("character/frames/proud-v3.png".into(), tiny_png()),
        ]).unwrap();
        assert!(import_pack_bytes(&app, &fs::read(&zip).unwrap(), true).is_err());

        // Clean single-frame pack returns complete slotSummary
        let ok_zip = root.join("ok.zip");
        write_store_zip(&ok_zip, &[
            ("catstella-pack.json".into(), manifest.to_string().into_bytes()),
            ("character/frames/idle.png".into(), tiny_png()),
        ]).unwrap();
        let res = import_pack_bytes(&app, &fs::read(&ok_zip).unwrap(), true).unwrap();
        assert_eq!(res["slotSummary"]["character"]["imported"], true);
        assert_eq!(res["slotSummary"]["character"]["applied"], true);
        assert_eq!(res["slotSummary"]["wallpaper"]["imported"], false);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn final_audit_receipt_failure_restores_cleanly_or_preserves_assets_and_recovery_on_restore_failure() {
        let root = std::env::temp_dir().join(format!("catstella-pack-recfail-{}", uuid::Uuid::new_v4()));
        let app = make_app(&root);
        let zip = root.join("pack.zip");
        let manifest = json!({
            "schemaVersion": 1,
            "id": "recfail",
            "name": "Receipt Fail Test",
            "character": { "id": "recfail" },
            "palette": { "themePreset": "ocean" }
        });
        write_store_zip(&zip, &[
            ("catstella-pack.json".into(), manifest.to_string().into_bytes()),
            ("assets/wallpaper.png".into(), tiny_png()),
            ("character/frames/idle.png".into(), tiny_png()),
        ]).unwrap();
        let zip_bytes = fs::read(&zip).unwrap();

        let (orig_skin_bytes, orig_settings_bytes, orig_wall, orig_char, wall_dir, char_dir) = {
            let rt = app.runtime.lock().unwrap();
            let _ = crate::state::atomic_write_json(&rt.dream_skin_path, &rt.dream_skin);
            let _ = crate::state::atomic_write_json(&rt.settings_path, &rt.settings);
            (
                fs::read(&rt.dream_skin_path).unwrap(),
                fs::read(&rt.settings_path).unwrap(),
                rt.dream_skin["wallpaperId"].clone(),
                rt.settings["characterPack"].clone(),
                rt.user_wallpapers_dir.clone(),
                rt.user_characters_dir.clone(),
            )
        };
        let opts = json!({ "slots": { "wallpaper": true, "character": true, "palette": true } });

        // Case 1: Receipt write fails, config restore SUCCEEDS -> old hashes/selections preserved, unused assets removed!
        let err_clean = process_pack_with_hooks(
            &app,
            &zip_bytes,
            true,
            false,
            &opts,
            |_, _| Err("simulated receipt disk full".into()),
            crate::state::atomic_write_json,
        )
        .unwrap_err();
        assert!(err_clean.contains("已恢复旧配置"), "Clean restore should report restored: {err_clean}");
        {
            let rt = app.runtime.lock().unwrap();
            assert_eq!(fs::read(&rt.dream_skin_path).unwrap(), orig_skin_bytes);
            assert_eq!(fs::read(&rt.settings_path).unwrap(), orig_settings_bytes);
            assert_eq!(rt.dream_skin["wallpaperId"], orig_wall);
            assert_eq!(rt.settings["characterPack"], orig_char);
            assert!(!pack_receipt_path(&rt).exists());
        }
        assert!(!wall_dir.join("pack-recfail.png").exists(), "Unused new wallpaper should be removed on clean rollback");
        assert!(!char_dir.join("recfail").exists(), "Unused new character should be removed on clean rollback");

        // Case 2: Receipt write fails AND restoring config FAILS -> MUST NOT delete still-referenced new assets or claim rolled back!
        let mut write_calls = 0usize;
        let err_dirty = process_pack_with_hooks(
            &app,
            &zip_bytes,
            true,
            false,
            &opts,
            |_, _| Err("simulated receipt disk full".into()),
            |path, map| {
                write_calls += 1;
                // First 2 writes are dream_skin + settings apply; fail on restore writes (calls 3+)!
                if write_calls >= 3 {
                    return Err("simulated config restore io error".into());
                }
                crate::state::atomic_write_json(path, map)
            },
        )
        .unwrap_err();
        assert!(err_dirty.contains("恢复旧配置失败"), "Must explicitly report restore failure: {err_dirty}");
        assert!(!err_dirty.contains("已回滚"), "Must NOT claim rolled back: {err_dirty}");
        assert!(err_dirty.contains("pack-recovery-"), "Must include recovery snapshot path: {err_dirty}");
        assert!(wall_dir.join("pack-recfail.png").is_file(), "Still-referenced new wallpaper MUST be preserved!");
        assert!(char_dir.join("recfail").join("manifest.json").is_file(), "Still-referenced new character MUST be preserved!");

        let recovery_files: Vec<PathBuf> = fs::read_dir(app.runtime.lock().unwrap().settings_path.parent().unwrap())
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("pack-recovery-")))
            .collect();
        assert_eq!(recovery_files.len(), 1, "Recovery snapshot file must exist on disk");
        let rec_json: Value = serde_json::from_slice(&fs::read(&recovery_files[0]).unwrap()).unwrap();
        assert_eq!(rec_json["previousDreamSkin"]["wallpaperId"], orig_wall);
        assert_eq!(rec_json["previousSettings"]["characterPack"], orig_char);

        let _ = fs::remove_dir_all(&root);
    }
}
