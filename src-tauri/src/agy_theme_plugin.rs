//! Antigravity native `/theme` plugin adapter (zero-CDP).
//!
//! Strictly writes only to Catstella's managed plugin bundle under
//! `~/.gemini/config/plugins/catstella-themes/` and reads other installed
//! theme plugins strictly read-only.

use crate::assets::{is_valid_slug, probe_image, WallpaperPack};
use crate::state::SharedApp;
use crate::video;
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const MANAGED_PLUGIN_DIR: &str = "catstella-themes";
const MAX_THEME_JSON_BYTES: usize = 64 * 1024;
const MAX_RASTER_BYTES: usize = 4 * 1024 * 1024;
const MAX_SVG_BYTES: usize = 512 * 1024;
const MAX_THEMES_PER_PLUGIN: usize = 32;

const RESERVED_LABELS: &[&str] = &[
    "default",
    "catppuccin",
    "everforest",
    "gruvbox material",
    "default light",
    "legacy light",
    "one light",
    "solarized light",
    "default dark",
    "legacy dark",
    "dracula",
    "monokai",
    "nord",
    "one dark pro",
    "solarized dark",
    "tokyo night",
    "vesper",
];

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

pub fn default_plugins_root() -> Option<PathBuf> {
    home_dir().map(|h| h.join(".gemini").join("config").join("plugins"))
}

fn is_redirected(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        return meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0;
    }
    #[cfg(not(windows))]
    meta.file_type().is_symlink()
}

fn ensure_plain_dir(dir: &Path) -> Result<(), String> {
    if let Ok(meta) = fs::symlink_metadata(dir) {
        if !meta.is_dir() || is_redirected(&meta) {
            return Err(format!("目标路径不能是链接或重解析点: {}", dir.display()));
        }
        return Ok(());
    }
    fs::create_dir_all(dir).map_err(|e| format!("无法创建插件目录: {e}"))?;
    let meta = fs::symlink_metadata(dir).map_err(|e| format!("无法校验插件目录: {e}"))?;
    if !meta.is_dir() || is_redirected(&meta) {
        return Err(format!("插件目录校验失败: {}", dir.display()));
    }
    Ok(())
}

