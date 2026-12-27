use crate::assets::{is_valid_slug, sha256_hex};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const MAX_PACK: usize = 2 * 1024 * 1024;
const MAX_INLINE_CSS: usize = 4 * 1024 * 1024;
const MAX_FILES: usize = 48;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    id: String,
    name: String,
    css: String,
    script: Option<String>,
    #[serde(default)]
    assets: Vec<String>,
    source_repo: Option<String>,
    version: Option<String>,
    sha256: Option<String>,
    release_asset: Option<String>,
    #[serde(default)]
    external_addons: bool,
}

pub struct Theme {
    manifest: Manifest,
    pub digest: String,
    pub id: String,
    pub scripted: bool,
    external: bool,
    css: String,
    script: Option<String>,
    images: BTreeMap<String, String>,
}

pub(crate) fn filename(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 96
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && !name.contains("..")
        && !name.ends_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        && !matches!(
            name.split('.')
                .next()
                .unwrap_or("")
                .to_ascii_uppercase()
                .as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
}

fn asset_path(path: &str) -> bool {
    filename(path.strip_prefix("assets/").unwrap_or(path))
}

// A junction or another Windows reparse point need not be a symbolic link.
fn redirected(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        return meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0;
    }
    #[cfg(not(windows))]
    meta.file_type().is_symlink()
}

pub(crate) fn plain_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !redirected(&m))
}

pub fn ensure_root(root: &Path) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|_| "无法创建本地主题目录")?;
    if !plain_dir(root) {
        return Err("本地主题根目录不能是链接或重解析点".into());
    }
    Ok(())
}

