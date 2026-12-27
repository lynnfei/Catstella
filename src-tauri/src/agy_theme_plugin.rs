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

#[path = "theme_follow.rs"]
mod theme_follow;

pub const MANAGED_PLUGIN_DIR: &str = "catstella-themes";
const MANAGED_LEDGER_FILE: &str = ".catstella-managed.json";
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
    if !h.is_ascii() { return None; }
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
    fg_dark: &'static str,
    fg_light: &'static str,
    primary_dark: (u8, u8, u8),
    primary_light: (u8, u8, u8),
    accent2_dark: &'static str,
    accent2_light: &'static str,
    comment_dark: &'static str,
    comment_light: &'static str,
    keyword_dark: &'static str,
    keyword_light: &'static str,
    function_dark: &'static str,
    function_light: &'static str,
    string_dark: &'static str,
    string_light: &'static str,
    tag_dark: &'static str,
    tag_light: &'static str,
    number_dark: &'static str,
    number_light: &'static str,
    constant_dark: &'static str,
    constant_light: &'static str,
    property_dark: &'static str,
    property_light: &'static str,
}

fn preset_spec(preset: &str) -> PaletteSpec {
    match preset {
        "pink" => PaletteSpec {
            bg_dark: (29, 18, 28),
            bg_light: (253, 246, 250),
            fg_dark: "#fdf0f7",
            fg_light: "#2c1724",
            primary_dark: (244, 114, 182),
            primary_light: (190, 24, 93),
            accent2_dark: "#93e2ff",
            accent2_light: "#0369a1",
            comment_dark: "#ad8aa0",
            comment_light: "#78586c",
            keyword_dark: "#f9a8d4",
            keyword_light: "#be185d",
            function_dark: "#93e2ff",
            function_light: "#0284c7",
            string_dark: "#86efac",
            string_light: "#15803d",
            tag_dark: "#fda4af",
            tag_light: "#e11d48",
            number_dark: "#fdba74",
            number_light: "#c2410c",
            constant_dark: "#fde047",
            constant_light: "#a16207",
            property_dark: "#f0abfc",
            property_light: "#9333ea",
        },
        "ocean" => PaletteSpec {
            bg_dark: (14, 23, 38),
            bg_light: (243, 248, 254),
            fg_dark: "#ecf5ff",
            fg_light: "#102136",
            primary_dark: (56, 189, 248),
            primary_light: (3, 105, 161),
            accent2_dark: "#2dd4bf",
            accent2_light: "#0f766e",
            comment_dark: "#7c96b4",
            comment_light: "#4e6a87",
            keyword_dark: "#7dd3fc",
            keyword_light: "#0369a1",
            function_dark: "#5eead4",
            function_light: "#0f766e",
            string_dark: "#86efac",
            string_light: "#15803d",
            tag_dark: "#93c5fd",
            tag_light: "#1d4ed8",
            number_dark: "#fcd34d",
            number_light: "#b45309",
            constant_dark: "#fdba74",
            constant_light: "#c2410c",
            property_dark: "#67e8f9",
            property_light: "#0e7490",
        },
        "onyx" => PaletteSpec {
            // Pure neutral graphite monochrome (zero purple bias)
            bg_dark: (18, 19, 22),
            bg_light: (246, 247, 249),
            fg_dark: "#eceef2",
            fg_light: "#17191e",
            primary_dark: (212, 216, 226),
            primary_light: (39, 43, 51),
            accent2_dark: "#60a5fa",
            accent2_light: "#1d4ed8",
            comment_dark: "#8b92a2",
            comment_light: "#5b6270",
            keyword_dark: "#93c5fd",
            keyword_light: "#1d4ed8",
            function_dark: "#a5f3fc",
            function_light: "#0e7490",
            string_dark: "#86efac",
            string_light: "#15803d",
            tag_dark: "#fca5a5",
            tag_light: "#b91c1c",
            number_dark: "#fcd34d",
            number_light: "#b45309",
            constant_dark: "#e2e8f0",
            constant_light: "#334155",
            property_dark: "#cbd5e1",
            property_light: "#475569",
        },
        "nord" => PaletteSpec {
            bg_dark: (46, 52, 64),
            bg_light: (236, 239, 244),
            fg_dark: "#eceff4",
            fg_light: "#2e3440",
            primary_dark: (136, 192, 208),
            primary_light: (46, 111, 149),
            accent2_dark: "#8fbcbb",
            accent2_light: "#3b6e78",
            comment_dark: "#8fa0bc",
            comment_light: "#5c687e",
            keyword_dark: "#81a1c1",
            keyword_light: "#385b85",
            function_dark: "#88c0d0",
            function_light: "#1d6f8a",
            string_dark: "#a3be8c",
            string_light: "#3f6a34",
            tag_dark: "#d08770",
            tag_light: "#9e472f",
            number_dark: "#b48ead",
            number_light: "#784c75",
            constant_dark: "#ebcb8b",
            constant_light: "#8c6514",
            property_dark: "#8fbcbb",
            property_light: "#2f6b6c",
        },
        "gruvbox" => PaletteSpec {
            bg_dark: (40, 40, 40),
            bg_light: (251, 241, 199),
            fg_dark: "#ebdbb2",
            fg_light: "#3c3836",
            primary_dark: (250, 189, 47),
            primary_light: (181, 118, 20),
            accent2_dark: "#8ec07c",
            accent2_light: "#427b58",
            comment_dark: "#a89984",
            comment_light: "#665c54",
            keyword_dark: "#fb4934",
            keyword_light: "#9d0006",
            function_dark: "#b8bb26",
            function_light: "#79740e",
            string_dark: "#8ec07c",
            string_light: "#427b58",
            tag_dark: "#fe8019",
            tag_light: "#af3a03",
            number_dark: "#d3869b",
            number_light: "#8f3f71",
            constant_dark: "#fabd2f",
            constant_light: "#b57614",
            property_dark: "#83a598",
            property_light: "#076678",
        },
        "tokyo" => PaletteSpec {
            bg_dark: (26, 27, 38),
            bg_light: (225, 226, 231),
            fg_dark: "#c0caf5",
            fg_light: "#24283b",
            primary_dark: (122, 162, 247),
            primary_light: (46, 125, 233),
            accent2_dark: "#7dcfff",
            accent2_light: "#007197",
            comment_dark: "#7e8ab5",
            comment_light: "#565f89",
            keyword_dark: "#bb9af7",
            keyword_light: "#7847bd",
            function_dark: "#7aa2f7",
            function_light: "#2e7de9",
            string_dark: "#9ece6a",
            string_light: "#486b24",
            tag_dark: "#f7768e",
            tag_light: "#c23b56",
            number_dark: "#ff9e64",
            number_light: "#b15c00",
            constant_dark: "#e0af68",
            constant_light: "#8c6c3e",
            property_dark: "#73daca",
            property_light: "#117a6b",
        },
        "forest" => PaletteSpec {
            bg_dark: (35, 42, 46),
            bg_light: (253, 246, 227),
            fg_dark: "#d3c6aa",
            fg_light: "#3a464c",
            primary_dark: (167, 192, 128),
            primary_light: (63, 120, 72),
            accent2_dark: "#83c092",
            accent2_light: "#2e7d6b",
            comment_dark: "#8d9c92",
            comment_light: "#627268",
            keyword_dark: "#e67e80",
            keyword_light: "#b84346",
            function_dark: "#a7c080",
            function_light: "#4d7832",
            string_dark: "#83c092",
            string_light: "#2c7a5b",
            tag_dark: "#dbbc7f",
            tag_light: "#8c6d23",
            number_dark: "#d699b6",
            number_light: "#8f4b6e",
            constant_dark: "#e69875",
            constant_light: "#a8522d",
            property_dark: "#7fbbb3",
            property_light: "#286f68",
        },
        _ => PaletteSpec {
            // violet (Catstella signature starlight)
            bg_dark: (20, 16, 33),
            bg_light: (248, 246, 254),
            fg_dark: "#f2eeff",
            fg_light: "#1b162a",
            primary_dark: (180, 138, 255),
            primary_light: (108, 62, 194),
            accent2_dark: "#7dd3fc",
            accent2_light: "#2563eb",
            comment_dark: "#9a90b8",
            comment_light: "#645c7d",
            keyword_dark: "#d8b4fe",
            keyword_light: "#7e22ce",
            function_dark: "#7dd3fc",
            function_light: "#0369a1",
            string_dark: "#86efac",
            string_light: "#15803d",
            tag_dark: "#f472b6",
            tag_light: "#be185d",
            number_dark: "#fdba74",
            number_light: "#c2410c",
            constant_dark: "#fcd34d",
            constant_light: "#b45309",
            property_dark: "#93c5fd",
            property_light: "#1d4ed8",
        },
    }
}