fn safe_theme_slug(raw: &str, fallback: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().chars() {
        let low = ch.to_ascii_lowercase();
        if low.is_ascii_lowercase() || low.is_ascii_digit() {
            out.push(low);
            prev_dash = false;
        } else if (low == '-' || low == '_' || low == ' ') && !out.is_empty() && !prev_dash {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= 48 {
            break;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() || !out.as_bytes()[0].is_ascii_lowercase() || !is_valid_slug(&out) {
        fallback.to_string()
    } else {
        out
    }
}

pub fn sanitize_label(raw: &str, fallback: &str) -> String {
    let trimmed: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(40)
        .collect();
    let base = if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed
    };
    if RESERVED_LABELS.contains(&base.to_ascii_lowercase().as_str()) {
        format!("Catstella {base}")
    } else {
        base
    }
}

fn parse_hex_rgb(hex: &str) -> Option<(u8, u8, u8)> {
    let h = hex.strip_prefix('#')?;
    if h.len() == 6 {
        let r = u8::from_str_radix(&h[0..2], 16).ok()?;
        let g = u8::from_str_radix(&h[2..4], 16).ok()?;
        let b = u8::from_str_radix(&h[4..6], 16).ok()?;
        Some((r, g, b))
    } else if h.len() == 3 {
        let r = u8::from_str_radix(&h[0..1], 16).ok()? * 17;
        let g = u8::from_str_radix(&h[1..2], 16).ok()? * 17;
        let b = u8::from_str_radix(&h[2..3], 16).ok()? * 17;
        Some((r, g, b))
    } else {
        None
    }
}

fn fmt_rgb(r: u8, g: u8, b: u8) -> String {
    format!("#{r:02x}{g:02x}{b:02x}")
}

fn fmt_rgba(r: u8, g: u8, b: u8, a: u8) -> String {
    format!("#{r:02x}{g:02x}{b:02x}{a:02x}")
}

fn mix_rgb(a: (u8, u8, u8), b: (u8, u8, u8), t: f64) -> (u8, u8, u8) {
    let t = t.clamp(0.0, 1.0);
    let ch = |x: u8, y: u8| -> u8 { ((x as f64) + ((y as f64) - (x as f64)) * t).round().clamp(0.0, 255.0) as u8 };
    (ch(a.0, b.0), ch(a.1, b.1), ch(a.2, b.2))
}

fn rel_luminance((r, g, b): (u8, u8, u8)) -> f64 {
    let lin = |c: u8| -> f64 {
        let s = (c as f64) / 255.0;
        if s <= 0.03928 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

pub fn contrast_ratio(a: &str, b: &str) -> f64 {
    let (Some(ca), Some(cb)) = (parse_hex_rgb(a), parse_hex_rgb(b)) else {
        return 1.0;
    };
    let la = rel_luminance(ca);
    let lb = rel_luminance(cb);
    let (hi, lo) = if la >= lb { (la, lb) } else { (lb, la) };
    (hi + 0.05) / (lo + 0.05)
}

fn ensure_contrast(fg: &str, bg: &str, min_ratio: f64, dark_mode: bool) -> String {
    if contrast_ratio(fg, bg) >= min_ratio {
        return fg.to_string();
    }
    let Some(fg_rgb) = parse_hex_rgb(fg) else {
        return if dark_mode { "#f4f1ff".into() } else { "#1a1528".into() };
    };
    let target = if dark_mode { (250, 248, 255) } else { (18, 14, 28) };
    for step in 1..=20 {
        let candidate = mix_rgb(fg_rgb, target, (step as f64) / 20.0);
        let hex = fmt_rgb(candidate.0, candidate.1, candidate.2);
        if contrast_ratio(&hex, bg) >= min_ratio {
            return hex;
        }
    }
    fmt_rgb(target.0, target.1, target.2)
}

struct PaletteSpec {
    bg_dark: (u8, u8, u8),
    bg_light: (u8, u8, u8),
    primary_dark: (u8, u8, u8),
    primary_light: (u8, u8, u8),
    accent2_dark: &'static str,
    accent2_light: &'static str,
}

fn preset_spec(preset: &str) -> PaletteSpec {
    match preset {
        "pink" => PaletteSpec {
            bg_dark: (26, 16, 26),
            bg_light: (253, 247, 251),
            primary_dark: (244, 114, 182),
            primary_light: (196, 48, 122),
            accent2_dark: "#8ce0ff",
            accent2_light: "#0b6ea6",
        },
        "ocean" => PaletteSpec {
            bg_dark: (14, 22, 36),
            bg_light: (244, 249, 254),
            primary_dark: (96, 165, 250),
            primary_light: (29, 78, 216),
            accent2_dark: "#67e8f9",
            accent2_light: "#0e7490",
        },
        "onyx" => PaletteSpec {
            bg_dark: (18, 18, 22),
            bg_light: (247, 247, 249),
            primary_dark: (167, 139, 250),
            primary_light: (91, 61, 184),
            accent2_dark: "#93c5fd",
            accent2_light: "#334155",
        },
        _ => PaletteSpec {
            // violet (Catstella signature starlight)
            bg_dark: (20, 16, 33),
            bg_light: (248, 246, 254),
            primary_dark: (180, 138, 255),
            primary_light: (108, 62, 194),
            accent2_dark: "#7dd3fc",
            accent2_light: "#2563eb",
        },
    }
}

pub fn build_palette(preset: &str, mode: &str, custom_tint: Option<&str>) -> (Value, Value, Value) {
    let dark = !mode.eq_ignore_ascii_case("light");
    let spec = preset_spec(preset);

    let base_bg_rgb = if let Some(tint) = custom_tint.and_then(parse_hex_rgb) {
        if dark {
            mix_rgb((16, 13, 24), tint, 0.36)
        } else {
            mix_rgb((251, 250, 254), tint, 0.08)
        }
    } else if dark {
        spec.bg_dark
    } else {
        spec.bg_light
    };

    let bg = fmt_rgb(base_bg_rgb.0, base_bg_rgb.1, base_bg_rgb.2);
    let raw_fg = if dark { "#f2eeff" } else { "#1b162a" };
    let fg = ensure_contrast(raw_fg, &bg, 7.0, dark);

    let pri_rgb = if dark { spec.primary_dark } else { spec.primary_light };
    let mut primary = ensure_contrast(&fmt_rgb(pri_rgb.0, pri_rgb.1, pri_rgb.2), &bg, 3.2, dark);
    let mut pri_fg = if contrast_ratio("#161124", &primary) >= contrast_ratio("#ffffff", &primary) {
        "#161124".to_string()
    } else {
        "#ffffff".to_string()
    };
    if contrast_ratio(&pri_fg, &primary) < 4.5 {
        primary = ensure_contrast(&primary, &pri_fg, 4.5, pri_fg == "#161124");
        if contrast_ratio("#161124", &primary) >= contrast_ratio("#ffffff", &primary) {
            pri_fg = "#161124".to_string();
        } else {
            pri_fg = "#ffffff".to_string();
        }
    }
    let pri_parsed = parse_hex_rgb(&primary).unwrap_or(pri_rgb);

    let card_rgb = if dark {
        mix_rgb(base_bg_rgb, (255, 255, 255), 0.06)
    } else {
        mix_rgb(base_bg_rgb, (255, 255, 255), 0.72)
    };
    let sidebar_rgb = if dark {
        mix_rgb(base_bg_rgb, (0, 0, 0), 0.16)
    } else {
        mix_rgb(base_bg_rgb, pri_parsed, 0.05)
    };
    let card_hex = fmt_rgb(card_rgb.0, card_rgb.1, card_rgb.2);
    let fg_checked = ensure_contrast(&fg, &card_hex, 4.5, dark);

    let code_fg = ensure_contrast(
        if dark { spec.accent2_dark } else { spec.accent2_light },
        &card_hex,
        4.5,
        dark,
    );
    let link = ensure_contrast(&primary, &card_hex, 4.5, dark);
    let success = ensure_contrast(if dark { "#4ade80" } else { "#15803d" }, &card_hex, 3.2, dark);
    let warning = ensure_contrast(if dark { "#fbbf24" } else { "#b45309" }, &card_hex, 3.2, dark);
    let error = ensure_contrast(if dark { "#fb7185" } else { "#be123c" }, &card_hex, 3.2, dark);
    let comment = ensure_contrast(if dark { "#9a90b8" } else { "#645c7d" }, &card_hex, 3.2, dark);

    let border = if dark {
        fmt_rgba(pri_parsed.0, pri_parsed.1, pri_parsed.2, 0x38)
    } else {
        fmt_rgba(pri_parsed.0, pri_parsed.1, pri_parsed.2, 0x33)
    };
    let border_strong = if dark {
        fmt_rgba(pri_parsed.0, pri_parsed.1, pri_parsed.2, 0x70)
    } else {
        fmt_rgba(pri_parsed.0, pri_parsed.1, pri_parsed.2, 0x66)
    };
    let home_glow = if dark {
        fmt_rgba(pri_parsed.0, pri_parsed.1, pri_parsed.2, 0x42)
    } else {
        fmt_rgba(pri_parsed.0, pri_parsed.1, pri_parsed.2, 0x26)
    };

    let seeds = json!({
        "background": bg,
        "foreground": fg_checked,
        "primary": primary,
        "primaryForeground": pri_fg,
        "codeForeground": code_fg,
        "sidebar": fmt_rgb(sidebar_rgb.0, sidebar_rgb.1, sidebar_rgb.2),
        "card": card_hex,
        "homeGlow": home_glow,
        "border": border,
        "cardBorder": border,
        "link": link,
        "success": success,
        "warning": warning,
        "error": error,
        "sidebarStrong": fmt_rgb(sidebar_rgb.0, sidebar_rgb.1, sidebar_rgb.2),
        "cardStrong": card_hex,
        "borderStrong": border_strong,
        "cardBorderStrong": border_strong
    });

    let syntax = json!({
        "comment": comment,
        "punctuation": ensure_contrast(if dark { "#b7aed2" } else { "#574f70" }, &card_hex, 3.2, dark),
        "property": ensure_contrast(if dark { "#93c5fd" } else { "#1d4ed8" }, &card_hex, 3.5, dark),
        "deleted": error,
        "inserted": success,
        "tag": ensure_contrast(if dark { "#f472b6" } else { "#be185d" }, &card_hex, 3.5, dark),
        "constant": ensure_contrast(if dark { "#fcd34d" } else { "#b45309" }, &card_hex, 3.5, dark),
        "number": ensure_contrast(if dark { "#fdba74" } else { "#c2410c" }, &card_hex, 3.5, dark),
        "string": ensure_contrast(if dark { "#86efac" } else { "#15803d" }, &card_hex, 3.5, dark),
        "attrName": ensure_contrast(if dark { "#c4b5fd" } else { "#6d28d9" }, &card_hex, 3.5, dark),
        "builtin": code_fg,
        "operator": ensure_contrast(if dark { "#e2d9f7" } else { "#3b3254" }, &card_hex, 4.0, dark),
        "variable": fg_checked,
        "attrValue": ensure_contrast(if dark { "#a5f3fc" } else { "#0e7490" }, &card_hex, 3.5, dark),
        "keyword": ensure_contrast(if dark { "#d8b4fe" } else { "#7e22ce" }, &card_hex, 3.8, dark),
        "function": ensure_contrast(if dark { "#7dd3fc" } else { "#0369a1" }, &card_hex, 3.8, dark),
        "className": ensure_contrast(if dark { "#f9a8d4" } else { "#9d174d" }, &card_hex, 3.5, dark),
        "regex": warning
    });

    let metrics = json!({
        "bodyContrast": (contrast_ratio(&fg_checked, &bg) * 100.0).round() / 100.0,
        "cardContrast": (contrast_ratio(&fg_checked, &card_hex) * 100.0).round() / 100.0,
        "primaryContrast": (contrast_ratio(&pri_fg, &primary) * 100.0).round() / 100.0,
        "commentContrast": (contrast_ratio(&comment, &card_hex) * 100.0).round() / 100.0
    });

    (seeds, syntax, metrics)
}

fn validate_svg(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_SVG_BYTES {
        return Err("SVG 壁纸超过 512 KiB 官方限制".into());
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "SVG 必须是 UTF-8 编码".to_string())?;
    let low = text.to_ascii_lowercase();
    if !low.contains("<svg") || low.contains("<!doctype") || low.contains("<!entity") {
        return Err("SVG 必须包含根 <svg> 且不得包含 DTD 声明".into());
    }
    Ok(())
}

fn transcode_to_webp_limit(
    ffmpeg: &Path,
    src: &Path,
    dest: &Path,
    animated: bool,
) -> Result<bool, String> {
    let attempts: &[(u32, u32, u32, u32)] = if animated {
        // (max_width, fps, seconds, quality)
        &[(960, 12, 6, 72), (720, 10, 5, 64), (540, 8, 4, 56)]
    } else {
        &[(1920, 1, 1, 84), (1600, 1, 1, 74)]
    };

    for &(max_w, fps, secs, quality) in attempts {
        let _ = fs::remove_file(dest);
        let mut cmd = Command::new(ffmpeg);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut args: Vec<String> = vec![
            "-nostdin".into(),
            "-v".into(),
            "error".into(),
            "-y".into(),
            "-protocol_whitelist".into(),
            "file".into(),
            "-i".into(),
            src.to_string_lossy().into_owned(),
            "-an".into(),
            "-sn".into(),
            "-dn".into(),
        ];
        if animated {
            args.extend([
                "-t".into(),
                secs.to_string(),
                "-vf".into(),
                format!("scale='min({max_w},iw)':-2:flags=lanczos,fps='min({fps},source_fps)'"),
                "-c:v".into(),
                "libwebp".into(),
                "-loop".into(),
                "0".into(),
                "-lossless".into(),
                "0".into(),
                "-q:v".into(),
                quality.to_string(),
                "-compression_level".into(),
                "4".into(),
            ]);
        } else {
            args.extend([
                "-frames:v".into(),
                "1".into(),
                "-vf".into(),
                format!("scale='min({max_w},iw)':-2:flags=lanczos"),
                "-c:v".into(),
                "libwebp".into(),
                "-lossless".into(),
                "0".into(),
                "-q:v".into(),
                quality.to_string(),
            ]);
        }
        args.push(dest.to_string_lossy().into_owned());

        let mut child = cmd
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("无法启动转码器: {e}"))?;

        let deadline = Instant::now() + Duration::from_secs(60);
        let status = loop {
            if let Some(st) = child.try_wait().map_err(|e| e.to_string())? {
                break Some(st);
            }
            if Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            std::thread::sleep(Duration::from_millis(60));
        };

        if status.is_some_and(|s| s.success()) {
            if let Ok(meta) = fs::metadata(dest) {
                if meta.len() > 0 && (meta.len() as usize) <= MAX_RASTER_BYTES {
                    return Ok(true);
                }
            }
        }
        let _ = fs::remove_file(dest);
    }
    Ok(false)
}

fn prepare_wallpaper_asset(
    wall: &WallpaperPack,
    assets_dir: &Path,
    slot: &str,
    theme_id: &str,
    prefer_animated_webp: bool,
    notes: &mut Vec<String>,
) -> Result<String, String> {
    let video_source = if wall.id.starts_with("video-") {
        wall.file.as_ref().and_then(|cover| {
            let parent = cover.parent()?;
            ["compact.mp4", "loop.mp4", "loop.webm"]
                .iter()
                .map(|name| parent.join(name))
                .find(|p| p.is_file())
        })
    } else {
        None
    };

    if prefer_animated_webp {
        if let Some(vsrc) = video_source {
            if let Some(ffmpeg) = video::encoder() {
                let file_name = format!("{theme_id}-{slot}-anim.webp");
                let dest = assets_dir.join(&file_name);
                if transcode_to_webp_limit(&ffmpeg, &vsrc, &dest, true).unwrap_or(false) {
                    notes.push(format!("{slot} 槽位已将本地视频压制为 ≤4 MiB 循环动图 WebP"));
                    return Ok(format!("assets/{file_name}"));
                }
                notes.push(format!("{slot} 槽位动图压制未命中 4 MiB 限制，已自动回退静态封面"));
            } else {
                notes.push(format!("{slot} 槽位未检测到本机 FFmpeg/Shutter Encoder，已使用视频静态封面"));
            }
        }
    }

    let src = wall
        .file
        .as_ref()
        .ok_or_else(|| format!("壁纸 {} 缺少本地文件", wall.id))?;
    let bytes = fs::read(src).map_err(|e| format!("无法读取壁纸文件: {e}"))?;
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if ext == "svg" {
        validate_svg(&bytes)?;
        let file_name = format!("{theme_id}-{slot}.svg");
        fs::write(assets_dir.join(&file_name), &bytes).map_err(|e| e.to_string())?;
        return Ok(format!("assets/{file_name}"));
    }

    let out_ext = match probe_image(&bytes).map(|p| p.mime) {
        Some("image/webp") => "webp",
        Some("image/png") => "png",
        Some("image/jpeg") => "jpg",
        _ => return Err(format!("壁纸 {} 格式不受官方 /theme 支持（仅限 PNG/JPG/WebP/SVG）", wall.id)),
    };

    if bytes.len() <= MAX_RASTER_BYTES {
        let file_name = format!("{theme_id}-{slot}.{out_ext}");
        fs::write(assets_dir.join(&file_name), &bytes).map_err(|e| e.to_string())?;
        return Ok(format!("assets/{file_name}"));
    }

    if let Some(ffmpeg) = video::encoder() {
        let file_name = format!("{theme_id}-{slot}.webp");
        let dest = assets_dir.join(&file_name);
        if transcode_to_webp_limit(&ffmpeg, src, &dest, false).unwrap_or(false) {
            notes.push(format!("{slot} 槽位原图超过 4 MiB，已自动压缩为合规 WebP 副本"));
            return Ok(format!("assets/{file_name}"));
        }
    }

    Err(format!(
        "壁纸 {} 体积 {:.2} MiB 超过官方 /theme 4 MiB 上限，且无法自动压缩",
        wall.id,
        (bytes.len() as f64) / (1024.0 * 1024.0)
    ))
}

fn ensure_managed_plugin_manifest(plugin_dir: &Path) -> Result<(), String> {
    ensure_plain_dir(plugin_dir)?;
    ensure_plain_dir(&plugin_dir.join("themes"))?;
    ensure_plain_dir(&plugin_dir.join("assets"))?;
    let manifest_path = plugin_dir.join("plugin.json");
    if !manifest_path.is_file() {
        let manifest = json!({
            "name": MANAGED_PLUGIN_DIR,
            "description": "UI themes and wallpapers managed by Catstella Companion (zero-CDP Antigravity /theme integration)."
        });
        let bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
        fs::write(&manifest_path, bytes).map_err(|e| format!("无法写入 plugin.json: {e}"))?;
    }
    Ok(())
}

fn parse_theme_summary(file: &Path) -> Option<Value> {
    let bytes = fs::read(file).ok()?;
    if bytes.len() > MAX_THEME_JSON_BYTES {
        return None;
    }
    let val: Value = serde_json::from_slice(&bytes).ok()?;
    let stem = file.file_stem()?.to_str()?.to_string();
    let id = val
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or(&stem)
        .to_string();
    let label = val
        .get("label")
        .and_then(|v| v.as_str())
        .unwrap_or(&id)
        .to_string();
    let mode = val
        .get("mode")
        .and_then(|v| v.as_str())
        .unwrap_or("dark")
        .to_ascii_lowercase();
    let surfaces: Vec<String> = ["home", "chat", "chatColumn"]
        .iter()
        .filter(|k| val.get("wallpapers").and_then(|w| w.get(**k)).is_some())
        .map(|k| (*k).to_string())
        .collect();
    Some(json!({
        "id": id,
        "file": file.file_name()?.to_string_lossy(),
        "label": label,
        "mode": if mode == "light" { "light" } else { "dark" },
        "surfaces": surfaces
    }))
}

pub fn scan_status(plugins_root: &Path) -> Value {
    let managed_dir = plugins_root.join(MANAGED_PLUGIN_DIR);
    let mut managed_themes = Vec::new();
    if let Ok(entries) = fs::read_dir(managed_dir.join("themes")) {
        let mut files: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("json"))
            .collect();
        files.sort();
        for f in files {
            if let Some(summary) = parse_theme_summary(&f) {
                managed_themes.push(summary);
            }
        }
    }

    let mut other_plugins = Vec::new();
    if let Ok(entries) = fs::read_dir(plugins_root) {
        let mut dirs: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        dirs.sort();
        for dir in dirs {
            let Some(name) = dir.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name == MANAGED_PLUGIN_DIR {
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(&dir) else {
                continue;
            };
            if !meta.is_dir() || is_redirected(&meta) {
                continue;
            }
            let themes_dir = dir.join("themes");
            let Ok(t_entries) = fs::read_dir(&themes_dir) else {
                continue;
            };
            let mut themes = Vec::new();
            for entry in t_entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()) == Some("json") {
                    if let Some(s) = parse_theme_summary(&p) {
                        themes.push(s);
                    }
                }
            }
            if !themes.is_empty() {
                let display = fs::read(dir.join("plugin.json"))
                    .ok()
                    .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                    .and_then(|v| v.get("name").and_then(|n| n.as_str()).map(str::to_string))
                    .unwrap_or_else(|| name.to_string());
                other_plugins.push(json!({
                    "dir": name,
                    "name": display,
                    "themes": themes
                }));
            }
        }
    }

    json!({
        "pluginsRoot": plugins_root.to_string_lossy(),
        "managedDir": managed_dir.to_string_lossy(),
        "managedExists": managed_dir.is_dir(),
        "ffmpegAvailable": video::encoder().is_some(),
        "managedThemes": managed_themes,
        "otherThemePlugins": other_plugins
    })
}

pub struct SyncRequest {
    pub id: String,
    pub label: String,
    pub mode: String, // "dark" | "light" | "both"
    pub preset: String,
    pub chat_tint: Option<String>,
    pub home_wallpaper: Option<String>,
    pub chat_wallpaper: Option<String>,
    pub chat_column_wallpaper: Option<String>,
    pub home_opacity: f64,
    pub chat_opacity: f64,
    pub prefer_animated_webp: bool,
}

fn find_wallpaper<'a>(walls: &'a [WallpaperPack], id: &str) -> Option<&'a WallpaperPack> {
    walls
        .iter()
        .find(|w| w.id == id || w.aliases.iter().any(|a| a == id))
}

