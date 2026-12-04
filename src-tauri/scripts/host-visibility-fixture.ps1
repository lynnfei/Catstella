param(
    [string]$ControlDir,
    [int]$ProbePid
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class HostVisibilityFixture {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int mode);
    [DllImport("user32.dll")] public static extern bool DestroyWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern void PostQuitMessage(int status);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern ushort RegisterClass(ref WindowClass windowClass);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr CreateWindowEx(
        uint exStyle, string className, string title, uint style, int x, int y, int width, int height,
        IntPtr parent, IntPtr menu, IntPtr instance, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr DefWindowProc(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    private delegate IntPtr WindowProc(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WindowClass {
        public uint Style;
        public WindowProc Procedure;
        public int ClassBytes, WindowBytes;
        public IntPtr Instance, Icon, Cursor, Background;
        public string MenuName, ClassName;
    }
    private static readonly WindowProc dispatch = (window, message, wParam, lParam) => {
        if (message == 2) PostQuitMessage(0);
        return DefWindowProc(window, message, wParam, lParam);
    };
    public const string ClassName = "CatstellaIsolatedHostFixture";
    public static IntPtr CreateHost() {
        var module = GetModuleHandle(null);
        var windowClass = new WindowClass { Instance = module, ClassName = ClassName, Procedure = dispatch, Background = (IntPtr)6 };
        if (RegisterClass(ref windowClass) == 0) throw new System.ComponentModel.Win32Exception();
        var window = CreateWindowEx(0, ClassName, "Catstella isolated host fixture", 0x00cf0000,
            120, 120, 800, 620, IntPtr.Zero, IntPtr.Zero, module, IntPtr.Zero);
        if (window == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
        ShowWindow(window, 5);
        return window;
    }
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint thread, uint attach, bool enable);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr window);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    public static void Activate(IntPtr window) {
        uint owner;
        uint foreground = GetWindowThreadProcessId(GetForegroundWindow(), out owner);
        uint own = GetCurrentThreadId();
        bool attached = foreground != 0 && foreground != own && AttachThreadInput(own, foreground, true);
        BringWindowToTop(window);
        SetForegroundWindow(window);
        if (attached) AttachThreadInput(own, foreground, false);
    }
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    private delegate bool Visitor(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visitor visitor, IntPtr data);
    public static IntPtr FindPet(int processId) {
        IntPtr pet = IntPtr.Zero;
        EnumWindows((window, data) => {
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            if (owner != processId) return true;
            var name = new StringBuilder(128);
            GetWindowText(window, name, name.Capacity);
            if (name.ToString() != "Catstella \u00b7 \u684c\u5ba0") return true;
            pet = window;
            return false;
        }, IntPtr.Zero);
        return pet;
    }
}
"@

if ($ProbePid -gt 0) {
    $window = [HostVisibilityFixture]::FindPet($ProbePid)
    [pscustomobject]@{
        found = $window -ne [IntPtr]::Zero
        visible = [HostVisibilityFixture]::IsWindowVisible($window)
        topmost = ([HostVisibilityFixture]::GetWindowLong($window, -20) -band 8) -ne 0
    } | ConvertTo-Json -Compress
    exit
}

Add-Type -AssemblyName System.Windows.Forms
$window = [HostVisibilityFixture]::CreateHost()
[System.IO.File]::WriteAllText((Join-Path $ControlDir 'class.txt'), [HostVisibilityFixture]::ClassName)
[HostVisibilityFixture]::Activate($window)

$timer = New-Object Windows.Forms.Timer
$timer.Interval = 50
$timer.Add_Tick({
    $request = Join-Path $ControlDir 'command.txt'
    if (-not (Test-Path -LiteralPath $request -PathType Leaf)) { return }
    $command = [System.IO.File]::ReadAllText($request)
    switch ($command) {
        'minimize' { [void][HostVisibilityFixture]::ShowWindow($window, 6) }
        'restore' {
            [void][HostVisibilityFixture]::ShowWindow($window, 9)
            [HostVisibilityFixture]::Activate($window)
        }
        'close' {
            [void][HostVisibilityFixture]::DestroyWindow($window)
            [Windows.Forms.Application]::ExitThread()
        }
    }
    Remove-Item -LiteralPath $request
})
$timer.Start()
[Windows.Forms.Application]::Run()
$timer.Dispose()

