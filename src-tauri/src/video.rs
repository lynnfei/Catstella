//! Desktop movies use an ordinary image pack as the fallback. Only the local
//! host receives the temporary playback URL. Never put it in settings or sync.
use crate::state::{RuntimeData, SharedApp};
use serde_json::json;
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
};
use tauri::ipc::{InvokeBody, Request};
use uuid::Uuid;

const MAX_BYTES: u64 = 512 * 1024 * 1024;
const CHUNK: usize = 1024 * 1024;
// At most one upload belongs to the settings window. Keep cancellation
// reachable during the blocking encode without holding the upload lock.
enum Pending {
    Copy(Import),
    Finishing(String, Arc<AtomicBool>),
}
impl Pending {
    fn id(&self) -> &str {
        match self {
            Self::Copy(job) => &job.id,
            Self::Finishing(id, _) => id,
        }
    }
}
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);

struct Import {
    id: String,
    dir: PathBuf,
    name: String,
    ext: String,
    size: u64,
    written: u64,
    compact: bool,
    cancelled: Arc<AtomicBool>,
}

impl Drop for Import {
    fn drop(&mut self) {
        // A successful atomic rename has already removed this staging path.
        for file in [
            "loop.webm",
            "loop.mp4",
            "compact.mp4",
            "cover.webp",
            "cover.jpg",
            "manifest.json",
        ] {
            let _ = fs::remove_file(self.dir.join(file));
        }
        let _ = fs::remove_dir(&self.dir);
    }
}

// Match Scarab's Shutter Encoder location on Windows. Resolve only known
// installations, never an executable next to a user-supplied wallpaper.
pub(crate) fn encoder() -> Option<PathBuf> {
    #[cfg(windows)]
    let paths =
        [PathBuf::from(std::env::var_os("ProgramFiles")?)
            .join("Shutter Encoder/Library/ffmpeg.exe")];
    #[cfg(not(windows))]
    let paths = [
        "/usr/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "/opt/homebrew/bin/ffmpeg",
    ]
    .map(PathBuf::from);
    paths.into_iter().find(|path| path.is_file())
}

// Work exclusively on the staged copy. Failure, timeout or a marginal saving
// leaves the source in place. Never publish a partial encode.
fn encode(item: &Import) -> io::Result<Option<u64>> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let Some(bin) = encoder() else {
        return Ok(None);
    };
    let dest = item.dir.join("compact.mp4");
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    // Preserve portrait orientation, aspect ratio and low source frame rates.
    let filter="scale=w='min(iw,if(gte(iw,ih),1920,1080))':h='min(ih,if(gte(iw,ih),1080,1920))':force_original_aspect_ratio=decrease:force_divisible_by=2,fps='min(30,source_fps)'";
    let demux = if item.ext == "mp4" { "mov" } else { "matroska" };
    let mut child = cmd
        .args([
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-n",
            "-protocol_whitelist",
            "file",
            "-f",
            demux,
            "-threads",
            "2",
            "-i",
        ])
        .arg(item.dir.join(format!("loop.{}", item.ext)))
        .args([
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-dn",
            "-map_metadata",
            "-1",
            "-filter_threads",
            "2",
            "-vf",
            filter,
            "-c:v",
            "libx264",
            "-threads",
            "3",
            "-preset",
            "veryfast",
            "-crf",
            "21",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
        ])
        .arg(&dest)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let start = Instant::now();
    let ok = loop {
        if let Some(status) = child.try_wait()? {
            break status.success();
        }
        if item.cancelled.load(Ordering::Relaxed)
            || start.elapsed() > Duration::from_secs(300)
            || fs::metadata(&dest).is_ok_and(|m| m.len() > item.size)
        {
            let _ = child.kill();
            let _ = child.wait();
            break false;
        }
        std::thread::sleep(Duration::from_millis(150));
    };
    if !ok {
        return Ok(None);
    }
    let size = dest.metadata()?.len();
    Ok((size > 0 && size <= item.size * 85 / 100).then_some(size))
}