pub fn sync_theme_to_dir(
    plugins_root: &Path,
    walls: &[WallpaperPack],
    req: &SyncRequest,
) -> Result<Value, String> {
    ensure_plain_dir(plugins_root)?;
    let plugin_dir = plugins_root.join(MANAGED_PLUGIN_DIR);
    ensure_managed_plugin_manifest(&plugin_dir)?;
    let themes_dir = plugin_dir.join("themes");
    let assets_dir = plugin_dir.join("assets");

    let base_id = safe_theme_slug(&req.id, &format!("catstella-{}", req.preset));
    let label = sanitize_label(&req.label, "Catstella Starlight");
    let modes: Vec<&str> = match req.mode.as_str() {
        "light" => vec!["light"],
        "both" => vec!["dark", "light"],
        _ => vec!["dark"],
    };

    // Enforce Antigravity's <= 32 themes per plugin limit.
    let existing: BTreeSet<String> = fs::read_dir(&themes_dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .filter(|n| n.ends_with(".json"))
        .collect();
    let new_files: Vec<String> = modes
        .iter()
        .map(|m| {
            if modes.len() == 2 {
                format!("{base_id}-{m}.json")
            } else {
                format!("{base_id}.json")
            }
        })
        .collect();
    let added = new_files.iter().filter(|f| !existing.contains(*f)).count();
    if existing.len() + added > MAX_THEMES_PER_PLUGIN {
        return Err(format!("受管插件主题数量已达上限（{MAX_THEMES_PER_PLUGIN}），请先删除不需要的旧预设"));
    }

    let mut notes = Vec::new();
    let mut wallpapers_obj = Map::new();
    let home_op = req.home_opacity.clamp(0.05, 1.0);
    let chat_op = req.chat_opacity.clamp(0.05, 1.0);

    for (slot, opt_id, opacity) in [
        ("home", req.home_wallpaper.as_deref(), home_op),
        ("chat", req.chat_wallpaper.as_deref(), chat_op),
        ("chatColumn", req.chat_column_wallpaper.as_deref(), chat_op),
    ] {
        let Some(wid) = opt_id.map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(wall) = find_wallpaper(walls, wid) else {
            return Err(format!("找不到选中的壁纸: {wid}"));
        };
        let rel_src = prepare_wallpaper_asset(
            wall,
            &assets_dir,
            slot,
            &base_id,
            req.prefer_animated_webp,
            &mut notes,
        )?;
        wallpapers_obj.insert(
            slot.to_string(),
            json!({
                "src": rel_src,
                "rendering": "auto",
                "opacity": (opacity * 100.0).round() / 100.0
            }),
        );
    }

    let mut written = Vec::new();
    for mode in &modes {
        let id = if modes.len() == 2 {
            format!("{base_id}-{mode}")
        } else {
            base_id.clone()
        };
        let (seeds, syntax, contrast) = build_palette(&req.preset, mode, req.chat_tint.as_deref());
        let mut doc = Map::new();
        doc.insert("id".into(), json!(id));
        doc.insert("label".into(), json!(label));
        doc.insert("mode".into(), json!(mode));
        doc.insert("seeds".into(), seeds);
        doc.insert("syntax".into(), syntax);
        if !wallpapers_obj.is_empty() {
            doc.insert("wallpapers".into(), Value::Object(wallpapers_obj.clone()));
        }
        let bytes = serde_json::to_vec_pretty(&Value::Object(doc)).map_err(|e| e.to_string())?;
        if bytes.len() > MAX_THEME_JSON_BYTES {
            return Err("生成的主题 JSON 超过 64 KiB 限制".into());
        }
        let dest = themes_dir.join(format!("{id}.json"));
        fs::write(&dest, bytes).map_err(|e| format!("无法写入主题文件: {e}"))?;
        written.push(json!({
            "id": id,
            "label": label,
            "mode": mode,
            "path": dest.to_string_lossy(),
            "contrast": contrast
        }));
    }

    Ok(json!({
        "ok": true,
        "written": written,
        "notes": notes,
        "status": scan_status(plugins_root)
    }))
}

pub fn delete_managed_theme(plugins_root: &Path, id: &str) -> Result<Value, String> {
    if !is_valid_slug(id) {
        return Err("主题 ID 格式不合法".into());
    }
    let plugin_dir = plugins_root.join(MANAGED_PLUGIN_DIR);
    let target = plugin_dir.join("themes").join(format!("{id}.json"));
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if is_redirected(&meta) {
            return Err("拒绝删除链接文件".into());
        }
        fs::remove_file(&target).map_err(|e| format!("删除主题失败: {e}"))?;
    }
    // Prune orphaned assets not referenced by any remaining theme file.
    let mut referenced = BTreeSet::new();
    if let Ok(entries) = fs::read_dir(plugin_dir.join("themes")) {
        for entry in entries.flatten() {
            if let Ok(bytes) = fs::read(entry.path()) {
                if let Ok(val) = serde_json::from_slice::<Value>(&bytes) {
                    if let Some(ws) = val.get("wallpapers").and_then(|v| v.as_object()) {
                        for surface in ws.values() {
                            if let Some(src) = surface.get("src").and_then(|s| s.as_str()) {
                                referenced.insert(src.to_string());
                            }
                        }
                    }
                }
            }
        }
    }
    if let Ok(entries) = fs::read_dir(plugin_dir.join("assets")) {
        for entry in entries.flatten() {
            let p = entry.path();
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let rel = format!("assets/{name}");
            if !referenced.contains(&rel) {
                let _ = fs::remove_file(&p);
            }
        }
    }
    Ok(json!({
        "ok": true,
        "status": scan_status(plugins_root)
    }))
}