pub fn build_palette(preset: &str, mode: &str, custom_tint: Option<&str>) -> (Value, Value, Value) {
    let dark = !mode.eq_ignore_ascii_case("light");
    let spec = preset_spec(preset);

    let base_bg_rgb = if let Some(tint) = custom_tint.and_then(parse_hex_rgb) {
        if dark {
            mix_rgb(spec.bg_dark, tint, 0.32)
        } else {
            mix_rgb(spec.bg_light, tint, 0.08)
        }
    } else if dark {
        spec.bg_dark
    } else {
        spec.bg_light
    };

    let bg = fmt_rgb(base_bg_rgb.0, base_bg_rgb.1, base_bg_rgb.2);
    let raw_fg = if dark { spec.fg_dark } else { spec.fg_light };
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
    let success = ensure_contrast(if dark { spec.string_dark } else { spec.string_light }, &card_hex, 3.2, dark);
    let warning = ensure_contrast(if dark { spec.constant_dark } else { spec.constant_light }, &card_hex, 3.2, dark);
    let error = ensure_contrast(if dark { "#fb7185" } else { "#be123c" }, &card_hex, 3.2, dark);
    let comment = ensure_contrast(if dark { spec.comment_dark } else { spec.comment_light }, &card_hex, 3.2, dark);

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

    let kw = ensure_contrast(if dark { spec.keyword_dark } else { spec.keyword_light }, &card_hex, 3.8, dark);
    let func = ensure_contrast(if dark { spec.function_dark } else { spec.function_light }, &card_hex, 3.8, dark);
    let str_tok = ensure_contrast(if dark { spec.string_dark } else { spec.string_light }, &card_hex, 3.5, dark);
    let tag_tok = ensure_contrast(if dark { spec.tag_dark } else { spec.tag_light }, &card_hex, 3.5, dark);
    let num_tok = ensure_contrast(if dark { spec.number_dark } else { spec.number_light }, &card_hex, 3.5, dark);
    let const_tok = ensure_contrast(if dark { spec.constant_dark } else { spec.constant_light }, &card_hex, 3.5, dark);
    let prop_tok = ensure_contrast(if dark { spec.property_dark } else { spec.property_light }, &card_hex, 3.5, dark);
    let punct_raw = mix_rgb(parse_hex_rgb(&fg_checked).unwrap_or((220, 220, 220)), base_bg_rgb, 0.28);
    let punct_tok = ensure_contrast(&fmt_rgb(punct_raw.0, punct_raw.1, punct_raw.2), &card_hex, 3.2, dark);

    let syntax = json!({
        "comment": comment,
        "punctuation": punct_tok,
        "property": prop_tok,
        "deleted": error,
        "inserted": success,
        "tag": tag_tok,
        "constant": const_tok,
        "number": num_tok,
        "string": str_tok,
        "attrName": kw,
        "builtin": code_fg,
        "operator": ensure_contrast(&fg_checked, &card_hex, 4.0, dark),
        "variable": fg_checked,
        "attrValue": code_fg,
        "keyword": kw,
        "function": func,
        "className": tag_tok,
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
    if low.contains("<!doctype") || low.contains("<!entity") || low.contains("<script") {
        return Err("SVG 不得包含 DTD 声明或脚本标签".into());
    }
    let Some(svg_start) = low.find("<svg") else {
        return Err("SVG 必须包含根 <svg> 元素".into());
    };
    let rest = &low[svg_start..];
    let Some(tag_end) = rest.find('>') else {
        return Err("SVG 根标签未闭合".into());
    };
    let open_tag = &rest[..=tag_end];
    let has_ns = open_tag.contains("xmlns=\"http://www.w3.org/2000/svg\"")
        || open_tag.contains("xmlns='http://www.w3.org/2000/svg'");
    if !has_ns {
        return Err("SVG 根 <svg> 标签必须声明官方命名空间 xmlns=\"http://www.w3.org/2000/svg\"".into());
    }
    Ok(())
}

fn build_read_veil_svg(background: &str) -> Vec<u8> {
    let color = if parse_hex_rgb(background).is_some() {
        background
    } else {
        "#000000"
    };
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="{0}" stop-opacity="0"/><stop offset="5%" stop-color="{0}" stop-opacity="1"/><stop offset="95%" stop-color="{0}" stop-opacity="1"/><stop offset="100%" stop-color="{0}" stop-opacity="0"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/></svg>"#,
        color
    )
    .into_bytes()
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

    let has_ffmpeg = video::encoder().is_some();
    if has_ffmpeg {
        if let Some(ffmpeg) = video::encoder() {
            let file_name = format!("{theme_id}-{slot}.webp");
            let dest = assets_dir.join(&file_name);
            if transcode_to_webp_limit(&ffmpeg, src, &dest, false).unwrap_or(false) {
                notes.push(format!("{slot} 槽位原图超过 4 MiB，已自动压缩为合规 WebP 副本"));
                return Ok(format!("assets/{file_name}"));
            }
        }
        return Err(format!(
            "壁纸 {} 体积 {:.2} MiB 超过官方 /theme 4 MiB 上限，自动转码仍未压入限制；请手动压至 4 MiB 以内后重试",
            wall.id,
            (bytes.len() as f64) / (1024.0 * 1024.0)
        ));
    }

    Err(format!(
        "壁纸 {} 体积 {:.2} MiB 超过官方 /theme 4 MiB 上限，且未检测到本机 FFmpeg / Shutter Encoder 自动压缩；请先压至 4 MiB 以内（推荐 WebP/JPG）或安装 FFmpeg 后重试",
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

// Only the read-only theme scanner accepts JSONC. Preserve strings and token
// boundaries; serde_json still validates numbers, escapes and nesting.
fn parse_theme_json(mut b: Vec<u8>) -> Result<Value, &'static str> {
    let mut i = if b.starts_with(&[0xef, 0xbb, 0xbf]) { 3 } else { 0 };
    b[..i].fill(b' ');
    let mut previous = None;
    let mut comma = None;
    while i < b.len() {
        match b[i] {
            b' ' | b'\r' | b'\n' | b'\t' => { i += 1; continue; }
            b'/' if b.get(i + 1) == Some(&b'/') => {
                while i < b.len() && !matches!(b[i], b'\n' | b'\r') {
                    b[i] = b' ';
                    i += 1;
                }
                continue;
            }
            b'/' if b.get(i + 1) == Some(&b'*') => {
                let start = i;
                i += 2;
                while i + 1 < b.len() && &b[i..i+2] != b"*/" { i += 1; }
                if i + 1 >= b.len() { return Err("解析失败"); }
                i += 2;
                b[start..i].fill(b' ');
                continue;
            }
            b'"' => {
                i += 1;
                while i < b.len() && b[i] != b'"' {
                    i += if b[i] == b'\\' { 2 } else { 1 };
                }
                if i >= b.len() { return Err("解析失败"); }
            }
            b'}' | b']' => {
                if let Some(pos) = comma { b[pos] = b' '; }
            }
            _ => {}
        }
        comma = (b[i] == b',' && !matches!(previous, Some(b',' | b'{' | b'['))).then_some(i);
        previous = Some(b[i]);
        i += 1;
    }
    serde_json::from_slice(&b).map_err(|_| "解析失败")
}

// Check both the filesystem entry and the actual read length. Never follow a
// redirected plugin subdirectory or let the HUD specify an arbitrary image path.
fn read_plain(path: &Path, limit: usize) -> Option<Vec<u8>> {
    use std::io::Read;
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || is_redirected(&meta) || meta.len() > limit as u64 { return None; }
    let mut bytes = Vec::new();
    File::open(path).ok()?.take(limit as u64 + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() <= limit).then_some(bytes)
}

fn external_doc(root: &Path, plugin: &str, file: &str) -> Option<Value> {
    use crate::third_party::{filename, plain_dir};
    if !filename(plugin) || plugin.eq_ignore_ascii_case(MANAGED_PLUGIN_DIR)
        || !filename(file) || !file.to_ascii_lowercase().ends_with(".json") { return None; }
    let dir = root.join(plugin);
    let themes = dir.join("themes");
    if !plain_dir(root) || !plain_dir(&dir) || !plain_dir(&themes) { return None; }
    parse_theme_json(read_plain(&themes.join(file), MAX_THEME_JSON_BYTES)?).ok().filter(Value::is_object)
}

fn slot_path(dir: &Path, doc: &Value, slot: &str) -> Option<(&'static str, PathBuf)> {
    use crate::third_party::{filename, plain_dir};
    if !matches!(slot, "chat" | "home" | "chatColumn") { return None; }
    let surface = &doc["wallpapers"][slot];
    let raw = surface.as_str().or_else(|| surface["src"].as_str())?;
    let rel = raw.trim().replace('\\', "/");
    let mut parts = rel.trim_start_matches("./").strip_prefix("assets/")?.split('/');
    let name = parts.next_back()?;
    let mut assets = dir.join("assets");
    if !plain_dir(&assets) || !filename(name) || parts.clone().count() > 4 { return None; }
    for part in parts {
        if !filename(part) { return None; }
        assets.push(part);
        if !plain_dir(&assets) { return None; }
    }
    let mime = crate::assets::image_mime_for_ext(name.rsplit_once('.')?.1)?;
    Some((mime, assets.join(name)))
}

fn raster_for_slot(dir: &Path, doc: &Value, slot: &str) -> Option<(&'static str, Vec<u8>)> {
    let (mime,path) = slot_path(dir,doc,slot)?;
    let bytes = read_plain(&path, MAX_RASTER_BYTES)?;
    let image = probe_image(&bytes)?;
    if !matches!(mime, "image/jpeg" | "image/png" | "image/webp") || image.mime != mime
        || u64::from(image.width) * u64::from(image.height) > 16_777_216 { return None; }
    Some((mime, bytes))
}

fn plugin_preview(root: &Path, plugin: &str, file: &str, slot: Option<&str>) -> Option<String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let doc = external_doc(root, plugin, file)?;
    let dir = root.join(plugin);
    let (mime, bytes) = match slot {
        Some(name) => raster_for_slot(&dir, &doc, name),
        None => ["chat", "home", "chatColumn"].iter().find_map(|s| raster_for_slot(&dir, &doc, s)),
    }?;
    Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

fn theme_digest(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(data))
}

#[cfg(test)]
fn copy_id(plugin: &str, file: &str) -> String {
    format!("cat-edit-{}", &theme_digest(format!("{plugin}\0{file}").as_bytes())[..24])
}

fn revision(doc: &Value) -> String {
    theme_digest(doc.to_string().as_bytes())
}

struct ThemeCopy {
    doc: Value,
    dir: PathBuf,
    expected: Option<String>,
    column_opacity: Option<f64>,
}

#[cfg(test)]
fn customize(root: &Path, p: &Value) -> Result<Value, String> {
    let plugin = p["plugin"].as_str().unwrap_or("");
    let file = p["file"].as_str().unwrap_or("");
    let doc = external_doc(root, plugin, file).ok_or("无法安全读取原主题，请重新扫描")?;
    if p["revision"] != revision(&doc) { return Err("原主题已变化，请重新扫描并预览".into()); }
    let id = copy_id(plugin, file);
    let mode = if doc["mode"].as_str().is_some_and(|v| v.eq_ignore_ascii_case("light")) { "light" } else { "dark" };
    let label = sanitize_label(p["label"].as_str().unwrap_or(""), "Catstella Copy");
    let clashes = |s: &str| s.trim().to_lowercase() == label.to_lowercase();
    if doc["label"].as_str().is_some_and(clashes) || doc["id"].as_str().is_some_and(clashes)
        || scan_status(root)["managedThemes"].as_array().is_some_and(|themes| themes.iter().any(|t|
            t["id"] != id && t["label"].as_str().is_some_and(clashes))) {
        return Err("请使用独立的副本名称，以便在预设中区分".into());
    }
    let pct = |key: &str| p[key].as_u64().filter(|v| *v <= 100)
        .map(|v| v as f64 / 100.0).ok_or("不透明度必须在 0–100 之间");
    let home = pct("home")?;
    let chat = pct("chat")?;
    let column = pct("column")?;
    let dir = root.join(plugin);
    let record = theme_follow::record(&dir,&doc,p,&label);
    if p["sourceStamp"].is_string() && p["sourceStamp"] != record["source"] {
        return Err("合并期间来源已变化".into());
    }
    let keep_column = column > 0.0 && p["keepColumn"] == true;
    let mut doc = doc;
    if !doc["seeds"].is_object() { doc["seeds"] = json!({}); }
    for key in ["background","primary"] {
        let color = p[key].as_str().ok_or("缺少配色")?;
        if color.len() != 7 || parse_hex_rgb(color).is_none() { return Err("配色格式错误".into()); }
        doc["seeds"][key] = json!(color);
    }
    let req = SyncRequest {
        id, label, mode:mode.into(), preset:"violet".into(), chat_tint:None,
        home_wallpaper:Some("home".into()), chat_wallpaper:Some("chat".into()),
        chat_column_wallpaper:keep_column.then(|| "chatColumn".into()),
        home_opacity:home, chat_opacity:chat, read_veil_enabled:!keep_column,
        read_veil_opacity:column, prefer_animated_webp:false,
    };
    let copy = ThemeCopy { doc, dir, expected:p["expected"].as_str().map(str::to_string),
        column_opacity:keep_column.then_some(column) };
    sync_variant(root, &[], &req, Some(&copy), None,
        |dir,themes,assets| theme_follow::save(dir,themes,assets,&req.id,&record),
        |a,b| fs::copy(a,b).map(|_| ()).map_err(|e| e.to_string()))
}

// Carry over only host-supported colour tokens. Never transfer arbitrary plugin
// keys, commands, URLs, scripts, CSS or raw third-party SVG into a managed preset.
fn copy_palette(source: &Value, seeds: &mut Value, syntax: &mut Value) {
    for (section, target) in [("seeds", &mut *seeds), ("syntax", syntax)] {
        if let Some(map) = target.as_object_mut() {
            for (key, value) in map {
                if let Some(color) = source[section][key].as_str() {
                    if let Some((r,g,b)) = parse_hex_rgb(color) {
                        *value = json!(fmt_rgb(r,g,b));
                    } else if color.len() == 9 && color.starts_with('#')
                        && color[1..].bytes().all(|b| b.is_ascii_hexdigit())
                        && !matches!(key.as_str(),"foreground"|"primaryForeground"|"background"|"primary") {
                        *value = json!(color);
                    }
                }
            }
        }
    }
    for (base, ink) in [("background","foreground"),("primary","primaryForeground")] {
        let bg = seeds[base].as_str().unwrap_or("#000000");
        if contrast_ratio(bg, seeds[ink].as_str().unwrap_or("")) < 4.5 {
            seeds[ink] = json!(if contrast_ratio(bg, "#ffffff") >= 4.5 { "#ffffff" } else { "#000000" });
        }
    }
}

fn surface_opacity(doc: &Value, slot: &str) -> u64 {
    let item = &doc["wallpapers"][slot];
    if item.is_null() { return 0; }
    (item["opacity"].as_f64().unwrap_or(1.0).clamp(0.0,1.0) * 100.0).round() as u64
}

fn parse_theme_summary(file: &Path) -> Result<Value, &'static str> {
    let val = parse_theme_json(read_plain(file, MAX_THEME_JSON_BYTES).ok_or("暂不支持")?)?;
    if !val.is_object() { return Err("暂不支持"); }
    let seed = |key: &str| val["seeds"][key].as_str().filter(|s| parse_hex_rgb(s).is_some());
    let stem = file.file_stem().and_then(|n| n.to_str()).ok_or("暂不支持")?.to_string();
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
    Ok(json!({
        "id": id,
        "file": file.file_name().ok_or("暂不支持")?.to_string_lossy(),
        "label": label,
        "mode": if mode == "light" { "light" } else { "dark" },
        "surfaces": surfaces,
        "revision": revision(&val),
        "foreground": seed("foreground"), "sidebar": seed("sidebar"), "card": seed("card"),
        "home": surface_opacity(&val, "home"), "chat": surface_opacity(&val, "chat"),
        "column": surface_opacity(&val, "chatColumn"),
        "background": seed("background"),
        "primary": seed("primary")
    }))
}

pub fn scan_status(plugins_root: &Path) -> Value {
    let managed_dir = plugins_root.join(MANAGED_PLUGIN_DIR);
    let mut managed_themes = Vec::new();
    let mut unmanaged_themes = Vec::new();
    let mut issues = Vec::new();
    let overlays = theme_follow::records(&managed_dir).unwrap_or_default();
    let owned_themes = match load_managed_ledger_strict(&managed_dir) {
        LedgerLoad::Ok { themes, .. } => themes,
        LedgerLoad::Missing => BTreeSet::new(),
        LedgerLoad::Corrupt(reason) => {
            issues.push(json!({
                "plugin": MANAGED_PLUGIN_DIR,
                "file": MANAGED_LEDGER_FILE,
                "reason": reason
            }));
            BTreeSet::new()
        }
    };
    let mut scan = |path: &Path, plugin: &str, themes: &mut Vec<Value>| {
        match parse_theme_summary(path) {
            Ok(mut summary) => {
                if let Some(record) = summary["id"].as_str()
                    .filter(|_| plugin == MANAGED_PLUGIN_DIR).and_then(|id| overlays.get(id)) {
                    summary["pins"] = json!(record["fields"].as_object().map(|m|m.keys().collect::<Vec<_>>()));
                    summary["smart"] = json!(record["smart"] == true);
                }
                themes.push(summary);
            },
            Err(reason) => issues.push(json!({
                "plugin": plugin,
                "file": path.file_name().unwrap_or_default().to_string_lossy(),
                "reason": reason
            })),
        }
    };
    if let Ok(entries) = fs::read_dir(managed_dir.join("themes")) {
        let mut files: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("json"))
            .collect();
        files.sort();
        for f in files {
            let fname = f.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if owned_themes.contains(fname) {
                scan(&f, MANAGED_PLUGIN_DIR, &mut managed_themes);
            } else {
                scan(&f, MANAGED_PLUGIN_DIR, &mut unmanaged_themes);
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
            if !crate::third_party::plain_dir(&themes_dir) { continue; }
            let Ok(t_entries) = fs::read_dir(&themes_dir) else {
                continue;
            };
            let mut themes = Vec::new();
            for entry in t_entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()).is_some_and(|s| s.eq_ignore_ascii_case("json")) {
                    scan(&p, name, &mut themes);
                }
            }
            if !themes.is_empty() {
                themes.sort_by(|a, b| a["file"].as_str().cmp(&b["file"].as_str()));
                let display = read_plain(&dir.join("plugin.json"), MAX_THEME_JSON_BYTES)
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
        "scanIssues": issues,
        "managedThemes": managed_themes,
        "unmanagedThemes": unmanaged_themes,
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
    pub read_veil_enabled: bool,
    pub read_veil_opacity: f64,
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
    sync_theme_to_dir_with_hooks(plugins_root, walls, req, save_managed_ledger, |src, dst| {
        fs::copy(src, dst).map(|_| ()).map_err(|e| e.to_string())
    })
}

fn sync_theme_to_dir_with_hooks<FL, FC>(
    plugins_root: &Path,
    walls: &[WallpaperPack],
    req: &SyncRequest,
    ledger_writer: FL,
    file_copier: FC,
) -> Result<Value, String>
where
    FL: Fn(&Path, &BTreeSet<String>, &BTreeSet<String>) -> Result<(), String>,
    FC: FnMut(&Path, &Path) -> Result<(), String>,
{
    sync_variant(plugins_root, walls, req, None, None, ledger_writer, file_copier)
}

fn sync_variant<FL, FC>(
    plugins_root: &Path,
    walls: &[WallpaperPack],
    req: &SyncRequest,
    copy: Option<&ThemeCopy>,
    dark_light: Option<[f64;2]>,
    ledger_writer: FL,
    mut file_copier: FC,
) -> Result<Value, String>
where
    FL: Fn(&Path, &BTreeSet<String>, &BTreeSet<String>) -> Result<(), String>,
    FC: FnMut(&Path, &Path) -> Result<(), String>,
{
    ensure_plain_dir(plugins_root)?;
    let plugin_dir = plugins_root.join(MANAGED_PLUGIN_DIR);
    ensure_managed_plugin_manifest(&plugin_dir)?;
    let themes_dir = plugin_dir.join("themes");

    let (owned_themes, owned_assets) = match load_managed_ledger_strict(&plugin_dir) {
        LedgerLoad::Ok { themes, assets } => (themes, assets),
        LedgerLoad::Missing => (BTreeSet::new(), BTreeSet::new()),
        LedgerLoad::Corrupt(e) => {
            return Err(format!("受管清单损坏，拒绝覆盖或认领现有主题: {e}"));
        }
    };

    let base_id = safe_theme_slug(&req.id, &format!("catstella-{}", req.preset));
    if base_id.starts_with("cat-edit-") && copy.is_none() {
        return Err("第三方副本请从图库编辑".into());
    }
    let check_revision = || -> Result<(), String> {
        if let Some(source) = copy {
            let path = themes_dir.join(format!("{base_id}.json"));
            let current = read_plain(&path, MAX_THEME_JSON_BYTES)
                .and_then(|b| parse_theme_json(b).ok()).map(|doc| revision(&doc));
            if current != source.expected || (current.is_none() && fs::symlink_metadata(path).is_ok()) {
                return Err("副本已变化，请重新扫描后再保存".into());
            }
        }
        Ok(())
    };
    check_revision()?;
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

    // Never overwrite or silently adopt foreign/untracked theme files of the same name.
    let owned_themes_ci: BTreeSet<String> = owned_themes.iter().map(|s| s.to_ascii_lowercase()).collect();
    let owned_assets_ci: BTreeSet<String> = owned_assets
        .iter()
        .filter_map(|s| normalize_asset_ref_key(s))
        .collect();
    let has_paired_files = copy.is_none()
        && (owned_themes_ci.contains(&format!("{base_id}-dark.json").to_ascii_lowercase())
            || owned_themes_ci.contains(&format!("{base_id}-light.json").to_ascii_lowercase()));
    let existing_single_doc: Option<(String, Value)> = if copy.is_none()
        && owned_themes_ci.contains(&format!("{base_id}.json").to_ascii_lowercase())
    {
        fs::read_to_string(themes_dir.join(format!("{base_id}.json")))
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .and_then(|doc| {
                let m = doc["mode"].as_str()?.to_ascii_lowercase();
                if m == "dark" || m == "light" { Some((m, doc)) } else { None }
            })
    } else {
        None
    };
    let migrated_sibling: Option<(String, Value)> = if modes.len() == 1 {
        existing_single_doc.filter(|(m, _)| m != modes[0])
    } else {
        None
    };
    let use_mode_suffix = modes.len() == 2 || has_paired_files || migrated_sibling.is_some();

    let mut new_files: Vec<String> = modes
        .iter()
        .map(|m| {
            if use_mode_suffix {
                format!("{base_id}-{m}.json")
            } else {
                format!("{base_id}.json")
            }
        })
        .collect();
    if let Some((ref old_mode, _)) = migrated_sibling {
        let migrated_file = format!("{base_id}-{old_mode}.json");
        if !new_files.iter().any(|f| f.eq_ignore_ascii_case(&migrated_file)) {
            new_files.push(migrated_file);
        }
    }
    for file_name in &new_files {
        let target = themes_dir.join(file_name);
        if fs::symlink_metadata(&target).is_ok()
            && !owned_themes_ci.contains(&file_name.to_ascii_lowercase())
        {
            return Err(format!(
                "拒绝覆盖来源不明的既有主题文件 {file_name}（不在 Catstella 受管清单中），请更换新的主题 ID 另存"
            ));
        }
    }

    let added = new_files.iter().filter(|f| !existing.contains(*f)).count();
    if existing.len() + added > MAX_THEMES_PER_PLUGIN {
        return Err(format!("受管插件主题数量已达上限（{MAX_THEMES_PER_PLUGIN}），请先删除不需要的旧预设"));
    }

    let mut notes = Vec::new();
    // Antigravity /theme accepts opacity in (0, 1]; 0 means omit the wallpaper surface cleanly
    // so Antigravity does not treat 0 as invalid and reset it to 1.0.
    let clamp_surface_op = |raw: f64| -> Option<f64> {
        if !raw.is_finite() || raw <= 0.005 {
            None
        } else {
            Some(raw.clamp(0.01, 1.0))
        }
    };
    let home_op = clamp_surface_op(req.home_opacity);
    let chat_op = clamp_surface_op(req.chat_opacity);
    let read_veil_op = if req.read_veil_opacity.is_finite() {
        req.read_veil_opacity.clamp(0.0, 1.0)
    } else {
        0.0
    };
    let chat_surface_active = chat_op.is_some()
        && req
            .chat_wallpaper
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty());

    let use_legacy_chat_column = !(req.read_veil_enabled && chat_surface_active);

    // Preflight & stage all slots into a temporary directory before mutating live `assets/` or `themes/`.
    let stage_dir = plugin_dir.join(format!(".stage-{}", crate::state::now_ms()));
    let stage_assets = stage_dir.join("assets");
    let stage_themes = stage_dir.join("themes");
    fs::create_dir_all(&stage_assets).map_err(|e| format!("无法创建暂存目录: {e}"))?;
    fs::create_dir_all(&stage_themes).map_err(|e| {
        let _ = fs::remove_dir_all(&stage_dir);
        format!("无法创建主题暂存目录: {e}")
    })?;

    let staged_result: Result<
        (
            Vec<(String, PathBuf)>,
            Vec<(String, PathBuf, Value)>,
            BTreeSet<String>,
        ),
        String,
    > = (|| {
        let mut staged_asset_files: Vec<(String, PathBuf)> = Vec::new();
        let mut all_asset_refs: BTreeSet<String> = BTreeSet::new();
        let mut base_wallpapers = Map::new();
        let mut slots: Vec<(&str, Option<&str>, Option<f64>)> = vec![
            ("home", req.home_wallpaper.as_deref(), home_op),
            ("chat", req.chat_wallpaper.as_deref(), chat_op),
        ];
        if use_legacy_chat_column {
            slots.push(("chatColumn", req.chat_column_wallpaper.as_deref(),
                copy.and_then(|c| c.column_opacity).or(chat_op)));
        }
        let asset_prefix = if use_mode_suffix && modes.len() == 1 {
            format!("{base_id}-{}", modes[0])
        } else {
            base_id.clone()
        };
        for (slot, opt_id, opt_opacity) in slots {
            let Some(opacity) = opt_opacity else {
                continue;
            };
            let Some(wid) = opt_id.map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            let rel_src = if let Some(source) = copy {
                let (mime, bytes) = raster_for_slot(&source.dir, &source.doc, slot)
                    .ok_or_else(|| format!("{slot} 壁纸无法安全读取，请设为 0% 或检查原插件"))?;
                let ext = match mime { "image/png"=>"png", "image/jpeg"=>"jpg", _=>"webp" };
                let filename = format!("{asset_prefix}-{slot}.{ext}");
                fs::write(stage_assets.join(&filename), bytes).map_err(|e| e.to_string())?;
                format!("assets/{filename}")
            } else {
                let wall = find_wallpaper(walls, wid).ok_or_else(|| format!("找不到选中的壁纸: {wid}"))?;
                prepare_wallpaper_asset(wall, &stage_assets, slot, &asset_prefix, req.prefer_animated_webp, &mut notes)?
            };
            let live_asset = plugin_dir.join(&rel_src);
            let rel_norm = normalize_asset_ref_key(&rel_src).unwrap_or_else(|| rel_src.to_ascii_lowercase());
            if fs::symlink_metadata(&live_asset).is_ok() && !owned_assets_ci.contains(&rel_norm) {
                return Err(format!(
                    "拒绝覆盖来源不明的既有资源 {rel_src}（不在 Catstella 受管清单中），请更换新的主题 ID 另存"
                ));
            }
            let fname = rel_src.strip_prefix("assets/").ok_or("暂存资源路径无效")?;
            staged_asset_files.push((rel_src.clone(), stage_assets.join(fname)));
            all_asset_refs.insert(rel_src.clone());
            base_wallpapers.insert(
                slot.to_string(),
                json!({
                    "src": rel_src,
                    "rendering": "auto",
                    "opacity": (opacity * 100.0).round() / 100.0
                }),
            );
        }

        let mut staged_theme_files: Vec<(String, PathBuf, Value)> = Vec::new();
        if let Some((ref old_mode, ref old_doc)) = migrated_sibling {
            let mut preserved = old_doc.clone();
            let preserved_id = format!("{base_id}-{old_mode}");
            if let Some(obj) = preserved.as_object_mut() {
                obj.insert("id".into(), json!(preserved_id));
            }
            let bytes = serde_json::to_vec_pretty(&preserved).map_err(|e| e.to_string())?;
            if bytes.len() <= MAX_THEME_JSON_BYTES {
                let file_name = format!("{preserved_id}.json");
                let staged_path = stage_themes.join(&file_name);
                fs::write(&staged_path, bytes).map_err(|e| format!("无法保留既有模式主题: {e}"))?;
                staged_theme_files.push((
                    file_name,
                    staged_path,
                    json!({
                        "id": preserved_id,
                        "label": preserved["label"].as_str().unwrap_or(&label),
                        "mode": old_mode,
                        "path": themes_dir.join(format!("{preserved_id}.json")).to_string_lossy()
                    }),
                ));
            }
        }
        for mode in &modes {
            let id = if use_mode_suffix {
                format!("{base_id}-{mode}")
            } else {
                base_id.clone()
            };
            let (mut seeds, mut syntax, contrast) = build_palette(&req.preset, mode, req.chat_tint.as_deref());
            if let Some(source) = copy { copy_palette(&source.doc, &mut seeds, &mut syntax); }
            let mut wallpapers_obj = base_wallpapers.clone();
            let read_veil_op = dark_light.map(|levels| levels[usize::from(*mode == "light")]).unwrap_or(read_veil_op);
            if req.read_veil_enabled && chat_surface_active && read_veil_op > 0.005 {
                let background = seeds
                    .get("background")
                    .and_then(Value::as_str)
                    .unwrap_or("#000000");
                let svg = build_read_veil_svg(background);
                validate_svg(&svg)?;
                let file_name = format!("{base_id}-read-veil-{mode}.svg");
                let rel_src = format!("assets/{file_name}");
                let live_asset = plugin_dir.join(&rel_src);
                let rel_norm = normalize_asset_ref_key(&rel_src)
                    .unwrap_or_else(|| rel_src.to_ascii_lowercase());
                if fs::symlink_metadata(&live_asset).is_ok() && !owned_assets_ci.contains(&rel_norm) {
                    return Err(format!(
                        "拒绝覆盖来源不明的既有资源 {rel_src}（不在 Catstella 受管清单中），请更换新的主题 ID 另存"
                    ));
                }
                let staged_path = stage_assets.join(&file_name);
                fs::write(&staged_path, &svg).map_err(|e| format!("无法暂存阅读底板: {e}"))?;
                staged_asset_files.push((rel_src.clone(), staged_path));
                all_asset_refs.insert(rel_src.clone());
                wallpapers_obj.insert(
                    "chatColumn".to_string(),
                    json!({
                        "src": rel_src,
                        "rendering": "auto",
                        "opacity": read_veil_op
                    }),
                );
            }
            let mut doc = Map::new();
            doc.insert("id".into(), json!(id));
            doc.insert("label".into(), json!(label));
            doc.insert("mode".into(), json!(mode));
            doc.insert("seeds".into(), seeds);
            doc.insert("syntax".into(), syntax);
            if !wallpapers_obj.is_empty() {
                doc.insert("wallpapers".into(), Value::Object(wallpapers_obj));
            }
            let bytes = serde_json::to_vec_pretty(&Value::Object(doc)).map_err(|e| e.to_string())?;
            if bytes.len() > MAX_THEME_JSON_BYTES {
                return Err("生成的主题 JSON 超过 64 KiB 限制".into());
            }
            let file_name = format!("{id}.json");
            let staged_path = stage_themes.join(&file_name);
            fs::write(&staged_path, bytes).map_err(|e| format!("无法暂存主题文件: {e}"))?;
            staged_theme_files.push((
                file_name,
                staged_path,
                json!({
                    "id": id,
                    "label": label,
                    "mode": mode,
                    "path": themes_dir.join(format!("{id}.json")).to_string_lossy(),
                    "contrast": contrast
                }),
            ));
        }
        Ok((staged_asset_files, staged_theme_files, all_asset_refs))
    })();

    let (staged_asset_files, staged_theme_files, all_asset_refs) = match staged_result {
        Ok(v) => v,
        Err(e) => {
            let _ = fs::remove_dir_all(&stage_dir);
            return Err(e);
        }
    };

    // Commit staged assets, themes AND ownership ledger BEFORE clearing backups.
    // Any restore failure preserves recovery materials in `stage_dir` and surfaces its exact path.
    let mut backups: Vec<(PathBuf, Option<PathBuf>)> = Vec::new();
    let mut next_owned_themes = owned_themes.clone();
    let mut next_owned_assets = owned_assets;
    for (file_name, _, _) in &staged_theme_files {
        next_owned_themes.insert(file_name.clone());
    }
    // Only retire the legacy single-mode file (`foo.json`) once paired `-dark.json` / `-light.json`
    // files are in use; never delete the opposite mode's theme file during a single-mode sync.
    let stale_siblings: Vec<String> = if use_mode_suffix {
        vec![format!("{base_id}.json")]
    } else {
        Vec::new()
    }
    .into_iter()
    .filter(|f| copy.is_none() && owned_themes.contains(f) && !staged_theme_files.iter().any(|(nf, _, _)| nf == f))
    .collect();
    for stale in &stale_siblings {
        next_owned_themes.remove(stale);
    }
    for src in &all_asset_refs {
        if is_allowed_relative_asset(src) {
            next_owned_assets.insert(src.clone());
        }
    }

    let commit_res: Result<(), String> = (|| {
        check_revision()?;
        let other_refs = if copy.is_some() {
            collect_theme_refs_except(&themes_dir, Some(&format!("{base_id}.json"))).ok()
        } else { None };
        for (rel, staged_path) in &staged_asset_files {
            let live_path = plugin_dir.join(rel);
            if copy.is_some() && fs::symlink_metadata(&live_path).is_ok() {
                let old = read_plain(&live_path, MAX_RASTER_BYTES).ok_or("拒绝写入异常的受管资源")?;
                if read_plain(staged_path, MAX_RASTER_BYTES).as_ref() == Some(&old) { continue; }
                if !owned_assets_ci.contains(&rel.to_ascii_lowercase()) ||
                    !other_refs.as_ref().is_some_and(|refs| !refs.contains(&rel.to_ascii_lowercase())) {
                    return Err("有其他主题共用该资源或无法确认归属，暂停更新".into());
                }
            }
            let backup = if live_path.is_file() {
                let bak = stage_dir.join(format!("bak-{}", backups.len()));
                fs::copy(&live_path, &bak).map_err(|e| format!("备份旧资源失败: {e}"))?;
                Some(bak)
            } else {
                None
            };
            backups.push((live_path.clone(), backup));
            file_copier(staged_path, &live_path).map_err(|e| format!("提交壁纸资源失败: {e}"))?;
        }
        for (file_name, staged_path, _) in &staged_theme_files {
            let live_path = themes_dir.join(file_name);
            let backup = if live_path.is_file() {
                let bak = stage_dir.join(format!("bak-{}", backups.len()));
                fs::copy(&live_path, &bak).map_err(|e| format!("备份旧主题失败: {e}"))?;
                Some(bak)
            } else {
                None
            };
            backups.push((live_path.clone(), backup));
            file_copier(staged_path, &live_path).map_err(|e| format!("提交主题文件失败: {e}"))?;
        }
        for stale in &stale_siblings {
            let live_path = themes_dir.join(stale);
            if let Ok(meta) = fs::symlink_metadata(&live_path) {
                if meta.is_file() && !is_redirected(&meta) {
                    let bak = stage_dir.join(format!("bak-{}", backups.len()));
                    fs::copy(&live_path, &bak).map_err(|e| format!("备份旧模式主题失败: {e}"))?;
                    backups.push((live_path.clone(), Some(bak)));
                    fs::remove_file(&live_path).map_err(|e| format!("清理旧模式主题失败: {e}"))?;
                }
            }
        }
        let ledger_path = plugin_dir.join(MANAGED_LEDGER_FILE);
        let ledger_backup = if ledger_path.is_file() {
            let bak = stage_dir.join(format!("bak-{}", backups.len()));
            fs::copy(&ledger_path, &bak).map_err(|e| format!("备份受管清单失败: {e}"))?;
            Some(bak)
        } else {
            None
        };
        backups.push((ledger_path, ledger_backup));
        ledger_writer(&plugin_dir, &next_owned_themes, &next_owned_assets)?;
        Ok(())
    })();

    if let Err(err) = commit_res {
        let mut restore_errors: Vec<String> = Vec::new();
        for (live_path, backup) in backups.into_iter().rev() {
            let res = if let Some(bak) = backup {
                file_copier(&bak, &live_path)
            } else if fs::symlink_metadata(&live_path).is_ok() {
                fs::remove_file(&live_path).map_err(|e| e.to_string())
            } else {
                Ok(())
            };
            if let Err(re) = res {
                restore_errors.push(format!("{}: {re}", live_path.display()));
            }
        }
        if restore_errors.is_empty() {
            let _ = fs::remove_dir_all(&stage_dir);
            return Err(err);
        }
        return Err(format!(
            "{err}；自动恢复失败（{}），已保留恢复备份目录: {}",
            restore_errors.join("; "),
            stage_dir.display()
        ));
    }

    // Ledger persisted cleanly; only now is it safe to remove backups/staging.
    let _ = fs::remove_dir_all(&stage_dir);
    let written: Vec<Value> = staged_theme_files.into_iter().map(|(_, _, meta)| meta).collect();

    Ok(json!({
        "ok": true,
        "written": written,
        "notes": notes,
        "status": scan_status(plugins_root)
    }))
}

enum LedgerLoad {
    Ok {
        themes: BTreeSet<String>,
        assets: BTreeSet<String>,
    },
    Missing,
    Corrupt(String),
}

fn load_managed_ledger_strict(plugin_dir: &Path) -> LedgerLoad {
    let path = plugin_dir.join(MANAGED_LEDGER_FILE);
    let meta = match fs::symlink_metadata(&path) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return LedgerLoad::Missing,
        Err(e) => return LedgerLoad::Corrupt(format!("无法读取受管清单元数据: {e}")),
    };
    if !meta.is_file() || is_redirected(&meta) {
        return LedgerLoad::Corrupt("受管清单不是普通文件".into());
    }
    let raw = match fs::read(&path) {
        Ok(b) => b,
        Err(e) => return LedgerLoad::Corrupt(format!("读取受管清单失败: {e}")),
    };
    let val: Value = match serde_json::from_slice(&raw) {
        Ok(v) => v,
        Err(e) => return LedgerLoad::Corrupt(format!("解析受管清单失败: {e}")),
    };
    let Some(themes_arr) = val.get("themes").and_then(Value::as_array) else {
        return LedgerLoad::Corrupt("受管清单缺少 themes 字段".into());
    };
    let Some(assets_arr) = val.get("assets").and_then(Value::as_array) else {
        return LedgerLoad::Corrupt("受管清单缺少 assets 字段".into());
    };
    let mut themes = BTreeSet::new();
    for v in themes_arr.iter().filter_map(Value::as_str) {
        themes.insert(v.to_string());
    }
    let mut assets = BTreeSet::new();
    for v in assets_arr.iter().filter_map(Value::as_str) {
        assets.insert(v.to_string());
    }
    LedgerLoad::Ok { themes, assets }
}

