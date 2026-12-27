use crate::host_cdp::{discover_host, is_host_process_running, CdpClient, DiscoveredHost};
use crate::state::{now_ms, SharedApp};
use base64::{engine::general_purpose::STANDARD as B64, write::EncoderStringWriter};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub const SKIN_OWNER: &str = "catstella-tauri-host";
pub const LOC_OWNER: &str = "catstella-tauri-zh";

// installTheme chooses its palette from the native background once. During
// cold startup the document can be complete before the workbench CSS arrives.
// Recheck ownership at execution time. A different skin may have taken over since inspection.
const REMOVE_OWN_SKIN: &str = r#"window.__agyDreamSkinV2?.owner === "catstella-tauri-host" ? window.__agyDreamSkinV2.destroy() : null"#;

const REMOVE_NATIVE_LIGHT: &str = r#"window.__catstellaNativeLight?.owner === 'catstella-native-light-1' ? window.__catstellaNativeLight.remove() : null"#;

fn sync_native_light(c: &mut CdpClient, cur: &Value, active: bool) {
    let installed = cur["nativePreset"]["lit"] == true;
    if !active {
        if installed { let _ = c.evaluate(REMOVE_NATIVE_LIGHT, 2000); }
    } else if installed {
        let _ = c.evaluate("window.__catstellaNativeLight?.renew()", 2000);
    } else {
        let sampler = include_str!("../settings-hud/wallpaper-light.js");
        let body = include_str!("native-light.js");
        let _ = c.evaluate(&format!("(()=>{{{sampler}\n{body}\nreturn installNativeLight()}})()"), 3000);
    }
}

pub fn apply_native_preset(explicit_port: Option<u16>, choice: &Value) -> Result<Value, String> {
    static APPLY: Mutex<()> = Mutex::new(());
    let _guard = APPLY.try_lock().map_err(|_| "正在切换主题，请稍候")?;
    let primary = discover_host(explicit_port, false).and_then(|host| host.target)
        .ok_or("未连接反重力，请检查调试端口")?;
    let mut client = CdpClient::connect(&primary.web_socket_debugger_url, 4000)?;
    let body = include_str!("native-apply.js");
    client.evaluate(&format!("(async()=>{{{body}\nreturn applyNativePreset({choice});}})()"), 12000)
}

const INSPECT_SKIN_JS: &str = r#"(() => {
 const skin = window.__agyDreamSkinV2;
 const ours = skin?.owner === 'catstella-tauri-host';
 if (ours) skin.resumeWallpaper?.();
 const externalVisual = {
  agyMonitorWallpaper: Boolean(document.getElementById('agy-monitor-cdp-theme') || document.getElementById('agy-monitor-wp-backdrop')),
  agyMonitorHud: Boolean(document.getElementById('agy-monitor-native-hud') || document.getElementById('agy-monitor-cdp-hud')),
  powertoolsCustomCss: Boolean(document.getElementById('agy-powertools-custom-css'))
 };
  const mode = (document.body.matches('.dark,.dark-theme,.theme-dark') || document.documentElement.classList.contains('dark') || !!document.querySelector('#root > .dark, #root .h-full.w-full.dark')) ? 'dark' : 'light';
  const image = !!document.querySelector('img[src]:not([src=""])[data-testid="plugin-theme-chat-wallpaper"],img[src]:not([src=""])[data-testid="plugin-theme-home-wallpaper"],img[src]:not([src=""])[data-testid="plugin-theme-chat-column-wallpaper"]');
  const nativePreset = {active:image,mode,themeMode:null,lightPreset:null,darkPreset:null,name:null,id:null,plugin:null,lit:window.__catstellaNativeLight?.owner === 'catstella-native-light-1'};
  try {
    const clean = v => {
      const s = String(v || '').trim();
      return s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"' ? s.slice(1, -1).trim() : s;
    };
    const pluginFromUri = uri => {
      const m = String(uri || '').replace(/\\/g, '/').match(/\/plugins\/([^/]+)\//i);
      return m ? m[1] : '';
    };
    const readProviders = () => {
      const c = window.__catstellaHostThemeProviders;
      if (c && (c.themeCtx?.pluginThemeProvider?.getState || c.storageService?.get)) return c;
      const rootEl = document.getElementById('root') || document.body;
      const fk = rootEl && Object.keys(rootEl).find(k => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
      if (!fk || !rootEl[fk]) return null;
      const seen = new Set(), stack = [rootEl[fk]], out = { themeCtx: null, storageService: null };
      let steps = 0;
      while (stack.length && steps++ < 50000) {
        const f = stack.pop();
        if (!f || seen.has(f)) continue;
        seen.add(f);
        if (f.child) stack.push(f.child);
        if (f.sibling) stack.push(f.sibling);
        const val = f.memoizedProps && f.memoizedProps.value;
        if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
        if (!out.themeCtx && typeof val.pluginThemeProvider?.getState === 'function') out.themeCtx = val;
        if (!out.storageService && typeof val.core?.storageService?.get === 'function') out.storageService = val.core.storageService;
        if (out.themeCtx && out.storageService) break;
      }
      if (out.themeCtx || out.storageService) {
        if (out.themeCtx && out.storageService) window.__catstellaHostThemeProviders = { ...(window.__catstellaHostThemeProviders || {}), ...out };
        return out;
      }
      return null;
    };
    const host = readProviders();
    const tmEnum = host?.themeCtx?.themeModeProvider?.getState?.();
    if (tmEnum === 1) nativePreset.themeMode = 'system';
    else if (tmEnum === 2) nativePreset.themeMode = 'light';
    else if (tmEnum === 3) nativePreset.themeMode = 'dark';
    const isDefaultLabel = v => !v || /^(Default(?:\s+(?:Dark|Light))?|默认(?:深色|浅色)?)$/i.test(v);
    const readStore = key => {
      const fromSvc = host?.storageService?.get?.(key);
      if (fromSvc !== undefined && fromSvc !== null && String(fromSvc).trim() !== '') return String(fromSvc);
      return localStorage.getItem(key);
    };
    const ptAll = host?.themeCtx?.pluginThemeProvider?.getState?.() || {};
    const slotPreset = slot => {
      const live = clean(ptAll?.[slot]?.preset);
      if (live) return isDefaultLabel(live) ? '' : live;
      const st = clean(readStore('theme-preset-' + slot));
      return isDefaultLabel(st) ? '' : st;
    };
    nativePreset.lightPreset = slotPreset('light');
    nativePreset.darkPreset = slotPreset('dark');
    const ptPreset = clean(ptAll?.[mode]?.preset);
    const stored = clean(readStore('theme-preset-' + mode));
    const cacheRaw = readStore('jetski.pluginThemePresetCache.v1');
    const cache = cacheRaw ? JSON.parse(cacheRaw) : null;
    const entry = cache && cache[mode];
    const name = ptPreset || clean(entry?.name || entry?.label);
    const cachedId = clean(entry?.id || entry?.themeId);
    const plugin = clean(
      entry?.pluginDir || entry?.plugin || entry?.pluginName
      || pluginFromUri(entry?.chat?.uri || entry?.home?.uri || entry?.chatColumn?.uri)
    );
    const isDefault = !stored || /^(Default(?:\s+(?:Dark|Light))?|默认(?:深色|浅色)?)$/i.test(stored);
    if (ptPreset && !/^(Default(?:\s+(?:Dark|Light))?|默认(?:深色|浅色)?)$/i.test(ptPreset)) {
      nativePreset.active = true;
    } else if (!isDefault && (name && stored.toLowerCase() === name.toLowerCase() || cachedId && stored.toLowerCase() === cachedId.toLowerCase() || (stored && stored.includes(':')))) {
      nativePreset.active = true;
    }
    if (nativePreset.active) {
      nativePreset.name = name || (!isDefault ? stored : null) || null;
      nativePreset.id = cachedId || (!isDefault ? stored : null) || ptPreset || null;
      nativePreset.plugin = plugin || null;
    }
  } catch {}
 if (skin && !ours) return {ready:document.readyState,hydrated:false,themed:true,
  localTheme:!!window.__catstellaLocalVisualTheme,owner:skin.owner || 'external',appearance:false,externalVisual,nativePreset};
 const root = document.querySelector('#root,#app');
 const sheet = root?.querySelector('.agy-sheet');
 let hydrated = false;
 if (document.readyState === 'complete' && sheet?.getBoundingClientRect().width > 0) {
  if (skin?.status?.().applied) {
   hydrated = true;
  } else if (getComputedStyle(root).getPropertyValue('--background').trim()) {
   for (let node = root; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    const rgb = color.match(/[\d.]+/g)?.map(Number);
    if (!rgb || rgb.length < 3 || (rgb.length > 3 && rgb[3] < 1)) continue;
    const dark = root.closest('.dark,[data-theme="dark"]') || document.body.matches('.dark,.dark-theme,.theme-dark');
    hydrated = !dark || rgb.slice(0,3).reduce((a,b) => a+b,0) < 360;
    break;
   }
  }
 }
 return {ready:document.readyState,hydrated,themed:!!skin?.status?.().applied,
  localTheme:!!window.__catstellaLocalVisualTheme,
  owner:skin?.owner,appearance:typeof skin?.updateAppearance === 'function',externalVisual,nativePreset};
})()"#;

pub const THEME_JS_RAW: &str = include_str!("../../Antigravity-Dream-Skin/src/host/theme.cjs");
pub const LOCALIZE_JS_RAW: &str = include_str!("../../Antigravity-Dream-Skin/src/host/localize.cjs");
pub const ZH_CN_DICT_RAW: &str = include_str!(concat!(env!("OUT_DIR"), "/host-zh-CN.json"));

const APPEARANCE_KEYS: &[&str] = &[
    "chatTint",
    "chatOpacity",
    "replyOpacity",
    "opacity",
    "outputMode",
];