pub(crate) fn crc32(bytes: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

pub(crate) fn write_store_zip(dest: &Path, files: &[(String, Vec<u8>)]) -> io::Result<()> {
    let mut out = File::create(dest)?;
    let mut central: Vec<u8> = Vec::new();
    let mut offset: u32 = 0;

    for (name, data) in files {
        let name_bytes = name.as_bytes();
        let crc = crc32(data);
        let size = data.len() as u32;
        let name_len = name_bytes.len() as u16;

        // Local file header (method 0 = Store)
        out.write_all(&0x0403_4b50u32.to_le_bytes())?;
        out.write_all(&20u16.to_le_bytes())?;
        out.write_all(&0x0800u16.to_le_bytes())?; // UTF-8 flag
        out.write_all(&0u16.to_le_bytes())?;
        out.write_all(&0u16.to_le_bytes())?;
        out.write_all(&0u16.to_le_bytes())?;
        out.write_all(&crc.to_le_bytes())?;
        out.write_all(&size.to_le_bytes())?;
        out.write_all(&size.to_le_bytes())?;
        out.write_all(&name_len.to_le_bytes())?;
        out.write_all(&0u16.to_le_bytes())?;
        out.write_all(name_bytes)?;
        out.write_all(data)?;

        // Central directory header
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&0x0800u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&name_len.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u32.to_le_bytes());
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name_bytes);

        offset = offset
            .checked_add(30 + (name_bytes.len() as u32) + size)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "zip too large"))?;
    }

    let count = files.len() as u16;
    let cd_size = central.len() as u32;
    out.write_all(&central)?;

    // End of central directory
    out.write_all(&0x0605_4b50u32.to_le_bytes())?;
    out.write_all(&0u16.to_le_bytes())?;
    out.write_all(&0u16.to_le_bytes())?;
    out.write_all(&count.to_le_bytes())?;
    out.write_all(&count.to_le_bytes())?;
    out.write_all(&cd_size.to_le_bytes())?;
    out.write_all(&offset.to_le_bytes())?;
    out.write_all(&0u16.to_le_bytes())?;
    out.flush()
}