fn save_managed_ledger(
    plugin_dir: &Path,
    themes: &BTreeSet<String>,
    assets: &BTreeSet<String>,
) -> Result<(), String> {
    write_ledger(plugin_dir, themes, assets, theme_follow::records(plugin_dir)?)
}

fn write_ledger(plugin_dir: &Path, themes: &BTreeSet<String>, assets: &BTreeSet<String>,
                mut overrides: Map<String,Value>) -> Result<(),String> {
    overrides.retain(|id,_| themes.contains(&format!("{id}.json")));
    let payload = json!({
        "overrides": overrides,
        "schemaVersion": 1,
        "themes": themes.iter().collect::<Vec<_>>(),
        "assets": assets.iter().collect::<Vec<_>>()
    });
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?;
    let path = plugin_dir.join(MANAGED_LEDGER_FILE);
    let tmp = plugin_dir.join(format!(".managed-tmp-{}", uuid::Uuid::new_v4()));
    fs::write(&tmp, bytes).map_err(|e| format!("无法写入受管清单: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("无法保存受管清单: {e}")
    })?;
    Ok(())
}

fn is_allowed_relative_asset(rel: &str) -> bool {
    let Some(name) = rel.strip_prefix("assets/") else {
        return false;
    };
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || name.starts_with('.')
    {
        return false;
    }
    let low = name.to_ascii_lowercase();
    low.ends_with(".png")
        || low.ends_with(".jpg")
        || low.ends_with(".jpeg")
        || low.ends_with(".webp")
        || low.ends_with(".svg")
}

