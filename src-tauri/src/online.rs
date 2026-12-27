use crate::assets::{probe_image, sha256_hex};
use crate::dream_skin::sanitize_dream_skin;
use crate::state::{atomic_write_json, now_ms, SharedApp};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};

pub const RELEASE_NOTES_JSON: &str =
    include_str!("../../Antigravity-Cat-Widget/assets/release-notes.json");
pub const PACKAGE_JSON: &str = include_str!("../../package.json");
const RELEASES_URL: &str = "https://github.com/lynnfei/Catstella/releases";
const RELEASE_API_URL: &str = "https://api.github.com/repos/lynnfei/Catstella/releases?per_page=30";
const ASSET_BASE_URL: &str =
    "https://raw.githubusercontent.com/lynnfei/Catstella/main/online-assets/";

const MAX_CATALOG_BYTES: usize = 2 * 1024 * 1024;
const MAX_WALLPAPER_BYTES: usize = 10 * 1024 * 1024;
const MAX_CHARACTER_BYTES: usize = 3 * 1024 * 1024;
const MAX_THEME_BYTES: usize = 8 * 1024;
const MAX_RELEASES_BYTES: usize = 2 * 1024 * 1024;

#[derive(Default)]
struct CatalogCache {
    items: Vec<Value>,
    fetched_at_ms: u64,
    offline: bool,
}

#[derive(Default)]
struct UpdateCheckCache {
    last: Option<(String, u64, Value)>,
}

static CATALOG_CACHE: OnceLock<Mutex<CatalogCache>> = OnceLock::new();
static UPDATE_CACHE: OnceLock<Mutex<UpdateCheckCache>> = OnceLock::new();

fn catalog_cache() -> &'static Mutex<CatalogCache> {
    CATALOG_CACHE.get_or_init(|| Mutex::new(CatalogCache::default()))
}

fn update_cache() -> &'static Mutex<UpdateCheckCache> {
    UPDATE_CACHE.get_or_init(|| Mutex::new(UpdateCheckCache::default()))
}

pub fn current_app_version() -> String {
    serde_json::from_str::<Value>(PACKAGE_JSON)
        .ok()
        .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(|s| s.to_string()))
        .unwrap_or_else(|| "0.7.0".to_string())
}

pub fn get_release_notes(settings: &Map<String, Value>, include_seen: bool) -> Value {
    let current = current_app_version();
    let Ok(notes) = serde_json::from_str::<Value>(RELEASE_NOTES_JSON) else {
        return Value::Null;
    };
    let notes_ver = notes.get("version").and_then(|v| v.as_str()).unwrap_or("");
    if notes_ver != current {
        return Value::Null;
    }
    if include_seen {
        return notes;
    }
    let seen = settings
        .get("seenReleaseNotes")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str())
                .any(|s| s == current)
        })
        .unwrap_or(false);
    if seen {
        Value::Null
    } else {
        notes
    }
}

pub fn mark_release_notes_seen(state: &SharedApp, version: &str) -> Result<bool, String> {
    let current = current_app_version();
    let Ok(notes) = serde_json::from_str::<Value>(RELEASE_NOTES_JSON) else {
        return Ok(false);
    };
    let notes_ver = notes.get("version").and_then(|v| v.as_str()).unwrap_or("");
    if version != current || notes_ver != current {
        return Ok(false);
    }

    let mut next_seen: Vec<String> = {
        let rt = state.runtime.lock().unwrap();
        rt.settings
            .get("seenReleaseNotes")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default()
    };
    if !next_seen.iter().any(|s| s == &current) {
        next_seen.push(current);
    }
    if next_seen.len() > 20 {
        let start = next_seen.len() - 20;
        next_seen = next_seen.split_off(start);
    }
    let mut patch = Map::new();
    patch.insert("seenReleaseNotes".into(), json!(next_seen));
    state.update_settings_transactional(&patch, false)?;
    Ok(true)
}

#[cfg(windows)]
fn shell_open_target(target: &str) -> bool {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    let file: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
    let res = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    (res as isize) > 32
}

pub fn open_external_url(url: &str) -> bool {
    if !url.starts_with("https://") {
        return false;
    }
    #[cfg(windows)]
    {
        return shell_open_target(url);
    }
    #[cfg(target_os = "macos")]
    {
        return Command::new("open").arg(url).spawn().is_ok();
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        return Command::new("xdg-open").arg(url).spawn().is_ok();
    }
}

pub fn open_directory(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    #[cfg(windows)]
    {
        return shell_open_target(&dir.to_string_lossy());
    }
    #[cfg(target_os = "macos")]
    {
        return Command::new("open").arg(dir).spawn().is_ok();
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        return Command::new("xdg-open").arg(dir).spawn().is_ok();
    }
}

const MAX_INSTALLER_BYTES: usize = 150 * 1024 * 1024;

fn installer_digest(path: &Path, limit: usize) -> Option<String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let file = fs::File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    if !(2..=limit as u64).contains(&size) { return None; }
    let mut input = file.take(size);
    let mut magic = [0; 2];
    input.read_exact(&mut magic).ok()?;
    if &magic != b"MZ" { return None; }
    let mut hash = Sha256::new();
    hash.update(magic);
    if std::io::copy(&mut input, &mut hash).ok()? != size - 2 { return None; }
    if input.get_ref().metadata().ok()?.len() != size { return None; }
    Some(format!("{:x}", hash.finalize()))
}

fn http_download_to_file(url: &str, dest: &Path, max_bytes: usize) -> Result<String, &'static str> {
    if !url.starts_with("https://") {
        return Err("failed");
    }
    let Some(parent) = dest.parent() else {
        return Err("failed");
    };
    fs::create_dir_all(parent).map_err(|_| "failed")?;
    let tmp = parent.join(format!(
        ".dl-{}-{}.tmp",
        dest.file_name().and_then(|n| n.to_str()).unwrap_or("pkg"),
        now_ms()
    ));
    let bin = if cfg!(windows) { "curl.exe" } else { "curl" };
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args([
        "--silent",
        "--show-error",
        "--fail",
        "--location",
        "--max-redirs",
        "5",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--tlsv1.2",
        "--max-time",
        "180",
        "--max-filesize",
        &max_bytes.to_string(),
        "-H",
        "User-Agent: Catstella",
        "-o",
    ]);
    cmd.arg(&tmp);
    cmd.arg(url);

    let out = cmd.output().map_err(|_| "connection")?;
    if !out.status.success() {
        let _ = fs::remove_file(&tmp);
        return Err("connection");
    }
    let Some(digest) = installer_digest(&tmp, max_bytes) else {
        let _ = fs::remove_file(&tmp);
        return Err("failed");
    };
    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    if fs::rename(&tmp, dest).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("failed");
    }
    Ok(digest)
}

fn parse_sha256sums(raw: &[u8], filename: &str) -> Option<String> {
    let text = std::str::from_utf8(raw).ok()?;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let hash = parts.next()?.to_ascii_lowercase();
        let name = parts.next()?.trim_start_matches('*');
        if name == filename && is_hex_sha256(&hash) {
            return Some(hash);
        }
    }
    None
}

fn http_get_bytes(url: &str, max_bytes: usize, extra_headers: &[&str]) -> Result<Vec<u8>, &'static str> {
    http_get_bytes_policy(url, max_bytes, extra_headers, true)
}

fn http_get_bytes_policy(url: &str, max_bytes: usize, extra_headers: &[&str], redirects: bool) -> Result<Vec<u8>, &'static str> {
    if !url.starts_with("https://") {
        return Err("failed");
    }
    let bin = if cfg!(windows) { "curl.exe" } else { "curl" };
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    if redirects {
        cmd.args(["--location", "--max-redirs", "5"]);
    } else {
        cmd.arg("--disable");
    }
    cmd.args([
        "--silent",
        "--show-error",
        "--fail",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--tlsv1.2",
        "--max-time",
        "20",
        "--max-filesize",
        &max_bytes.to_string(),
        "-H",
        "User-Agent: Catstella",
    ]);
    for header in extra_headers {
        cmd.args(["-H", header]);
    }
    cmd.arg(url);

    let out = cmd.output().map_err(|_| "connection")?;
    if !out.status.success() {
        return Err("connection");
    }
    if out.stdout.is_empty() || out.stdout.len() > max_bytes {
        return Err("failed");
    }
    Ok(out.stdout)
}

pub(crate) fn github_theme_release(repo: &str) -> Result<Value, String> {
    let url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let bytes = http_get_bytes_policy(&url, 256 * 1024, &["Accept: application/vnd.github+json"], false)
        .map_err(|_| "上游暂不可查或没有稳定发布")?;
    serde_json::from_slice(&bytes).map_err(|_| "上游元数据格式无效".into())
}

fn is_valid_source_url(url: &str) -> bool {
    if let Some(rest) = url.strip_prefix("https://www.bilibili.com/video/BV") {
        let bv_part = rest.strip_suffix('/').unwrap_or(rest);
        return !bv_part.is_empty() && bv_part.bytes().all(|b| b.is_ascii_alphanumeric());
    }
    url.starts_with("https://github.com/lynnfei/Catstella/issues/new?")
}

fn is_valid_id_slug(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 48 {
        return false;
    }
    bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

fn is_valid_uninstall_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 61 {
        return false;
    }
    bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'-')
}