pub fn export_managed_zip(plugins_root: &Path, out_dir: &Path) -> Result<PathBuf, String> {
    let plugin_dir = plugins_root.join(MANAGED_PLUGIN_DIR);
    if !plugin_dir.is_dir() {
        return Err("尚未生成 Catstella 官方主题插件，请先点击同步".into());
    }
    fs::create_dir_all(out_dir).map_err(|e| format!("无法创建导出目录: {e}"))?;

    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    let manifest = plugin_dir.join("plugin.json");
    if manifest.is_file() {
        entries.push((
            format!("{MANAGED_PLUGIN_DIR}/plugin.json"),
            fs::read(&manifest).map_err(|e| e.to_string())?,
        ));
    }
    for sub in ["themes", "assets"] {
        let dir = plugin_dir.join(sub);
        let Ok(list) = fs::read_dir(&dir) else {
            continue;
        };
        let mut files: Vec<PathBuf> = list.flatten().map(|e| e.path()).collect();
        files.sort();
        for f in files {
            let Ok(meta) = fs::symlink_metadata(&f) else {
                continue;
            };
            if !meta.is_file() || is_redirected(&meta) {
                continue;
            }
            let Some(name) = f.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            entries.push((
                format!("{MANAGED_PLUGIN_DIR}/{sub}/{name}"),
                fs::read(&f).map_err(|e| e.to_string())?,
            ));
        }
    }
    if entries.len() < 2 {
        return Err("受管插件内没有可导出的主题文件".into());
    }

    let zip_path = out_dir.join("catstella-antigravity-themes.zip");
    write_store_zip(&zip_path, &entries).map_err(|e| format!("打包 ZIP 失败: {e}"))?;
    Ok(zip_path)
}