// Focus changes and full quota refreshes must parse the same control identically.
pub const EXTRACT_MODEL_INFO_JS: &str = include_str!("host-model.js");
pub const QUOTA_AND_MODEL_EVAL_JS: &str = concat!(
    "(async()=>{\n",
    include_str!("host-model.js"),
    r#"
function readHostQuota(){
 const empty=()=>({fiveHour:null,weekly:null,fiveHourReset:"",weeklyReset:""});
 const resetText=(desc,remainingFraction)=>{
  if(typeof remainingFraction==='number'&&remainingFraction>=1)return "满额";
  if(typeof desc!=='string')return "";
  const m=desc.match(/(?:resets?|refresh) in\s+([^.]+)/i);
  if(!m)return "";
  return m[1].replace(/\band\b/gi,'').replace(/\b(?:hours?|hrs?)\b/gi,'小时').replace(/\b(?:minutes?|mins?)\b/gi,'分钟').replace(/\b(?:seconds?|secs?)\b/gi,'秒').replace(/\bdays?\b/gi,'天').replace(/,/g,'').replace(/\s+/g,'').trim()+"后重置";
 };
 const isModelGroup=name=>typeof name==='string'&&(name.includes('Claude')||name.includes('GPT'));
 const collect=group=>{
  const channel=empty();
  for(const b of group?.buckets||[]){
   const value=b.remaining?.case==='remainingFraction'?b.remaining.value:null;
   const valid=typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1&&!b.disabled;
   const percent=valid?value*100:null;
   const reset=resetText(b.description,valid?value:undefined);
   const id=typeof b.bucketId==='string'?b.bucketId:'';
   if(id.includes('5h')){channel.fiveHour=percent;channel.fiveHourReset=reset;}
   else if(id.includes('weekly')){channel.weekly=percent;channel.weeklyReset=reset;}
  }
  return channel;
 };
 const result={...empty(),claudeGpt:empty(),fetchedAt:null};
 let gemini=null,geminiFallback=null,claude=null;
 const isGeminiFallbackGroup=g=>typeof g?.displayName==='string'&&/gemini/i.test(g.displayName)&&!isModelGroup(g.displayName)&&Array.isArray(g.buckets)&&g.buckets.length>0;
 const groups=typeof nY!=='undefined'&&Array.isArray(nY)?nY:typeof pY!=='undefined'&&Array.isArray(pY)?pY:[];
 for(const g of groups){
  if(!g)continue;
  if(g.displayName==='Gemini Models'&&!gemini)gemini=g;
  else if(isModelGroup(g.displayName)&&!claude)claude=g;
  else if(!geminiFallback&&isGeminiFallbackGroup(g))geminiFallback=g;
 }
 if(!gemini&&geminiFallback)gemini=geminiFallback;
 if(!gemini&&typeof document!=='undefined'){
  const seen=new Set();
  for(const el of document.querySelectorAll('[role=dialog] *')){
   let fiber=el[Object.keys(el).find(k=>k.startsWith('__reactFiber$'))];
   for(let i=0;fiber&&i<40;fiber=fiber.return,i++){
    if(seen.has(fiber))break;seen.add(fiber);
    for(let state=fiber.memoizedState,j=0;state&&j<80;state=state.next,j++){
     if(Array.isArray(state.memoizedState)){
      for(const g of state.memoizedState){
       if(!g)continue;
       if(g.displayName==='Gemini Models'&&!gemini)gemini=g;
       else if(isModelGroup(g.displayName)&&!claude)claude=g;
       else if(!geminiFallback&&isGeminiFallbackGroup(g))geminiFallback=g;
      }
     }
    }
   }
   if(gemini)break;
  }
  if(!gemini&&geminiFallback)gemini=geminiFallback;
 }
 if(!gemini&&!claude)return result;
 result.cacheAvailable=true;
 result.liveQuery=false;
 if(gemini)Object.assign(result,collect(gemini));
 if(claude)result.claudeGpt=collect(claude);
 const timestamp=typeof nY!=='undefined'&&Array.isArray(nY)&&typeof mFb==='number'?mFb:typeof jFb==='number'?jFb:null;
 if(typeof timestamp==='number'&&Number.isFinite(timestamp)&&timestamp>0&&timestamp<=Date.now()+60000)result.fetchedAt=timestamp;
 return result;
}
async function queryHostQuota(readCache){
 const empty=()=>({fiveHour:null,weekly:null,fiveHourReset:"",weeklyReset:""});
 const resetText=(desc,remainingFraction)=>{
  if(typeof remainingFraction==='number'&&remainingFraction>=1)return "满额";
  if(typeof desc!=='string')return "";
  const m=desc.match(/(?:resets?|refresh) in\s+([^.]+)/i);
  if(!m)return "";
  return m[1].replace(/\band\b/gi,'').replace(/\b(?:hours?|hrs?)\b/gi,'小时').replace(/\b(?:minutes?|mins?)\b/gi,'分钟').replace(/\b(?:seconds?|secs?)\b/gi,'秒').replace(/\bdays?\b/gi,'天').replace(/,/g,'').replace(/\s+/g,'').trim()+"后重置";
 };
 const isModelGroup=name=>typeof name==='string'&&(name.includes('Claude')||name.includes('GPT'));
 const collect=group=>{
  const channel=empty();
  for(const b of group?.buckets||[]){
   const value=b.remaining?.case==='remainingFraction'?b.remaining.value:null;
   const valid=typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1&&!b.disabled;
   const percent=valid?value*100:null;
   const reset=resetText(b.description,valid?value:undefined);
   const id=typeof b.bucketId==='string'?b.bucketId:'';
   if(id.includes('5h')){channel.fiveHour=percent;channel.fiveHourReset=reset;}
   else if(id.includes('weekly')){channel.weekly=percent;channel.weeklyReset=reset;}
  }
  return channel;
 };
 const seen=new Set();
 if(typeof document!=='undefined')for(const el of document.querySelectorAll('body *')){
  let fiber=el[Object.keys(el).find(k=>k.startsWith('__reactFiber$'))];
  for(;fiber&&!seen.has(fiber);fiber=fiber.return){
   seen.add(fiber);
   const service=fiber.memoizedProps?.value?.core?.cloudCodeService;
   if(typeof service?.retrieveUserQuotaSummary!=='function')continue;
   const response=await service.retrieveUserQuotaSummary(undefined,false);
   const groups=response?.response?.groups||[];
   const gemini=groups.find(g=>g?.displayName==='Gemini Models')||groups.find(g=>typeof g?.displayName==='string'&&/gemini/i.test(g.displayName)&&!isModelGroup(g.displayName)&&Array.isArray(g.buckets)&&g.buckets.length>0);
   if(!gemini)throw Error('Gemini quota group unavailable');
   const result=collect(gemini);
   result.cacheAvailable=true;
   result.liveQuery=true;
   result.fetchedAt=Date.now();
   result.claudeGpt=empty();
   const claude=groups.find(g=>isModelGroup(g.displayName));
   if(claude)result.claudeGpt=collect(claude);
   return result;
  }
 }
 return readCache();
}
return {modelInfo:extractModelInfo(),...(await queryHostQuota(readHostQuota))};
})()"#
);

struct WakeSignal {
    mu: Mutex<u64>,
    cv: Condvar,
}

impl WakeSignal {
    fn new() -> Self {
        Self {
            mu: Mutex::new(0),
            cv: Condvar::new(),
        }
    }

    fn notify(&self) {
        let mut seq = self.mu.lock().unwrap();
        *seq = seq.wrapping_add(1);
        self.cv.notify_all();
    }

    fn current(&self) -> u64 {
        *self.mu.lock().unwrap()
    }

    fn wait_for_change_or_timeout(&self, last_seq: &mut u64, timeout: Duration, stop: &AtomicBool) {
        let deadline = Instant::now() + timeout;
        let mut seq = self.mu.lock().unwrap();
        loop {
            if stop.load(Ordering::Relaxed) || *seq != *last_seq {
                *last_seq = *seq;
                return;
            }
            let now = Instant::now();
            if now >= deadline {
                return;
            }
            let slice = deadline.saturating_duration_since(now).min(Duration::from_millis(250));
            let (next_seq, _) = self.cv.wait_timeout(seq, slice).unwrap();
            seq = next_seq;
        }
    }
}

pub fn strip_cjs_export(src: &str) -> &str {
    let trimmed = src.trim_end();
    if let Some(pos) = trimmed.rfind("module.exports") {
        let before = &trimmed[..pos];
        if before.is_empty() || before.ends_with('\n') || before.ends_with(';') || before.ends_with('}') {
            return before.trim_end();
        }
    }
    trimmed
}

pub fn filter_localization_dict(raw_json: &str) -> Map<String, Value> {
    let mut out = Map::new();
    if let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(raw_json) {
        for (k, v) in obj {
            if !k.starts_with('$') {
                out.insert(k, v);
            }
        }
    }
    out
}

pub fn appearance_payload_from_skin(settings: &Map<String, Value>) -> Value {
    let output_mode = if settings.get("outputMode").and_then(|v| v.as_str()) == Some("glass") {
        "glass"
    } else {
        "transparent"
    };
    let chat_tint = settings
        .get("chatTint")
        .and_then(|v| v.as_str())
        .filter(|s| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit()))
        .unwrap_or("");
    let chat_opacity = settings
        .get("chatOpacity")
        .and_then(|v| v.as_f64())
        .filter(|n| n.is_finite())
        .map(|n| json!(n.clamp(0.0, 100.0)))
        .unwrap_or(Value::Null);
    let reply_opacity = settings
        .get("replyOpacity")
        .and_then(|v| v.as_f64())
        .filter(|n| n.is_finite())
        .map(|n| json!(n.clamp(0.0, 100.0)))
        .unwrap_or(Value::Null);
    let opacity = settings
        .get("opacity")
        .and_then(|v| v.as_f64())
        .filter(|n| n.is_finite())
        .unwrap_or(72.0)
        .clamp(0.0, 100.0)
        / 100.0;

    json!({
        "outputMode": output_mode,
        "chatTint": chat_tint,
        "chatOpacity": chat_opacity,
        "replyOpacity": reply_opacity,
        "opacity": opacity
    })
}

pub fn same_wallpaper_settings(previous: &Map<String, Value>, current: &Map<String, Value>) -> bool {
    let mut keys: HashSet<&str> = previous.keys().map(String::as_str).collect();
    keys.extend(current.keys().map(String::as_str));
    for k in keys {
        if APPEARANCE_KEYS.contains(&k) {
            continue;
        }
        if previous.get(k) != current.get(k) {
            return false;
        }
    }
    true
}

fn image_mime_for_file(path: &PathBuf, bytes: &[u8]) -> &'static str {
    if bytes.len() >= 4 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47 {
        return "image/png";
    }
    if bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xd8 {
        return "image/jpeg";
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return "image/webp";
    }
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        _ => "image/png",
    }
}

fn build_theme_install_expression(
    dream_skin: &Map<String, Value>,
    wallpaper_id: &str,
    wallpaper_path: &PathBuf,
) -> Result<String, String> {
    let read_error = |e| format!("读取壁纸失败: {e}");
    let file = fs::File::open(wallpaper_path).map_err(read_error)?;
    let size = file.metadata().map_err(read_error)?.len();
    let mut reader = BufReader::new(file.take(size));
    let mime = image_mime_for_file(wallpaper_path, reader.fill_buf().map_err(read_error)?);

    let theme_preset = match dream_skin.get("themePreset").and_then(|v| v.as_str()) {
        Some(p) if crate::dream_skin::THEME_PRESETS.contains(&p) => p,
        _ => "violet",
    };
    let app_json = appearance_payload_from_skin(dream_skin);
    let pos_x = dream_skin
        .get("positionX")
        .and_then(|v| v.as_f64())
        .unwrap_or(50.0)
        .clamp(0.0, 100.0);
    let pos_y = dream_skin
        .get("positionY")
        .and_then(|v| v.as_f64())
        .unwrap_or(50.0)
        .clamp(0.0, 100.0);
    let zoom = dream_skin
        .get("zoom")
        .and_then(|v| v.as_f64())
        .unwrap_or(1.0)
        .clamp(1.0, 2.0);
    let transition = if dream_skin.get("transition").and_then(|v| v.as_str()) == Some("none") {
        "none"
    } else {
        "fade"
    };
    let fit = match dream_skin.get("fit").and_then(|v| v.as_str()) {
        Some(f @ ("cover" | "contain" | "adaptive")) => f,
        _ => "adaptive",
    };
    let scrim = dream_skin
        .get("scrim")
        .and_then(|v| v.as_f64())
        .unwrap_or(6.0)
        .clamp(0.0, 60.0)
        / 100.0;

    let payload = json!({
        "version": 2,
        "owner": SKIN_OWNER,
        "wallpaperId": wallpaper_id,
        "videoUrl": dream_skin.get("_localVideo"),
        "themePreset": theme_preset,
        "outputMode": app_json["outputMode"],
        "chatTint": app_json["chatTint"],
        "chatOpacity": app_json["chatOpacity"],
        "replyOpacity": app_json["replyOpacity"],
        "opacity": app_json["opacity"],
        "positionX": pos_x,
        "positionY": pos_y,
        "zoom": zoom,
        "transition": transition,
        "fit": fit,
        "scrim": scrim
    });
    // The host needs a single data URI. Append directly to the expression
    // instead of keeping the raw image, encoded URI and JSON copies together.
    let body = strip_cjs_export(THEME_JS_RAW);
    let mut expr = if dream_skin.get("smartLight") == Some(&Value::Bool(true)) {
        let adapter = include_str!("../settings-hud/wallpaper-light.js");
        format!("((()=>{{{adapter}\n{body};return cfg=>createWallpaperLight().install(installTheme,cfg);}})())({payload}")
    } else {
        format!("((()=>{{{body};return installTheme;}})())({payload}")
    };
    if expr.pop() != Some('}') {
        return Err("主题配置格式无效".into());
    }
    expr.push_str(&format!(",\"image\":\"data:{mime};base64,"));
    let capacity = usize::try_from(size).ok()
        .and_then(|n| base64::encoded_len(n, true))
        .and_then(|n| n.checked_add(3))
        .ok_or("壁纸过大")?;
    expr.try_reserve_exact(capacity).map_err(|_| "壁纸过大")?;
    let mut encoder = EncoderStringWriter::from_consumer(&mut expr, &B64);
    let copied = std::io::copy(&mut reader, &mut encoder).map_err(read_error)?;
    encoder.into_inner();
    if copied != size {
        return Err("读取时壁纸文件已改变".into());
    }
    expr.push_str("\"})");
    Ok(expr)
}

