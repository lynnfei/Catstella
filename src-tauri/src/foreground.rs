use crate::layout::{DisplayInfo, Rect};
use crate::state::SharedApp;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicIsize, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ForegroundUpdate {
    pub foreground_kind: String,
    pub host_bounds_phys: Option<Rect>,
    pub attached: bool,
    pub native_following: bool,
    pub restore_generation: u32,
    pub host_id: String,
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::path::Path;
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        ClientToScreen, EnumDisplayMonitors, GetMonitorInfoW, MonitorFromPoint, MonitorFromRect,
        HDC, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
    use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, EnumWindows, GetAncestor, GetClassNameW, GetClientRect,
        GetForegroundWindow, GetWindow, GetWindowLongPtrW, GetWindowRect,
        GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, MsgWaitForMultipleObjectsEx,
        PeekMessageW, SendMessageTimeoutW, SetWindowLongPtrW, SetWindowPos, TranslateMessage,
        EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_FOREGROUND, GA_ROOTOWNER, GWL_EXSTYLE,
        GW_OWNER, HWND_NOTOPMOST, HWND_TOPMOST, MONITORINFOF_PRIMARY,
        MSG, PM_REMOVE, QS_ALLINPUT, SMTO_ABORTIFHUNG, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WINEVENT_OUTOFCONTEXT, WM_NULL, WS_EX_APPWINDOW,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    };

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmGetWindowAttribute(
            hwnd: HWND,
            dw_attribute: u32,
            pv_attribute: *mut core::ffi::c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    #[link(name = "winmm")]
    extern "system" {
        fn timeBeginPeriod(u_period: u32) -> u32;
        fn timeEndPeriod(u_period: u32) -> u32;
    }

    const DWMWA_CLOAKED: u32 = 14;
    const GW_HWNDPREV: u32 = 3;
    const SWP_NOOWNERZORDER: u32 = 0x0200;
    const EVENT_OBJECT_REORDER: u32 = 0x8004;
    const EVENT_SYSTEM_MOVESIZESTART: u32 = 0x000A;
    const EVENT_SYSTEM_MOVESIZEEND: u32 = 0x000B;

    static FOLLOW_HOST: AtomicIsize = AtomicIsize::new(0);
    static FOLLOW_PET: AtomicIsize = AtomicIsize::new(0);
    static FOLLOW_LAST: AtomicI64 = AtomicI64::new(i64::MAX);
    static FOLLOW_ACTIVE: AtomicBool = AtomicBool::new(false);
    static DRAGGING_FLAG: AtomicBool = AtomicBool::new(false);
    static HOST_MOVING: AtomicBool = AtomicBool::new(false);
    static LAST_HOST_MOVE_MS: AtomicU64 = AtomicU64::new(0);
    static RESTACK_AFTER_SHOW: AtomicBool = AtomicBool::new(false);
    static Z_ORDER_EVENT: AtomicBool = AtomicBool::new(false);

    pub fn request_host_restack() {
        RESTACK_AFTER_SHOW.store(true, Ordering::Relaxed);
    }

    #[derive(Default)]
    struct HostRestack {
        retry: Option<std::time::Instant>,
    }

    impl HostRestack {
        fn should_stack(
            &mut self,
            now: std::time::Instant,
            available: bool,
            activated_or_shown: bool,
            z_order_event: bool,
        ) -> bool {
            if !available {
                self.retry = None;
                return false;
            }
            if activated_or_shown {
                self.retry = Some(now + std::time::Duration::from_millis(96));
                return true;
            }
            if self.retry.is_some_and(|due| now >= due) {
                self.retry = None;
                return true;
            }
            z_order_event
        }
    }

    #[cfg(test)]
    #[test]
    fn restack_retries_once_after_foreground_or_show_and_cancels_without_host() {
        let now = std::time::Instant::now();
        let ms = |n| now + std::time::Duration::from_millis(n);
        let mut restack = HostRestack::default();
        assert!(restack.should_stack(now, true, true, false));
        assert!(!restack.should_stack(ms(30), true, false, false));
        assert!(restack.should_stack(ms(60), true, false, true));
        assert!(restack.should_stack(ms(96), true, false, false));
        assert!(!restack.should_stack(ms(120), true, false, false));
        assert!(restack.should_stack(ms(130), true, true, false));
        assert!(!restack.should_stack(ms(150), false, false, true));
        assert!(!restack.should_stack(ms(230), true, false, false));
    }

    fn now_epoch_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    unsafe fn is_topmost(hwnd: HWND) -> bool {
        !hwnd.is_null()
            && IsWindow(hwnd) != 0
            && (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST as isize) != 0
    }

    unsafe fn is_window_available(hwnd: HWND) -> bool {
        if hwnd.is_null() || IsWindow(hwnd) == 0 || IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return false;
        }
        let mut cloaked: i32 = 0;
        let hr = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut i32).cast(),
            std::mem::size_of::<i32>() as u32,
        );
        !(hr == 0 && cloaked != 0)
    }

    pub fn register_pet_window(_window: tauri::WebviewWindow) {}

    pub fn set_dragging_flag(dragging: bool) {
        DRAGGING_FLAG.store(dragging, Ordering::Relaxed);
    }

    pub fn apply_tool_window_style(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() || unsafe { IsWindow(hwnd) } == 0 {
            return;
        }
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next = (ex | WS_EX_TOOLWINDOW as isize) & !(WS_EX_APPWINDOW as isize);
            if next != ex {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
            }
        }
    }

    pub fn is_tool_window(hwnd_raw: isize) -> bool {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() || unsafe { IsWindow(hwnd) } == 0 {
            return false;
        }
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            (ex & WS_EX_TOOLWINDOW as isize) != 0 && (ex & WS_EX_APPWINDOW as isize) == 0
        }
    }

    pub fn get_window_bounds_phys(hwnd_raw: isize) -> Option<Rect> {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() || unsafe { IsWindow(hwnd) } == 0 {
            return None;
        }
        let mut r = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if unsafe { GetWindowRect(hwnd, &mut r) } == 0 {
            return None;
        }
        Some(Rect {
            x: r.left,
            y: r.top,
            width: r.right - r.left,
            height: r.bottom - r.top,
        })
    }

    pub fn set_window_bounds_phys(hwnd_raw: isize, bounds: Rect) {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() || unsafe { IsWindow(hwnd) } == 0 {
            return;
        }
        if let Some(cur) = get_window_bounds_phys(hwnd_raw) {
            if cur == bounds {
                return;
            }
        }
        unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                bounds.x,
                bounds.y,
                bounds.width,
                bounds.height,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }

    pub fn set_topmost(hwnd_raw: isize, topmost: bool, force: bool) {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() || unsafe { IsWindow(hwnd) } == 0 {
            return;
        }
        unsafe {
            let is_topmost = (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST as isize) != 0;
            if !force && is_topmost == topmost {
                return;
            }
            if force && !topmost && !is_topmost {
                return;
            }
            let after = if topmost { HWND_TOPMOST } else { HWND_NOTOPMOST };
            SetWindowPos(
                hwnd,
                after,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    pub fn move_top(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() || unsafe { IsWindow(hwnd) } == 0 {
            return;
        }
        unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    pub fn get_cursor_pos_phys() -> Option<(i32, i32)> {
        let mut pt = POINT { x: 0, y: 0 };
        if unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut pt) } != 0 {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }

    pub fn is_left_button_down() -> bool {
        let state = unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(0x01) };
        (state as u16 & 0x8000) != 0
    }

    pub fn is_window_responsive(hwnd_raw: isize) -> bool {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() || unsafe { IsWindow(hwnd) } == 0 {
            return false;
        }
        let mut res: usize = 0;
        unsafe {
            SendMessageTimeoutW(
                hwnd,
                WM_NULL,
                0,
                0,
                SMTO_ABORTIFHUNG,
                1000,
                &mut res,
            ) != 0
        }
    }

    fn monitor_info_to_display(hmon: HMONITOR) -> Option<DisplayInfo> {
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            rcWork: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            dwFlags: 0,
        };
        if unsafe { GetMonitorInfoW(hmon, &mut mi) } == 0 {
            return None;
        }
        let mut dpi_x: u32 = 96;
        let mut dpi_y: u32 = 96;
        let hr = unsafe { GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };
        let scale = if hr == 0 && dpi_x > 0 {
            dpi_x as f64 / 96.0
        } else {
            1.0
        };
        let phys_work = Rect {
            x: mi.rcWork.left,
            y: mi.rcWork.top,
            width: mi.rcWork.right - mi.rcWork.left,
            height: mi.rcWork.bottom - mi.rcWork.top,
        };
        let dip_work = Rect {
            x: (phys_work.x as f64 / scale).round() as i32,
            y: (phys_work.y as f64 / scale).round() as i32,
            width: (phys_work.width as f64 / scale).round() as i32,
            height: (phys_work.height as f64 / scale).round() as i32,
        };
        Some(DisplayInfo {
            phys_work,
            dip_work,
            scale,
            is_primary: (mi.dwFlags & MONITORINFOF_PRIMARY) != 0,
        })
    }

    pub fn enumerate_displays() -> Vec<DisplayInfo> {
        unsafe extern "system" fn callback(
            hmon: HMONITOR,
            _hdc: HDC,
            _lprc: *mut RECT,
            data: LPARAM,
        ) -> BOOL {
            let list = &mut *(data as *mut Vec<DisplayInfo>);
            if let Some(info) = monitor_info_to_display(hmon) {
                list.push(info);
            }
            1
        }
        let mut list: Vec<DisplayInfo> = Vec::new();
        unsafe {
            EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                Some(callback),
                (&mut list as *mut Vec<DisplayInfo>) as LPARAM,
            );
        }
        list
    }

    pub fn display_for_phys_point(x: i32, y: i32) -> Option<DisplayInfo> {
        let hmon = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) };
        if hmon.is_null() {
            return None;
        }
        monitor_info_to_display(hmon)
    }

    pub fn display_for_phys_rect(rect: Rect) -> Option<DisplayInfo> {
        let r = RECT {
            left: rect.x,
            top: rect.y,
            right: rect.x + rect.width,
            bottom: rect.y + rect.height,
        };
        let hmon = unsafe { MonitorFromRect(&r, MONITOR_DEFAULTTONEAREST) };
        if hmon.is_null() {
            return None;
        }
        monitor_info_to_display(hmon)
    }

    fn window_class_name(hwnd: HWND) -> String {
        let mut buf = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if len <= 0 {
            return String::new();
        }
        OsString::from_wide(&buf[..len as usize])
            .to_string_lossy()
            .into_owned()
    }

    fn process_stem_lower(pid: u32) -> Option<String> {
        if pid == 0 {
            return None;
        }
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let mut buf = [0u16; 512];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size);
            CloseHandle(handle);
            if ok == 0 || size == 0 {
                return None;
            }
            let full = OsString::from_wide(&buf[..size as usize]).to_string_lossy().into_owned();
            let stem = Path::new(&full)
                .file_stem()
                .and_then(|s| s.to_str())?
                .to_ascii_lowercase();
            Some(stem)
        }
    }

    fn host_target_config() -> (String, String) {
        let class_name = std::env::var("CATSTELLA_HOST_CLASS")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Chrome_WidgetWin_1".to_string());
        let proc_name = std::env::var("CATSTELLA_HOST_PROCESS")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "antigravity".to_string())
            .to_ascii_lowercase();
        (class_name, proc_name)
    }

    unsafe fn is_host_window(hwnd: HWND, host_class: &str, host_proc: &str) -> bool {
        if hwnd.is_null() || IsWindow(hwnd) == 0 {
            return false;
        }
        if !GetWindow(hwnd, GW_OWNER).is_null() {
            return false;
        }
        if window_class_name(hwnd) != host_class {
            return false;
        }
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetClientRect(hwnd, &mut rect) == 0 {
            return false;
        }
        if (rect.right - rect.left) < 360 || (rect.bottom - rect.top) < 200 {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        matches!(process_stem_lower(pid), Some(stem) if stem == host_proc)
    }

    unsafe fn find_largest_host(host_class: &str, host_proc: &str) -> HWND {
        struct Search<'a> {
            host_class: &'a str,
            host_proc: &'a str,
            best: HWND,
            largest: i64,
        }
        unsafe extern "system" fn enum_cb(hwnd: HWND, data: LPARAM) -> BOOL {
            let state = &mut *(data as *mut Search<'_>);
            if IsWindowVisible(hwnd) != 0 && is_host_window(hwnd, state.host_class, state.host_proc) {
                let mut r = RECT {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                };
                if GetClientRect(hwnd, &mut r) != 0 {
                    let area = (r.right - r.left) as i64 * (r.bottom - r.top) as i64;
                    if area > state.largest {
                        state.largest = area;
                        state.best = hwnd;
                    }
                }
            }
            1
        }
        let mut search = Search {
            host_class,
            host_proc,
            best: std::ptr::null_mut(),
            largest: 0,
        };
        EnumWindows(Some(enum_cb), (&mut search as *mut Search<'_>) as LPARAM);
        search.best
    }

    unsafe fn client_bounds_phys(hwnd: HWND) -> Option<Rect> {
        if hwnd.is_null() || IsWindow(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return None;
        }
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let mut pt = POINT { x: 0, y: 0 };
        if GetClientRect(hwnd, &mut rect) == 0 || ClientToScreen(hwnd, &mut pt) == 0 {
            return None;
        }
        let w = rect.right - rect.left;
        let h = rect.bottom - rect.top;
        if w <= 0 || h <= 0 {
            return None;
        }
        Some(Rect {
            x: pt.x,
            y: pt.y,
            width: w,
            height: h,
        })
    }

    unsafe fn classify_foreground(
        window: HWND,
        pid: u32,
        self_pid: u32,
        host_class: &str,
        host_proc: &str,
    ) -> String {
        if window.is_null() {
            return "shell".to_string();
        }
        if pid == self_pid {
            return "self".to_string();
        }
        let root_owner = GetAncestor(window, GA_ROOTOWNER);
        if is_host_window(root_owner, host_class, host_proc) {
            return "host".to_string();
        }
        let cls = window_class_name(window);
        if cls == "Progman" || cls == "WorkerW" {
            return "desktop".to_string();
        }
        if matches!(
            cls.as_str(),
            "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "NotifyIconOverflowWindow"
                | "TopLevelWindowForOverflowXamlIsland"
        ) {
            return "shell".to_string();
        }
        if let Some(proc_name) = process_stem_lower(pid) {
            if matches!(
                proc_name.as_str(),
                "shellexperiencehost" | "startmenuexperiencehost" | "shellhost"
            ) {
                return "shell".to_string();
            }
            if matches!(
                proc_name.as_str(),
                "msedge"
                    | "chrome"
                    | "firefox"
                    | "zen"
                    | "brave"
                    | "vivaldi"
                    | "waterfox"
                    | "floorp"
            ) {
                return "browser".to_string();
            }
        }
        "other".to_string()
    }

    unsafe fn follow_tick() {
        if DRAGGING_FLAG.load(Ordering::Relaxed) {
            return;
        }
        let host = FOLLOW_HOST.load(Ordering::Relaxed) as HWND;
        let pet = FOLLOW_PET.load(Ordering::Relaxed) as HWND;
        if !is_window_available(host) || pet.is_null() || IsWindow(pet) == 0 {
            return;
        }
        let mut next = POINT { x: 0, y: 0 };
        let mut widget_rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if ClientToScreen(host, &mut next) != 0 && GetWindowRect(pet, &mut widget_rect) != 0 {
            let packed = ((next.x as i64) << 32) | (next.y as i64 & 0xffff_ffff);
            let prev = FOLLOW_LAST.swap(packed, Ordering::Relaxed);
            if prev == i64::MAX || prev == packed {
                return;
            }
            let dx = next.x - (prev >> 32) as i32;
            let dy = next.y - (prev & 0xffff_ffff) as u32 as i32;
            if dx != 0 || dy != 0 {
                SetWindowPos(
                    pet,
                    std::ptr::null_mut(),
                    widget_rect.left + dx,
                    widget_rect.top + dy,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
                );
                LAST_HOST_MOVE_MS.store(now_epoch_ms(), Ordering::Relaxed);
            }
        }
    }

    unsafe fn stack_with_host(pet: HWND, host: HWND) {
        if pet.is_null() || IsWindow(pet) == 0 || IsWindowVisible(pet) == 0
            || !is_window_available(host) || is_topmost(host)
        {
            return;
        }
        // Keep the pet in the normal Z-band right above the host rather than toggling WS_EX_TOPMOST.
        if is_topmost(pet) {
            SetWindowPos(
                pet,
                HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            );
        }
        let mut above = GetWindow(host, GW_HWNDPREV);
        if above == pet {
            return;
        }
        if !above.is_null() && is_topmost(above) {
            above = std::ptr::null_mut();
        }
        SetWindowPos(
            pet,
            above,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        );
    }

    unsafe extern "system" fn on_host_event(
        _hook: HWINEVENTHOOK,
        event: u32,
        window: HWND,
        object: i32,
        _child: i32,
        _thread: u32,
        _time: u32,
    ) {
        if !FOLLOW_ACTIVE.load(Ordering::Relaxed) || window as isize != FOLLOW_HOST.load(Ordering::Relaxed) {
            return;
        }
        match event {
            EVENT_SYSTEM_MOVESIZESTART => {
                HOST_MOVING.store(true, Ordering::Relaxed);
            }
            EVENT_SYSTEM_MOVESIZEEND => {
                HOST_MOVING.store(false, Ordering::Relaxed);
                LAST_HOST_MOVE_MS.store(now_epoch_ms(), Ordering::Relaxed);
                follow_tick();
            }
            EVENT_OBJECT_LOCATIONCHANGE if object == 0 => {
                follow_tick();
            }
            _ => {}
        }
    }

    unsafe extern "system" fn on_global_event(
        _hook: HWINEVENTHOOK,
        event: u32,
        _window: HWND,
        object: i32,
        _child: i32,
        _thread: u32,
        _time: u32,
    ) {
        // Process Z-order work after the pump has resolved the current host HWND.
        if event == EVENT_SYSTEM_FOREGROUND || (event == EVENT_OBJECT_REORDER && object == 0) {
            Z_ORDER_EVENT.store(true, Ordering::Relaxed);
        }
    }

    pub fn spawn_foreground_monitor<F>(app_state: Arc<SharedApp>, on_change: F)
    where
        F: Fn(ForegroundUpdate) + Send + Sync + 'static,
    {
        thread::spawn(move || unsafe {
            let self_pid = std::process::id();
            let (host_class, host_proc) = host_target_config();
            let mut last_host: HWND = std::ptr::null_mut();
            let mut tracked_host: HWND = std::ptr::null_mut();
            let mut previous_foreground: HWND = std::ptr::null_mut();
            let mut location_hook: HWINEVENTHOOK = std::ptr::null_mut();
            let mut drag_hook: HWINEVENTHOOK = std::ptr::null_mut();
            let mut focus_hook: HWINEVENTHOOK = std::ptr::null_mut();
            let mut reorder_hook: HWINEVENTHOOK = std::ptr::null_mut();
            let mut precise_timer = false;
            let mut host_was_available = false;
            let mut restack = HostRestack::default();
            let mut restore_generation = 0u32;
            let mut foreground_kind = "unknown".to_string();
            let mut last_validation = std::time::Instant::now()
                .checked_sub(std::time::Duration::from_secs(5))
                .unwrap_or_else(std::time::Instant::now);
            let mut last_emitted: Option<ForegroundUpdate> = None;
            let mut msg: MSG = std::mem::zeroed();

            while !app_state.quitting.load(Ordering::Relaxed) {
                while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }

                if !app_state.needs_foreground_monitor() {
                    if !location_hook.is_null() {
                        UnhookWinEvent(location_hook);
                        location_hook = std::ptr::null_mut();
                    }
                    if !drag_hook.is_null() {
                        UnhookWinEvent(drag_hook);
                        drag_hook = std::ptr::null_mut();
                    }
                    if !focus_hook.is_null() {
                        UnhookWinEvent(focus_hook);
                        focus_hook = std::ptr::null_mut();
                    }
                    if !reorder_hook.is_null() {
                        UnhookWinEvent(reorder_hook);
                        reorder_hook = std::ptr::null_mut();
                    }
                    if precise_timer {
                        timeEndPeriod(1);
                        precise_timer = false;
                    }
                    HOST_MOVING.store(false, Ordering::Relaxed);
                    FOLLOW_ACTIVE.store(false, Ordering::Relaxed);
                    FOLLOW_PET.store(0, Ordering::Relaxed);
                    FOLLOW_HOST.store(0, Ordering::Relaxed);
                    tracked_host = std::ptr::null_mut();
                    restack = HostRestack::default();
                    thread::sleep(std::time::Duration::from_millis(180));
                    continue;
                }

                if focus_hook.is_null() {
                    focus_hook = SetWinEventHook(
                        EVENT_SYSTEM_FOREGROUND,
                        EVENT_SYSTEM_FOREGROUND,
                        std::ptr::null_mut(),
                        Some(on_global_event),
                        0,
                        0,
                        WINEVENT_OUTOFCONTEXT,
                    );
                }
                if reorder_hook.is_null() {
                    reorder_hook = SetWinEventHook(
                        EVENT_OBJECT_REORDER,
                        EVENT_OBJECT_REORDER,
                        std::ptr::null_mut(),
                        Some(on_global_event),
                        0,
                        0,
                        WINEVENT_OUTOFCONTEXT,
                    );
                }

                let fg_win = GetForegroundWindow();
                let mut fg_pid = 0u32;
                if !fg_win.is_null() {
                    GetWindowThreadProcessId(fg_win, &mut fg_pid);
                }
                let fg_changed = fg_win != previous_foreground;
                if fg_changed || foreground_kind == "unknown" {
                    foreground_kind =
                        classify_foreground(fg_win, fg_pid, self_pid, &host_class, &host_proc);
                }
                let mut host_activated = false;
                if fg_changed && !fg_win.is_null() {
                    let fg_host = GetAncestor(fg_win, GA_ROOTOWNER);
                    if is_host_window(fg_host, &host_class, &host_proc) {
                        host_activated = true;
                        last_host = fg_host;
                    }
                }

                if last_validation.elapsed().as_millis() >= 1000
                    || (!last_host.is_null() && IsWindow(last_host) == 0)
                {
                    if !is_host_window(last_host, &host_class, &host_proc) {
                        last_host = find_largest_host(&host_class, &host_proc);
                    }
                    last_validation = std::time::Instant::now();
                }

                let follow_pet = app_state.fg_follow_pet.load(Ordering::Relaxed);
                let pet_hwnd = if follow_pet {
                    app_state.pet_hwnd.load(Ordering::Relaxed) as HWND
                } else {
                    std::ptr::null_mut()
                };

                let shown = RESTACK_AFTER_SHOW.swap(false, Ordering::Relaxed);
                let z_order_event = Z_ORDER_EVENT.swap(false, Ordering::Relaxed);
                if !pet_hwnd.is_null() && IsWindow(pet_hwnd) != 0 {
                    FOLLOW_PET.store(pet_hwnd as isize, Ordering::Relaxed);
                    FOLLOW_HOST.store(last_host as isize, Ordering::Relaxed);
                    FOLLOW_ACTIVE.store(!last_host.is_null(), Ordering::Relaxed);

                    let host_changed = tracked_host != last_host;
                    if host_changed {
                        if !location_hook.is_null() {
                            UnhookWinEvent(location_hook);
                            location_hook = std::ptr::null_mut();
                        }
                        if !drag_hook.is_null() {
                            UnhookWinEvent(drag_hook);
                            drag_hook = std::ptr::null_mut();
                        }
                        HOST_MOVING.store(false, Ordering::Relaxed);
                        tracked_host = last_host;
                        FOLLOW_LAST.store(i64::MAX, Ordering::Relaxed);
                        restore_generation = restore_generation.wrapping_add(1);
                        if !tracked_host.is_null() {
                            let mut h_pid = 0u32;
                            let h_tid = GetWindowThreadProcessId(tracked_host, &mut h_pid);
                            if h_pid != 0 && h_tid != 0 {
                                location_hook = SetWinEventHook(
                                    EVENT_OBJECT_LOCATIONCHANGE,
                                    EVENT_OBJECT_LOCATIONCHANGE,
                                    std::ptr::null_mut(),
                                    Some(on_host_event),
                                    h_pid,
                                    h_tid,
                                    WINEVENT_OUTOFCONTEXT,
                                );
                                drag_hook = SetWinEventHook(
                                    EVENT_SYSTEM_MOVESIZESTART,
                                    EVENT_SYSTEM_MOVESIZEEND,
                                    std::ptr::null_mut(),
                                    Some(on_host_event),
                                    h_pid,
                                    h_tid,
                                    WINEVENT_OUTOFCONTEXT,
                                );
                            }
                        }
                    }

                    if !GetWindow(pet_hwnd, GW_OWNER).is_null() {
                        SetWindowLongPtrW(pet_hwnd, -8, 0);
                    }
                    previous_foreground = fg_win;
                    let available = is_window_available(last_host);
                    if !available {
                        HOST_MOVING.store(false, Ordering::Relaxed);
                    }
                    let host_restored = available && !host_was_available;
                    if host_restored {
                        FOLLOW_LAST.store(i64::MAX, Ordering::Relaxed);
                        restore_generation = restore_generation.wrapping_add(1);
                    }
                    host_was_available = available;
                    if available {
                        follow_tick();
                    }
                    if restack.should_stack(
                        std::time::Instant::now(),
                        available && IsWindowVisible(pet_hwnd) != 0,
                        host_activated || host_changed || host_restored || shown,
                        z_order_event,
                    ) {
                        stack_with_host(pet_hwnd, last_host);
                    }
                    let bounds = if available {
                        client_bounds_phys(last_host)
                    } else {
                        None
                    };
                    let update = ForegroundUpdate {
                        foreground_kind: foreground_kind.clone(),
                        host_bounds_phys: bounds,
                        attached: !last_host.is_null(),
                        native_following: true,
                        restore_generation,
                        host_id: (last_host as isize).to_string(),
                    };
                    if last_emitted.as_ref() != Some(&update) {
                        last_emitted = Some(update.clone());
                        on_change(update);
                    }
                } else {
                    if !location_hook.is_null() {
                        UnhookWinEvent(location_hook);
                        location_hook = std::ptr::null_mut();
                    }
                    if !drag_hook.is_null() {
                        UnhookWinEvent(drag_hook);
                        drag_hook = std::ptr::null_mut();
                    }
                    HOST_MOVING.store(false, Ordering::Relaxed);
                    tracked_host = std::ptr::null_mut();
                    FOLLOW_ACTIVE.store(false, Ordering::Relaxed);
                    FOLLOW_PET.store(0, Ordering::Relaxed);
                    FOLLOW_HOST.store(0, Ordering::Relaxed);
                    host_was_available = false;
                    restack = HostRestack::default();
                    previous_foreground = fg_win;

                    let available = is_window_available(last_host);
                    let bounds = if available {
                        client_bounds_phys(last_host)
                    } else {
                        None
                    };
                    let update = ForegroundUpdate {
                        foreground_kind: foreground_kind.clone(),
                        host_bounds_phys: bounds,
                        attached: false,
                        native_following: false,
                        restore_generation,
                        host_id: (last_host as isize).to_string(),
                    };
                    if last_emitted.as_ref() != Some(&update) {
                        last_emitted = Some(update.clone());
                        on_change(update);
                    }
                }

                if app_state.quitting.load(Ordering::Relaxed) {
                    break;
                }
                let fast = HOST_MOVING.load(Ordering::Relaxed)
                    || now_epoch_ms().saturating_sub(LAST_HOST_MOVE_MS.load(Ordering::Relaxed)) < 120;
                if fast && !precise_timer {
                    precise_timer = timeBeginPeriod(1) == 0;
                } else if !fast && precise_timer {
                    timeEndPeriod(1);
                    precise_timer = false;
                }
                let waited = MsgWaitForMultipleObjectsEx(
                    0,
                    std::ptr::null(),
                    if fast { 2 } else { 32 },
                    QS_ALLINPUT,
                    4, // MWMO_INPUTAVAILABLE
                );
                if waited == 0xFFFF_FFFF {
                    thread::sleep(std::time::Duration::from_millis(if fast { 2 } else { 32 }));
                }
            }

            if !location_hook.is_null() {
                UnhookWinEvent(location_hook);
            }
            if !drag_hook.is_null() {
                UnhookWinEvent(drag_hook);
            }
            if !focus_hook.is_null() {
                UnhookWinEvent(focus_hook);
            }
            if !reorder_hook.is_null() {
                UnhookWinEvent(reorder_hook);
            }
            if precise_timer {
                timeEndPeriod(1);
            }
            let pet_hwnd = FOLLOW_PET.load(Ordering::Relaxed) as HWND;
            if !pet_hwnd.is_null() && IsWindow(pet_hwnd) != 0 {
                SetWindowPos(
                    pet_hwnd,
                    HWND_NOTOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                );
            }
        });
    }
}

#[cfg(not(windows))]
mod win {
    use super::*;
    use crate::layout::intersection_area;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use tauri::{Monitor, PhysicalPosition, PhysicalSize, Position, Size, WebviewWindow};

    static PET_WINDOW: OnceLock<WebviewWindow> = OnceLock::new();
    static DISPLAY_CACHE: OnceLock<Mutex<(Instant, Vec<DisplayInfo>)>> = OnceLock::new();

    pub fn register_pet_window(window: WebviewWindow) {
        let _ = PET_WINDOW.set(window);
    }

    fn monitor_to_display(monitor: &Monitor, primary_pos: Option<(i32, i32)>) -> DisplayInfo {
        let raw_scale = monitor.scale_factor();
        let scale = if raw_scale > 0.1 { raw_scale } else { 1.0 };
        let work = monitor.work_area();
        let phys_work = Rect {
            x: work.position.x,
            y: work.position.y,
            width: work.size.width as i32,
            height: work.size.height as i32,
        };
        let dip_work = Rect {
            x: (phys_work.x as f64 / scale).round() as i32,
            y: (phys_work.y as f64 / scale).round() as i32,
            width: (phys_work.width as f64 / scale).round() as i32,
            height: (phys_work.height as f64 / scale).round() as i32,
        };
        let pos = monitor.position();
        let is_primary = primary_pos == Some((pos.x, pos.y));
        DisplayInfo {
            phys_work,
            dip_work,
            scale,
            is_primary,
        }
    }

    pub(super) fn select_display_for_phys_rect(
        rect: Rect,
        displays: &[DisplayInfo],
    ) -> Option<DisplayInfo> {
        if displays.is_empty() {
            return None;
        }
        displays
            .iter()
            .copied()
            .filter(|d| intersection_area(rect, d.phys_work) > 0)
            .max_by_key(|d| intersection_area(rect, d.phys_work))
            .or_else(|| {
                let cx = rect.x + rect.width / 2;
                let cy = rect.y + rect.height / 2;
                select_display_for_phys_point(cx, cy, displays)
            })
            .or_else(|| displays.iter().find(|d| d.is_primary).copied())
            .or_else(|| displays.first().copied())
    }

    pub(super) fn select_display_for_phys_point(
        x: i32,
        y: i32,
        displays: &[DisplayInfo],
    ) -> Option<DisplayInfo> {
        if displays.is_empty() {
            return None;
        }
        displays
            .iter()
            .copied()
            .min_by_key(|d| {
                let cx = x.clamp(d.phys_work.x, d.phys_work.x + d.phys_work.width);
                let cy = y.clamp(d.phys_work.y, d.phys_work.y + d.phys_work.height);
                let dx = (x - cx) as i64;
                let dy = (y - cy) as i64;
                dx * dx + dy * dy
            })
            .or_else(|| displays.first().copied())
    }

    pub fn set_dragging_flag(_dragging: bool) {}
    pub fn apply_tool_window_style(_hwnd: isize) {}
    pub fn is_tool_window(_hwnd: isize) -> bool {
        false
    }

    pub fn get_window_bounds_phys(_hwnd: isize) -> Option<Rect> {
        let pet = PET_WINDOW.get()?;
        let pos = pet.outer_position().ok()?;
        let size = pet.outer_size().ok()?;
        Some(Rect {
            x: pos.x,
            y: pos.y,
            width: size.width as i32,
            height: size.height as i32,
        })
    }

    pub fn set_window_bounds_phys(_hwnd: isize, bounds: Rect) {
        let Some(pet) = PET_WINDOW.get() else {
            return;
        };
        let cur = get_window_bounds_phys(0);
        if cur == Some(bounds) {
            return;
        }
        let size_changed = cur
            .map(|c| c.width != bounds.width || c.height != bounds.height)
            .unwrap_or(true);
        let pos_changed = cur
            .map(|c| c.x != bounds.x || c.y != bounds.y)
            .unwrap_or(true);
        if size_changed {
            let width = bounds.width.max(1) as u32;
            let height = bounds.height.max(1) as u32;
            let _ = pet.set_size(Size::Physical(PhysicalSize::new(width, height)));
        }
        if pos_changed {
            let _ = pet.set_position(Position::Physical(PhysicalPosition::new(bounds.x, bounds.y)));
        }
    }

    pub fn set_topmost(_hwnd: isize, topmost: bool, _force: bool) {
        if let Some(pet) = PET_WINDOW.get() {
            let _ = pet.set_always_on_top(topmost);
        }
    }

    pub fn move_top(_hwnd: isize) {
        if let Some(pet) = PET_WINDOW.get() {
            let _ = pet.show();
        }
    }

    pub fn get_cursor_pos_dip() -> Option<(f64, f64)> {
        #[cfg(target_os = "macos")]
        {
            macos_cg::cursor_pos_dip()
        }
        #[cfg(not(target_os = "macos"))]
        {
            None
        }
    }

    pub fn get_cursor_pos_phys() -> Option<(i32, i32)> {
        #[cfg(target_os = "macos")]
        {
            let (dx, dy) = macos_cg::cursor_pos_dip()?;
            let displays = enumerate_displays();
            let disp = crate::layout::display_nearest_dip_point(
                dx.round() as i32,
                dy.round() as i32,
                &displays,
            );
            let s = disp.map(|d| if d.scale > 0.1 { d.scale } else { 1.0 }).unwrap_or(1.0);
            if let Some(d) = disp {
                let px = d.phys_work.x + ((dx - d.dip_work.x as f64) * s).round() as i32;
                let py = d.phys_work.y + ((dy - d.dip_work.y as f64) * s).round() as i32;
                Some((px, py))
            } else {
                Some(((dx * s).round() as i32, (dy * s).round() as i32))
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            None
        }
    }

    pub fn is_left_button_down() -> bool {
        #[cfg(target_os = "macos")]
        {
            macos_cg::is_left_button_down()
        }
        #[cfg(not(target_os = "macos"))]
        {
            false
        }
    }

    pub fn is_window_responsive(_hwnd: isize) -> bool {
        true
    }

    pub fn enumerate_displays() -> Vec<DisplayInfo> {
        let cache = DISPLAY_CACHE.get_or_init(|| {
            Mutex::new((Instant::now() - Duration::from_secs(10), Vec::new()))
        });
        if let Ok(guard) = cache.lock() {
            if !guard.1.is_empty() && guard.0.elapsed() < Duration::from_secs(1) {
                return guard.1.clone();
            }
        }
        let Some(pet) = PET_WINDOW.get() else {
            return vec![];
        };
        let primary = pet.primary_monitor().ok().flatten();
        let primary_pos = primary.as_ref().map(|m| {
            let p = m.position();
            (p.x, p.y)
        });
        let mut displays: Vec<DisplayInfo> = pet
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|m| monitor_to_display(m, primary_pos))
            .collect();
        if displays.is_empty() {
            if let Some(m) = pet.current_monitor().ok().flatten().or(primary) {
                displays.push(monitor_to_display(&m, primary_pos));
            }
        }
        if !displays.is_empty() && !displays.iter().any(|d| d.is_primary) {
            displays[0].is_primary = true;
        }
        if !displays.is_empty() {
            if let Ok(mut guard) = cache.lock() {
                *guard = (Instant::now(), displays.clone());
            }
        }
        displays
    }

    pub fn display_for_phys_point(x: i32, y: i32) -> Option<DisplayInfo> {
        let displays = enumerate_displays();
        select_display_for_phys_point(x, y, &displays)
    }

    pub fn display_for_phys_rect(rect: Rect) -> Option<DisplayInfo> {
        let displays = enumerate_displays();
        select_display_for_phys_rect(rect, &displays)
    }

    pub fn spawn_foreground_monitor<F>(app_state: Arc<SharedApp>, on_change: F)
    where
        F: Fn(ForegroundUpdate) + Send + Sync + 'static,
    {
        #[cfg(target_os = "macos")]
        {
            thread::spawn(move || {
                let self_pid = std::process::id() as i32;
                let mut last_emitted: Option<ForegroundUpdate> = None;
                let mut last_host_bounds_phys: Option<Rect> = None;
                let mut last_host_id = String::new();
                while !app_state.quitting.load(Ordering::Relaxed) {
                    let displays = enumerate_displays();
                    let snapshot = macos_cg::probe_frontmost_host(self_pid, &displays);
                    let update = match snapshot {
                        macos_cg::FrontmostState::Host { bounds_phys, pid } => {
                            last_host_bounds_phys = Some(bounds_phys);
                            last_host_id = pid.to_string();
                            ForegroundUpdate {
                                foreground_kind: "host".to_string(),
                                host_bounds_phys: Some(bounds_phys),
                                attached: true,
                                native_following: false,
                                restore_generation: 0,
                                host_id: last_host_id.clone(),
                            }
                        }
                        macos_cg::FrontmostState::SelfOverHost { bounds_phys, pid } => {
                            last_host_bounds_phys = Some(bounds_phys);
                            last_host_id = pid.to_string();
                            ForegroundUpdate {
                                foreground_kind: "self".to_string(),
                                host_bounds_phys: Some(bounds_phys),
                                attached: true,
                                native_following: false,
                                restore_generation: 0,
                                host_id: last_host_id.clone(),
                            }
                        }
                        macos_cg::FrontmostState::SelfOnly => ForegroundUpdate {
                            foreground_kind: "self".to_string(),
                            host_bounds_phys: last_host_bounds_phys,
                            attached: last_host_bounds_phys.is_some(),
                            native_following: false,
                            restore_generation: 0,
                            host_id: last_host_id.clone(),
                        },
                        macos_cg::FrontmostState::Other => ForegroundUpdate {
                            foreground_kind: "other".to_string(),
                            host_bounds_phys: None,
                            attached: false,
                            native_following: false,
                            restore_generation: 0,
                            host_id: String::new(),
                        },
                    };
                    if last_emitted.as_ref() != Some(&update) {
                        last_emitted = Some(update.clone());
                        on_change(update);
                    }
                    thread::sleep(std::time::Duration::from_millis(120));
                }
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (app_state, on_change);
        }
    }

    #[cfg(target_os = "macos")]
    mod macos_cg {
        use super::*;
        use std::ffi::{c_char, c_void, CStr, CString};

        #[repr(C)]
        #[derive(Clone, Copy)]
        struct CGPoint {
            x: f64,
            y: f64,
        }

        #[repr(C)]
        #[derive(Clone, Copy)]
        struct CGSize {
            width: f64,
            height: f64,
        }

        #[repr(C)]
        #[derive(Clone, Copy)]
        struct CGRect {
            origin: CGPoint,
            size: CGSize,
        }

        const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1 << 0;
        const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;
        const K_CF_NUMBER_SINT32_TYPE: isize = 3;
        const K_CF_NUMBER_FLOAT64_TYPE: isize = 6;
        const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
        const K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION: i32 = 0;
        const K_CG_MOUSE_BUTTON_LEFT: u32 = 0;

        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGEventCreate(source: *const c_void) -> *const c_void;
            fn CGEventGetLocation(event: *const c_void) -> CGPoint;
            fn CGEventSourceButtonState(state_id: i32, button: u32) -> bool;
            fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> *const c_void;
            fn CGRectMakeWithDictionaryRepresentation(
                dict: *const c_void,
                rect: *mut CGRect,
            ) -> bool;
        }

        #[link(name = "CoreFoundation", kind = "framework")]
        extern "C" {
            fn CFArrayGetCount(the_array: *const c_void) -> isize;
            fn CFArrayGetValueAtIndex(the_array: *const c_void, idx: isize) -> *const c_void;
            fn CFDictionaryGetValue(the_dict: *const c_void, key: *const c_void) -> *const c_void;
            fn CFNumberGetValue(
                number: *const c_void,
                the_type: isize,
                value_ptr: *mut c_void,
            ) -> bool;
            fn CFStringCreateWithCString(
                alloc: *const c_void,
                c_str: *const c_char,
                encoding: u32,
            ) -> *const c_void;
            fn CFStringGetCString(
                the_string: *const c_void,
                buffer: *mut c_char,
                buffer_size: isize,
                encoding: u32,
            ) -> bool;
            fn CFRelease(cf: *const c_void);
        }

        pub enum FrontmostState {
            Host { bounds_phys: Rect, pid: i32 },
            SelfOverHost { bounds_phys: Rect, pid: i32 },
            SelfOnly,
            Other,
        }

        pub fn cursor_pos_dip() -> Option<(f64, f64)> {
            unsafe {
                let ev = CGEventCreate(std::ptr::null());
                if ev.is_null() {
                    return None;
                }
                let pt = CGEventGetLocation(ev);
                CFRelease(ev);
                if pt.x.is_finite() && pt.y.is_finite() {
                    Some((pt.x, pt.y))
                } else {
                    None
                }
            }
        }

        pub fn is_left_button_down() -> bool {
            unsafe {
                CGEventSourceButtonState(
                    K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION,
                    K_CG_MOUSE_BUTTON_LEFT,
                )
            }
        }

        unsafe fn cf_string(s: &str) -> *const c_void {
            let c = CString::new(s).unwrap();
            CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), K_CF_STRING_ENCODING_UTF8)
        }

        unsafe fn dict_i32(dict: *const c_void, key: *const c_void) -> Option<i32> {
            let val = CFDictionaryGetValue(dict, key);
            if val.is_null() {
                return None;
            }
            let mut out: i32 = 0;
            if CFNumberGetValue(
                val,
                K_CF_NUMBER_SINT32_TYPE,
                (&mut out as *mut i32).cast(),
            ) {
                Some(out)
            } else {
                None
            }
        }

        unsafe fn dict_f64(dict: *const c_void, key: *const c_void) -> Option<f64> {
            let val = CFDictionaryGetValue(dict, key);
            if val.is_null() {
                return None;
            }
            let mut out: f64 = 0.0;
            if CFNumberGetValue(
                val,
                K_CF_NUMBER_FLOAT64_TYPE,
                (&mut out as *mut f64).cast(),
            ) {
                Some(out)
            } else {
                None
            }
        }

        unsafe fn dict_string(dict: *const c_void, key: *const c_void) -> Option<String> {
            let val = CFDictionaryGetValue(dict, key);
            if val.is_null() {
                return None;
            }
            let mut buf = [0i8; 256];
            if CFStringGetCString(
                val,
                buf.as_mut_ptr(),
                buf.len() as isize,
                K_CF_STRING_ENCODING_UTF8,
            ) {
                Some(CStr::from_ptr(buf.as_ptr()).to_string_lossy().into_owned())
            } else {
                None
            }
        }

        fn is_antigravity_owner(owner: &str) -> bool {
            let lower = owner.trim().to_ascii_lowercase();
            lower == "antigravity" || lower.contains("antigravity")
        }

        fn dip_rect_to_phys(dip: Rect, displays: &[DisplayInfo]) -> Rect {
            if let Some(disp) = crate::layout::display_matching_rect(dip, displays) {
                disp.dip_to_phys(dip)
            } else {
                dip
            }
        }

        pub fn probe_frontmost_host(self_pid: i32, displays: &[DisplayInfo]) -> FrontmostState {
            unsafe {
                let arr = CGWindowListCopyWindowInfo(
                    K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY
                        | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
                    0,
                );
                if arr.is_null() {
                    return FrontmostState::Other;
                }
                let k_layer = cf_string("kCGWindowLayer");
                let k_alpha = cf_string("kCGWindowAlpha");
                let k_pid = cf_string("kCGWindowOwnerPID");
                let k_owner = cf_string("kCGWindowOwnerName");
                let k_bounds = cf_string("kCGWindowBounds");

                let count = CFArrayGetCount(arr);
                let mut saw_self_front = false;
                let mut result = FrontmostState::Other;

                for i in 0..count {
                    let dict = CFArrayGetValueAtIndex(arr, i);
                    if dict.is_null() {
                        continue;
                    }
                    let layer = dict_i32(dict, k_layer).unwrap_or(-1);
                    if layer != 0 {
                        continue;
                    }
                    let alpha = dict_f64(dict, k_alpha).unwrap_or(1.0);
                    if alpha <= 0.01 {
                        continue;
                    }
                    let bounds_dict = CFDictionaryGetValue(dict, k_bounds);
                    if bounds_dict.is_null() {
                        continue;
                    }
                    let mut cg_rect = CGRect {
                        origin: CGPoint { x: 0.0, y: 0.0 },
                        size: CGSize {
                            width: 0.0,
                            height: 0.0,
                        },
                    };
                    if !CGRectMakeWithDictionaryRepresentation(bounds_dict, &mut cg_rect) {
                        continue;
                    }
                    if cg_rect.size.width < 120.0 || cg_rect.size.height < 120.0 {
                        continue;
                    }
                    let pid = dict_i32(dict, k_pid).unwrap_or(0);
                    if pid == self_pid {
                        saw_self_front = true;
                        continue;
                    }
                    let owner = dict_string(dict, k_owner).unwrap_or_default();
                    if is_antigravity_owner(&owner) {
                        let dip = Rect {
                            x: cg_rect.origin.x.round() as i32,
                            y: cg_rect.origin.y.round() as i32,
                            width: cg_rect.size.width.round() as i32,
                            height: cg_rect.size.height.round() as i32,
                        };
                        let bounds_phys = dip_rect_to_phys(dip, displays);
                        result = if saw_self_front {
                            FrontmostState::SelfOverHost { bounds_phys, pid }
                        } else {
                            FrontmostState::Host { bounds_phys, pid }
                        };
                    } else if saw_self_front {
                        result = FrontmostState::Other;
                    } else {
                        result = FrontmostState::Other;
                    }
                    break;
                }

                if matches!(result, FrontmostState::Other) && saw_self_front && count == 1 {
                    result = FrontmostState::SelfOnly;
                }

                CFRelease(k_layer);
                CFRelease(k_alpha);
                CFRelease(k_pid);
                CFRelease(k_owner);
                CFRelease(k_bounds);
                CFRelease(arr);
                result
            }
        }
    }
}