pub fn cancel_pending() {
    cancel(&mut PENDING.lock().unwrap());
}
fn cancel(slot: &mut Option<Pending>) {
    if let Some(Pending::Finishing(_, flag)) = slot.take() {
        flag.store(true, Ordering::Relaxed);
    }
}

impl Import {
    fn begin(root: &Path, name: &str, size: u64) -> io::Result<Self> {
        let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        if !matches!(ext.as_str(), "webm" | "mp4") || !(12..=MAX_BYTES).contains(&size) {
            return Err(io::Error::other("请选择 512 MiB 以内的 MP4 或 WebM 视频"));
        }
        fs::create_dir_all(root)?;
        let id = format!("video-{}", Uuid::new_v4().simple());
        let dir = root.with_file_name(format!(".import-{id}"));
        fs::create_dir(&dir)?;
        Ok(Self {
            id,
            dir,
            name: name.chars().take(100).collect(),
            ext,
            size,
            written: 0,
            compact: false,
            cancelled: Arc::new(AtomicBool::new(false)),
        })
    }
    fn append(&mut self, offset: u64, bytes: &[u8]) -> io::Result<()> {
        if self.written != offset
            || bytes.is_empty()
            || bytes.len() > CHUNK
            || offset + bytes.len() as u64 > self.size
        {
            return Err(io::Error::other("视频分块大小或顺序错误"));
        }
        let path = self.dir.join(format!("loop.{}", self.ext));
        let mut file = if offset == 0 {
            let valid = match self.ext.as_str() {
                "mp4" => bytes.get(4..8) == Some(b"ftyp"),
                "webm" => bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]),
                _ => false,
            };
            if !valid {
                return Err(io::Error::other("视频格式与扩展名不符"));
            }
            File::create_new(path)?
        } else {
            File::options().append(true).open(path)?
        };
        file.write_all(bytes)?;
        self.written += bytes.len() as u64;
        Ok(())
    }
    fn finish(&self, root: &Path, cover: &[u8]) -> io::Result<u64> {
        if self.written != self.size
            || cover.len() > 4 * CHUNK
            || !crate::assets::probe_image(cover).is_some_and(|p| {
                matches!(p.mime, "image/jpeg" | "image/webp") && p.width.max(p.height) <= 1920
            })
        {
            return Err(io::Error::other("视频未传完或封面无效"));
        }
        let filename = if cover.starts_with(b"RIFF") {
            "cover.webp"
        } else {
            "cover.jpg"
        };
        let manifest = json!({"id": self.id, "name":format!("▶ {}", self.name),
            "file":filename, "revision":self.id});
        fs::write(self.dir.join(filename), cover)?;
        fs::write(self.dir.join("manifest.json"), manifest.to_string())?;
        let mut size = self.size;
        if self.compact {
            let dest = self.dir.join("compact.mp4");
            if let Ok(Some(bytes)) = encode(self) {
                fs::rename(dest, self.dir.join("loop.mp4"))?;
                if self.ext == "webm" {
                    fs::remove_file(self.dir.join("loop.webm"))?;
                }
                size = bytes;
            } else if dest.exists() {
                fs::remove_file(dest)?;
            }
        }
        if self.cancelled.load(Ordering::Relaxed) {
            return Err(io::Error::other("导入已取消"));
        }
        fs::rename(&self.dir, root.join(&self.id))?;
        Ok(size)
    }
}