fn build_localization_install_expression(dict: &Map<String, Value>) -> String {
    let body = strip_cjs_export(LOCALIZE_JS_RAW);
    let cfg = json!({
        "owner": LOC_OWNER,
        "preserveManagementPage": true,
        "dict": Value::Object(dict.clone())
    });
    format!("((()=>{{{body};return installLocalization;}})())({cfg})")
}

fn clamp_percent(v: Option<&Value>) -> Value {
    match v.and_then(|x| x.as_f64()) {
        Some(n) if n.is_finite() && (0.0..=100.0).contains(&n) => json!(n),
        _ => Value::Null,
    }
}

fn normalize_channel(c: Option<&Value>, prev: Option<&Value>) -> Value {
    let empty = || json!({ "fiveHour": null, "weekly": null, "fiveHourReset": "", "weeklyReset": "" });
    let src = c.or(prev).cloned().unwrap_or_else(empty);
    let five_hour = clamp_percent(src.get("fiveHour"));
    let weekly = clamp_percent(src.get("weekly"));
    let five_reset = src
        .get("fiveHourReset")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let week_reset = src
        .get("weeklyReset")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    json!({
        "fiveHour": five_hour,
        "weekly": weekly,
        "fiveHourReset": five_reset,
        "weeklyReset": week_reset
    })
}

fn set_skin_status<F: Fn() + Send + Sync + 'static>(
    state: &SharedApp,
    on_update: &F,
    next: Value,
) {
    let changed = {
        let mut rt = state.runtime.lock().unwrap();
        if rt.skin_status == next {
            false
        } else {
            rt.skin_status = next;
            true
        }
    };
    if changed {
        on_update();
    }
}

fn set_localization_status<F: Fn() + Send + Sync + 'static>(
    state: &SharedApp,
    on_update: &F,
    next: Value,
) {
    let changed = {
        let mut rt = state.runtime.lock().unwrap();
        if rt.localization_status == next {
            false
        } else {
            rt.localization_status = next;
            true
        }
    };
    if changed {
        on_update();
    }
}

fn set_host_quota<F: Fn() + Send + Sync + 'static>(
    state: &SharedApp,
    on_update: &F,
    next: Value,
) {
    let changed = {
        let mut rt = state.runtime.lock().unwrap();
        if rt.host_quota == next {
            false
        } else {
            rt.quota_forecast.observe(&next, now_ms());
            rt.host_quota = next;
            true
        }
    };
    if changed {
        on_update();
    }
}

fn read_focused_model_info(host: &DiscoveredHost) -> Option<Value> {
    let targets = if host.targets.len() > 1 {
        host.targets.as_slice()
    } else if let Some(ref t) = host.target {
        std::slice::from_ref(t)
    } else {
        return None;
    };
    if targets.is_empty() {
        return None;
    }
    if targets.len() == 1 {
        let mut c = CdpClient::connect(&targets[0].web_socket_debugger_url, 4000).ok()?;
        let expr = format!("({EXTRACT_MODEL_INFO_JS})()");
        let val = c.evaluate(&expr, 5000).ok()?;
        if val.get("modelName").and_then(|v| v.as_str()).is_some() {
            return Some(val);
        }
        return None;
    }
    let expr = format!(
        "(()=>{{const modelInfo=({EXTRACT_MODEL_INFO_JS})();return {{focused:typeof document!=='undefined'&&typeof document.hasFocus==='function'?document.hasFocus():false,modelInfo}};}})()"
    );
    let mut fallback: Option<Value> = None;
    for t in targets {
        let Ok(mut c) = CdpClient::connect(&t.web_socket_debugger_url, 4000) else {
            continue;
        };
        if let Ok(res) = c.evaluate(&expr, 5000) {
            if let Some(info) = res.get("modelInfo") {
                if info.get("modelName").and_then(|v| v.as_str()).is_some() {
                    if res.get("focused").and_then(|v| v.as_bool()) == Some(true) {
                        return Some(info.clone());
                    }
                    if fallback.is_none() {
                        fallback = Some(info.clone());
                    }
                }
            }
        }
    }
    fallback
}

pub struct HostOrchestrator {
    stop_flag: Arc<AtomicBool>,
    skin_wake: Arc<WakeSignal>,
    loc_wake: Arc<WakeSignal>,
    quota_wake: Arc<WakeSignal>,
    model_wake: Arc<WakeSignal>,
    last_forced_quota_ms: AtomicU64,
    handles: Mutex<Vec<JoinHandle<()>>>,
}

impl HostOrchestrator {
    pub fn start<F, P>(state: Arc<SharedApp>, explicit_port: Option<u16>, on_update: F, on_pie_action: P) -> Arc<Self>
    where
        F: Fn() + Send + Sync + 'static,
        P: Fn(crate::pie_menu::Action) + Send + Sync + 'static,
    {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let skin_wake = Arc::new(WakeSignal::new());
        let loc_wake = Arc::new(WakeSignal::new());
        let quota_wake = Arc::new(WakeSignal::new());
        let model_wake = Arc::new(WakeSignal::new());
        let cb = Arc::new(on_update);

        let mut handles = Vec::new();
        handles.push(spawn_quota_worker(
            Arc::clone(&state),
            explicit_port,
            Arc::clone(&stop_flag),
            Arc::clone(&quota_wake),
            Arc::clone(&cb),
        ));
        handles.push(spawn_model_worker(
            Arc::clone(&state),
            explicit_port,
            Arc::clone(&stop_flag),
            Arc::clone(&model_wake),
            Arc::clone(&cb),
        ));
        handles.push(spawn_skin_worker(
            Arc::clone(&state),
            explicit_port,
            Arc::clone(&stop_flag),
            Arc::clone(&skin_wake),
            Arc::clone(&cb),
            on_pie_action,
        ));
        handles.push(spawn_localization_worker(
            Arc::clone(&state),
            explicit_port,
            Arc::clone(&stop_flag),
            Arc::clone(&loc_wake),
            Arc::clone(&cb),
        ));

        Arc::new(Self {
            stop_flag,
            skin_wake,
            loc_wake,
            quota_wake,
            model_wake,
            last_forced_quota_ms: AtomicU64::new(0),
            handles: Mutex::new(handles),
        })
    }

    pub fn notify_settings_changed(&self) {
        self.skin_wake.notify();
        self.loc_wake.notify();
    }

    pub fn trigger_quota_refresh(&self) {
        self.last_forced_quota_ms.store(now_ms(), Ordering::Relaxed);
        self.quota_wake.notify();
        self.model_wake.notify();
    }

    pub fn trigger_quota_refresh_debounced(&self) {
        let now = now_ms();
        let prev = self.last_forced_quota_ms.load(Ordering::Relaxed);
        if now.saturating_sub(prev) < 3000 {
            return;
        }
        if self
            .last_forced_quota_ms
            .compare_exchange(prev, now, Ordering::AcqRel, Ordering::Relaxed)
            .is_ok()
        {
            self.quota_wake.notify();
        }
    }

    pub fn trigger_model_refresh(&self) {
        self.model_wake.notify();
    }

    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::Relaxed);
        self.skin_wake.notify();
        self.loc_wake.notify();
        self.quota_wake.notify();
        self.model_wake.notify();
        let handles: Vec<JoinHandle<()>> = self.handles.lock().unwrap().drain(..).collect();
        for h in handles {
            let _ = h.join();
        }
    }
}

fn spawn_model_worker<F: Fn() + Send + Sync + 'static>(
    state: Arc<SharedApp>,
    explicit_port: Option<u16>,
    stop: Arc<AtomicBool>,
    wake: Arc<WakeSignal>,
    on_update: Arc<F>,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let mut wake_seq = wake.current();
        while !stop.load(Ordering::Relaxed) {
            let is_host = state.runtime.lock().unwrap().foreground_kind == "host";
            let woken = wake.current() != wake_seq;
            if is_host || woken {
                if let Some(host) = discover_host(explicit_port, false) {
                    if let Some(next_info) = read_focused_model_info(&host) {
                        let changed = {
                            let mut rt = state.runtime.lock().unwrap();
                            let prev = rt.host_quota.get("modelInfo").cloned();
                            if prev.as_ref() != Some(&next_info) {
                                if let Some(obj) = rt.host_quota.as_object_mut() {
                                    obj.insert("modelInfo".into(), next_info);
                                    true
                                } else {
                                    false
                                }
                            } else {
                                false
                            }
                        };
                        if changed {
                            on_update();
                        }
                    }
                }
            }
            let delay_ms = if is_host { 2_500 } else { 15_000 };
            wake.wait_for_change_or_timeout(&mut wake_seq, Duration::from_millis(delay_ms), &stop);
        }
    })
}

// One socket per quota worker. CdpClient::drop closes discarded connections.
fn query_quota<T>(
    cached: &mut Option<T>,
    connect: impl Fn() -> Result<T, String>,
    evaluate: impl Fn(&mut T) -> Result<Value, String>,
) -> Result<Value, String> {
    if let Some(mut client) = cached.take() {
        let started = Instant::now();
        match evaluate(&mut client) {
            Ok(sample) => {
                *cached = Some(client);
                return Ok(sample);
            }
            Err(error) if started.elapsed() >= Duration::from_secs(1) => return Err(error),
            Err(_) => {} // Reconnect once after an immediate failure on a reused socket.
        }
    }
    let mut client = connect()?;
    let sample = evaluate(&mut client)?;
    *cached = Some(client);
    Ok(sample)
}