/// Normalize a relative asset reference into a canonical case-folded key (`assets/<lower_name>`)
/// so Windows case-insensitive filesystem aliases (`assets/ALPHA-home.png`, `assets\alpha-home.png`,
/// `./assets/alpha-home.png`) always match reliably. Returns `None` for any ambiguous/unsafe path.
fn normalize_asset_ref_key(raw: &str) -> Option<String> {
    let mut s = raw.trim().replace('\\', "/");
    while let Some(rest) = s.strip_prefix("./") {
        s = rest.to_string();
    }
    while s.contains("//") {
        s = s.replace("//", "/");
    }
    let low = s.to_ascii_lowercase();
    if is_allowed_relative_asset(&low) {
        Some(low)
    } else {
        None
    }
}

/// Collect canonical case-folded `assets/*` paths across ALL `.json` files in `themes/` using JSONC.
/// Returns `Err(())` if ANY theme file cannot be reliably parsed OR contains an ambiguous/unrecognized
/// wallpaper path (uncertain references -> preserve all assets!).
fn collect_all_theme_asset_refs(themes_dir: &Path) -> Result<BTreeSet<String>, ()> {
    collect_theme_refs_except(themes_dir, None)
}

fn collect_theme_refs_except(themes_dir: &Path, except: Option<&str>) -> Result<BTreeSet<String>, ()> {
    let mut referenced = BTreeSet::new();
    let entries = fs::read_dir(themes_dir).map_err(|_| ())?;
    for entry in entries {
        let entry = entry.map_err(|_| ())?;
        let p = entry.path();
        if except.is_some() && p.file_name().and_then(|n| n.to_str()) == except { continue; }
        if !p
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        {
            continue;
        }
        let meta = fs::symlink_metadata(&p).map_err(|_| ())?;
        if !meta.is_file() || is_redirected(&meta) || meta.len() > MAX_THEME_JSON_BYTES as u64 {
            return Err(());
        }
        let bytes = fs::read(&p).map_err(|_| ())?;
        let val = parse_theme_json(bytes).map_err(|_| ())?;
        if !val.is_object() {
            return Err(());
        }
        if let Some(ws) = val.get("wallpapers") {
            let Some(obj) = ws.as_object() else {
                return Err(());
            };
            for surface in obj.values() {
                let raw_ref = if let Some(s) = surface.as_str() {
                    Some(s)
                } else if let Some(s) = surface.get("src").and_then(Value::as_str) {
                    Some(s)
                } else if surface.is_null() {
                    None
                } else {
                    return Err(());
                };
                if let Some(raw) = raw_ref {
                    let trimmed = raw.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    // If a theme references an ambiguous/non-canonical path (e.g. `../`, subdir, URL),
                    // we cannot prove it does not alias a local asset -> fail safe and preserve all assets.
                    let norm = normalize_asset_ref_key(trimmed).ok_or(())?;
                    referenced.insert(norm);
                }
            }
        }
    }
    Ok(referenced)
}

// Recheck parent directories at the operation boundary. A ledger does not
// authorize files reached through a replaced themes or assets directory.
fn check_managed_tree(root: &Path, plugin: &Path) -> Result<(), String> {
    use crate::third_party::plain_dir;
    if !plain_dir(root) || !plain_dir(plugin) || !plain_dir(&plugin.join("themes"))
        || !plain_dir(&plugin.join("assets")) {
        return Err("受管主题目录缺失或指向链接，请先核对目录".into());
    }
    Ok(())
}

pub fn delete_managed_theme(plugins_root: &Path, id: &str) -> Result<Value, String> {
    if !is_valid_slug(id) {
        return Err("主题 ID 格式不合法".into());
    }
    let plugin_dir = plugins_root.join(MANAGED_PLUGIN_DIR);
    check_managed_tree(plugins_root, &plugin_dir)?;
    let file_name = format!("{id}.json");

    // Verify explicit Catstella theme ownership BEFORE touching disk.
    let (mut owned_themes, mut owned_assets) = match load_managed_ledger_strict(&plugin_dir) {
        LedgerLoad::Ok { themes, assets } => (themes, assets),
        LedgerLoad::Missing => {
            return Err("受管主题清单不存在，已拒绝删除来源不明主题".into());
        }
        LedgerLoad::Corrupt(e) => {
            return Err(format!("受管主题清单损坏，已拒绝删除主题: {e}"));
        }
    };
    if !owned_themes.contains(&file_name) {
        return Err(format!("拒绝删除未登记的来源不明主题: {file_name}"));
    }

    let target = plugin_dir.join("themes").join(&file_name);
    let mut backup_path: Option<PathBuf> = None;
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if is_redirected(&meta) {
            return Err("拒绝删除链接文件".into());
        }
        let bak = plugin_dir.join(format!(".del-bak-{}-{file_name}", crate::state::now_ms()));
        fs::copy(&target, &bak).map_err(|e| format!("备份待删主题失败: {e}"))?;
        backup_path = Some(bak);
        if let Err(e) = fs::remove_file(&target) {
            if let Some(bak) = backup_path.take() {
                let _ = fs::remove_file(&bak);
            }
            return Err(format!("删除主题失败: {e}"));
        }
    }

    owned_themes.remove(&file_name);
    if let Err(err) = save_managed_ledger(&plugin_dir, &owned_themes, &owned_assets) {
        if let Some(bak) = backup_path {
            if let Err(re) = fs::copy(&bak, &target) {
                return Err(format!(
                    "{err}；恢复已删主题失败（{re}），已保留恢复备份文件: {}",
                    bak.display()
                ));
            }
            let _ = fs::remove_file(&bak);
        }
        return Err(err);
    }
    if let Some(bak) = backup_path {
        let _ = fs::remove_file(&bak);
    }

    // Only prune assets explicitly owned by Catstella AND only when ALL remaining theme files parse cleanly.
    if let Ok(referenced) = collect_all_theme_asset_refs(&plugin_dir.join("themes")) {
        let mut kept_assets = BTreeSet::new();
        for rel in &owned_assets {
            let Some(norm_rel) = normalize_asset_ref_key(rel) else {
                kept_assets.insert(rel.clone());
                continue;
            };
            if referenced.contains(&norm_rel) {
                kept_assets.insert(rel.clone());
                continue;
            }
            let asset_path = plugin_dir.join(rel);
            if let Ok(meta) = fs::symlink_metadata(&asset_path) {
                if meta.is_file() && !is_redirected(&meta) {
                    if fs::remove_file(&asset_path).is_err() {
                        kept_assets.insert(rel.clone());
                    }
                }
            }
        }
        owned_assets = kept_assets;
        let _ = save_managed_ledger(&plugin_dir, &owned_themes, &owned_assets);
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
    check_managed_tree(plugins_root, &plugin_dir)?;
    fs::create_dir_all(out_dir).map_err(|e| format!("无法创建导出目录: {e}"))?;

    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    let manifest = plugin_dir.join("plugin.json");
    if let Ok(meta) = fs::symlink_metadata(&manifest) {
        if meta.is_file() && !is_redirected(&meta) {
            entries.push((
                format!("{MANAGED_PLUGIN_DIR}/plugin.json"),
                fs::read(&manifest).map_err(|e| e.to_string())?,
            ));
        }
    }

    let (owned_themes, owned_assets) = match load_managed_ledger_strict(&plugin_dir) {
        LedgerLoad::Ok { themes, assets } if !themes.is_empty() => (themes, assets),
        LedgerLoad::Ok { .. } | LedgerLoad::Missing => {
            return Err("受管主题清单为空或不存在，已拒绝批量导出未登记主题（请先同步）".into());
        }
        LedgerLoad::Corrupt(e) => {
            return Err(format!("受管主题清单损坏，已拒绝导出: {e}"));
        }
    };
    let mut allowed_assets = BTreeSet::new();
    let themes_dir = plugin_dir.join("themes");
    if let Ok(list) = fs::read_dir(&themes_dir) {
        let mut files: Vec<PathBuf> = list.flatten().map(|e| e.path()).collect();
        files.sort();
        for f in files {
            let Ok(meta) = fs::symlink_metadata(&f) else {
                continue;
            };
            if !meta.is_file() || is_redirected(&meta) || meta.len() > MAX_THEME_JSON_BYTES as u64 {
                continue;
            }
            let Some(name) = f.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !name.ends_with(".json") || !owned_themes.contains(name) {
                continue;
            }
            let Ok(bytes) = fs::read(&f) else {
                continue;
            };
            let Ok(val) = parse_theme_json(bytes.clone()) else {
                continue;
            };
            if !val.is_object() {
                continue;
            }
            if let Some(ws) = val.get("wallpapers").and_then(Value::as_object) {
                for surface in ws.values() {
                    if let Some(src) = surface.get("src").and_then(Value::as_str) {
                        if !is_allowed_relative_asset(src) || !owned_assets.contains(src) {
                            return Err(format!("{name} 引用了未登记的资源，已停止导出"));
                        }
                        allowed_assets.insert(src.to_string());
                    }
                }
            }
            entries.push((format!("{MANAGED_PLUGIN_DIR}/themes/{name}"), bytes));
        }
    }

    for rel in allowed_assets {
        let f = plugin_dir.join(&rel);
        let Ok(meta) = fs::symlink_metadata(&f) else {
            continue;
        };
        if !meta.is_file() || is_redirected(&meta) {
            continue;
        }
        let limit = if rel.to_ascii_lowercase().ends_with(".svg") {
            MAX_SVG_BYTES as u64
        } else {
            MAX_RASTER_BYTES as u64
        };
        if meta.len() > limit {
            continue;
        }
        if let Ok(bytes) = fs::read(&f) {
            entries.push((format!("{MANAGED_PLUGIN_DIR}/{rel}"), bytes));
        }
    }
    if entries.len() < 2 {
        return Err("受管插件内没有可导出的主题文件".into());
    }

    let zip_path = out_dir.join("catstella-antigravity-themes.zip");
    write_store_zip(&zip_path, &entries).map_err(|e| format!("打包 ZIP 失败: {e}"))?;
    Ok(zip_path)
}