fn image_mime(path: &str) -> Option<&'static str> {
    match path.rsplit_once('.')?.1 {
        "png" => Some("image/png"),
        "webp" => Some("image/webp"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

pub fn valid_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn repo_path(repo: &str) -> Option<&str> {
    let path = repo
        .strip_prefix("https://github.com/")?
        .trim_end_matches('/');
    let (owner, name) = path.split_once('/')?;
    (filename(owner) && filename(name)).then_some(path)
}

fn is_external(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    [
        ".bat", ".cmd", ".py", ".ps1", ".exe", ".dll", ".asar", ".vsix", ".crx", ".xpi",
    ]
    .iter()
    .any(|ext| lower.ends_with(ext))
        || lower.starts_with("readme")
}

fn has_external(dir: &Path, depth: u8, budget: &mut usize) -> bool {
    let Ok(list) = fs::read_dir(dir) else {
        return false;
    };
    for entry in list.flatten() {
        if *budget == 0 {
            return false;
        }
        *budget -= 1;
        if is_external(&entry.file_name().to_string_lossy()) {
            return true;
        }
        if depth > 0 && plain_dir(&entry.path()) && has_external(&entry.path(), depth - 1, budget) {
            return true;
        }
    }
    false
}

fn read_member(root: &Path, path: &str, remaining: &mut usize) -> Result<Vec<u8>, String> {
    if !asset_path(path) {
        return Err("主题包含无效路径".into());
    }
    if path.starts_with("assets/") && !plain_dir(&root.join("assets")) {
        return Err("主题资源目录无效或为链接".into());
    }
    let file = root.join(path);
    let meta = fs::symlink_metadata(&file).map_err(|_| "缺少主题文件")?;
    if !meta.is_file()
        || redirected(&meta)
        || meta.len() > *remaining as u64
        || !file.canonicalize().is_ok_and(|path| path.starts_with(root))
    {
        return Err("主题文件越界或超过体积限制".into());
    }
    let mut bytes = Vec::new();
    File::open(file)
        .and_then(|f| f.take(*remaining as u64 + 1).read_to_end(&mut bytes))
        .map_err(|_| "无法读取主题文件")?;
    *remaining = remaining
        .checked_sub(bytes.len())
        .ok_or("主题超过体积限制")?;
    Ok(bytes)
}

fn inline_css(raw: &str, images: &BTreeMap<String, String>) -> Result<String, String> {
    let mut css = String::new();
    let mut rest = raw;
    while let Some((head, comment)) = rest.split_once("/*") {
        css.push_str(head);
        rest = comment.split_once("*/").ok_or("CSS 注释未闭合")?.1;
    }
    css.push_str(rest);
    let lower = css.to_ascii_lowercase();
    if css.contains('\\')
        || lower.contains("://")
        || lower.contains("//")
        || [
            "@import",
            "@font-face",
            "@namespace",
            "image-set(",
            "image(",
            "src(",
            "data:",
            "blob:",
        ]
        .iter()
        .any(|token| lower.contains(token))
    {
        return Err("主题 CSS 只允许本包内声明的静态图片".into());
    }
    // One small package can reference the same encoded image many times.
    let mut out = String::new();
    let mut append = |fragment: &str| -> Result<(), String> {
        if fragment.len() > MAX_INLINE_CSS - out.len() {
            return Err("主题图片展开后 CSS 超过 4 MiB，请减少重复引用".into());
        }
        out.push_str(fragment);
        Ok(())
    };
    let mut cursor = 0;
    while let Some(next) = lower[cursor..].find("url(") {
        let start = cursor + next;
        append(&css[cursor..start])?;
        let end = css[start + 4..].find(')').ok_or("CSS 图片地址未闭合")? + start + 4;
        let name = css[start + 4..end].trim().trim_matches(['"', '\'']);
        let image = images.get(name).ok_or("CSS 图片未在清单声明")?;
        append("url(\"")?;
        append(image)?;
        append("\")")?;
        cursor = end + 1;
    }
    append(&css[cursor..])?;
    Ok(out)
}

pub fn load(root: &Path, id: &str) -> Result<Theme, String> {
    if !is_valid_slug(id) || !filename(id) {
        return Err("主题 ID 无效".into());
    }
    if !plain_dir(root) {
        return Err("本地主题根目录无效或为链接".into());
    }
    let dir = root.join(id);
    if !plain_dir(&dir) {
        return Err("本地主题目录无效或为链接".into());
    }
    let dir = dir.canonicalize().map_err(|_| "本地主题不存在")?;
    if !root
        .canonicalize()
        .is_ok_and(|root| dir.parent() == Some(&root))
    {
        return Err("本地主题目录越界".into());
    }
    load_dir(&dir, id)
}

fn load_dir(dir: &Path, id: &str) -> Result<Theme, String> {
    if !plain_dir(dir) {
        return Err("无法读取主题目录".into());
    }
    let dir = dir.canonicalize().map_err(|_| "无法读取主题目录")?;
    let mut remaining = MAX_PACK;
    let raw = read_member(&dir, "theme.json", &mut remaining)?;
    let manifest: Manifest = serde_json::from_slice(&raw).map_err(|_| "theme.json 格式无效")?;
    if manifest.id != id
        || manifest.name.trim().is_empty()
        || manifest.name.chars().count() > 72
        || !filename(&manifest.css)
        || !manifest.css.ends_with(".css")
        || manifest
            .script
            .as_ref()
            .is_some_and(|p| !filename(p) || !p.ends_with(".js"))
        || manifest.assets.len() > MAX_FILES - 3
        || manifest
            .source_repo
            .as_deref()
            .is_some_and(|repo| repo_path(repo).is_none())
        || manifest.version.as_ref().is_some_and(|v| v.len() > 64)
        || manifest.sha256.as_deref().is_some_and(|v| !valid_digest(v))
        || manifest
            .release_asset
            .as_deref()
            .is_some_and(|v| !filename(v))
    {
        return Err("主题清单字段无效".into());
    }
    let mut contents = BTreeMap::from([("theme.json".to_string(), raw)]);
    contents.insert(
        manifest.css.clone(),
        read_member(&dir, &manifest.css, &mut remaining)?,
    );
    if let Some(ref file) = manifest.script {
        contents.insert(file.clone(), read_member(&dir, file, &mut remaining)?);
    }
    let mut images = BTreeMap::new();
    for path in &manifest.assets {
        let mime = image_mime(path).ok_or("只支持 PNG、WebP、JPEG 和 SVG 图片")?;
        let bytes = read_member(&dir, path, &mut remaining)?;
        images.insert(
            path.clone(),
            format!("data:{mime};base64,{}", STANDARD.encode(&bytes)),
        );
        if contents.insert(path.clone(), bytes).is_some() {
            return Err("清单含重复资源".into());
        }
    }
    let css = std::str::from_utf8(&contents[&manifest.css]).map_err(|_| "CSS 需要 UTF-8 编码")?;
    let css = inline_css(css, &images)?;
    let script = manifest
        .script
        .as_ref()
        .map(|file| {
            std::str::from_utf8(&contents[file])
                .map(|s| STANDARD.encode(s))
                .map_err(|_| "脚本需要 UTF-8 编码")
        })
        .transpose()?;
    let mut fingerprint = Vec::new();
    for (file, contents) in contents {
        fingerprint.extend_from_slice(file.as_bytes());
        fingerprint.push(0);
        fingerprint.extend_from_slice(sha256_hex(&contents).as_bytes());
    }
    let external = manifest.external_addons || has_external(&dir, 3, &mut 256);
    Ok(Theme {
        id: id.into(),
        scripted: script.is_some(),
        digest: sha256_hex(&fingerprint),
        manifest,
        external,
        css,
        script,
        images,
    })
}

impl Theme {
    fn summary(&self) -> Value {
        let mut tags = vec![if self.scripted {
            "含前端动态脚本"
        } else {
            "纯视觉 CSS"
        }];
        if self.external {
            tags.push("含外置扩展 / 改包说明");
        }
        json!({"id":self.id,"name":self.manifest.name,"digest":self.digest,"scripted":self.scripted,"tags":tags,
            "sourceRepo":self.manifest.source_repo,"version":self.manifest.version,"sha256":self.manifest.sha256})
    }

    /// Never inject third-party CSS, script or SVG in the settings window.
    pub fn preview(&self) -> Option<&str> {
        self.images.values().filter_map(|src| {
            let (header, data) = src.split_once(',')?;
            if !matches!(header, "data:image/jpeg;base64" | "data:image/png;base64" | "data:image/webp;base64") {
                return None;
            }
            let bytes = STANDARD.decode(data).ok()?;
            let image = crate::assets::probe_image(&bytes)?;
            let area = u64::from(image.width) * u64::from(image.height);
            (area <= 16_777_216 && header.starts_with(&format!("data:{};", image.mime)))
                .then_some((area, src.as_str()))
        }).max_by_key(|(area, _)| *area).map(|(_, url)| url)
    }

    pub fn expression(&self) -> String {
        let payload =
            json!({"digest":self.digest,"css":self.css,"script":self.script,"images":self.images});
        format!("({})({payload})", include_str!("third-party-host.js"))
    }
}

pub fn list(root: &Path) -> Vec<Value> {
    if !plain_dir(root) {
        return Vec::new();
    }
    let Ok(list) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut entries: Vec<_> = list
        .flatten()
        .take(256)
        .filter(|e| plain_dir(&e.path()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|id| is_valid_slug(id))
        .collect();
    entries.sort();
    entries
        .into_iter()
        .map(|id| match load(root, &id) {
            Ok(theme) => theme.summary(),
            Err(error) => json!({"id":id,"name":id,"error":error,"tags":[]}),
        })
        .collect()
}

pub fn import(root: &Path, payload: &Value) -> Result<Value, String> {
    let files = payload["files"].as_object().ok_or("请选择主题文件")?;
    let external = payload["externalAddons"] == true;
    if files.len() > MAX_FILES {
        return Err("主题文件过多".into());
    }
    let mut remaining = MAX_PACK;
    let mut bytes = BTreeMap::new();
    let mut names = std::collections::HashSet::new();
    for (path, data) in files {
        if !asset_path(path)
            || !names.insert(path.to_ascii_lowercase())
            || !(path == "theme.json"
                || filename(path) && (path.ends_with(".css") || path.ends_with(".js"))
                || image_mime(path).is_some())
        {
            return Err("主题目录中含不支持的导入路径".into());
        }
        let encoded = data
            .as_str()
            .filter(|s| s.len() <= 4 * remaining.div_ceil(3))
            .ok_or("主题超过体积限制")?;
        let decoded = STANDARD.decode(encoded).map_err(|_| "主题文件编码无效")?;
        remaining = remaining
            .checked_sub(decoded.len())
            .ok_or("主题超过体积限制")?;
        bytes.insert(path.clone(), decoded);
    }
    let mut manifest: Value =
        serde_json::from_slice(bytes.get("theme.json").ok_or("缺少 theme.json")?)
            .map_err(|_| "theme.json 格式无效")?;
    let id = manifest["id"]
        .as_str()
        .filter(|id| is_valid_slug(id) && filename(id))
        .ok_or("主题 ID 无效")?
        .to_string();
    if external {
        manifest["externalAddons"] = json!(true);
    }
    bytes.insert(
        "theme.json".into(),
        serde_json::to_vec(&manifest).map_err(|_| "主题清单无效")?,
    );
    ensure_root(root)?;
    let target = root.join(&id);
    if fs::symlink_metadata(&target).is_ok() {
        return Err("同名本地主题已存在".into());
    }
    let stage = root.join(format!(
        ".import-{}-{}",
        std::process::id(),
        crate::state::now_ms()
    ));
    fs::create_dir(&stage).map_err(|_| "无法暂存主题")?;
    let result = (|| {
        for (path, data) in bytes {
            let file = stage.join(path);
            let parent = file.parent().ok_or("导入路径无效")?;
            fs::create_dir_all(parent).map_err(|_| "无法创建主题目录")?;
            if !plain_dir(&stage) || !plain_dir(parent) {
                return Err("导入目录无效或为链接".into());
            }
            File::create_new(file)
                .and_then(|mut f| f.write_all(&data))
                .map_err(|_| "无法写入主题文件")?;
        }
        let theme = load_dir(&stage, &id)?;
        if fs::symlink_metadata(&target).is_ok() {
            return Err("同名本地主题已存在".into());
        }
        fs::rename(&stage, target).map_err(|_| "无法保存主题")?;
        Ok(theme.summary())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&stage);
    }
    result
}

fn compare_release(theme: &Theme, release: &Value) -> Result<Value, String> {
    let version = release["tag_name"]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or("上游未提供发布版本")?;
    let asset = theme
        .manifest
        .release_asset
        .clone()
        .unwrap_or_else(|| format!("{}.zip", theme.id));
    let digest = release["assets"]
        .as_array()
        .and_then(|assets| assets.iter().find(|item| item["name"] == asset))
        .and_then(|item| item["digest"].as_str())
        .and_then(|digest| digest.strip_prefix("sha256:"))
        .filter(|hash| valid_digest(hash));
    Ok(json!({
        "version":version, "sha256":digest,
        "versionChanged": theme.manifest.version.as_deref().map(|v| v.trim_start_matches('v') != version.trim_start_matches('v')),
        "shaChanged": theme.manifest.sha256.as_deref().zip(digest).map(|(a,b)| !a.eq_ignore_ascii_case(b)),
    }))
}

pub fn check_update(theme: &Theme) -> Result<Value, String> {
    let repo = theme
        .manifest
        .source_repo
        .as_deref()
        .and_then(repo_path)
        .ok_or("未填写 GitHub sourceRepo")?;
    let latest = crate::online::github_theme_release(repo)?;
    compare_release(theme, &latest)
}

pub fn restore(root: PathBuf, settings: &serde_json::Map<String, Value>) -> Option<Theme> {
    if settings.get("thirdPartyThemesAccepted")?.as_bool() != Some(true) {
        return None;
    }
    let selected = settings.get("thirdPartyTheme")?;
    let theme = load(&root, selected["id"].as_str()?).ok()?;
    (selected["digest"] == theme.digest).then_some(theme)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_expanded_styles_before_allocating_repeated_image_payloads() {
        let images = BTreeMap::from([("bg.png".to_owned(), "x".repeat(1024 * 1024))]);
        assert!(inline_css("a{background:url(bg.png)}", &images).is_ok());
        let repeated = "a{background:url(bg.png)}".repeat(5);
        assert!(inline_css(&repeated, &images).is_err());
    }

    #[test]
    fn import_rejects_ambiguous_names_and_native_files_without_writing() {
        let root = std::env::temp_dir().join(format!("catstella-reject-{}", std::process::id()));
        let manifest = json!({"id":"demo","name":"Demo","css":"a.css"});
        let files = json!({"theme.json": STANDARD.encode(manifest.to_string()),"a.css":""});
        for path in [
            "A.css",
            "assets/../x.png",
            "assets/NUL.jpg",
            "x.bat",
            "a.ps1",
            "app.asar",
            "a.py",
            "a.exe",
        ] {
            let mut pack = files.clone();
            pack[path] = json!("");
            assert!(import(&root, &json!({"files":pack})).is_err(), "{path}");
            assert!(!root.exists());
        }
    }

    #[test]
    fn imports_only_static_members_and_checks_local_approval_and_upstream_metadata() {
        let root =
            std::env::temp_dir().join(format!("catstella-theme-fixture-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let sha = "a".repeat(64);
        let manifest = json!({"id":"neon","name":"Neon","css":"skin.css","script":"visual.js",
            "version":"1","sha256":sha,"sourceRepo":"https://github.com/test/neon","assets":["assets/bg.svg"]});
        let mut payload = json!({"externalAddons":true,"files":{
            "theme.json":STANDARD.encode(manifest.to_string()), "skin.css":STANDARD.encode("body{background:url(assets/bg.svg)}"),
            "visual.js":STANDARD.encode("onmessage = () => {};"), "assets/bg.svg":STANDARD.encode("<svg/>")
        }});
        payload["files"]["../outside.css"] = json!(STANDARD.encode("x"));
        assert!(import(&root, &payload).is_err());
        payload["files"]
            .as_object_mut()
            .unwrap()
            .remove("../outside.css");
        let summary = import(&root, &payload).unwrap();
        assert_eq!(
            summary["tags"],
            json!(["含前端动态脚本", "含外置扩展 / 改包说明"])
        );
        assert!(import(&root, &payload).is_err());
        assert!(load(&root, "../neon").is_err());
        let theme = load(&root, "neon").unwrap();
        assert!(theme.css.contains("data:image/svg+xml;base64,"));
        assert!(inline_css("@im/**/port 'evil.css';", &BTreeMap::new()).is_err());
        assert!(inline_css("body{background:url(//evil.invalid/a)}", &BTreeMap::new()).is_err());
        assert!(inline_css("body{background:image-set('out.png' 1x)}", &BTreeMap::new()).is_err());
        let release = json!({"tag_name":"v2","assets":[{"name":"neon.zip","digest":format!("sha256:{}", "b".repeat(64))}]});
        let result = compare_release(&theme, &release).unwrap();
        assert_eq!(result["versionChanged"], true);
        assert_eq!(result["shaChanged"], true);
        let author = json!({"thirdPartyThemesAccepted":true,"thirdPartyTheme":{"id":"neon","digest":theme.digest}});
        assert!(restore(root.clone(), author.as_object().unwrap()).is_some());
        fs::write(root.join("neon/visual.js"), "/* different */").unwrap();
        assert!(restore(root.clone(), author.as_object().unwrap()).is_none());
        let _ = fs::remove_dir_all(root);
    }
}