fn spawn_quota_worker<F: Fn() + Send + Sync + 'static>(
    state: Arc<SharedApp>,
    explicit_port: Option<u16>,
    stop: Arc<AtomicBool>,
    wake: Arc<WakeSignal>,
    on_update: Arc<F>,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let mut wake_seq = wake.current();
        let mut host_identity: Option<String> = None;
        let mut sample_at: Option<u64> = None;
        let mut last_cache_sig: Option<String> = None;
        let mut last_cache_obs: Option<u64> = None;
        let mut quota_client = None;
        let mut failures: u32 = 0;

        while !stop.load(Ordering::Relaxed) {
            let found = discover_host(explicit_port, false);
            if found.as_ref().and_then(|host| host.target.as_ref()).is_none() {
                quota_client = None;
            }
            let mut ready = false;
            let prev_quota = state.runtime.lock().unwrap().host_quota.clone();

            if let Some(ref host) = found {
                if let Some(ref primary) = host.target {
                    let ws_url = primary.web_socket_debugger_url.clone();
                    let reset_identity = host_identity.as_ref().is_some_and(|h| h != &ws_url);
                    host_identity = Some(ws_url.clone());

                    let mut working = if reset_identity {
                        state.runtime.lock().unwrap().quota_forecast.clear();
                        sample_at = None;
                        last_cache_sig = None;
                        last_cache_obs = None;
                        json!({
                            "status": "querying",
                            "fiveHour": null,
                            "weekly": null,
                            "fiveHourReset": "",
                            "weeklyReset": "",
                            "claudeGpt": { "fiveHour": null, "weekly": null, "fiveHourReset": "", "weeklyReset": "" },
                            "modelInfo": null,
                            "fetchedAt": null,
                            "online": true
                        })
                    } else {
                        let mut p = prev_quota.clone();
                        if let Some(obj) = p.as_object_mut() {
                            obj.insert("status".into(), json!("querying"));
                        }
                        p
                    };

                    if reset_identity {
                        quota_client = None;
                    }
                    match query_quota(
                        &mut quota_client,
                        || CdpClient::connect(&ws_url, 4000),
                        |client| client.evaluate(QUOTA_AND_MODEL_EVAL_JS, 15000),
                    ) {
                        Ok(sample) => {
                            let mut next_model = sample
                                .get("modelInfo")
                                .filter(|m| m.get("modelName").and_then(|v| v.as_str()).is_some())
                                .cloned();

                            if host.targets.len() > 1 {
                                if let Some(focused) = read_focused_model_info(host) {
                                    next_model = Some(focused);
                                }
                            }

                            let cache_ok = sample
                                .get("cacheAvailable")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false);

                            if !cache_ok {
                                let merged_model = next_model
                                    .or_else(|| working.get("modelInfo").cloned())
                                    .unwrap_or(Value::Null);
                                if let Some(obs) = sample_at {
                                    let stale = now_ms().saturating_sub(obs) >= 300_000;
                                    working = json!({
                                        "status": "unsupported-or-initializing",
                                        "fiveHour": working.get("fiveHour").cloned().unwrap_or(Value::Null),
                                        "weekly": working.get("weekly").cloned().unwrap_or(Value::Null),
                                        "fiveHourReset": working.get("fiveHourReset").cloned().unwrap_or_else(|| json!("")),
                                        "weeklyReset": working.get("weeklyReset").cloned().unwrap_or_else(|| json!("")),
                                        "claudeGpt": normalize_channel(None, working.get("claudeGpt")),
                                        "modelInfo": merged_model,
                                        "online": true,
                                        "cached": true,
                                        "stale": stale,
                                        "fiveHourStale": stale,
                                        "weeklyStale": stale,
                                        "liveQuery": false,
                                        "observedAt": obs,
                                        "fetchedAt": working.get("fetchedAt").cloned().unwrap_or(Value::Null)
                                    });
                                } else {
                                    working = json!({
                                        "status": "unsupported-or-initializing",
                                        "fiveHour": null,
                                        "weekly": null,
                                        "fiveHourReset": "",
                                        "weeklyReset": "",
                                        "claudeGpt": normalize_channel(None, working.get("claudeGpt")),
                                        "modelInfo": merged_model,
                                        "fetchedAt": null,
                                        "liveQuery": false,
                                        "fiveHourStale": true,
                                        "weeklyStale": true,
                                        "online": true
                                    });
                                }
                            } else {
                                let now = now_ms();
                                let is_live = sample.get("liveQuery").and_then(Value::as_bool) == Some(true);
                                let fh = clamp_percent(sample.get("fiveHour"));
                                let wk = clamp_percent(sample.get("weekly"));
                                let claude = normalize_channel(sample.get("claudeGpt"), None);
                                let fh_reset = sample.get("fiveHourReset").and_then(|v| v.as_str()).unwrap_or("");
                                let wk_reset = sample.get("weeklyReset").and_then(|v| v.as_str()).unwrap_or("");
                                ready = fh.is_number() || wk.is_number()
                                    || claude["fiveHour"].is_number() || claude["weekly"].is_number();
                                let fetched_ts = sample
                                    .get("fetchedAt")
                                    .and_then(Value::as_u64)
                                    .filter(|ts| *ts > 0 && *ts <= now + 60_000);
                                let (effective_obs, is_cached, is_stale) = if is_live {
                                    if ready {
                                        sample_at = Some(now);
                                        last_cache_sig = None;
                                        last_cache_obs = Some(now);
                                    }
                                    (sample_at, false, false)
                                } else {
                                    // Host cache read: never extend freshness on repeated identical readings!
                                    let sig = format!("{fh}|{wk}|{fh_reset}|{wk_reset}|{claude}");
                                    let obs = if let Some(ts) = fetched_ts {
                                        last_cache_sig = Some(sig);
                                        last_cache_obs = Some(ts);
                                        Some(ts)
                                    } else if last_cache_sig.as_deref() == Some(sig.as_str()) {
                                        last_cache_obs
                                    } else {
                                        last_cache_sig = Some(sig);
                                        let stamp = ready.then_some(now);
                                        last_cache_obs = stamp;
                                        stamp
                                    };
                                    if let Some(ts) = obs {
                                        sample_at = Some(ts);
                                    }
                                    let stale = obs.is_none_or(|ts| now.saturating_sub(ts) >= 300_000);
                                    (obs, true, stale)
                                };
                                let five_stale = is_stale || (!fh.is_number() && !claude["fiveHour"].is_number());
                                let week_stale = is_stale || (!wk.is_number() && !claude["weekly"].is_number());
                                working = json!({
                                    "status": if ready { "ready" } else { "quota-unavailable" },
                                    "fiveHour": fh,
                                    "weekly": wk,
                                    "fiveHourReset": fh_reset,
                                    "weeklyReset": wk_reset,
                                    "claudeGpt": claude,
                                    "modelInfo": next_model.or_else(|| working.get("modelInfo").cloned()).unwrap_or(Value::Null),
                                    "cached": is_cached,
                                    "stale": is_stale,
                                    "fiveHourStale": five_stale,
                                    "weeklyStale": week_stale,
                                    "liveQuery": is_live,
                                    "observedAt": effective_obs,
                                    "fetchedAt": fetched_ts,
                                    "online": true
                                });
                            }
                        }
                        Err(_) => {
                            if let Some(obj) = working.as_object_mut() {
                                obj.insert("status".into(), json!("query-failed"));
                                obj.insert("online".into(), json!(false));
                                obj.insert("cached".into(), json!(true));
                                obj.insert("stale".into(), json!(true));
                                obj.insert("fiveHourStale".into(), json!(true));
                                obj.insert("weeklyStale".into(), json!(true));
                                obj.insert("liveQuery".into(), json!(false));
                            }
                        }
                    }

                    set_host_quota(&state, on_update.as_ref(), working);
                }
            } else {
                let running = is_host_process_running();
                let mut offline = prev_quota.clone();
                if let Some(obj) = offline.as_object_mut() {
                    obj.insert(
                        "status".into(),
                        json!(if running { "cdp-disabled" } else { "waiting-host" }),
                    );
                    obj.insert("online".into(), json!(false));
                    obj.insert("cached".into(), json!(true));
                    obj.insert("stale".into(), json!(true));
                    obj.insert("fiveHourStale".into(), json!(true));
                    obj.insert("weeklyStale".into(), json!(true));
                    obj.insert("liveQuery".into(), json!(false));
                }
                set_host_quota(&state, on_update.as_ref(), offline);
            }

            failures = if ready { 0 } else { failures.saturating_add(1).min(5) };
            let is_host = state.runtime.lock().unwrap().foreground_kind == "host";
            let delay_ms = if ready {
                if is_host {
                    10_000u64
                } else {
                    20_000u64
                }
            } else {
                let exp = 1u64 << failures.saturating_sub(1);
                (3_000u64 * exp).min(30_000)
            };
            wake.wait_for_change_or_timeout(&mut wake_seq, Duration::from_millis(delay_ms), &stop);
        }
    })
}

fn apply_theme_to_client(
    client: &mut CdpClient,
    dream_skin: &Map<String, Value>,
    wallpaper_id: &str,
    wallpaper_path: &PathBuf,
    prev_skin: Option<&Map<String, Value>>,
    cur_themed: bool,
    cur_appearance: bool,
) -> Result<Value, String> {
    if cur_themed
        && cur_appearance
        && prev_skin.is_some_and(|prev| same_wallpaper_settings(prev, dream_skin))
    {
        let app_payload = appearance_payload_from_skin(dream_skin);
        let expr = if dream_skin.get("smartLight") == Some(&Value::Bool(true)) {
            format!("(()=>{{const s=window.__agyDreamSkinV2,p={app_payload};if(typeof s.catstellaDim==='function')p.opacity=s.catstellaDim(p.opacity);return s.updateAppearance(p);}})()")
        } else {
            format!("window.__agyDreamSkinV2.updateAppearance({app_payload})")
        };
        return client.evaluate(&expr, 10_000);
    }
    let expr = build_theme_install_expression(dream_skin, wallpaper_id, wallpaper_path)?;
    client.evaluate(&expr, 20_000)
}

const REMOVE_LOCAL_THEME: &str = "(() => { window.__catstellaLocalVisualTheme?.remove(); return !window.__catstellaLocalVisualTheme; })()";

fn remove_local_theme(client: &mut CdpClient) -> bool {
    client.evaluate(REMOVE_LOCAL_THEME, 3000).is_ok_and(|value| value == true)
}

// A detached Dream Skin can still own observers that remount it later.
fn pause_builtin(client: &mut CdpClient, applied: bool, owner: &str) -> bool {
    if owner != SKIN_OWNER {
        return !applied && owner.is_empty();
    }
    client.evaluate(REMOVE_OWN_SKIN, 7000)
        .is_ok_and(|result| result["removed"] == true)
}

fn activate_local_theme(client: &mut CdpClient, theme: &crate::third_party::Theme) -> Result<bool, String> {
    let digest = json!(theme.digest);
    let renew = format!(
        "(() => {{ const t = window.__catstellaLocalVisualTheme; if (t?.digest !== {digest} || !t.connected?.()) return false; t.renew(); return true; }})()"
    );
    if client.evaluate(&renew, 3000)? == true { return Ok(true); }
    Ok(client.evaluate(&theme.expression(), 10_000)? == digest)
}

fn sync_pie(
    state: &SharedApp,
    client: &mut CdpClient,
    link: &mut crate::pie_menu::Link,
    config: Option<&Value>,
    on_action: &impl Fn(crate::pie_menu::Action),
) {
    if let Some(events) = link.sync(config, |expression| client.evaluate(expression, 3000)) {
        for (model, thinking) in events.observed {
            let _ = state.remember_pie_thinking(model, thinking);
        }
        for action in events.actions { on_action(action); }
    }
}