pub fn native_choice(root: &Path, p: &Value) -> Result<Value, String> {
    let keep_mode = p["keepMode"] == true;
    let desired_theme_mode = match p["desiredThemeMode"].as_str() {
        Some("system") => Some("system"),
        Some("light") => Some("light"),
        Some("dark") => Some("dark"),
        _ => None,
    };
    let attach_mode_opts = |out: &mut Value| {
        if keep_mode {
            out["keepMode"] = json!(true);
        }
        if let Some(dm) = desired_theme_mode {
            out["desiredThemeMode"] = json!(dm);
        }
    };
    if let Some(target) = p["target"].as_str() {
        if target == "mode" {
            let mode = match p["mode"].as_str() {
                Some("dark") => "dark",
                Some("light") => "light",
                Some("system") => "system",
                _ => return Err("深浅模式参数无效".into()),
            };
            return Ok(json!({"modeOnly": true, "mode": mode, "explicitMode": true}));
        }
        if target == "default" {
            let mode = match p["mode"].as_str() {
                Some("dark") => "dark",
                Some("light") => "light",
                _ => "current",
            };
            let mut out = json!({"builtin": true, "mode": mode, "label": "Default"});
            attach_mode_opts(&mut out);
            return Ok(out);
        }
        if target == "managed" {
            let status = scan_status(root);
            let managed = status["managedThemes"].as_array().ok_or("尚未同步猫星原生主题，请先点击同步")?;
            if managed.is_empty() {
                return Err("尚未同步猫星原生主题，请先点击同步".into());
            }
            let want_id = p["id"].as_str().unwrap_or("").trim();
            let want_label = p["label"].as_str().unwrap_or("").trim();
            let want_mode = p["mode"].as_str().unwrap_or("").trim().to_ascii_lowercase();
            let explicit_mode = p["explicitMode"] == true;
            let candidates: Vec<&Value> = managed.iter().filter(|t| {
                let id_ok = !want_id.is_empty() && t["id"].as_str().is_some_and(|s| s.eq_ignore_ascii_case(want_id));
                let label_ok = !want_label.is_empty() && t["label"].as_str().is_some_and(|s| s.trim().eq_ignore_ascii_case(want_label));
            if want_id.is_empty() && want_label.is_empty() { true }
            else { (want_id.is_empty() || id_ok) && (want_label.is_empty() || label_ok) }
        }).collect();
        if candidates.is_empty() {
            return Err("找不到指定受管预设，请重新扫描或先同步".into());
        }
        let pool = candidates;
            let preferred = if matches!(want_mode.as_str(), "dark" | "light") {
                pool.iter().copied().find(|t| t["mode"].as_str() == Some(want_mode.as_str())).or_else(|| pool.first().copied())
            } else {
                pool.first().copied()
            }.ok_or("未找到可用的猫星受管预设")?;
            let chosen_label = preferred["label"].as_str().or_else(|| preferred["id"].as_str()).unwrap_or("").trim();
            if chosen_label.is_empty() {
                return Err("受管预设名称无效".into());
            }
        let same_name = |t: &Value| t["label"].as_str().is_some_and(|s| s.trim().eq_ignore_ascii_case(chosen_label));
        let conflict = status["otherThemePlugins"].as_array().into_iter().flatten()
            .flat_map(|item| item["themes"].as_array().into_iter().flatten())
            .chain(status["unmanagedThemes"].as_array().into_iter().flatten())
            .any(same_name);
        if conflict || ["dark", "light"].iter().any(|m|
            managed.iter().filter(|t| same_name(t) && t["mode"] == *m).count() > 1) {
            return Err("受管预设与其他主题重名，请在反重力中手动选择".into());
        }
            let has_dark = pool.iter().any(|t| t["label"].as_str().is_some_and(|l| l.trim().eq_ignore_ascii_case(chosen_label)) && t["mode"] == "dark");
            let has_light = pool.iter().any(|t| t["label"].as_str().is_some_and(|l| l.trim().eq_ignore_ascii_case(chosen_label)) && t["mode"] == "light");
            let chosen_mode = if (explicit_mode || keep_mode) && matches!(want_mode.as_str(), "dark" | "light")
                && ((want_mode == "dark" && has_dark) || (want_mode == "light" && has_light)) {
                want_mode.as_str()
            } else if has_dark && has_light {
                "current"
            } else {
                preferred["mode"].as_str().unwrap_or("dark")
            };
            let mut out = json!({"builtin": false, "mode": chosen_mode, "label": chosen_label});
            if explicit_mode { out["explicitMode"] = json!(true); }
            attach_mode_opts(&mut out);
            return Ok(out);
        }
        return Err("未知原生预设目标".into());
    }
    let plugin = p["plugin"].as_str().ok_or("缺少插件名")?;
    let file = p["file"].as_str().ok_or("缺少预设文件")?;
    let doc = external_doc(root, plugin, file).ok_or("无法读取原主题，请重新扫描")?;
    if p["revision"] != revision(&doc) {
        return Err("原主题已变化，请重新扫描".into());
    }
    let mode = doc["mode"].as_str().unwrap_or("dark").to_ascii_lowercase();
    let label = doc["label"].as_str().or_else(|| doc["id"].as_str())
        .unwrap_or_else(|| file.rsplit_once('.').map_or(file, |(stem, _)| stem)).trim();
    if !matches!(mode.as_str(), "light" | "dark") || label.is_empty()
        || label.chars().count() > 100 || label.chars().any(char::is_control)
        || RESERVED_LABELS.contains(&label.to_ascii_lowercase().as_str()) {
        return Err("预设名称或模式不可用，请在反重力中手动选择".into());
    }
    let status = scan_status(root);
    let matches = |t: &&Value| t["mode"] == mode && t["label"].as_str()
        .is_some_and(|s| s.trim().eq_ignore_ascii_case(label));
    let external = status["otherThemePlugins"].as_array().into_iter().flatten()
        .flat_map(|item| item["themes"].as_array().into_iter().flatten());
    let mut candidates = external.filter(matches);
    let local_conflict = ["managedThemes", "unmanagedThemes"].iter()
        .flat_map(|key| status[*key].as_array().into_iter().flatten()).filter(matches).next().is_some();
    if local_conflict || candidates.next().is_none_or(|t| t["revision"] != p["revision"])
        || candidates.next().is_some() {
        return Err("预设重名或已变更，请重新扫描或在反重力中手动选择".into());
    }
    let mut out = json!({"mode":mode, "label":label});
    attach_mode_opts(&mut out);
    Ok(out)
}

