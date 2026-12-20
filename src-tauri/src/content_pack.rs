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
                    wall_ref = json!({ "home": rel, "chat": rel, "sourceId": wall.id });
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
            let frames_dir = pack.dir.join("frames");
            let mut total = 0usize;
            let mut char_files = Vec::new();
            for name in ["idle", "blink", "proud", "sad", "shy", "angry"] {
                let mut found = None;
                for ext in ["webp", "png"] {
                    let p = frames_dir.join(format!("{name}.{ext}"));
                    if p.is_file() {
                        found = Some((p, ext));
                        break;
                    }
                }
                if let Some((p, ext)) = found {
                    if let Ok(bytes) = fs::read(&p) {
                        if bytes.len() <= MAX_ENTRY_BYTES
                            && total + bytes.len() <= MAX_CHAR_TOTAL_BYTES
                            && probe_image(&bytes).is_some()
                        {
                            total += bytes.len();
                            let rel = format!("character/frames/{name}.{ext}");
                            char_files.push((rel, bytes));
                        }
                    }
                }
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
        "author": { "name": "Catstella User", "license": "Personal / Non-Commercial" },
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

pub fn import_pack_bytes(
    state: &SharedApp,
    zip_bytes: &[u8],
    apply: bool,
) -> Result<Value, String> {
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

    let (wall_dir, char_dir) = {
        let rt = state.runtime.lock().unwrap();
        (rt.user_wallpapers_dir.clone(), rt.user_characters_dir.clone())
    };
    let mut notes: Vec<String> = Vec::new();
    let mut imported_wall_id: Option<String> = None;
    let mut imported_char_id: Option<String> = None;

    // Import wallpaper if present
    if let Some((rel, bytes)) = entries
        .iter()
        .find(|(k, _)| k.starts_with("assets/wallpaper."))
    {
        if let Some(ext) = probe_image(bytes).and_then(|p| ext_for_mime(p.mime)) {
            fs::create_dir_all(&wall_dir).map_err(|e| format!("无法创建壁纸目录: {e}"))?;
            let file_name = format!("pack-{id}.{ext}");
            let dest = wall_dir.join(&file_name);
            fs::write(&dest, bytes).map_err(|e| format!("写入壁纸失败: {e}"))?;
            imported_wall_id = Some(file_name);
            notes.push(format!("已导入壁纸 {rel}"));
        }
    }

    // Import bundled custom character frames if present and directory does not already exist
    let char_frames: Vec<(&String, &Vec<u8>)> = entries
        .iter()
        .filter(|(k, _)| k.starts_with("character/frames/"))
        .collect();
    if char_frames.iter().any(|(k, _)| k.starts_with("character/frames/idle.")) {
        let cid = manifest
            .get("character")
            .and_then(|c| c.get("id"))
            .and_then(|v| v.as_str())
            .filter(|s| is_valid_slug(s))
            .unwrap_or(&id)
            .to_string();
        let target_dir = char_dir.join(&cid);
        if target_dir.exists() {
            notes.push(format!("本地已存在角色 {cid}，保留原目录未覆盖"));
        } else {
            let frames_dir = target_dir.join("frames");
            fs::create_dir_all(&frames_dir).map_err(|e| format!("无法创建角色目录: {e}"))?;
            for (rel, bytes) in char_frames {
                if let Some(fname) = rel.strip_prefix("character/frames/") {
                    fs::write(frames_dir.join(fname), bytes)
                        .map_err(|e| format!("写入角色帧失败: {e}"))?;
                }
            }
            let cmeta = json!({
                "name": manifest.get("character").and_then(|c| c.get("name")).and_then(|v| v.as_str()).unwrap_or(&name),
                "description": manifest.get("character").and_then(|c| c.get("description")).and_then(|v| v.as_str()).unwrap_or(""),
                "revision": manifest.get("version").and_then(|v| v.as_str()).unwrap_or("1.0.0")
            });
            let _ = fs::write(
                target_dir.join("manifest.json"),
                serde_json::to_vec_pretty(&cmeta).unwrap_or_default(),
            );
            imported_char_id = Some(cid.clone());
            notes.push(format!("已导入自定义角色 {cid}"));
        }
    }

    state.refresh_assets();

    if apply {
        let mut skin_patch = Map::new();
        if let Some(pal) = manifest.get("palette").and_then(|v| v.as_object()) {
            if let Some(p) = pal.get("themePreset").and_then(|v| v.as_str()) {
                skin_patch.insert("themePreset".into(), json!(p));
            }
            if let Some(t) = pal.get("chatTint").and_then(|v| v.as_str()) {
                skin_patch.insert("chatTint".into(), json!(t));
            }
            if let Some(v) = pal.get("chatOpacity") {
                skin_patch.insert("chatOpacity".into(), v.clone());
            }
            if let Some(v) = pal.get("replyOpacity") {
                skin_patch.insert("replyOpacity".into(), v.clone());
            }
            if let Some(v) = pal.get("wallpaperOpacity") {
                skin_patch.insert("opacity".into(), v.clone());
            }
            if let Some(v) = pal.get("wallpaperScrim") {
                skin_patch.insert("scrim".into(), v.clone());
            }
        }
        if let Some(ref wid) = imported_wall_id {
            let matched = {
                let rt = state.runtime.lock().unwrap();
                rt.wallpapers
                    .iter()
                    .find(|w| w.file_name == *wid || w.id == *wid)
                    .map(|w| w.id.clone())
            };
            if let Some(resolved_id) = matched {
                skin_patch.insert("wallpaperId".into(), json!(resolved_id));
            }
        }
        if !skin_patch.is_empty() {
            let _ = state.update_dream_skin_transactional(&skin_patch);
        }
    }

    Ok(json!({
        "ok": true,
        "id": id,
        "name": name,
        "importedWallpaperId": imported_wall_id,
        "importedCharacterId": imported_char_id,
        "notes": notes
    }))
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
        "pack-import" => {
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
            import_pack_bytes(state, &bytes, apply)
        }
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
}