pub fn handle_action(state: &SharedApp, action: &str, payload: Option<Value>) -> Result<Value, String> {
    let plugins_root = default_plugins_root().ok_or_else(|| "无法定位用户目录".to_string())?;
    match action {
        "agy-theme-status" => Ok(scan_status(&plugins_root)),
        "agy-theme-open-dir" => {
            ensure_plain_dir(&plugins_root)?;
            let dir = plugins_root.join(MANAGED_PLUGIN_DIR);
            ensure_managed_plugin_manifest(&dir)?;
            crate::online::open_directory(&dir);
            Ok(json!({ "ok": true, "path": dir.to_string_lossy() }))
        }
        "agy-theme-delete" => {
            let id = payload
                .as_ref()
                .and_then(|v| v.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            delete_managed_theme(&plugins_root, id)
        }
        "agy-theme-export-zip" => {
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
            let zip = export_managed_zip(&plugins_root, &out_dir)?;
            crate::online::open_directory(&out_dir);
            Ok(json!({
                "ok": true,
                "path": zip.to_string_lossy(),
                "dir": out_dir.to_string_lossy()
            }))
        }
        "agy-theme-sync" => {
            let p = payload.unwrap_or_else(|| json!({}));
            let (walls, default_preset, default_tint, current_wall) = {
                let rt = state.runtime.lock().unwrap();
                (
                    rt.wallpapers.clone(),
                    rt.dream_skin
                        .get("themePreset")
                        .and_then(|v| v.as_str())
                        .unwrap_or("violet")
                        .to_string(),
                    rt.dream_skin
                        .get("chatTint")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string),
                    rt.dream_skin
                        .get("wallpaperId")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                )
            };
            let req = SyncRequest {
                id: p
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("catstella-starlight")
                    .to_string(),
                label: p
                    .get("label")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Catstella Starlight")
                    .to_string(),
                mode: p
                    .get("mode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("dark")
                    .to_string(),
                preset: p
                    .get("preset")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&default_preset)
                    .to_string(),
                chat_tint: p
                    .get("chatTint")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .or(default_tint),
                home_wallpaper: p
                    .get("homeWallpaper")
                    .and_then(|v| v.as_str())
                    .map(str::to_string)
                    .or_else(|| Some(current_wall.clone())),
                chat_wallpaper: p
                    .get("chatWallpaper")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
                chat_column_wallpaper: p
                    .get("chatColumnWallpaper")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
                home_opacity: p.get("homeOpacity").and_then(|v| v.as_f64()).unwrap_or(1.0),
                chat_opacity: p.get("chatOpacity").and_then(|v| v.as_f64()).unwrap_or(0.32),
                prefer_animated_webp: p
                    .get("preferAnimatedWebp")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true),
            };
            let res = sync_theme_to_dir(&plugins_root, &walls, &req)?;
            if p.get("disableCdpSkin").and_then(|v| v.as_bool()).unwrap_or(true) {
                let mut skin_patch = Map::new();
                skin_patch.insert("enabled".into(), json!(false));
                let _ = state.update_dream_skin_transactional(&skin_patch);
                let _ = state.set_third_party_theme(None, false);
            }
            Ok(res)
        }
        _ => Err(format!("unknown agy-theme action: {action}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny_png() -> Vec<u8> {
        // Minimal 1x1 PNG header + IHDR (sufficient for probe_image and static copy)
        let mut b = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D', b'R',
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89,
        ];
        b.extend_from_slice(&[0x00, 0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82]);
        b
    }

    #[test]
    fn palettes_meet_wcag_aa_and_guard_reserved_labels() {
        for preset in ["violet", "pink", "ocean", "onyx"] {
            for mode in ["dark", "light"] {
                let (seeds, syntax, metrics) = build_palette(preset, mode, None);
                let bg = seeds["background"].as_str().unwrap();
                let fg = seeds["foreground"].as_str().unwrap();
                let card = seeds["card"].as_str().unwrap();
                let primary = seeds["primary"].as_str().unwrap();
                let pri_fg = seeds["primaryForeground"].as_str().unwrap();
                let comment = syntax["comment"].as_str().unwrap();

                assert!(contrast_ratio(fg, bg) >= 4.5, "{preset}/{mode} fg/bg failed");
                assert!(contrast_ratio(fg, card) >= 4.5, "{preset}/{mode} fg/card failed");
                assert!(contrast_ratio(pri_fg, primary) >= 4.5, "{preset}/{mode} pri_fg/pri failed");
                assert!(contrast_ratio(comment, card) >= 3.0, "{preset}/{mode} comment/card failed");
                assert!(metrics["bodyContrast"].as_f64().unwrap() >= 4.5);
            }
        }
        assert_eq!(sanitize_label("Dracula", "Fallback"), "Catstella Dracula");
        assert_eq!(sanitize_label("Default", "Fallback"), "Catstella Default");
        assert_eq!(sanitize_label("星语极光", "Fallback"), "星语极光");
    }

    #[test]
    fn sync_scan_export_and_delete_stays_isolated_in_managed_dir() {
        let root = std::env::temp_dir().join(format!("catstella-agy-theme-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let plugins = root.join("plugins");
        let assets_src = root.join("src-walls");
        let exports = root.join("exports");
        fs::create_dir_all(&plugins).unwrap();
        fs::create_dir_all(&assets_src).unwrap();

        // Seed an unrelated user theme plugin to verify read-only scan and zero tampering.
        let other = plugins.join("user-custom-theme");
        fs::create_dir_all(other.join("themes")).unwrap();
        fs::write(other.join("plugin.json"), r#"{"name":"my-theme"}"#).unwrap();
        fs::write(other.join("themes/hello.json"), r#"{"id":"hello","label":"My Theme","mode":"dark"}"#).unwrap();

        let wall_file = assets_src.join("star.png");
        fs::write(&wall_file, tiny_png()).unwrap();
        let walls = vec![WallpaperPack {
            id: "star-wall".into(),
            title: "Star".into(),
            file_name: "star.png".into(),
            file: Some(wall_file),
            width: Some(1),
            digest: None,
            revision: "1".into(),
            pack: None,
            aliases: vec![],
            alias_files: vec![],
        }];

        let req = SyncRequest {
            id: "starlight-dual".into(),
            label: "Catstella Starlight".into(),
            mode: "both".into(),
            preset: "violet".into(),
            chat_tint: Some("#211638".into()),
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: Some("star-wall".into()),
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.3,
            prefer_animated_webp: false,
        };
        let res = sync_theme_to_dir(&plugins, &walls, &req).unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(res["written"].as_array().unwrap().len(), 2);

        let status = scan_status(&plugins);
        assert_eq!(status["managedThemes"].as_array().unwrap().len(), 2);
        assert_eq!(status["otherThemePlugins"].as_array().unwrap().len(), 1);
        assert_eq!(status["otherThemePlugins"][0]["dir"], "user-custom-theme");

        // Export shareable ZIP and check PK header.
        let zip = export_managed_zip(&plugins, &exports).unwrap();
        let zip_bytes = fs::read(&zip).unwrap();
        assert_eq!(&zip_bytes[0..4], b"PK\x03\x04");

        // Delete one managed theme; second keeps asset alive; delete second prunes orphan asset.
        delete_managed_theme(&plugins, "starlight-dual-dark").unwrap();
        assert!(plugins.join(MANAGED_PLUGIN_DIR).join("assets/starlight-dual-home.png").is_file());
        delete_managed_theme(&plugins, "starlight-dual-light").unwrap();
        assert!(!plugins.join(MANAGED_PLUGIN_DIR).join("assets/starlight-dual-home.png").exists());

        // User's unrelated plugin stays untouched.
        assert!(other.join("themes/hello.json").is_file());
        let _ = fs::remove_dir_all(&root);
    }
}