pub use win::*;

#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;

    fn retina_displays() -> Vec<DisplayInfo> {
        vec![
            DisplayInfo {
                phys_work: Rect {
                    x: 0,
                    y: 74,
                    width: 2560,
                    height: 1590,
                },
                dip_work: Rect {
                    x: 0,
                    y: 37,
                    width: 1280,
                    height: 795,
                },
                scale: 2.0,
                is_primary: true,
            },
            DisplayInfo {
                phys_work: Rect {
                    x: 2560,
                    y: 0,
                    width: 1920,
                    height: 1080,
                },
                dip_work: Rect {
                    x: 2560,
                    y: 0,
                    width: 1920,
                    height: 1080,
                },
                scale: 1.0,
                is_primary: false,
            },
        ]
    }

    #[test]
    fn select_display_matches_overlapping_and_nearest() {
        let displays = retina_displays();
        let on_primary = Rect {
            x: 1800,
            y: 500,
            width: 720,
            height: 1108,
        };
        assert_eq!(
            win::select_display_for_phys_rect(on_primary, &displays).map(|d| d.is_primary),
            Some(true)
        );
        let on_secondary = Rect {
            x: 2700,
            y: 200,
            width: 360,
            height: 604,
        };
        assert_eq!(
            win::select_display_for_phys_rect(on_secondary, &displays).map(|d| d.is_primary),
            Some(false)
        );
        assert_eq!(
            win::select_display_for_phys_point(2800, 300, &displays).map(|d| d.is_primary),
            Some(false)
        );
    }
}