pub fn handle_action(state: &SharedApp, action: &str, payload: Option<Value>) -> Result<Value, String> {
    let plugins_root = default_plugins_root().ok_or_else(|| "无法定位用户目录".to_string())?;
    static WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _write = if matches!(action, "agy-theme-sync" | "agy-theme-delete" | "agy-theme-export-zip" | "agy-theme-open-dir") {
        Some(WRITES.lock().map_err(|_| "主题写入被中断，请重启后再试")?)
    } else { None };
    match action {
        "agy-theme-status" => Ok(scan_status(&plugins_root)),
        "agy-theme-preview" => {
            let p = payload.unwrap_or(Value::Null);
            let preview = plugin_preview(&plugins_root, p["plugin"].as_str().unwrap_or_default(),
                p["file"].as_str().unwrap_or_default(), p["slot"].as_str());
            Ok(json!({"preview": preview}))
        }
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
                chat_opacity: p.get("chatOpacity").and_then(|v| v.as_f64()).unwrap_or(0.72),
                read_veil_enabled: p
                    .get("readVeilEnabled")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true),
                read_veil_opacity: p
                    .get("readVeilOpacity")
                    .and_then(|v| v.as_f64())
                    .filter(|v| v.is_finite())
                    .unwrap_or(0.0)
                    .clamp(0.0, 1.0),
                prefer_animated_webp: p
                    .get("preferAnimatedWebp")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true),
            };
            let levels = p["darkVeil"].as_f64().zip(p["lightVeil"].as_f64())
                .map(|(d,l)| [d.clamp(0.0,1.0),l.clamp(0.0,1.0)]);
            let res = if levels.is_some() {
                sync_variant(&plugins_root, &walls, &req, None, levels, save_managed_ledger,
                    |a,b| fs::copy(a,b).map(|_| ()).map_err(|e| e.to_string()))?
            } else { sync_theme_to_dir(&plugins_root, &walls, &req)? };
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
    fn override_inherits_updates_rejects_conflicts_and_forgets_deleted_presets() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let src = root.join("aurora");
        fs::create_dir_all(src.join("themes")).unwrap();
        fs::create_dir_all(src.join("assets")).unwrap();
        let wall = src.join("assets/wall.png");
        fs::write(&wall, tiny_png()).unwrap();
        let file = src.join("themes/sky.json");
        let mut doc = json!({"id":"sky","label":"Sky","mode":"dark",
            "seeds":{"background":"#222222","primary":"#eeeeee"},
            "wallpapers":{"chat":{"src":"assets/wall.png","opacity":0.6}}});
        fs::write(&file,doc.to_string()).unwrap();
        let id=copy_id("aurora","sky.json");
        let managed=root.join(MANAGED_PLUGIN_DIR);
        let dest=managed.join(format!("themes/{id}.json"));
        let read=|| parse_theme_summary(&dest).unwrap();
        let check=|| theme_follow::refresh(&root,&Value::Null).unwrap();
        let mut p=json!({"plugin":"aurora","file":"sky.json","revision":revision(&doc),
            "label":"My Sky","background":"#222222","primary":"#af65dc","chat":47,"home":0,"column":0,
            "pins":["primary","chat"]});
        customize(&root,&p).unwrap();
        assert_eq!(check()["updated"],0);
        doc["seeds"]["background"]=json!("#2a2c30");
        doc["seeds"]["primary"]=json!("#ffaa33");
        doc["wallpapers"]["home"]=json!({"src":"assets/wall.png","opacity":0.9});
        fs::write(&file,doc.to_string()).unwrap();
        assert_eq!(check()["updated"],1);
        assert_eq!(read()["background"],"#2a2c30");
        assert_eq!(read()["primary"],"#af65dc");
        assert_eq!(read()["home"],90);
        assert_eq!(read()["chat"],47);
        assert_eq!(check()["updated"],0);
        let old=fs::read(&dest).unwrap();
        fs::write(&wall,b"broken").unwrap();
        assert!(!check()["issues"].as_array().unwrap().is_empty());
        assert_eq!(fs::read(&dest).unwrap(),old);
        let mut changed=tiny_png();
        changed.push(0);
        fs::write(&wall,&changed).unwrap();
        let shared=managed.join("themes/foreign.json");
        fs::write(&shared,json!({"wallpapers":{"home":format!("assets/{id}-chat.png")}}).to_string()).unwrap();
        let tick=||theme_follow::refresh(&root,&json!({"passive":true})).unwrap();
        assert!(!tick()["issues"].as_array().unwrap().is_empty());
        assert_eq!(fs::read(managed.join(format!("assets/{id}-chat.png"))).unwrap(),tiny_png());
        fs::remove_file(shared).unwrap();
        assert_eq!(tick()["updated"],1);
        assert_eq!(tick()["updated"],0);
        assert_eq!(fs::read(managed.join(format!("assets/{id}-chat.png"))).unwrap(),changed);
        p["pins"]=json!([]);
        p["expected"]=read()["revision"].clone();
        p["revision"]=json!(revision(&doc));
        p["primary"]=doc["seeds"]["primary"].clone();
        p["background"]=doc["seeds"]["background"].clone();
        p["home"]=json!(90);
        p["chat"]=json!(60);
        p["smart"]=json!(true);
        customize(&root,&p).unwrap();
        doc["wallpapers"]["chat"]["opacity"]=json!(0.32);
        fs::write(&file,doc.to_string()).unwrap();
        let job=check()["pending"].clone();
        assert_eq!(job["chat"],32);
        assert_eq!(theme_follow::refresh(&root,&json!({"token":job["token"],"column":58})).unwrap()["updated"],1);
        assert_eq!(read()["column"],58);
        assert_eq!(read()["primary"],"#ffaa33");
        let mut modified=fs::read(&dest).unwrap();
        modified.push(b' ');
        fs::write(&dest,&modified).unwrap();
        fs::write(&wall,tiny_png()).unwrap();
        assert!(!check()["issues"].as_array().unwrap().is_empty());
        assert_eq!(fs::read(&dest).unwrap(),modified);
        delete_managed_theme(&root,&id).unwrap();
        assert!(theme_follow::records(&managed).unwrap().is_empty());
        assert_eq!(check()["updated"],0);
        assert!(!dest.exists());
        assert_eq!(fs::read_to_string(&file).unwrap(),doc.to_string());
        let _=fs::remove_dir_all(root);
    }

    #[test]
    fn native_choice_revalidates_identity_without_creating_a_copy() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let themes = root.join("aurora/themes");
        fs::create_dir_all(&themes).unwrap();
        let raw = json!({"label":"Aurora","mode":"light"});
        fs::write(themes.join("dawn.json"), raw.to_string()).unwrap();
        let p = json!({"plugin":"aurora","file":"dawn.json","revision":revision(&raw),"label":"fake"});
        assert_eq!(native_choice(&root,&p).unwrap(),raw);
        assert_eq!(
            native_choice(&root, &json!({"target":"default"})).unwrap(),
            json!({"builtin":true,"mode":"current","label":"Default"})
        );
        assert!(native_choice(&root, &json!({"target":"managed"})).is_err());
        fs::write(themes.join("duplicate.json"),raw.to_string()).unwrap();
        assert!(native_choice(&root,&p).is_err());
        fs::write(themes.join("dawn.json"),"{}").unwrap();
        assert!(native_choice(&root,&p).is_err());
        assert!(!root.join(MANAGED_PLUGIN_DIR).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn editable_copy_preserves_original_and_checks_stale_writes() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dir = root.join("aurora");
        fs::create_dir_all(dir.join("themes")).unwrap();
        fs::create_dir_all(dir.join("assets/sky")).unwrap();
        fs::write(dir.join("assets/sky/star.png"), tiny_png()).unwrap();
        let raw = json!({
            "label":"Aurora", "mode":"light", "script":"never",
            "seeds":{"background":"#fff","card":"#abc","link":"url(https://example.org/)"},
            "syntax":{"keyword":"#12abcd"},
            "wallpapers":{"chat":{"src":"assets/sky/star.png","opacity":0.63},
                "home":{"src":"assets/../star.png"}}
        });
        let file = dir.join("themes/dawn.json");
        fs::write(&file,raw.to_string()).unwrap();
        let summary = parse_theme_summary(&file).unwrap();
        assert_eq!(summary["chat"],63);
        assert!(plugin_preview(&root,"aurora","dawn.json",Some("chat")).is_some());
        assert!(plugin_preview(&root,"aurora","dawn.json",Some("home")).is_none());
        let mut payload = json!({"plugin":"aurora","file":"dawn.json","revision":summary["revision"],
            "label":"我的极光","background":"#e3eafe","primary":"#4726b0","home":12,"chat":36,"column":57});
        assert!(customize(&root,&payload).is_err());
        payload["home"]=json!(0);
        let res=customize(&root,&payload).unwrap();
        let saved=&res["status"]["managedThemes"][0];
        assert_eq!(saved["background"],"#e3eafe");
        assert_eq!(saved["chat"],36);
        assert_eq!(saved["column"],57);
        let dest=root.join(MANAGED_PLUGIN_DIR).join("themes").join(saved["file"].as_str().unwrap());
        let doc:Value=serde_json::from_slice(&fs::read(&dest).unwrap()).unwrap();
        assert_eq!(doc["syntax"]["keyword"],"#12abcd");
        assert_eq!(doc["seeds"]["card"],"#aabbcc");
        assert!(!doc.to_string().contains("https:") && doc["script"].is_null());
        assert!(customize(&root,&payload).is_err());
        payload["expected"]=saved["revision"].clone();
        payload["chat"]=json!(1);
        assert_eq!(customize(&root,&payload).unwrap()["status"]["managedThemes"][0]["chat"],1);
        assert!(customize(&root,&payload).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(),raw.to_string());
        assert_eq!(fs::read(dir.join("assets/sky/star.png")).unwrap(),tiny_png());
        let _=fs::remove_dir_all(root);
    }

    #[test]
    fn preview_uses_declared_bounded_raster_only() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dir = root.join("demo");
        fs::create_dir_all(dir.join("themes")).unwrap();
        fs::create_dir_all(dir.join("assets")).unwrap();
        fs::write(dir.join("assets/cover.png"), tiny_png()).unwrap();
        let theme = dir.join("themes/night.JSON");
        let set = |src: &str| fs::write(&theme, json!({
            "seeds":{"primary":"#cdef12","background":"#a猫bb"},
            "wallpapers":{"chat":{"src":src}}
        }).to_string()).unwrap();
        set("assets/cover.png");
        let summary = &scan_status(&root)["otherThemePlugins"][0]["themes"][0];
        assert_eq!(summary["primary"], "#cdef12");
        assert!(summary["background"].is_null());
        assert!(plugin_preview(&root, "demo", "night.JSON", None).unwrap().starts_with("data:image/png;"));
        assert!(plugin_preview(&root, "../demo", "night.JSON", None).is_none());
        assert!(plugin_preview(&root, "demo", "../night.JSON", None).is_none());
        for src in ["assets/../assets/cover.png", "https://example.org/x.png", "assets/test.svg"] {
            set(src);
            assert!(plugin_preview(&root, "demo", "night.JSON", None).is_none());
        }
        set("assets/cover.png");
        fs::write(dir.join("assets/cover.png"), b"invalid").unwrap();
        assert!(plugin_preview(&root, "demo", "night.JSON", None).is_none());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn jsonc_scan_preserves_urls_and_reports_invalid_files() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dir = root.join("demo/themes");
        fs::create_dir_all(&dir).unwrap();
        let src = r#"{// note
            "label":"https://demo/\"/*keep*/", "wallpapers":{"home":"x",/*ok*/},
            "colors":[1,2,],}"#;
        fs::write(dir.join("good.json"), src).unwrap();
        fs::write(dir.join("bad.json"), "{/*").unwrap();
        fs::write(dir.join("unsupported.json"), "[]").unwrap();
        let status = scan_status(&root);
        let good = &status["otherThemePlugins"][0]["themes"][0];
        assert_eq!(good["label"], "https://demo/\"/*keep*/");
        assert_eq!(good["surfaces"], json!(["home"]));
        assert_eq!(status["scanIssues"].as_array().unwrap().len(), 2);
        assert_eq!(fs::read_to_string(dir.join("good.json")).unwrap(), src);
        for invalid in ["[,]", "[1,,]", "{,}", "[1/*comment*/2]"] {
            assert!(parse_theme_json(invalid.as_bytes().to_vec()).is_err());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn palettes_meet_wcag_aa_and_guard_reserved_labels() {
        let mut dark_primaries = BTreeSet::new();
        for preset in ["violet", "pink", "ocean", "onyx", "nord", "gruvbox", "tokyo", "forest"] {
            for mode in ["dark", "light"] {
                let (seeds, syntax, metrics) = build_palette(preset, mode, None);
                let bg = seeds["background"].as_str().unwrap();
                let fg = seeds["foreground"].as_str().unwrap();
                let card = seeds["card"].as_str().unwrap();
                let primary = seeds["primary"].as_str().unwrap();
                let pri_fg = seeds["primaryForeground"].as_str().unwrap();
                let code_fg = seeds["codeForeground"].as_str().unwrap();
                let comment = syntax["comment"].as_str().unwrap();

                // Core seeds must remain strictly opaque #rrggbb per Antigravity /theme spec.
                for key in ["background", "foreground", "primary", "primaryForeground", "codeForeground"] {
                    let val = seeds[key].as_str().unwrap();
                    assert_eq!(val.len(), 7, "{preset}/{mode} core seed {key} must be opaque #rrggbb: {val}");
                }
                if mode == "dark" {
                    dark_primaries.insert(primary.to_string());
                }

                assert!(contrast_ratio(fg, bg) >= 4.5, "{preset}/{mode} fg/bg failed");
                assert!(contrast_ratio(fg, card) >= 4.5, "{preset}/{mode} fg/card failed");
                assert!(contrast_ratio(pri_fg, primary) >= 4.5, "{preset}/{mode} pri_fg/pri failed");
                assert!(contrast_ratio(code_fg, card) >= 4.5, "{preset}/{mode} code_fg/card failed");
                assert!(contrast_ratio(comment, card) >= 3.0, "{preset}/{mode} comment/card failed");
                assert!(metrics["bodyContrast"].as_f64().unwrap() >= 4.5);
            }
        }
        assert_eq!(dark_primaries.len(), 8, "all 8 dark theme presets must have distinct primary colors");
        assert_eq!(sanitize_label("Dracula", "Fallback"), "Catstella Dracula");
        assert_eq!(sanitize_label("Default", "Fallback"), "Catstella Default");
        assert_eq!(sanitize_label("Nord", "Fallback"), "Catstella Nord");
        assert_eq!(sanitize_label("Tokyo Night", "Fallback"), "Catstella Tokyo Night");
        assert_eq!(sanitize_label("Everforest", "Fallback"), "Catstella Everforest");
        assert_eq!(sanitize_label("Gruvbox Material", "Fallback"), "Catstella Gruvbox Material");
        assert_eq!(sanitize_label("星语极光", "Fallback"), "星语极光");
    }

    #[test]
    fn third_party_official_theme_plugins_coexist_without_interference() {
        let root = std::env::temp_dir().join(format!("catstella-3p-compat-{}", uuid::Uuid::new_v4()));
        let plugins = root.join("plugins");
        let assets_src = root.join("src-walls");
        let exports = root.join("exports");
        fs::create_dir_all(&plugins).unwrap();
        fs::create_dir_all(&assets_src).unwrap();

        // Simulate realistic third-party official Antigravity theme plugins alongside non-theme plugins.
        let sakura_dir = plugins.join("community-sakura-theme");
        fs::create_dir_all(sakura_dir.join("themes")).unwrap();
        fs::create_dir_all(sakura_dir.join("assets")).unwrap();
        let sakura_plugin = r#"{"name":"community-sakura","description":"Third-party theme"}"#;
        let sakura_jsonc = r##"{
            // JSONC comment + trailing comma
            "id": "sakura-night",
            "label": "Sakura Night",
            "mode": "dark",
            "seeds": { "background": "#1a1420", "foreground": "#f5ecf8", "primary": "#f59cc6" },
            "wallpapers": { "home": { "src": "assets/bg.svg", "opacity": 0.9, }, },
        }"##;
        let sakura_svg = br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>"#;
        fs::write(sakura_dir.join("plugin.json"), sakura_plugin).unwrap();
        fs::write(sakura_dir.join("themes/sakura-night.json"), sakura_jsonc).unwrap();
        fs::write(sakura_dir.join("assets/bg.svg"), sakura_svg).unwrap();

        let nord_dir = plugins.join("third-party-nord-pack");
        fs::create_dir_all(nord_dir.join("themes")).unwrap();
        let nord_json = r#"{"id":"arctic","label":"Arctic Frost","mode":"dark","wallpapers":{"chat":{"src":"assets/ice.png","opacity":0.8}}}"#;
        fs::write(nord_dir.join("plugin.json"), r#"{"name":"third-party-nord"}"#).unwrap();
        fs::write(nord_dir.join("themes/arctic.json"), nord_json).unwrap();

        // Non-theme plugin (e.g. agy-soul / agy-powertools) must be ignored cleanly.
        let soul_dir = plugins.join("agy-soul");
        fs::create_dir_all(&soul_dir).unwrap();
        fs::write(soul_dir.join("plugin.json"), r#"{"name":"agy-soul"}"#).unwrap();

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

        // Sync Catstella Nord & Gruvbox themes with both-mode + reserved-label guard.
        let req_nord = SyncRequest {
            id: "catstella-nord".into(),
            label: "Nord".into(), // Reserved built-in label -> must sanitize to "Catstella Nord"
            mode: "both".into(),
            preset: "nord".into(),
            chat_tint: None,
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: Some("star-wall".into()),
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.72,
            prefer_animated_webp: false,
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };
        let res = sync_theme_to_dir(&plugins, &walls, &req_nord).unwrap();
        assert_eq!(res["written"][0]["label"], "Catstella Nord");
        assert_eq!(res["written"][1]["label"], "Catstella Nord");

        let status = scan_status(&plugins);
        let others = status["otherThemePlugins"].as_array().unwrap();
        assert_eq!(others.len(), 2, "must discover both third-party theme plugins and skip non-theme plugins");
        assert!(others.iter().any(|p| p["dir"] == "community-sakura-theme"));
        assert!(others.iter().any(|p| p["dir"] == "third-party-nord-pack"));
        assert_eq!(status["managedThemes"].as_array().unwrap().len(), 2);

        // Export & delete Catstella themes must NEVER touch third-party plugins.
        let zip = export_managed_zip(&plugins, &exports).unwrap();
        let zip_str = String::from_utf8_lossy(&fs::read(&zip).unwrap()).to_string();
        assert!(!zip_str.contains("sakura-night"));
        assert!(!zip_str.contains("third-party-nord"));

        delete_managed_theme(&plugins, "catstella-nord-dark").unwrap();
        delete_managed_theme(&plugins, "catstella-nord-light").unwrap();

        assert_eq!(fs::read_to_string(sakura_dir.join("plugin.json")).unwrap(), sakura_plugin);
        assert_eq!(fs::read_to_string(sakura_dir.join("themes/sakura-night.json")).unwrap(), sakura_jsonc);
        assert_eq!(fs::read(sakura_dir.join("assets/bg.svg")).unwrap(), sakura_svg);
        assert_eq!(fs::read_to_string(nord_dir.join("themes/arctic.json")).unwrap(), nord_json);
        assert!(soul_dir.join("plugin.json").is_file());

        let _ = fs::remove_dir_all(&root);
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
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };
        let res = sync_theme_to_dir(&plugins, &walls, &req).unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(res["written"].as_array().unwrap().len(), 2);

        let status = scan_status(&plugins);
        assert_eq!(status["managedThemes"].as_array().unwrap().len(), 2);
        assert!(native_choice(&plugins, &json!({"target":"managed","label":"missing"})).is_err());
        let choice = json!({"target":"managed","label":"Catstella Starlight"});
        assert_eq!(native_choice(&plugins, &choice).unwrap()["mode"], "current");
        let collision = other.join("themes/collision.json");
        fs::write(&collision, r#"{"label":"Catstella Starlight","mode":"light"}"#).unwrap();
        assert!(native_choice(&plugins, &choice).is_err());
        fs::remove_file(collision).unwrap();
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

        // Zero opacity omits surface cleanly, and switching single -> both cleans up stale managed sibling.
        let req_zero = SyncRequest {
            id: "mode-switch".into(),
            label: "Mode Switch".into(),
            mode: "dark".into(),
            preset: "nord".into(),
            chat_tint: None,
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: Some("star-wall".into()),
            chat_column_wallpaper: None,
            home_opacity: 0.45,
            chat_opacity: 0.0,
            prefer_animated_webp: false,
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };
        sync_theme_to_dir(&plugins, &walls, &req_zero).unwrap();
        let single_doc: Value = serde_json::from_slice(
            &fs::read(plugins.join(MANAGED_PLUGIN_DIR).join("themes/mode-switch.json")).unwrap(),
        )
        .unwrap();
        assert!(single_doc["wallpapers"]["home"].is_object());
        assert_eq!(single_doc["wallpapers"]["home"]["opacity"], 0.45);
        assert!(single_doc["wallpapers"].get("chat").is_none(), "0% opacity must omit chat surface cleanly");

        let req_both = SyncRequest { mode: "both".into(), chat_opacity: 0.31, ..req_zero };
        sync_theme_to_dir(&plugins, &walls, &req_both).unwrap();
        assert!(!plugins.join(MANAGED_PLUGIN_DIR).join("themes/mode-switch.json").exists(), "old single-mode managed theme must be cleaned up when switching to both");
        assert!(plugins.join(MANAGED_PLUGIN_DIR).join("themes/mode-switch-dark.json").is_file());
        assert!(plugins.join(MANAGED_PLUGIN_DIR).join("themes/mode-switch-light.json").is_file());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn validate_svg_requires_official_xmlns_and_blocks_dtd() {
        assert!(validate_svg(br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>"#).is_ok());
        assert!(validate_svg(br#"<svg viewBox="0 0 10 10"></svg>"#).is_err());
        assert!(validate_svg(br#"<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"></svg>"#).is_err());
    }

    #[test]
    fn p0_delete_preserves_foreign_shared_jsonc_and_uncertain_assets_and_zip_excludes_unrelated() {
        let root = std::env::temp_dir().join(format!("catstella-p02-{}", uuid::Uuid::new_v4()));
        let plugins = root.join("plugins");
        let assets_src = root.join("src-walls");
        let exports = root.join("exports");
        fs::create_dir_all(&plugins).unwrap();
        fs::create_dir_all(&assets_src).unwrap();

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

        let req_a = SyncRequest {
            id: "alpha".into(),
            label: "Alpha Theme".into(),
            mode: "dark".into(),
            preset: "violet".into(),
            chat_tint: None,
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: None,
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.3,
            prefer_animated_webp: false,
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };
        let req_b = SyncRequest {
            id: "beta".into(),
            label: "Beta Theme".into(),
            mode: "dark".into(),
            preset: "ocean".into(),
            chat_tint: None,
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: None,
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.3,
            prefer_animated_webp: false,
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };
        sync_theme_to_dir(&plugins, &walls, &req_a).unwrap();
        sync_theme_to_dir(&plugins, &walls, &req_b).unwrap();

        let managed = plugins.join(MANAGED_PLUGIN_DIR);
        // Mix in foreign asset, extraneous txt, JSONC theme referencing alpha-home.png & shared.png, and broken theme.
        fs::write(managed.join("assets/foreign-user.png"), tiny_png()).unwrap();
        fs::write(managed.join("assets/shared.png"), tiny_png()).unwrap();
        fs::write(managed.join("assets/readme.txt"), b"keep me").unwrap();
        fs::write(
            managed.join("themes/user-jsonc.json"),
            r#"{
                // user jsonc theme referencing Catstella asset + shared asset
                "id": "user-jsonc",
                "label": "User JSONC",
                "mode": "dark",
                "wallpapers": {
                    "home": { "src": "assets/alpha-home.png", "opacity": 1, },
                    "chat": { "src": "assets/shared.png", },
                },
            }"#,
        )
        .unwrap();
        fs::write(managed.join("themes/corrupt.json"), "{/* broken").unwrap();

        // 1. Delete beta while corrupt.json exists -> references uncertain, so EVEN beta-home.png must stay intact!
        delete_managed_theme(&plugins, "beta").unwrap();
        assert!(managed.join("assets/beta-home.png").is_file());
        assert!(managed.join("assets/alpha-home.png").is_file());
        assert!(managed.join("assets/foreign-user.png").is_file());
        assert!(managed.join("assets/shared.png").is_file());
        assert!(managed.join("assets/readme.txt").is_file());

        // 2. Remove corrupt.json and delete alpha -> user-jsonc.json (JSONC) STILL references alpha-home.png!
        //    So alpha-home.png, foreign-user.png, shared.png, readme.txt must ALL survive,
        //    while truly unreferenced Catstella-owned beta-home.png can now be pruned safely!
        fs::remove_file(managed.join("themes/corrupt.json")).unwrap();
        delete_managed_theme(&plugins, "alpha").unwrap();
        assert!(managed.join("assets/alpha-home.png").is_file(), "JSONC-referenced asset must survive");
        assert!(managed.join("assets/foreign-user.png").is_file(), "Foreign asset must never be pruned");
        assert!(managed.join("assets/shared.png").is_file(), "Shared asset must survive");
        assert!(managed.join("assets/readme.txt").is_file(), "Foreign non-image file must survive");
        assert!(!managed.join("assets/beta-home.png").exists(), "Unreferenced Catstella-owned asset should be pruned once all themes parse");

        // 3. Re-sync beta and export ZIP -> ZIP must contain ONLY plugin.json, beta.json, beta-home.png!
        sync_theme_to_dir(&plugins, &walls, &req_b).unwrap();
        let zip_path = export_managed_zip(&plugins, &exports).unwrap();
        let zip_bytes = fs::read(&zip_path).unwrap();
        let zip_str = String::from_utf8_lossy(&zip_bytes);
        assert!(zip_str.contains("catstella-themes/plugin.json"));
        assert!(zip_str.contains("catstella-themes/themes/beta.json"));
        assert!(zip_str.contains("catstella-themes/assets/beta-home.png"));
        assert!(!zip_str.contains("foreign-user.png"), "ZIP must exclude foreign assets");
        assert!(!zip_str.contains("readme.txt"), "ZIP must exclude non-asset files");
        assert!(!zip_str.contains("user-jsonc.json"), "ZIP must exclude unmanaged user themes");
        assert!(!zip_str.contains(".catstella-managed.json"), "ZIP must exclude internal ownership ledger");
        assert!(!zip_str.contains("alpha-home.png"), "ZIP must exclude unreferenced assets");

        // A modified managed JSON must not silently claim a foreign image.
        let changed = managed.join("themes/beta.json");
        let mut doc = parse_theme_json(fs::read(&changed).unwrap()).unwrap();
        doc["wallpapers"]["home"]["src"] = json!("assets/foreign-user.png");
        fs::write(changed, doc.to_string()).unwrap();
        assert!(export_managed_zip(&plugins, &exports).is_err());
        assert_eq!(fs::read(&zip_path).unwrap(), zip_bytes);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn final_audit_foreign_same_name_theme_and_empty_ledger_refused() {
        let root = std::env::temp_dir().join(format!("catstella-final-p1-{}", uuid::Uuid::new_v4()));
        let plugins = root.join("plugins");
        let assets_src = root.join("src-walls");
        let exports = root.join("exports");
        fs::create_dir_all(&plugins).unwrap();
        fs::create_dir_all(&assets_src).unwrap();

        let managed = plugins.join(MANAGED_PLUGIN_DIR);
        fs::create_dir_all(managed.join("themes")).unwrap();
        fs::create_dir_all(managed.join("assets")).unwrap();
        fs::write(managed.join("plugin.json"), r#"{"name":"catstella-themes"}"#).unwrap();

        let foreign_theme_bytes = br#"{"id":"alpha","label":"Foreign Alpha","mode":"dark"}"#;
        let foreign_asset_bytes = tiny_png();
        fs::write(managed.join("themes/alpha.json"), foreign_theme_bytes).unwrap();
        fs::write(managed.join("assets/alpha-home.png"), &foreign_asset_bytes).unwrap();

        // 1. Missing ledger: scan_status treats alpha as unmanaged (read-only), NOT managed; export & delete refuse!
        let status = scan_status(&plugins);
        assert_eq!(status["managedThemes"].as_array().unwrap().len(), 0);
        assert_eq!(status["unmanagedThemes"].as_array().unwrap().len(), 1);
        assert!(export_managed_zip(&plugins, &exports).is_err(), "Missing ledger must refuse batch export");
        assert!(delete_managed_theme(&plugins, "alpha").is_err(), "Missing ledger must refuse deleting foreign theme");
        assert_eq!(fs::read(managed.join("themes/alpha.json")).unwrap(), foreign_theme_bytes);

        // 2. Empty ledger: still refuses batch export, delete, and same-name sync overwrite!
        fs::write(
            managed.join(MANAGED_LEDGER_FILE),
            r#"{"schemaVersion":1,"themes":[],"assets":[]}"#,
        )
        .unwrap();
        assert!(export_managed_zip(&plugins, &exports).is_err(), "Empty ledger must refuse batch export");
        assert!(delete_managed_theme(&plugins, "alpha").is_err(), "Empty ledger must refuse deleting foreign theme");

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
        let req_collide = SyncRequest {
            id: "alpha".into(),
            label: "Overwrite Attempt".into(),
            mode: "dark".into(),
            preset: "violet".into(),
            chat_tint: None,
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: None,
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.3,
            prefer_animated_webp: false,
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };
        assert!(sync_theme_to_dir(&plugins, &walls, &req_collide).is_err(), "Same-name sync must refuse overwriting foreign theme");
        assert_eq!(fs::read(managed.join("themes/alpha.json")).unwrap(), foreign_theme_bytes);
        assert_eq!(fs::read(managed.join("assets/alpha-home.png")).unwrap(), foreign_asset_bytes);

        // 3. Saving under a new ID succeeds without adopting foreign alpha; export only ships beta.
        let req_new = SyncRequest { id: "beta".into(), ..req_collide };
        sync_theme_to_dir(&plugins, &walls, &req_new).unwrap();
        let status2 = scan_status(&plugins);
        assert_eq!(status2["managedThemes"].as_array().unwrap().len(), 1);
        assert_eq!(status2["managedThemes"][0]["id"], "beta");
        assert_eq!(status2["unmanagedThemes"].as_array().unwrap().len(), 1);
        assert!(delete_managed_theme(&plugins, "alpha").is_err(), "Foreign theme still cannot be deleted");
        assert_eq!(fs::read(managed.join("themes/alpha.json")).unwrap(), foreign_theme_bytes);

        let zip = export_managed_zip(&plugins, &exports).unwrap();
        let zip_str = String::from_utf8_lossy(&fs::read(&zip).unwrap()).to_string();
        assert!(zip_str.contains("catstella-themes/themes/beta.json"));
        assert!(!zip_str.contains("alpha.json"));
        assert!(!zip_str.contains("alpha-home.png"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn final_audit_second_slot_and_ledger_failure_rollback_and_dirty_backup_retention() {
        let root = std::env::temp_dir().join(format!("catstella-final-p2-{}", uuid::Uuid::new_v4()));
        let plugins = root.join("plugins");
        let assets_src = root.join("src-walls");
        fs::create_dir_all(&plugins).unwrap();
        fs::create_dir_all(&assets_src).unwrap();

        let wall_v1 = assets_src.join("v1.png");
        let wall_v2 = assets_src.join("v2.png");
        let png_v1 = tiny_png();
        let mut png_v2 = tiny_png();
        png_v2.extend_from_slice(b"v2-marker");
        fs::write(&wall_v1, &png_v1).unwrap();
        fs::write(&wall_v2, &png_v2).unwrap();

        let walls = vec![
            WallpaperPack {
                id: "w1".into(),
                title: "W1".into(),
                file_name: "v1.png".into(),
                file: Some(wall_v1),
                width: Some(1),
                digest: None,
                revision: "1".into(),
                pack: None,
                aliases: vec![],
                alias_files: vec![],
            },
            WallpaperPack {
                id: "w2".into(),
                title: "W2".into(),
                file_name: "v2.png".into(),
                file: Some(wall_v2),
                width: Some(1),
                digest: None,
                revision: "2".into(),
                pack: None,
                aliases: vec![],
                alias_files: vec![],
            },
        ];

        let req_v1 = SyncRequest {
            id: "dual".into(),
            label: "Dual V1".into(),
            mode: "dark".into(),
            preset: "violet".into(),
            chat_tint: None,
            home_wallpaper: Some("w1".into()),
            chat_wallpaper: Some("w1".into()),
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.3,
            prefer_animated_webp: false,
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };
        sync_theme_to_dir(&plugins, &walls, &req_v1).unwrap();

        let managed = plugins.join(MANAGED_PLUGIN_DIR);
        let orig_home = fs::read(managed.join("assets/dual-home.png")).unwrap();
        let orig_chat = fs::read(managed.join("assets/dual-chat.png")).unwrap();
        let orig_theme = fs::read(managed.join("themes/dual.json")).unwrap();
        let orig_ledger = fs::read(managed.join(MANAGED_LEDGER_FILE)).unwrap();

        let req_v2 = SyncRequest {
            id: "dual".into(),
            label: "Dual V2".into(),
            mode: "dark".into(),
            preset: "ocean".into(),
            chat_tint: None,
            home_wallpaper: Some("w2".into()),
            chat_wallpaper: Some("w2".into()),
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.4,
            prefer_animated_webp: false,
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };

        // Case A: 2nd slot commit fails -> 1st slot & theme & ledger restored cleanly to v1!
        let mut copy_count = 0usize;
        let err_slot2 = sync_theme_to_dir_with_hooks(
            &plugins,
            &walls,
            &req_v2,
            save_managed_ledger,
            |src, dst| {
                copy_count += 1;
                if copy_count == 2 {
                    return Err("simulated slot-2 failure".into());
                }
                fs::copy(src, dst).map(|_| ()).map_err(|e| e.to_string())
            },
        )
        .unwrap_err();
        assert!(err_slot2.contains("simulated slot-2 failure"));
        assert_eq!(fs::read(managed.join("assets/dual-home.png")).unwrap(), orig_home);
        assert_eq!(fs::read(managed.join("assets/dual-chat.png")).unwrap(), orig_chat);
        assert_eq!(fs::read(managed.join("themes/dual.json")).unwrap(), orig_theme);
        assert_eq!(fs::read(managed.join(MANAGED_LEDGER_FILE)).unwrap(), orig_ledger);

        // Case B: Ledger write fails AFTER assets + themes copied -> backups still exist so all files restore cleanly!
        let err_ledger = sync_theme_to_dir_with_hooks(
            &plugins,
            &walls,
            &req_v2,
            |_, _, _| Err("simulated ledger write failure".into()),
            |src, dst| fs::copy(src, dst).map(|_| ()).map_err(|e| e.to_string()),
        )
        .unwrap_err();
        assert!(err_ledger.contains("simulated ledger write failure"));
        assert_eq!(fs::read(managed.join("assets/dual-home.png")).unwrap(), orig_home);
        assert_eq!(fs::read(managed.join("assets/dual-chat.png")).unwrap(), orig_chat);
        assert_eq!(fs::read(managed.join("themes/dual.json")).unwrap(), orig_theme);
        assert_eq!(fs::read(managed.join(MANAGED_LEDGER_FILE)).unwrap(), orig_ledger);

        // Case C: Ledger write fails AND restore fails -> MUST retain backup stage dir and surface its path!
        let mut phase_copies = 0usize;
        let err_dirty = sync_theme_to_dir_with_hooks(
            &plugins,
            &walls,
            &req_v2,
            |_, _, _| Err("simulated ledger write failure".into()),
            |src, dst| {
                phase_copies += 1;
                // First 3 copies are commits (2 assets + 1 theme); fail on restore copies!
                if phase_copies > 3 {
                    return Err("simulated restore failure".into());
                }
                fs::copy(src, dst).map(|_| ()).map_err(|e| e.to_string())
            },
        )
        .unwrap_err();
        assert!(err_dirty.contains("自动恢复失败"), "Must report restore failure: {err_dirty}");
        assert!(err_dirty.contains(".stage-"), "Must surface preserved recovery dir path: {err_dirty}");
        let stage_dirs: Vec<PathBuf> = fs::read_dir(&managed)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(".stage-")))
            .collect();
        assert!(!stage_dirs.is_empty(), "Backup stage dir must be preserved when restore fails");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn p1_case_insensitive_shared_asset_reference_and_uncertain_ref_preserved() {
        let root = std::env::temp_dir().join(format!("catstella-p1-ci-asset-{}", uuid::Uuid::new_v4()));
        let plugins = root.join("plugins");
        let assets_src = root.join("src-walls");
        fs::create_dir_all(&plugins).unwrap();
        fs::create_dir_all(&assets_src).unwrap();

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

        let make_req = |id: &str| SyncRequest {
            id: id.into(),
            label: format!("Theme {id}"),
            mode: "dark".into(),
            preset: "violet".into(),
            chat_tint: None,
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: None,
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.3,
            prefer_animated_webp: false,
            read_veil_enabled: false,
            read_veil_opacity: 0.0,
        };
        sync_theme_to_dir(&plugins, &walls, &make_req("alpha")).unwrap();
        sync_theme_to_dir(&plugins, &walls, &make_req("beta")).unwrap();
        sync_theme_to_dir(&plugins, &walls, &make_req("gamma")).unwrap();

        let managed = plugins.join(MANAGED_PLUGIN_DIR);
        // 1. Foreign theme with uppercase .JSON extension referencing uppercase/backslash/dot-slash aliases!
        fs::write(
            managed.join("themes/ForeignCaseRef.JSON"),
            r#"{
                // Different case + Windows backslash + leading ./
                "id": "foreign-case-ref",
                "label": "Foreign Case Ref",
                "mode": "dark",
                "wallpapers": {
                    "home": { "src": "assets/ALPHA-home.png", "opacity": 1 },
                    "chat": ".\\ASSETS\\BETA-home.PNG"
                }
            }"#,
        )
        .unwrap();

        // Deleting alpha and beta MUST preserve both alpha-home.png and beta-home.png (Windows case-insensitive match),
        // while truly unreferenced gamma-home.png can be pruned cleanly.
        delete_managed_theme(&plugins, "alpha").unwrap();
        delete_managed_theme(&plugins, "beta").unwrap();
        delete_managed_theme(&plugins, "gamma").unwrap();
        assert!(managed.join("assets/alpha-home.png").is_file(), "Uppercase asset alias must protect alpha-home.png");
        assert!(managed.join("assets/beta-home.png").is_file(), "Backslash/mixed-case alias must protect beta-home.png");
        assert!(!managed.join("assets/gamma-home.png").exists(), "Unreferenced managed asset should be pruned");

        // 2. Uncertain/ambiguous path reference (e.g. traversal or non-canonical path) -> preserve ALL assets!
        sync_theme_to_dir(&plugins, &walls, &make_req("delta")).unwrap();
        fs::write(
            managed.join("themes/ambiguous.json"),
            r#"{
                "id": "ambiguous",
                "label": "Ambiguous Path",
                "mode": "dark",
                "wallpapers": {
                    "home": { "src": "../catstella-themes/assets/delta-home.png" }
                }
            }"#,
        )
        .unwrap();
        delete_managed_theme(&plugins, "delta").unwrap();
        assert!(
            managed.join("assets/delta-home.png").is_file(),
            "Uncertain/ambiguous path reference must fail safe and preserve managed asset"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn read_veil_svg_assets_ledger_zip_and_delete_cleanup() {
        let root = std::env::temp_dir().join(format!("catstella-read-veil-{}", uuid::Uuid::new_v4()));
        let plugins = root.join("plugins");
        let assets_src = root.join("src-walls");
        let exports = root.join("exports");
        fs::create_dir_all(&plugins).unwrap();
        fs::create_dir_all(&assets_src).unwrap();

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
            id: "veil-dual".into(),
            label: "Veil Dual".into(),
            mode: "both".into(),
            preset: "violet".into(),
            chat_tint: None,
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: Some("star-wall".into()),
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.72,
            read_veil_enabled: true,
            read_veil_opacity: 0.64,
            prefer_animated_webp: false,
        };
        sync_variant(&plugins, &walls, &req, None, Some([0.64,0.18]), save_managed_ledger,
            |a,b| fs::copy(a,b).map(|_| ()).map_err(|e| e.to_string())).unwrap();

        let managed = plugins.join(MANAGED_PLUGIN_DIR);
        let dark_veil = managed.join("assets/veil-dual-read-veil-dark.svg");
        let light_veil = managed.join("assets/veil-dual-read-veil-light.svg");
        assert!(dark_veil.is_file(), "dark read veil SVG must be generated");
        assert!(light_veil.is_file(), "light read veil SVG must be generated");
        let dark_svg = fs::read(&dark_veil).unwrap();
        let light_svg = fs::read(&light_veil).unwrap();
        validate_svg(&dark_svg).unwrap();
        validate_svg(&light_svg).unwrap();
        assert!(
            (350..=500).contains(&dark_svg.len()) && (350..=500).contains(&light_svg.len()),
            "read veil SVG should stay compact (~350-500 bytes), got {} / {}",
            dark_svg.len(),
            light_svg.len()
        );
        let dark_doc: Value = serde_json::from_slice(
            &fs::read(managed.join("themes/veil-dual-dark.json")).unwrap(),
        )
        .unwrap();
        let light_doc: Value = serde_json::from_slice(
            &fs::read(managed.join("themes/veil-dual-light.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(
            dark_doc["wallpapers"]["chatColumn"]["src"],
            "assets/veil-dual-read-veil-dark.svg"
        );
        assert_eq!(
            light_doc["wallpapers"]["chatColumn"]["src"],
            "assets/veil-dual-read-veil-light.svg"
        );
        assert_eq!(dark_doc["wallpapers"]["chatColumn"]["rendering"], "auto");
        assert_eq!(dark_doc["wallpapers"]["chatColumn"]["opacity"], 0.64);
        assert_eq!(light_doc["wallpapers"]["chatColumn"]["opacity"],0.18);
        let dark_bg = dark_doc["seeds"]["background"].as_str().unwrap();
        let light_bg = light_doc["seeds"]["background"].as_str().unwrap();
        assert!(String::from_utf8_lossy(&dark_svg).contains(dark_bg));
        assert!(String::from_utf8_lossy(&dark_svg).contains("stop-opacity=\"1\""));
        assert!(String::from_utf8_lossy(&light_svg).contains(light_bg));

        let ledger: Value = serde_json::from_slice(
            &fs::read(managed.join(MANAGED_LEDGER_FILE)).unwrap(),
        )
        .unwrap();
        let ledger_assets = ledger["assets"].as_array().unwrap();
        assert!(ledger_assets.iter().any(|v| v == "assets/veil-dual-read-veil-dark.svg"));
        assert!(ledger_assets.iter().any(|v| v == "assets/veil-dual-read-veil-light.svg"));

        let zip = export_managed_zip(&plugins, &exports).unwrap();
        let zip_str = String::from_utf8_lossy(&fs::read(&zip).unwrap()).to_string();
        assert!(zip_str.contains("catstella-themes/assets/veil-dual-read-veil-dark.svg"));
        assert!(zip_str.contains("catstella-themes/assets/veil-dual-read-veil-light.svg"));

        // Deleting both themes reclaims the unreferenced read-veil SVGs from disk & ledger.
        delete_managed_theme(&plugins, "veil-dual-dark").unwrap();
        assert!(!dark_veil.exists(), "dark read veil SVG should be pruned after deleting its theme");
        assert!(light_veil.is_file(), "light read veil SVG still referenced by remaining theme");
        delete_managed_theme(&plugins, "veil-dual-light").unwrap();
        assert!(!light_veil.exists(), "light read veil SVG should be pruned after deleting its theme");
        let ledger_after: Value = serde_json::from_slice(
            &fs::read(managed.join(MANAGED_LEDGER_FILE)).unwrap(),
        )
        .unwrap();
        assert!(ledger_after["assets"].as_array().unwrap().is_empty());

        // read_veil_opacity = 0.0 omits chatColumn cleanly.
        let req_zero = SyncRequest {
            id: "veil-zero".into(),
            label: "Veil Zero".into(),
            mode: "both".into(),
            preset: "ocean".into(),
            chat_tint: None,
            home_wallpaper: Some("star-wall".into()),
            chat_wallpaper: Some("star-wall".into()),
            chat_column_wallpaper: None,
            home_opacity: 1.0,
            chat_opacity: 0.72,
            read_veil_enabled: true,
            read_veil_opacity: 0.0,
            prefer_animated_webp: false,
        };
        sync_theme_to_dir(&plugins, &walls, &req_zero).unwrap();
        for mode in ["dark", "light"] {
            let doc: Value = serde_json::from_slice(
                &fs::read(managed.join(format!("themes/veil-zero-{mode}.json"))).unwrap(),
            )
            .unwrap();
            assert!(
                doc["wallpapers"].get("chatColumn").is_none(),
                "0 opacity read veil must omit chatColumn in {mode}"
            );
            assert!(
                !managed
                    .join(format!("assets/veil-zero-read-veil-{mode}.svg"))
                    .exists()
            );
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn single_mode_sync_preserves_opposite_mode_slot_and_assets() {
        let root = std::env::temp_dir().join(format!(
            "catstella-slot-preserve-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let plugins = root.join("plugins");
        let managed = plugins.join(MANAGED_PLUGIN_DIR);
        let wall_a = root.join("dark.png");
        let wall_b = root.join("light.png");
        fs::create_dir_all(&root).unwrap();
        fs::write(&wall_a, tiny_png()).unwrap();
        fs::write(&wall_b, tiny_png()).unwrap();
        let walls = vec![
            WallpaperPack {
                id: "wall-a".into(),
                title: "Dark Wall".into(),
                file_name: "dark.png".into(),
                file: Some(wall_a),
                width: Some(1),
                digest: None,
                revision: "1".into(),
                pack: None,
                aliases: vec![],
                alias_files: vec![],
            },
            WallpaperPack {
                id: "wall-b".into(),
                title: "Light Wall".into(),
                file_name: "light.png".into(),
                file: Some(wall_b),
                width: Some(1),
                digest: None,
                revision: "1".into(),
                pack: None,
                aliases: vec![],
                alias_files: vec![],
            },
        ];

        // 1. Sync paired both-mode theme first
        let both_req = SyncRequest {
            id: "starlight".into(),
            label: "Catstella Starlight".into(),
            mode: "both".into(),
            preset: "violet".into(),
            chat_tint: None,
            home_wallpaper: Some("wall-a".into()),
            chat_wallpaper: Some("wall-a".into()),
            chat_column_wallpaper: None,
            home_opacity: 0.9,
            chat_opacity: 0.7,
            read_veil_enabled: true,
            read_veil_opacity: 0.5,
            prefer_animated_webp: false,
        };
        sync_theme_to_dir(&plugins, &walls, &both_req).unwrap();
        assert!(managed.join("themes/starlight-dark.json").is_file());
        assert!(managed.join("themes/starlight-light.json").is_file());
        let dark_before = fs::read_to_string(managed.join("themes/starlight-dark.json")).unwrap();

        // 2. Sync ONLY light mode with a different palette & wallpaper -> MUST preserve starlight-dark.json!
        let light_req = SyncRequest {
            id: "starlight".into(),
            label: "Catstella Starlight".into(),
            mode: "light".into(),
            preset: "ocean".into(),
            chat_tint: None,
            home_wallpaper: Some("wall-b".into()),
            chat_wallpaper: Some("wall-b".into()),
            chat_column_wallpaper: None,
            home_opacity: 0.8,
            chat_opacity: 0.6,
            read_veil_enabled: true,
            read_veil_opacity: 0.4,
            prefer_animated_webp: false,
        };
        sync_theme_to_dir(&plugins, &walls, &light_req).unwrap();
        assert!(managed.join("themes/starlight-dark.json").is_file(), "dark theme must survive light-only sync");
        assert!(managed.join("themes/starlight-light.json").is_file(), "light theme must stay mode-suffixed");
        assert!(!managed.join("themes/starlight.json").exists(), "must not create conflicting unsuffixed file");
        assert_eq!(
            fs::read_to_string(managed.join("themes/starlight-dark.json")).unwrap(),
            dark_before,
            "dark theme JSON must remain byte-for-byte untouched"
        );
        let light_doc: Value = serde_json::from_slice(&fs::read(managed.join("themes/starlight-light.json")).unwrap()).unwrap();
        assert_eq!(light_doc["wallpapers"]["chat"]["src"], "assets/starlight-light-chat.png");

        // 3. Sync ONLY dark mode -> MUST preserve starlight-light.json!
        let light_before = fs::read_to_string(managed.join("themes/starlight-light.json")).unwrap();
        let dark_req = SyncRequest {
            id: "starlight".into(),
            label: "Catstella Starlight".into(),
            mode: "dark".into(),
            preset: "onyx".into(),
            chat_tint: None,
            home_wallpaper: Some("wall-a".into()),
            chat_wallpaper: Some("wall-a".into()),
            chat_column_wallpaper: None,
            home_opacity: 0.95,
            chat_opacity: 0.75,
            read_veil_enabled: true,
            read_veil_opacity: 0.6,
            prefer_animated_webp: false,
        };
        sync_theme_to_dir(&plugins, &walls, &dark_req).unwrap();
        assert!(managed.join("themes/starlight-light.json").is_file(), "light theme must survive dark-only sync");
        assert_eq!(
            fs::read_to_string(managed.join("themes/starlight-light.json")).unwrap(),
            light_before
        );

        let _ = fs::remove_dir_all(&root);
    }
}