fn is_hex_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn parse_catalog_bytes(raw: &[u8]) -> Result<Vec<Value>, &'static str> {
    let data: Value = serde_json::from_slice(raw).map_err(|_| "failed")?;
    if data.get("schema").and_then(|v| v.as_i64()) != Some(1) {
        return Err("failed");
    }
    let Some(items) = data.get("items").and_then(|v| v.as_array()) else {
        return Err("failed");
    };
    let chars = data
        .get("characters")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if items.len() + chars.len() > 60 {
        return Err("failed");
    }

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for mut item in items.iter().cloned().chain(chars) {
        let Some(obj) = item.as_object_mut() else {
            continue;
        };
        let Some(id) = obj.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()) else {
            continue;
        };
        if !is_valid_id_slug(&id) || !seen.insert(id.clone()) {
            continue;
        }
        let kind = obj.get("kind").and_then(|v| v.as_str()).unwrap_or("");
        let path_str = obj.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let sha = obj.get("sha256").and_then(|v| v.as_str()).unwrap_or("");
        let size = obj.get("size").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        // Temporarily retired store assets. Keep installed personal packs intact.
        if (kind == "character" && matches!(id.as_str(), "lin-cat" | "genai-pink"))
            || (kind == "wallpaper" && matches!(id.as_str(), "aica-clouds" | "aica-starship"))
            || matches!(sha, "155257df313a86fcd8e53282781407cf80848641bcb120a36e0e674d63c2308c"
                | "007c9fd09bd952e0fc2ee9641c3d0b5aa89278ee6d6bcee868703a155f53b09d"
                | "7f8c969c652e95b50fcd81167eb073aa84fc797af80d2c83d6d52e5713bd4c5a"
                | "0ae2ebf8a30efd6b8996764a578ffdd92b0f4d8555f0c8fe5a24ffdd73101f66")
        {
            continue;
        }
        if !is_hex_sha256(sha) || size == 0 {
            continue;
        }
        let ext = Path::new(path_str)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        let expected_path = format!("{kind}s/{id}.{ext}");
        if path_str != expected_path {
            continue;
        }
        let mime = match kind {
            "wallpaper" if size <= MAX_WALLPAPER_BYTES => match ext {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                _ => continue,
            },
            "theme" if ext == "json" && size <= MAX_THEME_BYTES => "application/json",
            "character" if ext == "json" && size <= MAX_CHARACTER_BYTES => "application/json",
            _ => continue,
        };
        obj.insert("mime".into(), json!(mime));
        out.push(item);
    }
    Ok(out)
}

fn read_seed_catalog(seed_dir: Option<&Path>) -> Vec<Value> {
    let Some(dir) = seed_dir else {
        return Vec::new();
    };
    fs::read(dir.join("catalog.json"))
        .ok()
        .and_then(|raw| parse_catalog_bytes(&raw).ok())
        .unwrap_or_default()
}

fn merge_catalog(primary: Vec<Value>, fallback: Vec<Value>) -> Vec<Value> {
    let mut merged = Vec::new();
    let mut seen = HashSet::new();
    for item in primary.into_iter().chain(fallback) {
        if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
            if seen.insert(id.to_string()) {
                merged.push(item);
            }
        }
    }
    merged
}

fn load_catalog(seed_dir: Option<&Path>, force: bool) -> Result<(Vec<Value>, bool), &'static str> {
    let now = now_ms();
    if !force {
        let guard = catalog_cache().lock().unwrap();
        let ttl = if guard.offline { 30_000 } else { 15 * 60_000 };
        if !guard.items.is_empty() && now.saturating_sub(guard.fetched_at_ms) < ttl {
            return Ok((guard.items.clone(), guard.offline));
        }
    }

    let local = read_seed_catalog(seed_dir);
    let remote = http_get_bytes(&format!("{ASSET_BASE_URL}catalog.json"), MAX_CATALOG_BYTES, &[])
        .and_then(|raw| parse_catalog_bytes(&raw));

    let (items, offline) = match remote {
        Ok(remote_items) => (merge_catalog(remote_items, local), false),
        Err(err) => {
            let cached = catalog_cache().lock().unwrap().items.clone();
            let fallback = merge_catalog(cached, local);
            if fallback.is_empty() {
                return Err(err);
            }
            (fallback, true)
        }
    };

    {
        let mut guard = catalog_cache().lock().unwrap();
        guard.items = items.clone();
        guard.fetched_at_ms = now_ms();
        guard.offline = offline;
    }
    Ok((items, offline))
}

fn resolve_seed_asset_path(seed_dir: &Path, rel: &str) -> Result<PathBuf, &'static str> {
    if rel.contains("..") || Path::new(rel).is_absolute() {
        return Err("failed");
    }
    let root = fs::canonicalize(seed_dir).map_err(|_| "failed")?;
    let target = fs::canonicalize(seed_dir.join(rel)).map_err(|_| "failed")?;
    if !target.starts_with(&root) || !target.is_file() {
        return Err("failed");
    }
    Ok(target)
}

fn load_asset_bytes(
    seed_dir: Option<&Path>,
    rel: &str,
    expected_sha: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, &'static str> {
    if rel.contains("..") || Path::new(rel).is_absolute() {
        return Err("failed");
    }
    if let Some(dir) = seed_dir {
        if let Ok(fp) = resolve_seed_asset_path(dir, rel) {
            if let Ok(bytes) = fs::read(&fp) {
                if bytes.len() <= max_bytes
                    && (expected_sha.is_empty() || sha256_hex(&bytes) == expected_sha)
                {
                    return Ok(bytes);
                }
            }
        }
    }
    let bytes = http_get_bytes(&format!("{ASSET_BASE_URL}{rel}"), max_bytes, &[])?;
    if !expected_sha.is_empty() && sha256_hex(&bytes) != expected_sha {
        return Err("failed");
    }
    Ok(bytes)
}

fn parse_semver3(text: &str) -> Option<(u64, u64, u64)> {
    let mut parts = text.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

fn split_prerelease(current: &str) -> (&str, bool) {
    if let Some((base, rest)) = current.split_once("-beta.") {
        if !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()) {
            return (base, true);
        }
    }
    if let Some((base, rest)) = current.split_once("-rc.") {
        if !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()) {
            return (base, true);
        }
    }
    (current, false)
}

fn is_upgrade(current: &str, target: &str) -> bool {
    let (base, pre) = split_prerelease(current);
    match (parse_semver3(base), parse_semver3(target)) {
        (Some(from), Some(to)) => to > from || (pre && to == from),
        _ => false,
    }
}

fn select_release(list: &[Value], current: &str) -> Value {
    let (current_base, is_pre) = split_prerelease(current);
    let Some(cur_ver) = parse_semver3(current_base) else {
        return json!({
            "status": "offline",
            "current": current,
            "latest": Value::Null,
            "url": RELEASES_URL
        });
    };

    let mut best: Option<((u64, u64, u64), String, String, String, bool)> = None;
    for r in list {
        if r.get("draft").and_then(|v| v.as_bool()) != Some(false)
            || r.get("prerelease").and_then(|v| v.as_bool()) != Some(false)
        {
            continue;
        }
        let Some(tag) = r.get("tag_name").and_then(|v| v.as_str()) else {
            continue;
        };
        let raw_ver = if let Some(v) = tag.strip_prefix("desktop-v") {
            v
        } else if let Some(v) = tag.strip_prefix('v') {
            v
        } else {
            continue;
        };
        let Some(parsed) = parse_semver3(raw_ver) else {
            continue;
        };
        let expected_asset = format!("Catstella-Setup-{raw_ver}-x64.exe");
        let assets = r.get("assets").and_then(|v| v.as_array());
        let has_asset = |target: &str| {
            assets
                .map(|arr| {
                    arr.iter().any(|a| {
                        a.get("state").and_then(|v| v.as_str()) == Some("uploaded")
                            && a.get("name").and_then(|v| v.as_str()) == Some(target)
                    })
                })
                .unwrap_or(false)
        };
        if !has_asset(&expected_asset) {
            continue;
        }
        let has_signed_sums = has_asset("SHA256SUMS.txt") && has_asset("SHA256SUMS.txt.sig");
        let url = format!("{RELEASES_URL}/tag/{tag}");
        if best.as_ref().map(|b| parsed > b.0).unwrap_or(true) {
            best = Some((parsed, raw_ver.to_string(), tag.to_string(), url, has_signed_sums));
        }
    }

    match best {
        None => json!({
            "status": "unpublished",
            "current": current,
            "latest": Value::Null,
            "url": RELEASES_URL
        }),
        Some((best_ver, latest, tag, url, has_signed_sums)) => {
            let status = if best_ver > cur_ver || (best_ver == cur_ver && is_pre) {
                "available"
            } else {
                "current"
            };
            json!({
                "status": status,
                "current": current,
                "latest": latest,
                "tag": tag,
                "assetName": format!("Catstella-Setup-{latest}-x64.exe"),
                "autoInstallSupported": TRUSTED_RELEASE_PUBKEY_HEX.is_some() && has_signed_sums,
                "url": url
            })
        }
    }
}

const STORE_SOURCE_TAG: &str = "catstella-store";
const STORE_LEDGER_FILE: &str = "online-installs.json";
const PENDING_UPDATE_FILE: &str = "pending-update.json";
const MAX_SIG_BYTES: usize = 4 * 1024;
// Pinned Ed25519 release signing public key (32-byte raw key, hex).
// Signs SHA256SUMS.txt -> SHA256SUMS.txt.sig on GitHub Releases so silent Inno updates
// stay cryptographically verified without requiring a commercial Authenticode certificate.
pub const TRUSTED_RELEASE_PUBKEY_HEX: Option<&str> =
    Some("84eb6a2500bf4c9f7a00c71ae1e105b5eb8c7882ecc46869ed5d6a46ff4a7cc6");