fn spawn_skin_worker<F, P>(
    state: Arc<SharedApp>,
    explicit_port: Option<u16>,
    stop: Arc<AtomicBool>,
    wake: Arc<WakeSignal>,
    on_update: Arc<F>,
    on_pie_action: P,
) -> JoinHandle<()>
where
    F: Fn() + Send + Sync + 'static,
    P: Fn(crate::pie_menu::Action) + Send + Sync + 'static,
{
    thread::spawn(move || {
        let mut wake_seq = wake.current();
        let mut primary_url: Option<String> = None;
        let mut client: Option<CdpClient> = None;
        let mut primary_pie = crate::pie_menu::Link::default();
        let mut extra_pies = HashMap::<String, crate::pie_menu::Link>::new();
        let mut primary_applied_skin: Option<Map<String, Value>> = None;
        let mut primary_local = false;
        let mut extra_local = HashSet::new();
        let mut extra_clients: HashMap<String, (CdpClient, Option<Map<String, Value>>)> =
            HashMap::new();

        while !stop.load(Ordering::Relaxed) {
            let (dream_skin, wallpaper_id, wallpaper_path, local_theme, pie_config) = {
                let rt = state.runtime.lock().unwrap();
                let wid = rt
                    .dream_skin
                    .get("wallpaperId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("gemini-character-sheet-v1")
                    .to_string();
                let wp = crate::assets::resolve_wallpaper_file(&rt.wallpapers, Some(&wid), &wid, "");
                let mut skin = rt.dream_skin.clone();
                skin.remove("_localVideo");
                if let Some(url) = crate::video::url(&rt, &wid) {
                    skin.insert("_localVideo".into(), Value::String(url));
                }
                (skin, wid, wp, rt.third_party_theme.clone(), crate::pie_menu::config(&rt.settings))
            };
            let enabled = dream_skin
                .get("enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);

            let mut found_targets = Vec::new();
            let mut connected_ok = false;

            if client.as_ref().is_none_or(CdpClient::is_closed) {
                client = None;
                primary_url = None;
                primary_applied_skin = None;
                primary_pie.disconnected();
                if let Some(found) = discover_host(explicit_port, false) {
                    if let Some(ref primary) = found.target {
                        if let Ok(c) = CdpClient::connect(&primary.web_socket_debugger_url, 4000) {
                            primary_url = Some(primary.web_socket_debugger_url.clone());
                            client = Some(c);
                            found_targets = found.targets;
                        }
                    }
                } else {
                    let running = is_host_process_running();
                    set_skin_status(
                        &state,
                        on_update.as_ref(),
                        if running {
                            json!({
                                "connected": false,
                                "applied": false,
                                "reason": "cdp-disabled",
                                "message": "Antigravity 已运行但未开启本地调试通道（v2.33+ 默认关闭），请配置快捷方式后重启 Antigravity"
                            })
                        } else {
                            json!({
                                "connected": false,
                                "applied": false,
                                "reason": "host-offline",
                                "message": "请先打开 Antigravity，检测到后自动连接"
                            })
                        },
                    );
                }
            } else if let Some(found) = discover_host(explicit_port, false) {
                found_targets = found.targets;
            }

            if let Some(ref mut c) = client {
                sync_pie(&state, c, &mut primary_pie, pie_config.as_ref(), &on_pie_action);
                match c.evaluate(INSPECT_SKIN_JS, 7000) {
                    Ok(cur) => {
                        connected_ok = true;
                        let cur_themed = cur.get("themed").and_then(|v| v.as_bool()).unwrap_or(false);
                        let cur_owner = cur.get("owner").and_then(|v| v.as_str()).unwrap_or("");
                        let cur_app = cur.get("appearance").and_then(|v| v.as_bool()).unwrap_or(false);
                        let ext_console_wall = cur
                            .pointer("/externalVisual/agyMonitorWallpaper")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        let follow_native = dream_skin.get("followNativePreset").and_then(|v| v.as_bool()).unwrap_or(true);
                        let native_preset_active = cur.pointer("/nativePreset/active").and_then(|v| v.as_bool()).unwrap_or(false);
                        let native_preset_name = cur.pointer("/nativePreset/name").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let native_preset_id = cur.pointer("/nativePreset/id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let native_preset_plugin = cur.pointer("/nativePreset/plugin").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let native_mode = cur.pointer("/nativePreset/mode").cloned().unwrap_or(Value::Null);
                        let native_theme_mode = cur.pointer("/nativePreset/themeMode").cloned().unwrap_or(Value::Null);
                        let native_light_preset = cur.pointer("/nativePreset/lightPreset").cloned().unwrap_or(Value::Null);
                        let native_dark_preset = cur.pointer("/nativePreset/darkPreset").cloned().unwrap_or(Value::Null);
                        let local_theme = local_theme.as_ref().filter(|_| !(follow_native && native_preset_active));
                        let light_enabled = dream_skin.get("liveThemeLight").and_then(Value::as_bool).unwrap_or(false)
                            && native_preset_active && (follow_native || (!enabled && local_theme.is_none()))
                            && cur.pointer("/externalVisual/agyMonitorWallpaper") != Some(&Value::Bool(true));
                        sync_native_light(c, &cur, light_enabled);
                        // A fresh connection can inherit a lease from an earlier connection.
                        primary_local |= cur["localTheme"] == true;
                        if local_theme.is_none() && primary_local && remove_local_theme(c) {
                            primary_local = false;
                        }
                        if let Some(theme) = local_theme {
                            primary_applied_skin = None;
                            let foreign = (cur_themed || !cur_owner.is_empty()) && cur_owner != SKIN_OWNER;
                            let ready = pause_builtin(c, cur_themed, cur_owner);
                            let mut applied = false;
                            if ready {
                                // Remember an attempted install even if its response was lost.
                                primary_local = true;
                                applied = activate_local_theme(c, theme).unwrap_or(false);
                            } else if primary_local && remove_local_theme(c) {
                                primary_local = false;
                            }
                            set_skin_status(&state, on_update.as_ref(), json!({
                                "connected": true, "applied": applied, "reason": Value::Null,
                                "message": if applied { "已应用本地第三方主题 · 内置皮肤已暂停" }
                                    else if foreign { "宿主皮肤由另一实例管理" } else { "正在等待本地主题应用" }
                            }));
                        } else if primary_local {
                            // Cleanup must succeed before restarting the built-in theme.
                            primary_applied_skin = None;
                        } else if !enabled && !(follow_native && native_preset_active) {
                            if cur_owner == SKIN_OWNER {
                                let _ = c.evaluate(REMOVE_OWN_SKIN, 7000);
                            }
                            primary_applied_skin = None;
                            set_skin_status(
                                &state,
                                on_update.as_ref(),
                                json!({
                                    "connected": true,
                                    "applied": false,
                                    "reason": Value::Null,
                                    "nativePresetActive": native_preset_active,
                                    "nativePreset": if native_preset_active && !native_preset_name.is_empty() { json!(native_preset_name) } else { Value::Null },
                                    "nativePresetId": if native_preset_active && !native_preset_id.is_empty() { json!(native_preset_id) } else { Value::Null },
                                    "nativePresetPlugin": if native_preset_active && !native_preset_plugin.is_empty() { json!(native_preset_plugin) } else { Value::Null },
                                    "nativeMode": native_mode,
                                    "nativeThemeMode": native_theme_mode,
                                    "nativeLightPreset": native_light_preset,
                                    "nativeDarkPreset": native_dark_preset,
                                    "message": if cur_themed && !cur_owner.is_empty() && cur_owner != SKIN_OWNER {
                                        "已连接 · 当前实例未启用，另一个皮肤实例正在运行"
                                    } else if ext_console_wall {
                                        "已连接 · 沿用外部外观（AGY Console 壁纸运行中）"
                                    } else if native_preset_active {
                                        "已连接 · 原生 /theme 预设运行中"
                                    } else {
                                        "已连接 · 皮肤已关闭，宿主恢复原样"
                                    }
                                }),
                            );
                        } else if ext_console_wall {
                            // Yield built-in Dream Skin automatically when AGY Console wallpaper is live to avoid double wallpaper.
                            if cur_owner == SKIN_OWNER {
                                let _ = c.evaluate(REMOVE_OWN_SKIN, 7000);
                            }
                            primary_applied_skin = None;
                            set_skin_status(
                                &state,
                                on_update.as_ref(),
                                json!({
                                    "connected": true,
                                    "applied": false,
                                    "reason": "external-visual-conflict",
                                    "externalVisualConflict": "agy-monitor-wallpaper",
                                    "message": "检测到 AGY Console 壁纸运行中，猫星皮肤已自动退让避免双层叠加"
                                }),
                            );
                        } else if follow_native && native_preset_active {
                            if cur_owner == SKIN_OWNER {
                                let _ = c.evaluate(REMOVE_OWN_SKIN, 7000);
                            }
                            primary_applied_skin = None;
                            let label = if native_preset_name.is_empty() { "原生主题".to_string() } else { native_preset_name.clone() };
                            set_skin_status(
                                &state,
                                on_update.as_ref(),
                                json!({
                                    "connected": true,
                                    "applied": false,
                                    "reason": "native-preset-follow",
                                    "nativePresetActive": true,
                                    "nativePreset": native_preset_name,
                                    "nativePresetId": if !native_preset_id.is_empty() { json!(native_preset_id) } else { Value::Null },
                                    "nativePresetPlugin": if !native_preset_plugin.is_empty() { json!(native_preset_plugin) } else { Value::Null },
                                    "nativeMode": native_mode,
                                    "nativeThemeMode": native_theme_mode,
                                    "nativeLightPreset": native_light_preset,
                                    "nativeDarkPreset": native_dark_preset,
                                    "message": format!("检测到 Antigravity 原生 Preset「{label}」运行中，CDP 皮肤已自动避让；切回 Default 预设后自动恢复")
                                }),
                            );
                        } else if cur_themed && !cur_owner.is_empty() && cur_owner != SKIN_OWNER {
                            set_skin_status(
                                &state,
                                on_update.as_ref(),
                                json!({
                                    "connected": true,
                                    "applied": false,
                                    "reason": Value::Null,
                                    "message": "已连接 · 皮肤由另一个运行实例管理"
                                }),
                            );
                        } else if cur.get("hydrated").and_then(Value::as_bool) != Some(true) {
                            primary_applied_skin = None;
                            set_skin_status(&state, on_update.as_ref(), json!({
                                "connected": true, "applied": false, "reason": "workbench-loading",
                                "message": "等待 Antigravity 工作台与主题加载完成"
                            }));
                        } else if !cur_themed
                            || primary_applied_skin.as_ref() != Some(&dream_skin)
                        {
                            if let Some(ref wp) = wallpaper_path {
                                match apply_theme_to_client(
                                    c,
                                    &dream_skin,
                                    &wallpaper_id,
                                    wp,
                                    primary_applied_skin.as_ref(),
                                    cur_themed,
                                    cur_app,
                                ) {
                                    Ok(res) => {
                                        let applied = res
                                            .get("applied")
                                            .and_then(|v| v.as_bool())
                                            .unwrap_or(false);
                                        primary_applied_skin = applied.then(|| dream_skin.clone());
                                        let mut status_obj = res.as_object().cloned().unwrap_or_default();
                                        status_obj.insert("connected".into(), json!(true));
                                        status_obj.insert("reason".into(), Value::Null);
                                        status_obj.insert("nativePresetActive".into(), json!(native_preset_active));
                                        status_obj.insert("nativePreset".into(), if native_preset_active && !native_preset_name.is_empty() { json!(native_preset_name) } else { Value::Null });
                                        status_obj.insert("nativePresetId".into(), if native_preset_active && !native_preset_id.is_empty() { json!(native_preset_id) } else { Value::Null });
                                        status_obj.insert("nativePresetPlugin".into(), if native_preset_active && !native_preset_plugin.is_empty() { json!(native_preset_plugin) } else { Value::Null });
                                        status_obj.insert("nativeMode".into(), native_mode.clone());
                                        status_obj.insert("nativeThemeMode".into(), native_theme_mode.clone());
                                        status_obj.insert("nativeLightPreset".into(), native_light_preset.clone());
                                        status_obj.insert("nativeDarkPreset".into(), native_dark_preset.clone());
                                        if applied && ext_console_wall {
                                            status_obj.insert("externalVisualConflict".into(), json!("agy-monitor-wallpaper"));
                                        }
                                        status_obj.insert(
                                            "message".into(),
                                            json!(if applied && ext_console_wall {
                                                "已应用 · 检测到 AGY Console 壁纸同时生效，建议关闭其中一方避免双层壁纸"
                                            } else if applied {
                                                "已应用到真实 Antigravity · 可随时关闭"
                                            } else {
                                                "宿主布局已变化，等待重新应用"
                                            }),
                                        );
                                        set_skin_status(
                                            &state,
                                            on_update.as_ref(),
                                            Value::Object(status_obj),
                                        );
                                    }
                                    Err(err) => {
                                        c.close();
                                        client = None;
                                        primary_url = None;
                                        primary_applied_skin = None;
                                        set_skin_status(
                                            &state,
                                            on_update.as_ref(),
                                            json!({
                                                "connected": false,
                                                "applied": false,
                                                "reason": "connect-error",
                                                "message": format!("暂未接入：{err}")
                                            }),
                                        );
                                        connected_ok = false;
                                    }
                                }
                            } else {
                                set_skin_status(
                                    &state,
                                    on_update.as_ref(),
                                    json!({
                                        "connected": true,
                                        "applied": false,
                                        "reason": "no-wallpaper",
                                        "message": "未找到可用壁纸文件"
                                    }),
                                );
                            }
                        }
                    }
                    Err(err) => {
                        c.close();
                        client = None;
                        primary_url = None;
                        primary_applied_skin = None;
                        set_skin_status(
                            &state,
                            on_update.as_ref(),
                            json!({
                                "connected": false,
                                "applied": false,
                                "reason": "connect-error",
                                "message": format!("暂未接入：{err}")
                            }),
                        );
                    }
                }
            }

            if connected_ok {
                let mut active_urls = HashSet::new();
                for t in &found_targets {
                    let ws_url = &t.web_socket_debugger_url;
                    if primary_url.as_ref() == Some(ws_url) {
                        continue;
                    }
                    active_urls.insert(ws_url.clone());
                    let need_new = extra_clients
                        .get(ws_url)
                        .is_none_or(|(ec, _)| ec.is_closed());
                    if need_new {
                        if let Ok(ec) = CdpClient::connect(ws_url, 4000) {
                            extra_clients.insert(ws_url.clone(), (ec, None));
                        } else {
                            continue;
                        }
                    }
                    let mut remove_entry = false;
                    if let Some((ref mut ec, ref mut sig)) = extra_clients.get_mut(ws_url) {
                        if pie_config.is_some() || extra_pies.contains_key(ws_url) {
                            let link = extra_pies.entry(ws_url.clone()).or_default();
                            sync_pie(&state, ec, link, pie_config.as_ref(), &on_pie_action);
                        }
                        match ec.evaluate(
                            INSPECT_SKIN_JS,
                            7000,
                        ) {
                            Ok(cur) => {
                                let cur_themed = cur.get("themed").and_then(|v| v.as_bool()).unwrap_or(false);
                                let cur_owner = cur.get("owner").and_then(|v| v.as_str()).unwrap_or("");
                                let cur_app = cur.get("appearance").and_then(|v| v.as_bool()).unwrap_or(false);
                                let follow_native = dream_skin.get("followNativePreset").and_then(|v| v.as_bool()).unwrap_or(true);
                                let native_preset_active = cur.pointer("/nativePreset/active").and_then(|v| v.as_bool()).unwrap_or(false);
                                let local_theme = local_theme.as_ref().filter(|_| !(follow_native && native_preset_active));
                                let light_enabled = dream_skin.get("liveThemeLight").and_then(Value::as_bool).unwrap_or(false)
                                    && native_preset_active && (follow_native || (!enabled && local_theme.is_none()))
                                    && cur.pointer("/externalVisual/agyMonitorWallpaper") != Some(&Value::Bool(true));
                                sync_native_light(ec, &cur, light_enabled);
                                if cur["localTheme"] == true {
                                    extra_local.insert(ws_url.clone());
                                }
                                if local_theme.is_none() && extra_local.contains(ws_url)
                                    && remove_local_theme(ec)
                                {
                                    extra_local.remove(ws_url);
                                }
                                if let Some(theme) = local_theme {
                                    *sig = None;
                                    let ready = pause_builtin(ec, cur_themed, cur_owner);
                                    if ready {
                                        extra_local.insert(ws_url.clone());
                                        let _ = activate_local_theme(ec, theme);
                                    } else if extra_local.contains(ws_url) && remove_local_theme(ec) {
                                        extra_local.remove(ws_url);
                                    }
                                } else if extra_local.contains(ws_url) {
                                    *sig = None;
                                } else if follow_native && native_preset_active {
                                    if cur_owner == SKIN_OWNER {
                                        let _ = ec.evaluate(REMOVE_OWN_SKIN, 7000);
                                    }
                                    *sig = None;
                                } else if !enabled {
                                    if cur_owner == SKIN_OWNER {
                                        let _ = ec.evaluate(REMOVE_OWN_SKIN, 7000);
                                    }
                                    *sig = None;
                                } else if !(cur_themed && !cur_owner.is_empty() && cur_owner != SKIN_OWNER)
                                    && cur.get("hydrated").and_then(Value::as_bool) == Some(true)
                                    && (!cur_themed || sig.as_ref() != Some(&dream_skin))
                                {
                                    if let Some(ref wp) = wallpaper_path {
                                        if let Ok(result) = apply_theme_to_client(
                                            ec,
                                            &dream_skin,
                                            &wallpaper_id,
                                            wp,
                                            sig.as_ref(),
                                            cur_themed,
                                            cur_app,
                                        ) {
                                            *sig = (result.get("applied").and_then(Value::as_bool) == Some(true))
                                                .then(|| dream_skin.clone());
                                        }
                                    }
                                }
                            }
                            Err(_) => remove_entry = true,
                        }
                    }
                    if remove_entry {
                        extra_clients.remove(ws_url);
                        if let Some(pie) = extra_pies.get_mut(ws_url) { pie.disconnected(); }
                    }
                }
                extra_clients.retain(|u, _| active_urls.contains(u));
                extra_local.retain(|u| active_urls.contains(u));
                extra_pies.retain(|u, _| active_urls.contains(u));
            }

            wake.wait_for_change_or_timeout(&mut wake_seq, Duration::from_millis(2500), &stop);
        }

        // Remove only the overlays managed by this worker.
        if let Some(ref mut c) = client {
            if !c.is_closed() {
                primary_pie.sync(None, |expression| c.evaluate(expression, 3000));
                if primary_local { let _ = c.evaluate(REMOVE_LOCAL_THEME, 3000); }
                let _ = c.evaluate(REMOVE_NATIVE_LIGHT, 3000);
                let _ = c.evaluate(REMOVE_OWN_SKIN, 3000);
            }
        }
        for (url, (mut ec, _)) in extra_clients {
            if !ec.is_closed() {
                if let Some(pie) = extra_pies.get_mut(&url) { pie.sync(None, |expression| ec.evaluate(expression, 3000)); }
                if extra_local.contains(&url) { let _ = ec.evaluate(REMOVE_LOCAL_THEME, 3000); }
                let _ = ec.evaluate(REMOVE_NATIVE_LIGHT, 3000);
                let _ = ec.evaluate(REMOVE_OWN_SKIN, 3000);
            }
        }
    })
}

fn install_loc_preload(
    client: &mut CdpClient,
    ws_url: &str,
    doc_script_ids: &mut HashMap<String, String>,
    expr: &str,
) {
    if let Some(prev_id) = doc_script_ids.remove(ws_url) {
        let _ = client.send(
            "Page.removeScriptToEvaluateOnNewDocument",
            json!({ "identifier": prev_id }),
            1500,
        );
    }
    let _ = client.send("Page.enable", json!({}), 1500);
    if let Ok(res) = client.send(
        "Page.addScriptToEvaluateOnNewDocument",
        json!({ "source": expr }),
        1500,
    ) {
        if let Some(id) = res.get("identifier").and_then(|v| v.as_str()) {
            doc_script_ids.insert(ws_url.to_string(), id.to_string());
        }
    }
}

fn destroy_loc_in_client(
    client: &mut CdpClient,
    ws_url: &str,
    doc_script_ids: &mut HashMap<String, String>,
) {
    if client.is_closed() {
        return;
    }
    if let Some(prev_id) = doc_script_ids.remove(ws_url) {
        let _ = client.send(
            "Page.removeScriptToEvaluateOnNewDocument",
            json!({ "identifier": prev_id }),
            1500,
        );
    }
    let expr = format!(
        "window.__agyZhV1&&window.__agyZhV1.owner==={} ? window.__agyZhV1.destroy() : null",
        json!(LOC_OWNER)
    );
    let _ = client.evaluate(&expr, 4000);
}

fn spawn_localization_worker<F: Fn() + Send + Sync + 'static>(
    state: Arc<SharedApp>,
    explicit_port: Option<u16>,
    stop: Arc<AtomicBool>,
    wake: Arc<WakeSignal>,
    on_update: Arc<F>,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let mut dict_count: usize = 0;
        let mut install_expr: Option<String> = None;
        let mut dict_loaded = false;

        let mut wake_seq = wake.current();
        let mut primary_url: Option<String> = None;
        let mut client: Option<CdpClient> = None;
        let mut applied_lang: Option<String> = None;
        let mut sig_state: Option<String> = None;
        let mut extra_clients: HashMap<String, (CdpClient, Option<String>)> = HashMap::new();
        let mut doc_script_ids: HashMap<String, String> = HashMap::new();
        let mut fast_until = Instant::now() + Duration::from_secs(6);

        while !stop.load(Ordering::Relaxed) {
            let ui_lang = {
                let rt = state.runtime.lock().unwrap();
                rt.dream_skin
                    .get("uiLanguage")
                    .and_then(|v| v.as_str())
                    .unwrap_or("en")
                    .to_string()
            };
            if ui_lang == "zh-CN" && !dict_loaded {
                let dict = filter_localization_dict(ZH_CN_DICT_RAW);
                dict_count = dict.len();
                install_expr = (!dict.is_empty()).then(|| build_localization_install_expression(&dict));
                dict_loaded = true;
            }
            if ui_lang != "zh-CN" || install_expr.is_none() {
                if let Some(mut c) = client.take() {
                    if let Some(ref u) = primary_url {
                        destroy_loc_in_client(&mut c, u, &mut doc_script_ids);
                    }
                    c.close();
                }
                primary_url = None;
                applied_lang = None;
                for (u, (mut ec, _)) in extra_clients.drain() {
                    destroy_loc_in_client(&mut ec, &u, &mut doc_script_ids);
                    ec.close();
                }
                if ui_lang != "zh-CN" {
                    install_expr = None;
                    dict_loaded = false;
                    dict_count = 0;
                }
                let unavailable = ui_lang == "zh-CN";
                let next_sig = if unavailable { "dictionary-unavailable" } else { "disabled" };
                if sig_state.as_deref() != Some(next_sig) {
                    sig_state = Some(next_sig.to_string());
                    set_localization_status(
                        &state,
                        on_update.as_ref(),
                        json!({
                            "applied": false,
                            "reason": Value::Null,
                            "message": if unavailable { "沿用宿主界面语言" } else { "翻译层未启用" }
                        }),
                    );
                }
            } else if let Some(install_expr) = install_expr.as_ref() {
                let mut found_targets = Vec::new();
                if client.as_ref().is_none_or(CdpClient::is_closed) {
                    client = None;
                    primary_url = None;
                    applied_lang = None;
                    if let Some(found) = discover_host(explicit_port, true) {
                        if let Some(ref primary) = found.target {
                            if let Ok(c) = CdpClient::connect(&primary.web_socket_debugger_url, 4000)
                            {
                                primary_url = Some(primary.web_socket_debugger_url.clone());
                                client = Some(c);
                                found_targets = found.targets;
                            }
                        }
                    } else {
                        let running = is_host_process_running();
                        let next_sig = if running { "cdp-disabled" } else { "waiting" };
                        if sig_state.as_deref() != Some(next_sig) {
                            sig_state = Some(next_sig.to_string());
                            set_localization_status(
                                &state,
                                on_update.as_ref(),
                                if running {
                                    json!({
                                        "applied": false,
                                        "reason": "cdp-disabled",
                                        "message": "Antigravity 未开启本地调试通道，配置快捷方式并重启后自动注入汉化"
                                    })
                                } else {
                                    json!({
                                        "applied": false,
                                        "reason": "host-offline",
                                        "message": "等待 Antigravity 连接后注入翻译层"
                                    })
                                },
                            );
                        }
                    }
                } else if let Some(found) = discover_host(explicit_port, true) {
                    found_targets = found.targets;
                }

                let mut connected_ok = false;
                if let (Some(ref mut c), Some(ref p_url)) = (&mut client, &primary_url) {
                    let inspect = "({ready:document.readyState,installed:!!window.__agyZhV1,owner:window.__agyZhV1&&window.__agyZhV1.owner,reason:window.__agyZhV1&&window.__agyZhV1.status?window.__agyZhV1.status().reason:null,applied:window.__agyZhV1&&window.__agyZhV1.status?!!window.__agyZhV1.status().applied:false})";
                    match c.evaluate(inspect, 7000) {
                        Ok(cur) => {
                            connected_ok = true;
                            let installed = cur.get("installed").and_then(|v| v.as_bool()).unwrap_or(false);
                            let owner = cur.get("owner").and_then(|v| v.as_str()).unwrap_or("");
                            let cur_reason = cur.get("reason").and_then(|v| v.as_str());
                            let cur_applied = cur.get("applied").and_then(|v| v.as_bool()).unwrap_or(false);
                            if installed && !owner.is_empty() && owner != LOC_OWNER {
                                set_localization_status(
                                    &state,
                                    on_update.as_ref(),
                                    json!({
                                        "applied": false,
                                        "reason": Value::Null,
                                        "message": "翻译层由另一个运行实例管理"
                                    }),
                                );
                            } else if installed && applied_lang.as_deref() == Some("zh-CN") {
                                if cur_reason == Some("native-zh") {
                                    set_localization_status(
                                        &state,
                                        on_update.as_ref(),
                                        json!({
                                            "applied": false,
                                            "reason": "native-zh",
                                            "message": "宿主已启用官方中文，民间汉化已自动退让"
                                        }),
                                    );
                                } else if cur_applied {
                                    set_localization_status(
                                        &state,
                                        on_update.as_ref(),
                                        json!({
                                            "applied": true,
                                            "reason": Value::Null,
                                            "message": format!("汉化已注入 · 字典 {dict_count} 条")
                                        }),
                                    );
                                }
                            } else if !installed || applied_lang.as_deref() != Some("zh-CN") {
                                install_loc_preload(c, p_url, &mut doc_script_ids, install_expr);
                                match c.evaluate(install_expr, 15_000) {
                                    Ok(res) => {
                                        applied_lang = Some("zh-CN".into());
                                        sig_state = Some("zh-CN".into());
                                        let ok = res
                                            .get("applied")
                                            .and_then(|v| v.as_bool())
                                            .unwrap_or(false);
                                        let native_zh = res.get("reason").and_then(Value::as_str) == Some("native-zh");
                                        set_localization_status(
                                            &state,
                                            on_update.as_ref(),
                                            if native_zh {
                                                json!({
                                                    "applied": false,
                                                    "reason": "native-zh",
                                                    "message": "宿主已启用官方中文，民间汉化已自动退让"
                                                })
                                            } else {
                                                json!({
                                                    "applied": true,
                                                    "reason": Value::Null,
                                                    "message": if ok {
                                                        format!("汉化已注入 · 字典 {dict_count} 条")
                                                    } else {
                                                        "宿主未就绪，稍后重试".to_string()
                                                    }
                                                })
                                            },
                                        );
                                    }
                                    Err(err) => {
                                        c.close();
                                        client = None;
                                        primary_url = None;
                                        applied_lang = None;
                                        sig_state = None;
                                        connected_ok = false;
                                        set_localization_status(
                                            &state,
                                            on_update.as_ref(),
                                            json!({
                                                "applied": false,
                                                "reason": "connect-error",
                                                "message": format!("翻译层未接入：{err}")
                                            }),
                                        );
                                    }
                                }
                            }
                        }
                        Err(err) => {
                            c.close();
                            client = None;
                            primary_url = None;
                            applied_lang = None;
                            sig_state = None;
                            set_localization_status(
                                &state,
                                on_update.as_ref(),
                                json!({
                                    "applied": false,
                                    "reason": "connect-error",
                                    "message": format!("翻译层未接入：{err}")
                                }),
                            );
                        }
                    }
                }

                if connected_ok {
                    let mut active_urls = HashSet::new();
                    for t in &found_targets {
                        let ws_url = &t.web_socket_debugger_url;
                        if primary_url.as_ref() == Some(ws_url) {
                            continue;
                        }
                        active_urls.insert(ws_url.clone());
                        let need_new = extra_clients
                            .get(ws_url)
                            .is_none_or(|(ec, _)| ec.is_closed());
                        if need_new {
                            if let Ok(ec) = CdpClient::connect(ws_url, 4000) {
                                extra_clients.insert(ws_url.clone(), (ec, None));
                            } else {
                                continue;
                            }
                        }
                        let mut remove_entry = false;
                        if let Some((ref mut ec, ref mut sig)) = extra_clients.get_mut(ws_url) {
                            match ec.evaluate(
                                "({ready:document.readyState,installed:!!window.__agyZhV1,owner:window.__agyZhV1&&window.__agyZhV1.owner})",
                                7000,
                            ) {
                                Ok(cur) => {
                                    let installed = cur.get("installed").and_then(|v| v.as_bool()).unwrap_or(false);
                                    let owner = cur.get("owner").and_then(|v| v.as_str()).unwrap_or("");
                                    if !(installed && !owner.is_empty() && owner != LOC_OWNER)
                                        && (!installed || sig.as_deref() != Some("zh-CN"))
                                    {
                                        install_loc_preload(
                                            ec,
                                            ws_url,
                                            &mut doc_script_ids,
                                            install_expr,
                                        );
                                        if ec.evaluate(install_expr, 15_000).is_ok() {
                                            *sig = Some("zh-CN".into());
                                        }
                                    }
                                }
                                Err(_) => remove_entry = true,
                            }
                        }
                        if remove_entry {
                            extra_clients.remove(ws_url);
                        }
                    }
                    extra_clients.retain(|u, _| active_urls.contains(u));
                }
            }

            let delay_ms = if client.is_none() {
                if Instant::now() < fast_until {
                    250
                } else {
                    450
                }
            } else {
                2000
            };
            let prev_seq = wake_seq;
            wake.wait_for_change_or_timeout(&mut wake_seq, Duration::from_millis(delay_ms), &stop);
            if wake_seq != prev_seq {
                fast_until = Instant::now() + Duration::from_secs(3);
            }
        }

        if let (Some(mut c), Some(ref u)) = (client.take(), primary_url) {
            destroy_loc_in_client(&mut c, u, &mut doc_script_ids);
            c.close();
        }
        for (u, (mut ec, _)) in extra_clients.drain() {
            destroy_loc_in_client(&mut ec, &u, &mut doc_script_ids);
            ec.close();
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_stream_preserves_image_bytes_mime_and_escaped_settings() {
        use base64::Engine as _;
        let path = std::env::temp_dir().join(format!("catstella-encode-{}.png", std::process::id()));
        let name = "test-\"图\\片";
        let mut data = b"RIFF....WEBP".to_vec();
        data.resize(131_073, 0xff);
        for _ in 0..3 {
            fs::write(&path, &data).unwrap();
            let js = build_theme_install_expression(&Map::new(), name, &path).unwrap();
            let (_, payload) = js.rsplit_once("return installTheme;})())(").unwrap();
            let config: Value = serde_json::from_str(payload.strip_suffix(')').unwrap()).unwrap();
            assert_eq!(config["wallpaperId"], name);
            assert_eq!(config["owner"], SKIN_OWNER);
            let encoded = config["image"].as_str().unwrap().strip_prefix("data:image/webp;base64,").unwrap();
            assert!(B64.decode(encoded).unwrap() == data);
            let smart = Map::from_iter([("smartLight".into(), json!(true))]);
            let adapted = build_theme_install_expression(&smart, name, &path).unwrap();
            assert!(adapted.contains("createWallpaperLight().install(installTheme,cfg)"));
            assert!(!same_wallpaper_settings(&Map::new(), &smart));
            data.push(0x80);
        }
        fs::remove_file(&path).unwrap();
        assert!(build_theme_install_expression(&Map::new(), name, &path).is_err());
    }

    #[test]
    fn quota_connection_reuses_success_and_drops_broken_sessions() {
        let mut cached = None;
        let read = |client: &mut u32| Ok(json!(*client));
        assert_eq!(query_quota(&mut cached, || Ok(1), read).unwrap(), 1);
        assert_eq!(query_quota(&mut cached, || panic!("unexpected reconnect"), read).unwrap(), 1);
        let recover = |client: &mut u32| {
            if *client == 1 { Err("disconnected".into()) } else { read(client) }
        };
        assert_eq!(query_quota(&mut cached, || Ok(2), recover).unwrap(), 2);
        assert!(query_quota(&mut cached, || Ok(3), |_| Err("offline".into())).is_err());
        assert!(cached.is_none());
    }

    #[test]
    fn appearance_only_change_detected() {
        let mut prev = Map::new();
        prev.insert("enabled".into(), json!(true));
        prev.insert("wallpaperId".into(), json!("gemini-character-sheet-v1"));
        prev.insert("opacity".into(), json!(22));
        prev.insert("chatTint".into(), json!("#181224"));

        let mut same_wall = prev.clone();
        same_wall.insert("opacity".into(), json!(45));
        same_wall.insert("chatTint".into(), json!("#ffffff"));
        assert!(same_wallpaper_settings(&prev, &same_wall));

        let mut diff_wall = prev.clone();
        diff_wall.insert("wallpaperId".into(), json!("other-wall"));
        assert!(!same_wallpaper_settings(&prev, &diff_wall));
    }

    #[test]
    fn strip_cjs_export_produces_valid_wrapper() {
        let t_stripped = strip_cjs_export(THEME_JS_RAW);
        assert!(t_stripped.contains("async function installTheme(config)"));
        assert!(!t_stripped.ends_with("module.exports={installTheme};"));

        let l_stripped = strip_cjs_export(LOCALIZE_JS_RAW);
        assert!(l_stripped.contains("async function installLocalization(config)"));
        assert!(!l_stripped.ends_with("module.exports={installLocalization};"));

        let dict = filter_localization_dict(ZH_CN_DICT_RAW);
        let expr = build_localization_install_expression(&dict);
        assert!(expr.contains(r#""preserveManagementPage":true"#));
        for empty in ["", "{}", r#"{"$metadata":{}}"#] {
            assert!(filter_localization_dict(empty).is_empty());
        }
        assert!(!dict.keys().any(|k| k.starts_with('$')));
    }

    #[test]
    fn skin_worker_switches_between_builtin_and_local_while_localization_stays_independent() {
        use std::io::{Read, Write};
        use std::net::{TcpListener, TcpStream};

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let events: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let ev_srv = Arc::clone(&events);
        let native = Arc::new(AtomicBool::new(false));
        let native_srv = Arc::clone(&native);
        let srv_stop = Arc::new(AtomicBool::new(false));
        let srv_stop_c = Arc::clone(&srv_stop);

        fn read_ws_frame(stream: &mut TcpStream) -> Option<(u8, Vec<u8>)> {
            let mut hdr = [0u8; 2];
            if stream.read_exact(&mut hdr).is_err() {
                return None;
            }
            let op = hdr[0] & 0x0f;
            let masked = (hdr[1] & 0x80) != 0;
            let mut len = (hdr[1] & 0x7f) as usize;
            if len == 126 {
                let mut ext = [0u8; 2];
                stream.read_exact(&mut ext).ok()?;
                len = u16::from_be_bytes(ext) as usize;
            } else if len == 127 {
                let mut ext = [0u8; 8];
                stream.read_exact(&mut ext).ok()?;
                len = u64::from_be_bytes(ext) as usize;
            }
            let mut mask = [0u8; 4];
            if masked {
                stream.read_exact(&mut mask).ok()?;
            }
            let mut payload = vec![0u8; len];
            if len > 0 {
                stream.read_exact(&mut payload).ok()?;
            }
            if masked {
                for (i, b) in payload.iter_mut().enumerate() {
                    *b ^= mask[i & 3];
                }
            }
            Some((op, payload))
        }

        fn write_ws_text(stream: &mut TcpStream, s: &str) {
            let b = s.as_bytes();
            let mut frame = Vec::with_capacity(10 + b.len());
            frame.push(0x81);
            if b.len() < 126 {
                frame.push(b.len() as u8);
            } else if b.len() <= u16::MAX as usize {
                frame.push(126);
                frame.extend_from_slice(&(b.len() as u16).to_be_bytes());
            } else {
                frame.push(127);
                frame.extend_from_slice(&(b.len() as u64).to_be_bytes());
            }
            frame.extend_from_slice(b);
            let _ = stream.write_all(&frame);
            let _ = stream.flush();
        }

        let _srv = thread::spawn(move || {
            let _ = listener.set_nonblocking(true);
            while !srv_stop_c.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((mut conn, _)) => {
                        let _ = conn.set_nonblocking(false);
                        let _ = conn.set_read_timeout(Some(Duration::from_millis(2000)));
                        let ev_conn = Arc::clone(&ev_srv);
                        let native_conn = Arc::clone(&native_srv);
                        thread::spawn(move || {
                            let mut buf = Vec::new();
                            let mut tmp = [0u8; 1024];
                            loop {
                                match conn.read(&mut tmp) {
                                    Ok(0) | Err(_) => return,
                                    Ok(n) => {
                                        buf.extend_from_slice(&tmp[..n]);
                                        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                                            break;
                                        }
                                    }
                                }
                            }
                            let head = String::from_utf8_lossy(&buf);
                            if head.starts_with("GET /json/list ") {
                                let body = serde_json::to_string(&json!([{
                                    "id": "p1",
                                    "type": "page",
                                    "url": format!("http://127.0.0.1:{port}/index.html"),
                                    "webSocketDebuggerUrl": format!("ws://127.0.0.1:{port}/devtools/page/p1")
                                }]))
                                .unwrap();
                                let resp = format!(
                                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                    body.len(),
                                    body
                                );
                                let _ = conn.write_all(resp.as_bytes());
                                let _ = conn.flush();
                                return;
                            }
                            let _ = conn.write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
                            let _ = conn.flush();
                            let _ = conn.set_read_timeout(Some(Duration::from_millis(8000)));
                            let mut themed = false;
                            let mut loc = false;
                            let mut local = false;
                            let mut retry_remove = true;
                            let mut pie = false;
                            while let Some((op, payload)) = read_ws_frame(&mut conn) {
                                if op == 0x8 {
                                    break;
                                }
                                if op != 0x1 {
                                    continue;
                                }
                                let req: Value = serde_json::from_slice(&payload).unwrap();
                                let id = req["id"].as_u64().unwrap();
                                let method = req["method"].as_str().unwrap_or("");
                                let expr = req["params"]["expression"].as_str().unwrap_or("");
                                let result = if method == "Page.enable" || method == "Page.removeScriptToEvaluateOnNewDocument" {
                                    ev_conn.lock().unwrap().push(method.to_string());
                                    json!({})
                                } else if method == "Page.addScriptToEvaluateOnNewDocument" {
                                    ev_conn.lock().unwrap().push("preload-add".to_string());
                                    json!({ "identifier": "s1" })
                                } else if expr.contains("queryHostQuota") {
                                    ev_conn.lock().unwrap().push("quota".to_string());
                                    json!({ "result": { "value": { "cacheAvailable": true, "fiveHour": 84, "weekly": 62 } } })
                                } else if expr.contains("function installCatstellaPie") {
                                    pie = true;
                                    ev_conn.lock().unwrap().push("pie-install".to_string());
                                    json!({ "result": { "value": true } })
                                } else if expr.contains("__catstellaPieMenu?.destroy()") {
                                    pie = false;
                                    ev_conn.lock().unwrap().push("pie-remove".to_string());
                                    json!({ "result": { "value": true } })
                                } else if expr.contains("__catstellaPieMenu?.poll()") {
                                    ev_conn.lock().unwrap().push("pie-poll".to_string());
                                    json!({ "result": { "value": if pie {
                                        json!({"actions":["quota"],"observed":[{"model":"Gemini Pro","thinking":"high"}]})
                                    } else { Value::Null } } })
                                } else if expr.contains("pie.configure(") {
                                    json!({ "result": { "value": pie } })
                                } else if expr.contains("function installCatstellaLocalTheme") {
                                    local = true;
                                    let tail = expr.rsplit_once(")({").unwrap().1.trim_end_matches(')');
                                    let data: Value = serde_json::from_str(&format!("{{{tail}")).unwrap();
                                    ev_conn.lock().unwrap().push(if themed { "both" } else { "local-install" }.to_string());
                                    json!({ "result": { "value": data["digest"] } })
                                } else if expr == REMOVE_LOCAL_THEME && retry_remove {
                                    retry_remove = false;
                                    ev_conn.lock().unwrap().push("local-retry".to_string());
                                    json!({ "result": { "value": false } })
                                } else if expr == REMOVE_LOCAL_THEME {
                                    local = false;
                                    ev_conn.lock().unwrap().push("local-remove".to_string());
                                    json!({ "result": { "value": true } })
                                } else if expr.contains("t.renew()") {
                                    ev_conn.lock().unwrap().push("local-renew".to_string());
                                    json!({ "result": { "value": local } })
                                } else if expr.starts_with("window.__agyDreamSkinV2.updateAppearance(") {
                                    ev_conn.lock().unwrap().push("theme-appearance".to_string());
                                    json!({ "result": { "value": { "applied": true } } })
                                } else if expr.contains("return installTheme;})())(") {
                                    themed = true;
                                    ev_conn.lock().unwrap().push(if local { "both" } else { "theme-install" }.to_string());
                                    json!({ "result": { "value": { "applied": true } } })
                                } else if expr.contains("__agyDreamSkinV2") && expr.contains(".destroy()") {
                                    themed = false;
                                    ev_conn.lock().unwrap().push("theme-destroy".to_string());
                                    json!({ "result": { "value": { "removed": true } } })
                                } else if expr.contains("__agyDreamSkinV2") {
                                    ev_conn.lock().unwrap().push("theme-inspect".to_string());
                                    json!({ "result": { "value": { "ready": "complete", "hydrated": true, "themed": themed, "localTheme": local, "owner": if themed { SKIN_OWNER } else { "" }, "appearance": true, "nativePreset":{"active":native_conn.load(Ordering::Relaxed), "name":"Aurora", "mode":"dark"} } } })
                                } else if expr.contains("return installLocalization;})())(") {
                                    loc = true;
                                    ev_conn.lock().unwrap().push("loc-install".to_string());
                                    json!({ "result": { "value": { "applied": true } } })
                                } else if expr.contains("__agyZhV1") && expr.contains(".destroy()") {
                                    loc = false;
                                    ev_conn.lock().unwrap().push("loc-destroy".to_string());
                                    json!({ "result": { "value": { "removed": true } } })
                                } else if expr.contains("__agyZhV1") {
                                    ev_conn.lock().unwrap().push("loc-inspect".to_string());
                                    json!({ "result": { "value": { "ready": "complete", "installed": loc, "owner": if loc { LOC_OWNER } else { "" } } } })
                                } else {
                                    json!({ "result": { "value": null } })
                                };
                                write_ws_text(&mut conn, &json!({ "id": id, "result": result }).to_string());
                            }
                        });
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });

        let dir = std::env::temp_dir().join(format!("catstella-orch-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let app = SharedApp::new(
            dir.clone(),
            dir.join("skin"),
            dir.join("wv2"),
            None,
            false,
            "disable-gpu".into(),
            String::new(),
            false,
            true,
            None,
            vec![],
        );
        let actions = Arc::clone(&events);
        let orch = HostOrchestrator::start(Arc::clone(&app), Some(port), || {}, move |action| {
            if action == crate::pie_menu::Action::Quota {
                actions.lock().unwrap().push("pie-quota".to_string());
            }
        });
        thread::sleep(Duration::from_millis(400));

        let mut p1 = Map::new();
        p1.insert("enabled".into(), json!(true));
        p1.insert("uiLanguage".into(), json!("zh-CN"));
        app.update_dream_skin_transactional(&p1).unwrap();
        orch.notify_settings_changed();
        thread::sleep(Duration::from_millis(800));

        let mut p2 = Map::new();
        p2.insert("opacity".into(), json!(42));
        app.update_dream_skin_transactional(&p2).unwrap();
        orch.notify_settings_changed();
        thread::sleep(Duration::from_millis(500));

        assert!(!events.lock().unwrap().iter().any(|event| event.starts_with("local-")));
        let root = dir.join("third-party-themes");
        let fixture = root.join("fixture");
        fs::create_dir_all(&fixture).unwrap();
        fs::write(fixture.join("theme.json"), r#"{"id":"fixture","name":"Fixture","css":"skin.css"}"#).unwrap();
        fs::write(fixture.join("skin.css"), "body { color: purple; }").unwrap();
        let theme = Arc::new(crate::third_party::load(&root, "fixture").unwrap());
        let wait_for = |name: &str, start: usize| {
            let limit = Instant::now() + Duration::from_secs(4);
            loop {
                if events.lock().unwrap().iter().skip(start).any(|event| event == name) { break; }
                assert!(Instant::now() < limit, "no {name} in {:?}", events.lock().unwrap());
                thread::sleep(Duration::from_millis(15));
            }
        };
        let start = events.lock().unwrap().len();
        app.set_third_party_theme(Some(theme), true).unwrap();
        orch.notify_settings_changed();
        wait_for("local-install", start);

        let start = events.lock().unwrap().len();
        native.store(true, Ordering::Relaxed);
        orch.notify_settings_changed();
        wait_for("local-retry", start);
        orch.notify_settings_changed();
        wait_for("local-remove", start);
        let deadline = Instant::now() + Duration::from_secs(4);
        while app.build_snapshot()["skinStatus"]["reason"] != "native-preset-follow" {
            assert!(Instant::now() < deadline, "missing native status");
            thread::sleep(Duration::from_millis(15));
        }
        assert!(!events.lock().unwrap()[start..].iter().any(|s| s == "theme-install" || s == "local-install"));
        let start = events.lock().unwrap().len();
        native.store(false, Ordering::Relaxed);
        orch.notify_settings_changed();
        wait_for("local-install", start);
        let start = events.lock().unwrap().len();
        app.set_third_party_theme(None, false).unwrap();
        orch.notify_settings_changed();
        wait_for("local-remove", start);
        wait_for("theme-install", start);

        assert!(!events.lock().unwrap().iter().any(|event| event.starts_with("pie-")));
        let start = events.lock().unwrap().len();
        app.update_settings_transactional(&Map::from_iter([("pieMenuEnabled".into(), json!(true))]), false).unwrap();
        orch.notify_settings_changed();
        wait_for("pie-install", start);
        orch.notify_settings_changed();
        wait_for("pie-quota", start);
        assert_eq!(app.build_snapshot()["settings"]["lastThinkingByModel"]["gemini pro"], "high");

        let start = events.lock().unwrap().len();
        app.update_settings_transactional(&Map::from_iter([("pieMenuEnabled".into(), json!(false))]), false).unwrap();
        orch.notify_settings_changed();
        wait_for("pie-remove", start);

        let mut p3 = Map::new();
        p3.insert("enabled".into(), json!(false));
        p3.insert("uiLanguage".into(), json!("en"));
        app.update_dream_skin_transactional(&p3).unwrap();
        orch.notify_settings_changed();
        thread::sleep(Duration::from_millis(500));

        orch.stop();
        srv_stop.store(true, Ordering::Relaxed);
        let _ = fs::remove_dir_all(&dir);

        let ev = events.lock().unwrap().clone();
        eprintln!("ORCH EVENTS = {:?}", ev);
        assert!(ev.contains(&"quota".to_string()), "ev={ev:?}");
        assert!(ev.contains(&"theme-install".to_string()), "ev={ev:?}");
        assert!(ev.contains(&"theme-appearance".to_string()), "ev={ev:?}");
        assert!(ev.contains(&"theme-destroy".to_string()), "ev={ev:?}");
        assert!(!ev.contains(&"both".to_string()), "ev={ev:?}");
        let removed = ev.iter().position(|event| event == "pie-remove").unwrap();
        assert!(!ev[removed+1..].iter().any(|event| event.starts_with("pie-")), "ev={ev:?}");
        let has_dict = !filter_localization_dict(ZH_CN_DICT_RAW).is_empty();
        for event in ["preload-add", "loc-install", "loc-destroy"] {
            assert_eq!(ev.iter().any(|actual| actual == event), has_dict, "ev={ev:?}");
        }
    }
}