#[tauri::command]
pub async fn wallpaper_upload(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<SharedApp>>,
    request: Request<'_>,
) -> Result<serde_json::Value, String> {
    if window.label() != "settings" {
        return Err("forbidden window".into());
    }
    let root = state.runtime.lock().unwrap().user_wallpapers_dir.clone();
    let header = |key: &str| request.headers().get(key).and_then(|s| s.to_str().ok());
    let (job, cover) = {
        let mut slot = PENDING.lock().unwrap();
        if let InvokeBody::Json(v) = request.body() {
            if v["action"] == "capabilities" {
                return Ok(json!({"compact":encoder().is_some()}));
            }
            if v["action"] == "start" {
                let mut upload = Import::begin(
                    &root,
                    v["name"].as_str().unwrap_or(""),
                    v["size"].as_u64().unwrap_or(0),
                )
                .map_err(|e| e.to_string())?;
                upload.compact = v["compact"] == true;
                let id = upload.id.clone();
                cancel(&mut slot);
                *slot = Some(Pending::Copy(upload));
                return Ok(json!(id));
            }
            if v["action"] == "abort" && slot.as_ref().is_some_and(|u| v["id"] == u.id()) {
                cancel(&mut slot);
                return Ok(json!(null));
            }
            return Err("无效的导入请求".into());
        }
        let InvokeBody::Raw(bytes) = request.body() else {
            return Err("缺少视频数据".into());
        };
        let Some(Pending::Copy(job)) = slot
            .as_mut()
            .filter(|u| Some(u.id()) == header("x-import-id"))
        else {
            return Err("导入会话已结束".into());
        };
        if let Some(offset) = header("x-offset") {
            job.append(offset.parse().map_err(|_| "无效的分块位置")?, bytes)
                .map_err(|e| e.to_string())?;
            return Ok(json!(null));
        }
        if bytes.len() > 4 * CHUNK {
            return Err("封面过大".into());
        }
        let next = Pending::Finishing(job.id.clone(), Arc::clone(&job.cancelled));
        let Some(Pending::Copy(job)) = slot.replace(next) else {
            unreachable!()
        };
        (job, bytes.clone())
    };
    let app = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let result = job.finish(&root, &cover);
        {
            let mut slot = PENDING.lock().unwrap();
            if slot.as_ref().is_some_and(|v| v.id() == job.id) {
                *slot = None;
            }
        }
        let size = result.map_err(|e| e.to_string())?;
        app.refresh_assets();
        Ok(json!({"id":job.id,"size":size}))
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn is_video_id(id: &str) -> bool {
    id.strip_prefix("video-")
        .is_some_and(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}
fn route(id: &str) -> String {
    static SESSION: OnceLock<Uuid> = OnceLock::new();
    format!(
        "/companion/wallpaper-video/{}/{id}",
        SESSION.get_or_init(Uuid::new_v4).simple()
    )
}
pub fn url(rt: &RuntimeData, id: &str) -> Option<String> {
    if !is_video_id(id) {
        return None;
    }
    Some(format!("http://127.0.0.1:{}{}", rt.bridge_port?, route(id)))
}
pub fn source(rt: &RuntimeData, path: &str) -> Option<(PathBuf, String)> {
    let id = rt.dream_skin.get("wallpaperId")?.as_str()?;
    (is_video_id(id) && path == route(id)).then(|| (rt.user_wallpapers_dir.clone(), id.to_owned()))
}

// Inclusive single byte range as requested by Chromium, including suffix seeks.
fn range(spec: &str, size: u64) -> Option<(u64, u64)> {
    let (first, last) = spec.strip_prefix("bytes=")?.split_once('-')?;
    let number = |s: &str| {
        if s.bytes().all(|b| b.is_ascii_digit()) {
            s.parse::<u64>().ok()
        } else {
            None
        }
    };
    if first.is_empty() {
        let count = number(last)?;
        return (count > 0).then(|| (size.saturating_sub(count), size - 1));
    }
    let start = number(first)?;
    let end = if last.is_empty() {
        size - 1
    } else {
        number(last)?.min(size - 1)
    };
    (start <= end).then_some((start, end))
}

pub fn serve(
    out: &mut impl Write,
    root: &Path,
    id: &str,
    spec: Option<&str>,
    head: bool,
) -> io::Result<()> {
    let movie = ["mp4", "webm"].into_iter().find_map(|ext| {
        if !is_video_id(id) {
            return None;
        }
        let path = root
            .join(id)
            .join(format!("loop.{ext}"))
            .canonicalize()
            .ok()?;
        if path.parent()? != root.canonicalize().ok()?.join(id) {
            return None;
        }
        let f = File::open(path).ok()?;
        let meta = f.metadata().ok()?;
        (meta.is_file() && (1..=MAX_BYTES).contains(&meta.len())).then_some((f, meta.len(), ext))
    });
    let Some((mut file, size, ext)) = movie else {
        return out.write_all(
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
    };
    let (start, end) = if let Some(spec) = spec {
        let Some((first, last)) = range(spec, size) else {
            return write!(out,"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        };
        write!(
            out,
            "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {first}-{last}/{size}\r\n"
        )?;
        (first, last)
    } else {
        out.write_all(b"HTTP/1.1 200 OK\r\n")?;
        (0, size - 1)
    };
    let count = end - start + 1;
    write!(out,"Content-Type: video/{ext}\r\nContent-Length: {count}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n")?;
    if !head {
        file.seek(SeekFrom::Start(start))?;
        io::copy(&mut file.take(count), out)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn video_rejects_invalid_chunks_and_aborts_cleanly() {
        let root = std::env::temp_dir()
            .join(Uuid::new_v4().to_string())
            .join("walls");
        assert!(Import::begin(&root, "image.gif", 123).is_err());
        assert!(Import::begin(&root, "large.mp4", MAX_BYTES + 1).is_err());
        let mut item = Import::begin(&root, "ok.mp4", 12).unwrap();
        assert!(item.append(0, b"invalid file").is_err());
        assert!(item.append(1, b"1234ftypabcd").is_err());
        item.append(0, b"1234ftyp").unwrap();
        assert!(item.append(8, b"12345").is_err());
        assert!(item.finish(&root, &[]).is_err());
        let dir = item.dir.clone();
        drop(item);
        assert!(!dir.exists());
        fs::remove_dir(&root).unwrap();
        fs::remove_dir(root.parent().unwrap()).unwrap();
    }
    #[test]
    fn video_compact_uses_local_encoder_when_available() {
        use std::process::Command;
        let Some(ff) = encoder() else { return };
        let root = std::env::temp_dir()
            .join(Uuid::new_v4().to_string())
            .join("walls");
        let mut item = Import::begin(&root, "example.mp4", 12).unwrap();
        let path = item.dir.join("loop.mp4");
        let status = Command::new(ff)
            .args([
                "-nostdin",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=320x240:rate=60",
                "-t",
                "1",
                "-c:v",
                "libx264",
                "-crf",
                "0",
                "-threads",
                "2",
            ])
            .arg(&path)
            .status()
            .unwrap();
        assert!(status.success());
        item.size = path.metadata().unwrap().len();
        item.written = item.size;
        item.compact = true;
        let mut webp = [0u8; 32];
        webp[0..4].copy_from_slice(b"RIFF");
        webp[8..16].copy_from_slice(b"WEBPVP8 ");
        webp[26..30].copy_from_slice(&[160, 0, 96, 0]);
        let saved = item.finish(&root, &webp).unwrap();
        assert!(
            saved > 0 && saved <= item.size * 85 / 100,
            "before {} after {}",
            item.size,
            saved
        );
        let dir = root.join(&item.id);
        assert_eq!(dir.join("loop.mp4").metadata().unwrap().len(), saved);
        eprintln!("{} -> {} bytes", item.size, saved);
        for f in ["cover.webp", "loop.mp4", "manifest.json"] {
            fs::remove_file(dir.join(f)).unwrap();
        }
        fs::remove_dir(dir).unwrap();
        fs::remove_dir(&root).unwrap();
        fs::remove_dir(root.parent().unwrap()).unwrap();
    }
    #[test]
    fn video_cancellation_reaches_background_worker() {
        let flag = Arc::new(AtomicBool::new(false));
        let mut slot = Some(Pending::Finishing("test".into(), flag.clone()));
        cancel(&mut slot);
        assert!(slot.is_none() && flag.load(Ordering::Relaxed));
    }
    #[test]
    fn video_selection_survives_restart_without_persisting_playback_url() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let open = || {
            SharedApp::new(
                dir.clone(),
                dir.join("skin"),
                dir.join("webview2"),
                None,
                false,
                "default".into(),
                String::new(),
                false,
                true,
                None,
                Vec::new(),
            )
        };
        let app = open();
        let storage = dir.join("skin/wallpapers");
        let mut item = Import::begin(&storage, "sample.mp4", 12).unwrap();
        item.append(0, b"1234ftypabcd").unwrap();
        let mut cover = [0u8; 32];
        cover[..11].copy_from_slice(&[255, 216, 255, 192, 0, 11, 8, 0, 96, 0, 160]);
        item.finish(&storage, &cover).unwrap();
        app.refresh_assets();
        let patch = json!({"wallpaperId":item.id,"slideshow":false});
        app.update_dream_skin_transactional(patch.as_object().unwrap())
            .unwrap();
        drop(app);
        let reopened = open();
        let snap = reopened.build_snapshot();
        assert_eq!(snap["dreamSkin"]["wallpaperId"], item.id);
        assert_eq!(snap["dreamSkin"]["slideshow"], false);
        let mut rt = reopened.runtime.lock().unwrap();
        rt.bridge_port = Some(3921);
        assert!(url(&rt, &item.id).unwrap().ends_with(&route(&item.id)));
        assert!(source(&rt, "/companion/wallpaper-video/untrusted").is_none());
        assert_eq!(source(&rt, &route(&item.id)).unwrap().1, item.id);
        let saved = fs::read_to_string(&rt.dream_skin_path).unwrap();
        assert!(!saved.contains("wallpaper-video/"));
        assert!(!snap.to_string().contains("wallpaper-video/"));
        rt.dream_skin.insert("wallpaperId".into(), json!("static"));
        assert!(source(&rt, &route(&item.id)).is_none());
        drop(rt);
        drop(reopened);
        // The directory is unique to this test, created by create_dir above.
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn video_pack_and_range_reads() {
        let root = std::env::temp_dir()
            .join(Uuid::new_v4().to_string())
            .join("walls");
        let mut item = Import::begin(&root, "test.webm", 12).unwrap();
        item.append(0, &[0x1a, 0x45, 0xdf, 0xa3]).unwrap();
        item.append(4, b"abcdefgh").unwrap();
        let mut jpeg = [0u8; 32];
        jpeg[..11].copy_from_slice(&[255, 216, 255, 192, 0, 11, 8, 0, 96, 0, 160]);
        item.finish(&root, &jpeg).unwrap();
        let pack = crate::assets::list_wallpaper_packs(None, &root);
        assert_eq!(pack.len(), 1);
        assert_eq!(pack[0].id, item.id);
        assert_eq!(pack[0].width, Some(160));
        assert!(!is_video_id("../other"));
        let mut out = Vec::new();
        serve(&mut out, &root, &item.id, Some("bytes=5-7"), false).unwrap();
        let partial = String::from_utf8(out).unwrap();
        assert!(partial.starts_with("HTTP/1.1 206"));
        assert!(partial.contains("Content-Range: bytes 5-7/12"));
        assert!(partial.ends_with("\r\n\r\nbcd"));
        for (spec, status, tail) in [
            (Some("bytes=-3"), "206", "fgh"),
            (Some("bytes=8-"), "206", "efgh"),
            (Some("bytes=12-"), "416", ""),
            (Some("bytes=7-5"), "416", ""),
            (None, "200", ""),
        ] {
            let mut out = Vec::new();
            serve(&mut out, &root, &item.id, spec, spec.is_none()).unwrap();
            let msg = String::from_utf8(out).unwrap();
            assert!(msg.starts_with(&format!("HTTP/1.1 {status}")));
            assert!(msg.ends_with(&format!("\r\n\r\n{tail}")));
        }
        for file in ["manifest.json", "cover.jpg", "loop.webm"] {
            fs::remove_file(root.join(&item.id).join(file)).unwrap();
        }
        fs::remove_dir(root.join(&item.id)).unwrap();
        fs::remove_dir(&root).unwrap();
        fs::remove_dir(root.parent().unwrap()).unwrap();
    }
}