fn decode_hex_fixed<const N: usize>(hex: &str) -> Option<[u8; N]> {
    let clean = hex.trim();
    if clean.len() != N * 2 {
        return None;
    }
    let mut out = [0u8; N];
    for i in 0..N {
        out[i] = u8::from_str_radix(&clean[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

fn decode_ed25519_signature(raw: &[u8]) -> Option<[u8; 64]> {
    if raw.len() == 64 {
        let mut out = [0u8; 64];
        out.copy_from_slice(raw);
        return Some(out);
    }
    let text = std::str::from_utf8(raw).ok()?.trim();
    if let Some(bytes) = decode_hex_fixed::<64>(text) {
        return Some(bytes);
    }
    let decoded = B64.decode(text).ok()?;
    if decoded.len() == 64 {
        let mut out = [0u8; 64];
        out.copy_from_slice(&decoded);
        return Some(out);
    }
    None
}

pub fn verify_ed25519_signature(
    payload: &[u8],
    sig_raw: &[u8],
    expected_pubkey_hex: Option<&str>,
) -> Result<(), &'static str> {
    use ed25519_dalek::{Signature, VerifyingKey};
    let Some(hex) = expected_pubkey_hex.map(str::trim).filter(|s| !s.is_empty()) else {
        return Err("unverified-publisher");
    };
    let pub_bytes = decode_hex_fixed::<32>(hex).ok_or("unverified-publisher")?;
    let vk = VerifyingKey::from_bytes(&pub_bytes).map_err(|_| "unverified-publisher")?;
    let sig_bytes = decode_ed25519_signature(sig_raw).ok_or("signature-invalid")?;
    let sig = Signature::from_bytes(&sig_bytes);
    vk.verify_strict(payload, &sig).map_err(|_| "signature-invalid")
}

fn verify_staged_sums_and_installer(
    updates_dir: &Path,
    target_ver: &str,
    asset_name: &str,
    expected_sha: Option<&str>,
    expected_pubkey_hex: Option<&str>,
) -> Result<String, &'static str> {
    if expected_pubkey_hex.map(str::trim).filter(|s| !s.is_empty()).is_none() {
        return Err("unverified-publisher");
    }
    let sums_path = updates_dir.join(format!("SHA256SUMS-{target_ver}.txt"));
    let sig_path = updates_dir.join(format!("SHA256SUMS-{target_ver}.txt.sig"));
    let installer = updates_dir.join(asset_name);
    if is_reparse_or_symlink(&sums_path) || is_reparse_or_symlink(&sig_path) || is_reparse_or_symlink(&installer) {
        return Err("failed");
    }
    let sums_bytes = fs::read(&sums_path).map_err(|_| "not-prepared")?;
    let sig_bytes = fs::read(&sig_path).map_err(|_| "signature-missing")?;
    verify_ed25519_signature(&sums_bytes, &sig_bytes, expected_pubkey_hex)?;
    let sums_sha = parse_sha256sums(&sums_bytes, asset_name).ok_or("checksum-missing")?;
    if let Some(pinned) = expected_sha {
        if sums_sha != pinned {
            return Err("sha256-mismatch");
        }
    }
    if installer_digest(&installer, MAX_INSTALLER_BYTES).as_deref() != Some(sums_sha.as_str()) {
        return Err("sha256-mismatch");
    }
    Ok(sums_sha)
}

fn pending_update_path(data_dir: &Path) -> PathBuf {
    data_dir.join(PENDING_UPDATE_FILE)
}

pub fn cancel_pending_update(data_dir: &Path) -> bool {
    let path = pending_update_path(data_dir);
    if let Ok(raw) = fs::read(&path) {
        if let Ok(val) = serde_json::from_slice::<Value>(&raw) {
            if let Some(asset) = val.get("assetName").and_then(Value::as_str) {
                let _ = fs::remove_file(data_dir.join("updates").join(asset));
            }
            if let Some(ver) = val.get("version").and_then(Value::as_str) {
                let _ = fs::remove_file(data_dir.join("updates").join(format!("SHA256SUMS-{ver}.txt")));
                let _ = fs::remove_file(data_dir.join("updates").join(format!("SHA256SUMS-{ver}.txt.sig")));
            }
        }
    }
    fs::remove_file(path).is_ok()
}

/// Validates and consumes a persisted pending update AT MOST ONCE on next launch.
/// Enforces anti-downgrade, Ed25519 signature verification of SHA256SUMS, and SHA-256 re-check before execution.
pub fn consume_pending_update_once(
    data_dir: &Path,
    current_ver: &str,
    expected_pubkey_hex: Option<&str>,
) -> Result<Option<PathBuf>, &'static str> {
    let path = pending_update_path(data_dir);
    let Ok(raw) = fs::read(&path) else {
        return Ok(None);
    };
    let Ok(mut record) = serde_json::from_slice::<Map<String, Value>>(&raw) else {
        let _ = fs::remove_file(&path);
        return Err("invalid");
    };
    if record.get("consumed").and_then(Value::as_bool) == Some(true) {
        let _ = fs::remove_file(&path);
        return Ok(None);
    }
    // Mark consumed BEFORE any validation/spawn so a restart loop can never re-trigger an update.
    record.insert("consumed".into(), json!(true));
    let _ = atomic_write_json(&path, &record);

    let target_ver = record.get("version").and_then(Value::as_str).unwrap_or("");
    let asset_name = record.get("assetName").and_then(Value::as_str).unwrap_or("");
    let expected_sha = record.get("sha256").and_then(Value::as_str).unwrap_or("");
    if !is_upgrade(current_ver, target_ver)
        || asset_name != format!("Catstella-Setup-{target_ver}-x64.exe")
        || !is_hex_sha256(expected_sha)
    {
        let _ = fs::remove_file(&path);
        return Err("downgrade-or-invalid");
    }
    let updates_dir = data_dir.join("updates");
    let installer = updates_dir.join(asset_name);
    if let Err(reason) = verify_staged_sums_and_installer(
        &updates_dir,
        target_ver,
        asset_name,
        Some(expected_sha),
        expected_pubkey_hex,
    ) {
        let _ = fs::remove_file(&installer);
        let _ = fs::remove_file(&path);
        return Err(reason);
    }
    let _ = fs::remove_file(&path);
    Ok(Some(installer))
}

fn store_ledger_path(data_dir: &Path) -> PathBuf {
    data_dir.join(STORE_LEDGER_FILE)
}

fn load_store_ledger(data_dir: &Path) -> Map<String, Value> {
    fs::read(store_ledger_path(data_dir))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn save_store_ledger(data_dir: &Path, ledger: &Map<String, Value>) -> Result<(), String> {
    let _ = fs::create_dir_all(data_dir);
    atomic_write_json(&store_ledger_path(data_dir), ledger)
}

pub fn list_trusted_installs(data_dir: &Path) -> Value {
    Value::Object(load_store_ledger(data_dir))
}

fn store_ledger_key(kind: &str, pack_id: &str) -> String {
    format!("{kind}:{pack_id}")
}

fn is_reparse_or_symlink(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

fn verify_store_dir_ownership(
    data_dir: &Path,
    kind: &str,
    item_id: &str,
    pack_id: &str,
    dest_dir: &Path,
) -> Result<bool, String> {
    if !dest_dir.exists() && fs::symlink_metadata(dest_dir).is_err() {
        return Ok(false); // Fresh install target does not exist yet
    }
    if is_reparse_or_symlink(dest_dir) || !dest_dir.is_dir() {
        return Err("目标路径不是受管普通目录，已拒绝操作以保护原文件".into());
    }
    let ledger = load_store_ledger(data_dir);
    let key = store_ledger_key(kind, pack_id);
    let Some(entry) = ledger.get(&key).and_then(Value::as_object) else {
        return Err("本地已存在来源不明的同名目录，为保护原文件已拒绝覆盖或删除".into());
    };
    if entry.get("kind").and_then(Value::as_str) != Some(kind)
        || entry.get("id").and_then(Value::as_str) != Some(item_id)
        || entry.get("packId").and_then(Value::as_str) != Some(pack_id)
    {
        return Err("商店安装记录与目标目录不匹配，已拒绝覆盖或删除".into());
    }
    let manifest_path = dest_dir.join("manifest.json");
    if is_reparse_or_symlink(&manifest_path) || !manifest_path.is_file() {
        return Err("目标目录缺少可信商店清单，已拒绝覆盖或删除".into());
    }
    let manifest: Value = fs::read(&manifest_path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .ok_or_else(|| "目标目录商店清单不可解析，已拒绝覆盖或删除".to_string())?;
    if manifest.get("id").and_then(Value::as_str) != Some(pack_id)
        || manifest.get("source").and_then(Value::as_str) != Some(STORE_SOURCE_TAG)
        || manifest.get("storeItemId").and_then(Value::as_str) != Some(item_id)
    {
        return Err("目标目录不属于本机商店托管资源，已拒绝覆盖或删除".into());
    }
    Ok(true)
}

fn record_store_install(
    data_dir: &Path,
    kind: &str,
    item_id: &str,
    pack_id: &str,
    revision: &str,
) -> Result<(), String> {
    let mut ledger = load_store_ledger(data_dir);
    ledger.insert(
        store_ledger_key(kind, pack_id),
        json!({
            "kind": kind,
            "id": item_id,
            "packId": pack_id,
            "revision": revision,
            "installedAt": now_ms()
        }),
    );
    save_store_ledger(data_dir, &ledger)
}

fn remove_store_install_record(data_dir: &Path, kind: &str, pack_id: &str) {
    let mut ledger = load_store_ledger(data_dir);
    if ledger.remove(&store_ledger_key(kind, pack_id)).is_some() {
        let _ = save_store_ledger(data_dir, &ledger);
    }
}

fn replace_dir_atomic(base_dir: &Path, pack_id: &str, pending_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(base_dir).map_err(|e| e.to_string())?;
    let dest = base_dir.join(pack_id);
    if dest.exists() {
        let backup = base_dir.join(format!(".replace-{pack_id}-{}", now_ms()));
        fs::rename(&dest, &backup).map_err(|e| e.to_string())?;
        if let Err(err) = fs::rename(pending_dir, &dest) {
            let _ = fs::rename(&backup, &dest);
            return Err(err.to_string());
        }
        let _ = fs::remove_dir_all(&backup);
    } else {
        fs::rename(pending_dir, &dest).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub enum OnlineMutation {
    None,
    DreamSkinUpdated(bool),
    AssetsUpdated,
    SettingsAndDreamSkinUpdated(bool),
}

pub fn resolve_online_preview_file(state: &SharedApp, id: &str) -> Option<PathBuf> {
    if !is_valid_id_slug(id) {
        return None;
    }
    let cache_dir = {
        let rt = state.runtime.lock().unwrap();
        rt.settings_path
            .parent()
            .map(|p| p.join("online-preview-cache"))
            .or_else(|| rt.user_wallpapers_dir.parent().map(|p| p.join("online-preview-cache")))?
    };
    for ext in ["png", "jpg", "jpeg", "webp"] {
        let candidate = cache_dir.join(format!("{id}.{ext}"));
        if candidate.is_file() && !is_reparse_or_symlink(&candidate) {
            let Ok(meta) = fs::metadata(&candidate) else { continue; };
            if meta.len() == 0 || (meta.len() as usize) > MAX_WALLPAPER_BYTES {
                continue;
            }
            if let Ok(bytes) = fs::read(&candidate) {
                if let Some(p) = probe_image(&bytes) {
                    if (p.width as u64 * p.height as u64) <= 16_000_000 {
                        return Some(candidate);
                    }
                }
            }
        }
    }
    None
}

pub fn handle_online_action(
    state: &SharedApp,
    action: &str,
    value: Option<&Value>,
) -> (Value, OnlineMutation) {
    let (version, auto_update, seed_dir, wallpaper_dir, character_dir, data_dir) = {
        let rt = state.runtime.lock().unwrap();
        (
            current_app_version(),
            rt.settings
                .get("autoUpdateCheck")
                .and_then(|v| v.as_bool())
                .unwrap_or(true),
            rt.online_seed_dir.clone(),
            rt.user_wallpapers_dir.clone(),
            rt.user_characters_dir.clone(),
            rt.settings_path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(std::env::temp_dir),
        )
    };

    match action {
        "check" => {
            let force = value.and_then(|v| v.as_bool()) == Some(true);
            if !auto_update && !force {
                return (
                    json!({
                        "ok": true,
                        "status": "disabled",
                        "current": version,
                        "url": RELEASES_URL
                    }),
                    OnlineMutation::None,
                );
            }
            let now = now_ms();
            {
                let guard = update_cache().lock().unwrap();
                if let Some((ref ver, checked_at, ref cached)) = guard.last {
                    if ver == &version {
                        let status = cached.get("status").and_then(|v| v.as_str()).unwrap_or("");
                        let interval = if force {
                            15_000
                        } else if status == "offline" || status == "unpublished" {
                            3 * 60_000
                        } else {
                            15 * 60_000
                        };
                        if now.saturating_sub(checked_at) < interval {
                            let mut out = cached.clone();
                            if let Some(obj) = out.as_object_mut() {
                                obj.insert("ok".into(), json!(true));
                            }
                            return (out, OnlineMutation::None);
                        }
                    }
                }
            }

            let checked = match http_get_bytes(
                RELEASE_API_URL,
                MAX_RELEASES_BYTES,
                &["Accept: application/vnd.github+json"],
            )
            .ok()
            .and_then(|raw| serde_json::from_slice::<Vec<Value>>(&raw).ok())
            {
                Some(list) => select_release(&list, &version),
                None => json!({
                    "status": "offline",
                    "current": version,
                    "latest": Value::Null,
                    "url": RELEASES_URL
                }),
            };

            {
                let mut guard = update_cache().lock().unwrap();
                guard.last = Some((version, now_ms(), checked.clone()));
            }
            let mut out = checked;
            if let Some(obj) = out.as_object_mut() {
                obj.insert("ok".into(), json!(true));
            }
            (out, OnlineMutation::None)
        }
        "release" => {
            open_external_url(RELEASES_URL);
            (json!({ "ok": true }), OnlineMutation::None)
        }
        "prepare-update" => {
            if !cfg!(windows) {
                return (
                    json!({ "ok": false, "reason": "unsupported-platform", "manualOnly": true, "url": RELEASES_URL }),
                    OnlineMutation::None,
                );
            }
            if TRUSTED_RELEASE_PUBKEY_HEX.is_none() {
                return (
                    json!({
                        "ok": false,
                        "reason": "unverified-publisher",
                        "manualOnly": true,
                        "url": RELEASES_URL
                    }),
                    OnlineMutation::None,
                );
            }
            let release_info = {
                let cached = update_cache()
                    .lock()
                    .unwrap()
                    .last
                    .as_ref()
                    .map(|(_, _, v)| v.clone());
                match cached {
                    Some(v) if v.get("status").and_then(|s| s.as_str()) == Some("available") => v,
                    _ => match http_get_bytes(
                        RELEASE_API_URL,
                        MAX_RELEASES_BYTES,
                        &["Accept: application/vnd.github+json"],
                    )
                    .ok()
                    .and_then(|raw| serde_json::from_slice::<Vec<Value>>(&raw).ok())
                    {
                        Some(list) => select_release(&list, &version),
                        None => {
                            return (
                                json!({ "ok": false, "reason": "connection" }),
                                OnlineMutation::None,
                            )
                        }
                    },
                }
            };
            if release_info.get("status").and_then(|s| s.as_str()) != Some("available") {
                return (
                    json!({ "ok": false, "reason": "up-to-date", "current": version }),
                    OnlineMutation::None,
                );
            }
            let Some(latest) = release_info.get("latest").and_then(|v| v.as_str()) else {
                return (json!({ "ok": false, "reason": "invalid" }), OnlineMutation::None);
            };
            let Some(tag) = release_info.get("tag").and_then(|v| v.as_str()) else {
                return (json!({ "ok": false, "reason": "invalid" }), OnlineMutation::None);
            };
            if !is_upgrade(&version, latest)
                || !tag.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
            {
                return (json!({ "ok": false, "reason": "downgrade-or-invalid" }), OnlineMutation::None);
            }
            let asset_name = format!("Catstella-Setup-{latest}-x64.exe");
            let sums_url = format!("{RELEASES_URL}/download/{tag}/SHA256SUMS.txt");
            let sig_url = format!("{RELEASES_URL}/download/{tag}/SHA256SUMS.txt.sig");
            let sums_raw = match http_get_bytes(&sums_url, 128 * 1024, &[]) {
                Ok(raw) => raw,
                Err(_) => {
                    return (
                        json!({ "ok": false, "reason": "checksum-unavailable" }),
                        OnlineMutation::None,
                    );
                }
            };
            let sig_raw = match http_get_bytes(&sig_url, MAX_SIG_BYTES, &[]) {
                Ok(raw) => raw,
                Err(_) => {
                    return (
                        json!({ "ok": false, "reason": "signature-missing", "manualOnly": true, "url": RELEASES_URL }),
                        OnlineMutation::None,
                    );
                }
            };
            if let Err(reason) = verify_ed25519_signature(&sums_raw, &sig_raw, TRUSTED_RELEASE_PUBKEY_HEX) {
                return (
                    json!({ "ok": false, "reason": reason, "manualOnly": true, "url": RELEASES_URL }),
                    OnlineMutation::None,
                );
            }
            let Some(expected_sha) = parse_sha256sums(&sums_raw, &asset_name) else {
                return (
                    json!({ "ok": false, "reason": "checksum-missing" }),
                    OnlineMutation::None,
                );
            };
            let updates_dir = data_dir.join("updates");
            let sums_path = updates_dir.join(format!("SHA256SUMS-{latest}.txt"));
            let sig_path = updates_dir.join(format!("SHA256SUMS-{latest}.txt.sig"));
            if fs::create_dir_all(&updates_dir).is_err()
                || fs::write(&sums_path, &sums_raw).is_err()
                || fs::write(&sig_path, &sig_raw).is_err()
            {
                return (json!({ "ok": false, "reason": "write-failed" }), OnlineMutation::None);
            }
            let dest = updates_dir.join(&asset_name);
            let cached = if installer_digest(&dest, MAX_INSTALLER_BYTES).as_ref() == Some(&expected_sha) {
                true
            } else {
                let pkg_url = format!("{RELEASES_URL}/download/{tag}/{asset_name}");
                let actual_sha = match http_download_to_file(&pkg_url, &dest, MAX_INSTALLER_BYTES) {
                    Ok(s) => s,
                    Err(reason) => {
                        return (json!({ "ok": false, "reason": reason }), OnlineMutation::None)
                    }
                };
                if actual_sha != expected_sha {
                    let _ = fs::remove_file(&dest);
                    return (
                        json!({ "ok": false, "reason": "sha256-mismatch" }),
                        OnlineMutation::None,
                    );
                }
                false
            };
            let pending_rec = json!({
                "version": latest,
                "tag": tag,
                "assetName": asset_name,
                "sha256": expected_sha,
                "preparedAt": now_ms(),
                "consumed": false
            });
            let _ = atomic_write_json(&pending_update_path(&data_dir), pending_rec.as_object().unwrap());
            (
                json!({
                    "ok": true,
                    "status": "ready",
                    "version": latest,
                    "tag": tag,
                    "sha256": expected_sha,
                    "cached": cached
                }),
                OnlineMutation::None,
            )
        }
        "cancel-update" => {
            let cleared = cancel_pending_update(&data_dir);
            (json!({ "ok": true, "cancelled": cleared }), OnlineMutation::None)
        }
        "apply-update" => {
            if !cfg!(windows) {
                return (
                    json!({ "ok": false, "reason": "unsupported-platform", "manualOnly": true, "url": RELEASES_URL }),
                    OnlineMutation::None,
                );
            }
            if TRUSTED_RELEASE_PUBKEY_HEX.is_none() {
                return (
                    json!({ "ok": false, "reason": "unverified-publisher", "manualOnly": true, "url": RELEASES_URL }),
                    OnlineMutation::None,
                );
            }
            let Some(target_ver) = value.and_then(|v| v.as_str()) else {
                return (json!({ "ok": false, "reason": "invalid" }), OnlineMutation::None);
            };
            if !is_upgrade(&version, target_ver) {
                return (json!({ "ok": false, "reason": "downgrade-or-invalid" }), OnlineMutation::None);
            }
            let updates_dir = data_dir.join("updates");
            let asset_name = format!("Catstella-Setup-{target_ver}-x64.exe");
            let installer = updates_dir.join(&asset_name);
            if let Err(reason) = verify_staged_sums_and_installer(
                &updates_dir,
                target_ver,
                &asset_name,
                None,
                TRUSTED_RELEASE_PUBKEY_HEX,
            ) {
                let _ = fs::remove_file(&installer);
                let _ = fs::remove_file(pending_update_path(&data_dir));
                return (
                    json!({ "ok": false, "reason": reason, "manualOnly": true, "url": RELEASES_URL }),
                    OnlineMutation::None,
                );
            }
            // Clear pending-update marker ONLY (keep the verified installer file so Inno can launch it!).
            let _ = fs::remove_file(pending_update_path(&data_dir));
            let mut cmd = Command::new(&installer);
            cmd.args(["/SILENT", "/SP-", "/CLOSEAPPLICATIONS", "/NORESTARTAPPLICATIONS", "/NORESTART"]);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x00000008); // DETACHED_PROCESS
            }
            match cmd.spawn() {
                Ok(_) => (
                    json!({ "ok": true, "launching": true, "version": target_ver }),
                    OnlineMutation::None,
                ),
                Err(_) => (
                    json!({ "ok": false, "reason": "spawn-failed" }),
                    OnlineMutation::None,
                ),
            }
        }
        "source" => {
            let url = value.and_then(|v| v.as_str()).unwrap_or("");
            if is_valid_source_url(url) {
                open_external_url(url);
                (json!({ "ok": true }), OnlineMutation::None)
            } else {
                (json!({ "ok": false }), OnlineMutation::None)
            }
        }
        "catalog" => {
            let force = value.and_then(|v| v.as_bool()) == Some(true);
            match load_catalog(seed_dir.as_deref(), force) {
                Ok((items, offline)) => (
                    json!({ "ok": true, "items": items, "offline": offline }),
                    OnlineMutation::None,
                ),
                Err(reason) => (
                    json!({ "ok": false, "reason": reason }),
                    OnlineMutation::None,
                ),
            }
        }
        "preview-theme" => {
            let Some(id) = value.and_then(|v| v.as_str()) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            let Ok((items, _)) = load_catalog(seed_dir.as_deref(), false) else {
                return (json!({ "ok": false, "reason": "connection" }), OnlineMutation::None);
            };
            let Some(item) = items.into_iter().find(|i| {
                i.get("id").and_then(|v| v.as_str()) == Some(id)
                    && i.get("kind").and_then(|v| v.as_str()) == Some("theme")
            }) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            let rel = item.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let expected_sha = item.get("sha256").and_then(|v| v.as_str()).unwrap_or("");
            let Ok(bytes) = load_asset_bytes(seed_dir.as_deref(), rel, expected_sha, MAX_THEME_BYTES) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            let Ok(theme) = serde_json::from_slice::<Value>(&bytes) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            let Some(palette) = theme.get("palette").and_then(|v| v.as_str()) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            let Some(opacity) = theme.get("opacity").and_then(|v| v.as_i64()) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            (
                json!({ "ok": true, "palette": palette, "opacity": opacity }),
                OnlineMutation::None,
            )
        }
        "preview-image" => {
            let Some(id) = value.and_then(|v| v.as_str()) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            if !is_valid_id_slug(id) {
                return (json!({ "ok": false }), OnlineMutation::None);
            }
            let (bridge_port, installed_id) = {
                let rt = state.runtime.lock().unwrap();
                let alt_id = format!("online-{id}");
                let found = rt
                    .wallpapers
                    .iter()
                    .find(|w| w.file.is_some() && (w.id == id || w.id == alt_id))
                    .map(|w| w.id.clone());
                (rt.bridge_port, found)
            };
            let Some(port) = bridge_port else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            if let Some(local_id) = installed_id {
                return (
                    json!({
                        "ok": true,
                        "hd": true,
                        "cached": true,
                        "url": format!("http://127.0.0.1:{port}/companion/wallpaper-image?id={local_id}")
                    }),
                    OnlineMutation::None,
                );
            }
            let Ok((items, _)) = load_catalog(seed_dir.as_deref(), false) else {
                return (json!({ "ok": false, "reason": "connection" }), OnlineMutation::None);
            };
            let Some(item) = items.into_iter().find(|i| {
                i.get("id").and_then(|v| v.as_str()) == Some(id)
                    && i.get("kind").and_then(|v| v.as_str()) == Some("wallpaper")
            }) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            let rel = item.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let expected_sha = item.get("sha256").and_then(|v| v.as_str()).unwrap_or("");
            let expected_mime = item.get("mime").and_then(|v| v.as_str()).unwrap_or("");
            let ext = Path::new(rel)
                .extension()
                .and_then(|s| s.to_str())
                .filter(|e| matches!(*e, "png" | "jpg" | "jpeg" | "webp"))
                .unwrap_or("png");
            let cache_dir = wallpaper_dir
                .parent()
                .unwrap_or(&wallpaper_dir)
                .join("online-preview-cache");
            let target = cache_dir.join(format!("{id}.{ext}"));
            if target.is_file()
                && fs::read(&target)
                    .ok()
                    .map(|b| sha256_hex(&b) == expected_sha)
                    .unwrap_or(false)
            {
                return (
                    json!({
                        "ok": true,
                        "hd": true,
                        "cached": true,
                        "url": format!("http://127.0.0.1:{port}/companion/online-preview?id={id}")
                    }),
                    OnlineMutation::None,
                );
            }
            let bytes = match load_asset_bytes(seed_dir.as_deref(), rel, expected_sha, MAX_WALLPAPER_BYTES) {
                Ok(b) => b,
                Err(reason) => {
                    return (json!({ "ok": false, "reason": reason }), OnlineMutation::None);
                }
            };
            let Some(probe) = probe_image(&bytes) else {
                return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
            };
            if (!expected_mime.is_empty() && probe.mime != expected_mime)
                || (probe.width as u64 * probe.height as u64) > 16_000_000
            {
                return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
            }
            if fs::create_dir_all(&cache_dir).is_err() {
                return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
            }
            let tmp = cache_dir.join(format!(".{id}.{ext}.tmp.{}", now_ms()));
            if fs::write(&tmp, &bytes).is_err() {
                let _ = fs::remove_file(&tmp);
                return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
            }
            if fs::rename(&tmp, &target).is_err() {
                let _ = fs::remove_file(&target);
                if fs::rename(&tmp, &target).is_err() {
                    let _ = fs::remove_file(&tmp);
                    return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                }
            }
            (
                json!({
                    "ok": true,
                    "hd": true,
                    "cached": false,
                    "url": format!("http://127.0.0.1:{port}/companion/online-preview?id={id}")
                }),
                OnlineMutation::None,
            )
        }
        "install" | "download" => {
            let apply_after = action == "install";
            let Some(id) = value.and_then(|v| v.as_str()) else {
                return (json!({ "ok": false }), OnlineMutation::None);
            };
            let (items, _) = match load_catalog(seed_dir.as_deref(), false) {
                Ok(pair) => pair,
                Err(reason) => {
                    return (
                        json!({ "ok": false, "reason": reason }),
                        OnlineMutation::None,
                    )
                }
            };
            let Some(item) = items
                .into_iter()
                .find(|i| i.get("id").and_then(|v| v.as_str()) == Some(id))
            else {
                return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
            };
            let kind = item.get("kind").and_then(|v| v.as_str()).unwrap_or("");
            let rel = item.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let expected_sha = item.get("sha256").and_then(|v| v.as_str()).unwrap_or("");
            let max_bytes = match kind {
                "wallpaper" => MAX_WALLPAPER_BYTES,
                "character" => MAX_CHARACTER_BYTES,
                "theme" => MAX_THEME_BYTES,
                _ => return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None),
            };
            let bytes = match load_asset_bytes(seed_dir.as_deref(), rel, expected_sha, max_bytes) {
                Ok(b) => b,
                Err(reason) => {
                    return (
                        json!({ "ok": false, "reason": reason }),
                        OnlineMutation::None,
                    )
                }
            };

            match kind {
                "theme" => {
                    let Ok(theme) = serde_json::from_slice::<Value>(&bytes) else {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    };
                    let Some(palette) = theme.get("palette").and_then(|v| v.as_str()) else {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    };
                    let Some(opacity) = theme.get("opacity").and_then(|v| v.as_i64()) else {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    };
                    let mut patch = Map::new();
                    patch.insert("themePreset".into(), json!(palette));
                    patch.insert("opacity".into(), json!(opacity));
                    patch.insert("onlineThemeId".into(), json!(id));
                    patch.insert("onlineThemeRevision".into(), json!(expected_sha));
                    if let Ok((_, ss_changed)) = state.update_dream_skin_transactional(&patch) {
                        (
                            json!({ "ok": true, "kind": "theme" }),
                            OnlineMutation::DreamSkinUpdated(ss_changed),
                        )
                    } else {
                        (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None)
                    }
                }
                "character" => {
                    let Ok(char_val) = serde_json::from_slice::<Value>(&bytes) else {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    };
                    let Some(frames) = char_val.get("frames").and_then(|v| v.as_object()) else {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    };
                    if !frames.contains_key("idle") {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    }
                    let pack_id = format!("online-{id}");
                    let dest_dir = character_dir.join(&pack_id);
                    if let Err(msg) = verify_store_dir_ownership(&data_dir, "character", id, &pack_id, &dest_dir) {
                        return (
                            json!({ "ok": false, "reason": "unmanaged-conflict", "message": msg }),
                            OnlineMutation::None,
                        );
                    }
                    let pending = character_dir.join(format!(".install-{}", now_ms()));
                    let frame_dir = pending.join("frames");
                    if fs::create_dir_all(&frame_dir).is_err() {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    }
                    for (fname, data_val) in frames {
                        if !matches!(fname.as_str(), "idle" | "blink" | "proud" | "sad" | "shy" | "angry") {
                            let _ = fs::remove_dir_all(&pending);
                            return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                        }
                        let Some(data_str) = data_val.as_str().and_then(|s| s.strip_prefix("data:image/png;base64,")) else {
                            let _ = fs::remove_dir_all(&pending);
                            return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                        };
                        let Ok(img_bytes) = B64.decode(data_str) else {
                            let _ = fs::remove_dir_all(&pending);
                            return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                        };
                        let Some(probe) = probe_image(&img_bytes) else {
                            let _ = fs::remove_dir_all(&pending);
                            return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                        };
                        if probe.mime != "image/png" || (probe.width as u64 * probe.height as u64) > 1_500_000 {
                            let _ = fs::remove_dir_all(&pending);
                            return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                        }
                        if fs::write(frame_dir.join(format!("{fname}.png")), &img_bytes).is_err() {
                            let _ = fs::remove_dir_all(&pending);
                            return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                        }
                    }
                    let manifest = json!({
                        "id": pack_id,
                        "source": STORE_SOURCE_TAG,
                        "storeItemId": id,
                        "name": item.get("name").cloned().unwrap_or_else(|| json!(id)),
                        "description": item.get("description").cloned().unwrap_or_else(|| json!("")),
                        "credit": item.get("credit").cloned().unwrap_or_else(|| json!("")),
                        "revision": expected_sha
                    });
                    if atomic_write_json(&pending.join("manifest.json"), manifest.as_object().unwrap()).is_err()
                        || replace_dir_atomic(&character_dir, &pack_id, &pending).is_err()
                    {
                        let _ = fs::remove_dir_all(&pending);
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    }
                    let _ = record_store_install(&data_dir, "character", id, &pack_id, expected_sha);
                    state.refresh_assets();
                    if apply_after {
                        let mut p = Map::new();
                        p.insert("characterPack".into(), json!(pack_id));
                        let _ = state.update_settings_transactional(&p, false);
                        return (
                            json!({ "ok": true, "kind": "character" }),
                            OnlineMutation::SettingsAndDreamSkinUpdated(false),
                        );
                    }
                    (json!({ "ok": true, "kind": "character" }), OnlineMutation::AssetsUpdated)
                }
                "wallpaper" => {
                    let expected_mime = item.get("mime").and_then(|v| v.as_str()).unwrap_or("");
                    let Some(probe) = probe_image(&bytes) else {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    };
                    if probe.mime != expected_mime || (probe.width as u64 * probe.height as u64) > 16_000_000 {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    }
                    let pack_id = format!("online-{id}");
                    let dest_dir = wallpaper_dir.join(&pack_id);
                    if let Err(msg) = verify_store_dir_ownership(&data_dir, "wallpaper", id, &pack_id, &dest_dir) {
                        return (
                            json!({ "ok": false, "reason": "unmanaged-conflict", "message": msg }),
                            OnlineMutation::None,
                        );
                    }
                    let ext = Path::new(rel).extension().and_then(|s| s.to_str()).unwrap_or("png");
                    let filename = format!("wallpaper.{ext}");
                    let pending = wallpaper_dir.join(format!(".install-{}", now_ms()));
                    if fs::create_dir_all(&pending).is_err() {
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    }
                    if fs::write(pending.join(&filename), &bytes).is_err() {
                        let _ = fs::remove_dir_all(&pending);
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    }
                    let mut manifest = Map::new();
                    manifest.insert("id".into(), json!(pack_id));
                    manifest.insert("source".into(), json!(STORE_SOURCE_TAG));
                    manifest.insert("storeItemId".into(), json!(id));
                    manifest.insert("file".into(), json!(filename));
                    manifest.insert("name".into(), item.get("name").cloned().unwrap_or_else(|| json!(id)));
                    manifest.insert("credit".into(), item.get("credit").cloned().unwrap_or_else(|| json!("")));
                    manifest.insert("revision".into(), json!(expected_sha));
                    if let Some(pack_val) = item.get("pack").filter(|v| v.is_object()) {
                        manifest.insert("pack".into(), pack_val.clone());
                    }
                    if atomic_write_json(&pending.join("manifest.json"), &manifest).is_err()
                        || replace_dir_atomic(&wallpaper_dir, &pack_id, &pending).is_err()
                    {
                        let _ = fs::remove_dir_all(&pending);
                        return (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None);
                    }
                    let _ = record_store_install(&data_dir, "wallpaper", id, &pack_id, expected_sha);
                    state.refresh_assets();
                    let dest_file = wallpaper_dir.join(&pack_id).join(&filename);
                    let current_wall_id = state
                        .runtime
                        .lock()
                        .unwrap()
                        .dream_skin
                        .get("wallpaperId")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    if apply_after || current_wall_id == pack_id {
                        let mut ds_patch = Map::new();
                        ds_patch.insert("wallpaperId".into(), json!(pack_id));
                        ds_patch.insert("wallpaperFile".into(), json!(dest_file.to_string_lossy().to_string()));
                        if let Ok((_, ss_changed)) = state.update_dream_skin_transactional(&ds_patch) {
                            return (
                                json!({ "ok": true, "kind": "wallpaper" }),
                                OnlineMutation::DreamSkinUpdated(ss_changed),
                            );
                        }
                    }
                    (json!({ "ok": true, "kind": "wallpaper" }), OnlineMutation::AssetsUpdated)
                }
                _ => (json!({ "ok": false, "reason": "failed" }), OnlineMutation::None),
            }
        }
        "uninstall" => {
            let Some(id) = value.and_then(|v| v.as_str()) else {
                return (json!({ "ok": false, "reason": "invalid" }), OnlineMutation::None);
            };
            if !is_valid_uninstall_id(id) {
                return (json!({ "ok": false, "reason": "invalid" }), OnlineMutation::None);
            }
            let pack_id = format!("online-{id}");
            let char_dest = character_dir.join(&pack_id);
            let wall_dest = wallpaper_dir.join(&pack_id);
            let mut kind: Option<&'static str> = None;
            let mut remove_dir: Option<PathBuf> = None;

            if char_dest.exists() || fs::symlink_metadata(&char_dest).is_ok() {
                match verify_store_dir_ownership(&data_dir, "character", id, &pack_id, &char_dest) {
                    Ok(true) => {
                        kind = Some("character");
                        remove_dir = Some(char_dest);
                    }
                    Ok(false) => {}
                    Err(msg) => {
                        return (
                            json!({ "ok": false, "reason": "unmanaged-conflict", "message": msg }),
                            OnlineMutation::None,
                        );
                    }
                }
            }
            if kind.is_none() && (wall_dest.exists() || fs::symlink_metadata(&wall_dest).is_ok()) {
                match verify_store_dir_ownership(&data_dir, "wallpaper", id, &pack_id, &wall_dest) {
                    Ok(true) => {
                        kind = Some("wallpaper");
                        remove_dir = Some(wall_dest);
                    }
                    Ok(false) => {}
                    Err(msg) => {
                        return (
                            json!({ "ok": false, "reason": "unmanaged-conflict", "message": msg }),
                            OnlineMutation::None,
                        );
                    }
                }
            }
            if kind.is_none() {
                let online_theme = state
                    .runtime
                    .lock()
                    .unwrap()
                    .dream_skin
                    .get("onlineThemeId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                if online_theme == id {
                    kind = Some("theme");
                }
            }

            let Some(kind) = kind else {
                return (
                    json!({ "ok": false, "reason": "not-installed" }),
                    OnlineMutation::None,
                );
            };

            let mut ss_changed = false;
            match kind {
                "character" => {
                    let cur = state
                        .runtime
                        .lock()
                        .unwrap()
                        .settings
                        .get("characterPack")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    if cur == pack_id {
                        let mut p = Map::new();
                        p.insert("characterPack".into(), json!("gemini-star-v1"));
                        let _ = state.update_settings_transactional(&p, false);
                    }
                }
                "wallpaper" => {
                    let (cur_wid, fallback) = {
                        let rt = state.runtime.lock().unwrap();
                        let wid = rt
                            .dream_skin
                            .get("wallpaperId")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let fb = rt
                            .wallpapers
                            .iter()
                            .find(|w| w.file.is_some() && !w.id.starts_with("online-"))
                            .map(|w| {
                                (
                                    w.id.clone(),
                                    w.file
                                        .as_ref()
                                        .map(|f| f.to_string_lossy().to_string())
                                        .unwrap_or_default(),
                                )
                            });
                        (wid, fb)
                    };
                    if cur_wid == pack_id {
                        let (fb_id, fb_file) = fallback
                            .unwrap_or_else(|| ("gemini-character-sheet-v1".to_string(), String::new()));
                        let mut ds_patch = Map::new();
                        ds_patch.insert("wallpaperId".into(), json!(fb_id));
                        ds_patch.insert("wallpaperFile".into(), json!(fb_file));
                        if let Ok((_, ch)) = state.update_dream_skin_transactional(&ds_patch) {
                            ss_changed = ch;
                        }
                    }
                }
                "theme" => {
                    let defaults = sanitize_dream_skin(&Map::new());
                    let mut ds_patch = Map::new();
                    ds_patch.insert(
                        "themePreset".into(),
                        defaults.get("themePreset").cloned().unwrap_or_else(|| json!("violet")),
                    );
                    ds_patch.insert(
                        "opacity".into(),
                        defaults.get("opacity").cloned().unwrap_or_else(|| json!(72)),
                    );
                    ds_patch.insert("onlineThemeId".into(), json!(""));
                    ds_patch.insert("onlineThemeRevision".into(), json!(""));
                    if let Ok((_, ch)) = state.update_dream_skin_transactional(&ds_patch) {
                        ss_changed = ch;
                    }
                }
                _ => {}
            }

            if let Some(dir) = remove_dir {
                if let Err(err) = fs::remove_dir_all(&dir) {
                    return (
                        json!({ "ok": false, "reason": "remove-failed", "message": format!("删除失败: {err}") }),
                        OnlineMutation::None,
                    );
                }
                remove_store_install_record(&data_dir, kind, &pack_id);
            }
            state.refresh_assets();
            (
                json!({ "ok": true, "kind": kind }),
                OnlineMutation::SettingsAndDreamSkinUpdated(ss_changed),
            )
        }
        _ => (json!({ "ok": false }), OnlineMutation::None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inno_update_requires_newer_version_and_bounded_installer() {
        assert!(is_upgrade("0.8.0", "0.8.1"));
        assert!(is_upgrade("0.8.1-rc.2", "0.8.1"));
        assert!(!is_upgrade("0.8.1", "0.8.1"));
        assert!(!is_upgrade("0.8.1", "0.8.0"));
        assert!(!is_upgrade("0.8.0", "../bad"));
        let p = std::env::temp_dir().join(format!("catstella-install-{}.bin", std::process::id()));
        let mut bytes = vec![7; 131_073];
        fs::write(&p, &bytes).unwrap();
        assert!(installer_digest(&p, bytes.len()).is_none());
        bytes[..2].copy_from_slice(b"MZ");
        fs::write(&p, &bytes).unwrap();
        assert!(installer_digest(&p, bytes.len() - 1).is_none());
        assert_eq!(installer_digest(&p, bytes.len()), Some(sha256_hex(&bytes)));
        fs::remove_file(p).unwrap();
    }

    #[test]
    fn parse_sha256sums_extracts_exact_installer_hash() {
        let h1 = "a".repeat(64);
        let h2 = "b".repeat(64);
        let text = format!("{h1}  Catstella-Setup-0.7.4-x64.exe\n{h2} *Catstella-0.7.4-mac-arm64.dmg\n");
        assert_eq!(
            parse_sha256sums(text.as_bytes(), "Catstella-Setup-0.7.4-x64.exe"),
            Some(h1)
        );
        assert_eq!(
            parse_sha256sums(text.as_bytes(), "Catstella-0.7.4-mac-arm64.dmg"),
            Some(h2)
        );
        assert_eq!(parse_sha256sums(text.as_bytes(), "other.exe"), None);
    }

    #[test]
    fn retired_catalog_entries_do_not_return_from_old_seeds() {
        let items: Vec<_> = ["lin-cat", "genai-pink", "gemini-star-v1"].iter().map(|id| json!({
            "kind":"character", "id":id, "path":format!("characters/{id}.json"),
            "sha256":"a".repeat(64), "size":1
        })).collect();
        let walls: Vec<_> = ["aica-clouds", "aica-starship", "old-wall"].iter().map(|id| json!({
            "kind":"wallpaper", "id":id, "path":format!("wallpapers/{id}.jpg"),
            "sha256": if *id == "old-wall" { "7f8c969c652e95b50fcd81167eb073aa84fc797af80d2c83d6d52e5713bd4c5a".to_string() } else { "a".repeat(64) },
            "size":1
        })).collect();
        let doc = json!({"schema":1,"items":walls,"characters":items});
        let parsed = parse_catalog_bytes(doc.to_string().as_bytes()).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0]["id"], "gemini-star-v1");
        assert!(!is_hex_sha256(&"x".repeat(64)));
    }

    #[test]
    fn parse_catalog_preserves_pack_and_rejects_traversal() {
        let sha = "a".repeat(64);
        let raw = json!({
            "schema": 1,
            "items": [
                {
                    "id": "pack-wall-01",
                    "kind": "wallpaper",
                    "path": "wallpapers/pack-wall-01.png",
                    "sha256": sha,
                    "size": 1024,
                    "name": "Wall 01",
                    "credit": "Catstella",
                    "pack": { "id": "series-a", "name": "Series A", "position": 1, "source": "https://www.bilibili.com/video/BV17PxC6SERc/" }
                },
                {
                    "id": "bad-traversal",
                    "kind": "wallpaper",
                    "path": "../secret.png",
                    "sha256": sha,
                    "size": 1024,
                    "name": "Bad",
                    "credit": "Catstella"
                }
            ]
        });
        let parsed = parse_catalog_bytes(&serde_json::to_vec(&raw).unwrap()).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0]["pack"]["id"], "series-a");
        assert_eq!(parsed[0]["mime"], "image/png");
    }

    #[test]
    fn select_release_picks_latest_stable_and_handles_prerelease() {
        let releases = vec![
            json!({
                "tag_name": "desktop-v0.6.0",
                "draft": false,
                "prerelease": false,
                "assets": [{ "state": "uploaded", "name": "Catstella-Setup-0.6.0-x64.exe" }]
            }),
            json!({
                "tag_name": "v0.7.0",
                "draft": false,
                "prerelease": false,
                "assets": [{ "state": "uploaded", "name": "Catstella-Setup-0.7.0-x64.exe" }]
            }),
            json!({
                "tag_name": "v0.8.0-beta.1",
                "draft": false,
                "prerelease": true,
                "assets": [{ "state": "uploaded", "name": "Catstella-Setup-0.8.0-beta.1-x64.exe" }]
            }),
        ];
        assert_eq!(select_release(&releases, "0.6.0")["status"], "available");
        assert_eq!(select_release(&releases, "0.6.0")["latest"], "0.7.0");
        assert_eq!(select_release(&releases, "0.7.0")["status"], "current");
        assert_eq!(select_release(&releases, "0.7.0-beta.1")["status"], "available");
    }

    #[test]
    #[ignore]
    fn live_github_store_catalog_install_uninstall_and_check() {
        let dir = std::env::temp_dir().join(format!("catstella-online-live-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let state = SharedApp::new(
            dir.clone(),
            dir.join("skin"),
            dir.join("wv2"),
            None,
            true,
            "low-mem".into(),
            String::new(),
            false,
            true,
            None,
            vec![],
        );
        state.runtime.lock().unwrap().online_seed_dir = None;

        let (cat, _) = handle_online_action(&state, "catalog", Some(&json!(true)));
        assert_eq!(cat["ok"], true, "catalog failed: {cat}");
        assert_eq!(cat["offline"], false, "expected live remote catalog");
        let items = cat["items"].as_array().unwrap();
        let pack_count = items
            .iter()
            .filter(|i| i.pointer("/pack/id").and_then(|v| v.as_str()) == Some("moriyama-catgirl-pack"))
            .count();
        assert!(pack_count >= 2, "expected series pack frames, got {pack_count}");

        let (theme_res, _) = handle_online_action(&state, "install", Some(&json!("midnight-blue")));
        assert_eq!(theme_res["ok"], true, "theme install failed: {theme_res}");

        let (wall_res, _) = handle_online_action(&state, "install", Some(&json!("moriyama-catgirl-01")));
        assert_eq!(wall_res["ok"], true, "wallpaper install failed: {wall_res}");
        assert!(dir.join("skin/wallpapers/online-moriyama-catgirl-01/manifest.json").is_file());

        let (un_wall, _) = handle_online_action(&state, "uninstall", Some(&json!("moriyama-catgirl-01")));
        assert_eq!(un_wall["ok"], true);
        assert!(!dir.join("skin/wallpapers/online-moriyama-catgirl-01").exists());

        let (chk, _) = handle_online_action(&state, "check", Some(&json!(true)));
        assert_eq!(chk["ok"], true);
        assert_ne!(chk["status"], "offline", "expected live GitHub release check: {chk}");

        let _ = fs::remove_dir_all(&dir);
        println!("LIVE ONLINE STORE OK: pack_frames={pack_count}, check={chk}");
    }

    #[test]
    fn p0_store_protects_local_character_namespace_and_unknown_provenance() {
        let dir = std::env::temp_dir().join(format!("catstella-p01-{}", uuid::Uuid::new_v4()));
        let seed = dir.join("seed");
        fs::create_dir_all(seed.join("characters")).unwrap();

        // Build two valid 1x1 PNGs with distinct bytes so hashes are distinct.
        let mut local_png = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89,
            0x00, 0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
        ];
        let mut store_png = local_png.clone();
        // Append distinct harmless trailing bytes after IEND? Better: distinct pixel dimensions (2x1).
        store_png[19] = 2; // width = 2
        let local_hash = sha256_hex(&local_png);

        let store_char_payload = serde_json::to_vec(&json!({
            "frames": { "idle": format!("data:image/png;base64,{}", B64.encode(&store_png)) }
        }))
        .unwrap();
        let store_sha = sha256_hex(&store_char_payload);
        fs::write(seed.join("characters/clash.json"), &store_char_payload).unwrap();
        fs::write(seed.join("characters/clean.json"), &store_char_payload).unwrap();

        let catalog = json!({
            "schema": 1,
            "items": [
                {
                    "id": "clash",
                    "kind": "character",
                    "name": "Store Clash",
                    "path": "characters/clash.json",
                    "sha256": store_sha,
                    "size": store_char_payload.len()
                },
                {
                    "id": "clean",
                    "kind": "character",
                    "name": "Store Clean",
                    "path": "characters/clean.json",
                    "sha256": store_sha,
                    "size": store_char_payload.len()
                }
            ]
        });
        fs::write(seed.join("catalog.json"), serde_json::to_vec(&catalog).unwrap()).unwrap();

        let state = SharedApp::new(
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
        );
        state.runtime.lock().unwrap().online_seed_dir = Some(seed.clone());

        // 1. Seed a user/legacy local character occupying `online-clash` (unknown provenance, not in ledger).
        let clash_idle = dir.join("data/character-packs/online-clash/frames/idle.png");
        fs::create_dir_all(clash_idle.parent().unwrap()).unwrap();
        fs::write(&clash_idle, &local_png).unwrap();
        fs::write(
            dir.join("data/character-packs/online-clash/manifest.json"),
            r#"{"name":"User Local Clash"}"#,
        )
        .unwrap();
        state.refresh_assets();

        // Store install, download (update), and uninstall MUST ALL refuse and keep original bytes/hash intact!
        let (ins, _) = handle_online_action(&state, "install", Some(&json!("clash")));
        assert_eq!(ins["ok"], false);
        assert_eq!(ins["reason"], "unmanaged-conflict");
        assert_eq!(sha256_hex(&fs::read(&clash_idle).unwrap()), local_hash);

        let (dl, _) = handle_online_action(&state, "download", Some(&json!("clash")));
        assert_eq!(dl["ok"], false);
        assert_eq!(dl["reason"], "unmanaged-conflict");
        assert_eq!(sha256_hex(&fs::read(&clash_idle).unwrap()), local_hash);

        let (un, _) = handle_online_action(&state, "uninstall", Some(&json!("clash")));
        assert_eq!(un["ok"], false);
        assert_eq!(un["reason"], "unmanaged-conflict");
        assert!(clash_idle.is_file());
        assert_eq!(sha256_hex(&fs::read(&clash_idle).unwrap()), local_hash);

        // 2. Content pack declaring `character.id = "online-clash"` must remap out of `online-*` namespace!
        let pack_zip = dir.join("user-pack.zip");
        let manifest = json!({
            "schemaVersion": 1,
            "id": "my-pack",
            "name": "My Pack",
            "character": { "id": "online-clash", "name": "Imported Local" }
        });
        crate::agy_theme_plugin::write_store_zip(
            &pack_zip,
            &[
                ("catstella-pack.json".into(), manifest.to_string().into_bytes()),
                ("character/frames/idle.png".into(), local_png.clone()),
            ],
        )
        .unwrap();
        let res = crate::content_pack::handle_action(
            &state,
            "pack-import",
            Some(json!({
                "zipBase64": B64.encode(fs::read(&pack_zip).unwrap()),
                "apply": false,
                "slots": { "character": true }
            })),
        )
        .unwrap();
        let imported_id = res["importedCharacterId"].as_str().unwrap();
        assert!(!imported_id.starts_with("online-"), "Content pack must stay out of store namespace: {imported_id}");
        assert_eq!(imported_id, "local-clash");
        assert_eq!(sha256_hex(&fs::read(&clash_idle).unwrap()), local_hash);

        // 3. Clean store item installs, updates, and uninstalls cleanly with trusted ledger!
        let (ok_ins, _) = handle_online_action(&state, "install", Some(&json!("clean")));
        assert_eq!(ok_ins["ok"], true, "clean store install failed: {ok_ins}");
        assert!(dir.join("data/character-packs/online-clean/manifest.json").is_file());
        let ledger = list_trusted_installs(&dir.join("data"));
        assert!(ledger.get("character:online-clean").is_some());

        let (ok_upd, _) = handle_online_action(&state, "download", Some(&json!("clean")));
        assert_eq!(ok_upd["ok"], true, "trusted store update failed: {ok_upd}");

        let (ok_un, _) = handle_online_action(&state, "uninstall", Some(&json!("clean")));
        assert_eq!(ok_un["ok"], true, "trusted store uninstall failed: {ok_un}");
        assert!(!dir.join("data/character-packs/online-clean").exists());
        let ledger_after = list_trusted_installs(&dir.join("data"));
        assert!(ledger_after.get("character:online-clean").is_none());

        // Original local character hash STILL 100% unchanged!
        local_png.clear(); // silence unused mut if any
        assert_eq!(sha256_hex(&fs::read(&clash_idle).unwrap()), local_hash);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn p1_update_ed25519_verification_downgrade_bad_sha_and_consumes_once() {
        use ed25519_dalek::{Signer, SigningKey};

        let dir = std::env::temp_dir().join(format!("catstella-p16-{}", uuid::Uuid::new_v4()));
        let updates = dir.join("updates");
        fs::create_dir_all(&updates).unwrap();

        // Ensure pinned production release pubkey parses as a valid Ed25519 key.
        assert!(TRUSTED_RELEASE_PUBKEY_HEX.is_some());
        let prod_pub = decode_hex_fixed::<32>(TRUSTED_RELEASE_PUBKEY_HEX.unwrap()).unwrap();
        assert!(ed25519_dalek::VerifyingKey::from_bytes(&prod_pub).is_ok());

        // Deterministic test keypair for isolated cryptographic round-trip checks.
        let signing_key = SigningKey::from_bytes(&[0x42u8; 32]);
        let verifying_key = signing_key.verifying_key();
        let pub_hex: String = verifying_key
            .to_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let other_key = SigningKey::from_bytes(&[0x99u8; 32]);
        let other_pub_hex: String = other_key
            .verifying_key()
            .to_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();

        // select_release reports autoInstallSupported ONLY when SHA256SUMS.txt + SHA256SUMS.txt.sig exist.
        let unsigned_rel = vec![json!({
            "tag_name": "v0.9.1",
            "draft": false,
            "prerelease": false,
            "assets": [
                { "state": "uploaded", "name": "Catstella-Setup-0.9.1-x64.exe" },
                { "state": "uploaded", "name": "SHA256SUMS.txt" }
            ]
        })];
        assert_eq!(select_release(&unsigned_rel, "0.9.0")["autoInstallSupported"], false);
        let signed_rel = vec![json!({
            "tag_name": "v0.9.1",
            "draft": false,
            "prerelease": false,
            "assets": [
                { "state": "uploaded", "name": "Catstella-Setup-0.9.1-x64.exe" },
                { "state": "uploaded", "name": "SHA256SUMS.txt" },
                { "state": "uploaded", "name": "SHA256SUMS.txt.sig" }
            ]
        })];
        assert_eq!(select_release(&signed_rel, "0.9.0")["autoInstallSupported"], true);

        let mut fake_exe = vec![0u8; 131_073];
        fake_exe[..2].copy_from_slice(b"MZ");
        let sha = sha256_hex(&fake_exe);
        let asset = "Catstella-Setup-0.9.1-x64.exe";
        let sums_text = format!("{sha}  {asset}\n");
        let sig_b64 = format!("{}\n", B64.encode(signing_key.sign(sums_text.as_bytes()).to_bytes()));

        let stage_valid = || {
            fs::write(updates.join(asset), &fake_exe).unwrap();
            fs::write(updates.join("SHA256SUMS-0.9.1.txt"), sums_text.as_bytes()).unwrap();
            fs::write(updates.join("SHA256SUMS-0.9.1.txt.sig"), sig_b64.as_bytes()).unwrap();
            fs::write(
                pending_update_path(&dir),
                json!({ "version": "0.9.1", "assetName": asset, "sha256": sha, "consumed": false }).to_string(),
            )
            .unwrap();
        };

        // 1. Valid Ed25519 signature + valid SHA-256 + upgrade -> passes and consumes ONCE.
        stage_valid();
        let consumed = consume_pending_update_once(&dir, "0.9.0", Some(&pub_hex)).unwrap();
        assert_eq!(consumed, Some(updates.join(asset)));
        assert_eq!(consume_pending_update_once(&dir, "0.9.0", Some(&pub_hex)).unwrap(), None);

        // 2. Wrong public key -> signature-invalid + installer deleted.
        stage_valid();
        assert_eq!(
            consume_pending_update_once(&dir, "0.9.0", Some(&other_pub_hex)).unwrap_err(),
            "signature-invalid"
        );
        assert!(!updates.join(asset).exists());

        // 3. Tampered SHA256SUMS.txt -> signature-invalid + installer deleted.
        stage_valid();
        fs::write(updates.join("SHA256SUMS-0.9.1.txt"), format!("{sha}  {asset}\n# tampered\n")).unwrap();
        assert_eq!(
            consume_pending_update_once(&dir, "0.9.0", Some(&pub_hex)).unwrap_err(),
            "signature-invalid"
        );
        assert!(!updates.join(asset).exists());

        // 4. Missing .sig file -> signature-missing + installer deleted.
        stage_valid();
        fs::remove_file(updates.join("SHA256SUMS-0.9.1.txt.sig")).unwrap();
        assert_eq!(
            consume_pending_update_once(&dir, "0.9.0", Some(&pub_hex)).unwrap_err(),
            "signature-missing"
        );
        assert!(!updates.join(asset).exists());

        // 5. Downgrade attempt (current 1.0.0 -> target 0.9.1) -> downgrade-or-invalid.
        stage_valid();
        assert_eq!(
            consume_pending_update_once(&dir, "1.0.0", Some(&pub_hex)).unwrap_err(),
            "downgrade-or-invalid"
        );
        assert!(!pending_update_path(&dir).exists());

        // 6. Bad installer SHA-256 (even with valid signature on sums!) -> sha256-mismatch + deleted.
        stage_valid();
        let mut bad_exe = fake_exe.clone();
        bad_exe[100] ^= 0xFF;
        fs::write(updates.join(asset), &bad_exe).unwrap();
        assert_eq!(
            consume_pending_update_once(&dir, "0.9.0", Some(&pub_hex)).unwrap_err(),
            "sha256-mismatch"
        );
        assert!(!updates.join(asset).exists());

        // 7. None public key -> unverified-publisher + deleted.
        stage_valid();
        assert_eq!(
            consume_pending_update_once(&dir, "0.9.0", None).unwrap_err(),
            "unverified-publisher"
        );
        assert!(!updates.join(asset).exists());

        // 8. Cancel clears pending state, staged installer, sums, and sig.
        stage_valid();
        assert!(cancel_pending_update(&dir));
        assert!(!updates.join(asset).exists());
        assert!(!updates.join("SHA256SUMS-0.9.1.txt.sig").exists());
        assert!(!pending_update_path(&dir).exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
