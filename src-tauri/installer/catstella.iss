; Catstella Inno Setup Script — compiled by src-tauri/scripts/build-tauri-installer.cjs
#define AppName "Catstella"
#define AppExe "Catstella.exe"
#define AppId "{{B7E4D1F2-9C3A-4F8B-8D6E-2A1F9C5B4E30}"

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Catstella Community
DefaultDirName={localappdata}\Programs\Catstella
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename=Catstella-Setup-{#AppVersion}-x64
SetupIconFile={#SetupIcon}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no
PrivilegesRequired=lowest
CloseApplications=yes
CloseApplicationsFilter=Catstella.exe,catstella-tauri.exe,*.dll
RestartApplications=no
UninstallDisplayName={#AppName}
UninstallDisplayIcon={app}\{#AppExe}
UninstallLogMode=overwrite

[Languages]
Name: "chinese"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Types]
Name: "full"; Description: "完整安装（桌面桌宠 + 皮肤 + 按需下载 Web 扩展）"
Name: "compact"; Description: "仅桌面端（桌面桌宠 + 皮肤）"
Name: "custom"; Description: "自定义"

[Components]
Name: "core"; Description: "Catstella 桌面桌宠 + Dream Skin（必装核心）"; Types: full compact custom; Flags: fixed
Name: "webext"; Description: "浏览器伴侣扩展（安装时直连 GitHub 按需下载）"; Types: full custom
Name: "webext\chromium"; Description: "Chrome / Edge 扩展包（.zip）"; Types: full custom
Name: "webext\firefox"; Description: "Firefox 扩展包（.xpi）"; Types: full custom

[Tasks]
Name: "hostlink"; Description: "打开 Antigravity 时自动联动启动 Catstella（推荐）"
Name: "hostcdp"; Description: "自动配置 Antigravity 快捷方式以启用皮肤与配额监测（推荐）"
Name: "autostart"; Description: "Windows 开机登录后自动启动 Catstella"; Flags: unchecked

[Files]
Source: "{#StageDir}\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion; Components: core
Source: "{#StageDir}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion; Components: core
Source: "{#StageDir}\NOTICE.md"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist; Components: core
Source: "{#StageDir}\ASSETS.md"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist; Components: core
Source: "{#StageDir}\icons\*.ico"; DestDir: "{app}\icons"; Flags: ignoreversion; Components: core
Source: "{#StageDir}\web-plugin-guide.html"; DestDir: "{app}\web-extension"; Flags: ignoreversion skipifsourcedoesntexist; Components: webext
#if IncludeWebExt == "1"
Source: "{#WebExtFiles}\kimino-gemini-companion.xpi"; DestDir: "{app}\web-extension"; Flags: ignoreversion; Components: webext\firefox
Source: "{#WebExtFiles}\kimino-gemini-companion-edge-chrome.zip"; DestDir: "{app}\web-extension"; Flags: ignoreversion; Components: webext\chromium
#endif

[Icons]
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; IconFilename: "{app}\icons\launch.ico"; Components: core
Name: "{autoprograms}\Catstella\启动 Catstella"; Filename: "{app}\{#AppExe}"; IconFilename: "{app}\icons\launch.ico"; Components: core
Name: "{autoprograms}\Catstella\设置中心"; Filename: "{app}\{#AppExe}"; Parameters: "--settings"; IconFilename: "{app}\icons\settings.ico"; Components: core
Name: "{autoprograms}\Catstella\卸载"; Filename: "{uninstallexe}"; IconFilename: "{app}\icons\uninstall.ico"; Components: core

[Run]
Filename: "{app}\{#AppExe}"; Description: "立即启动 Catstella"; Flags: postinstall nowait skipifdoesntexist; Check: CoreSelected
Filename: "{app}\web-extension\web-plugin-guide.html"; Description: "查看 Web 插件安装指引"; Flags: postinstall shellexec skipifsilent skipifdoesntexist unchecked; Check: WebExtSelected

[Code]
var
  DownloadPage: TDownloadWizardPage;
  DownloadChromiumQueued, DownloadFirefoxQueued: Boolean;
  DownloadWarningShown: Boolean;
  PreviousPinkStaged: Boolean;

function OnDownloadProgress(const Url, FileName: String; const Progress, ProgressMax: Int64): Boolean;
begin
  if ProgressMax <> 0 then
    Log(Format('Downloading %s: %d of %d bytes', [FileName, Progress, ProgressMax]));
  Result := True;
end;

procedure InitializeWizard();
begin
  DownloadPage := CreateDownloadPage('下载浏览器伴侣扩展', '正在从 GitHub Release 按需拉取所选扩展包（失败时自动跳过，不影响桌面安装）…', @OnDownloadProgress);
end;

function CoreSelected(): Boolean;
begin
  Result := WizardIsComponentSelected('core');
end;

function WebExtSelected(): Boolean;
begin
  Result := WizardIsComponentSelected('webext') or WizardIsComponentSelected('webext\chromium') or WizardIsComponentSelected('webext\firefox');
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  BaseUrl: String;
begin
  Result := True;
  DownloadChromiumQueued := False;
  DownloadFirefoxQueued := False;
  if (CurPageID = wpReady) and ('{#IncludeWebExt}' <> '1') then begin
    if WizardIsComponentSelected('webext\chromium') or WizardIsComponentSelected('webext\firefox') then begin
      BaseUrl := 'https://github.com/lynnfei/Catstella/releases/download/v{#AppVersion}';
      DownloadPage.Clear;
      if WizardIsComponentSelected('webext\chromium') then begin
        DownloadPage.Add(BaseUrl + '/kimino-gemini-companion-edge-chrome.zip', 'kimino-gemini-companion-edge-chrome.zip', '');
        DownloadChromiumQueued := True;
      end;
      if WizardIsComponentSelected('webext\firefox') then begin
        DownloadPage.Add(BaseUrl + '/kimino-gemini-companion.xpi', 'kimino-gemini-companion.xpi', '');
        DownloadFirefoxQueued := True;
      end;
      DownloadPage.Show;
      try
        try
          DownloadPage.Download;
        except
          if not DownloadWarningShown then begin
            DownloadWarningShown := True;
            Log('Web extension download skipped/failed: ' + GetExceptionMessage);
          end;
        end;
      finally
        DownloadPage.Hide;
      end;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  AppExe, AppDir, PreviewDir, PreviewExe, PreviewTauriExe, LegacyDir, LegacyExe, LegacyKey: String;
begin
  Result := '';
  AppDir := ExpandConstant('{app}');
  AppExe := AppDir + '\{#AppExe}';
  if FileExists(AppExe) then begin
    Exec(AppExe, '--quit', AppDir, SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Sleep(450);
  end;

  PreviewDir := ExpandConstant('{localappdata}\Programs\Catstella-Tauri');
  PreviewTauriExe := PreviewDir + '\Catstella.exe';
  if FileExists(PreviewTauriExe) then begin
    Exec(PreviewTauriExe, '--quit', PreviewDir, SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Sleep(450);
  end;
  PreviewExe := PreviewDir + '\catstella-tauri.exe';
  if FileExists(PreviewExe) then begin
    Exec(PreviewExe, '--quit', PreviewDir, SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Sleep(450);
  end;

  LegacyDir := ExpandConstant('{localappdata}\Programs\Catstella\Suite');
  LegacyExe := LegacyDir + '\StarSuite.exe';
  LegacyKey := 'Software\AntigravityStarSuite\Suite';
  if FileExists(LegacyExe) then begin
    RegWriteDWordValue(HKEY_CURRENT_USER, LegacyKey, 'AutoStart', 0);
    RegWriteDWordValue(HKEY_CURRENT_USER, LegacyKey, 'HostLink', 0);
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'AntigravityStarSuiteSuite');
    Exec(LegacyExe, '--quit', LegacyDir, SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Sleep(450);
  end;
end;

function CopyLegacyCharacterFile(const Source, Destination, Name: String): Boolean;
begin
  Result := (not FileExists(Source + '\' + Name) or
    FileCopy(Source + '\' + Name, Destination + '\' + Name, True));
end;

function CopyLegacyPink(const Source, Destination: String): Boolean;
var
  Extension, Name: String;
  Names: TArrayOfString;
  I, J: Integer;
begin
  Result := False;
  if not (FileExists(Source + '\frames\idle.png') or FileExists(Source + '\frames\idle.webp') or
          FileExists(Source + '\idle.png') or FileExists(Source + '\idle.webp')) then exit;
  if not ForceDirectories(Destination + '\frames') then exit;
  if not CopyLegacyCharacterFile(Source, Destination, 'manifest.json') then exit;
  SetArrayLength(Names, 6);
  Names[0] := 'idle';
  Names[1] := 'blink';
  Names[2] := 'proud';
  Names[3] := 'sad';
  Names[4] := 'shy';
  Names[5] := 'angry';
  for I := 0 to 1 do begin
    if I = 0 then Extension := '.png' else Extension := '.webp';
    for J := 0 to GetArrayLength(Names) - 1 do begin
      Name := Names[J] + Extension;
      if not CopyLegacyCharacterFile(Source + '\frames', Destination + '\frames', Name) then exit;
      if not CopyLegacyCharacterFile(Source, Destination, Name) then exit;
    end;
  end;
  Result := True;
end;

function CreatePinkStagingDir(const BaseDir: String): String;
var
  I: Integer;
  Candidate: String;
begin
  Result := '';
  for I := 0 to 31 do begin
    Candidate := BaseDir + '\.genai-pink-migration-' + IntToStr(I);
    if CreateDir(Candidate) then begin
      Result := Candidate;
      exit;
    end;
  end;
end;

procedure PreserveLegacyPink(const AppDir, LocalAppDataDir, UserHome: String);
var
  BaseDir, Destination, Source, Staging: String;
  Candidates: TArrayOfString;
  I, J: Integer;
  PackId: String;
begin
  if UserHome = '' then exit;
  BaseDir := UserHome + '\.antigravity-cat-widget\character-packs';
  Destination := BaseDir + '\genai-pink';
  if DirExists(Destination) or FileExists(Destination) or
     DirExists(BaseDir + '\lin-cat') or FileExists(BaseDir + '\lin-cat') then exit;
  SetArrayLength(Candidates, 7);
  Candidates[0] := AppDir + '\assets\character-packs';
  Candidates[1] := AppDir + '\character-packs';
  Candidates[2] := AppDir + '\resources\assets\character-packs';
  Candidates[3] := AppDir + '\resources\app\Antigravity-Cat-Widget\assets\character-packs';
  Candidates[4] := AppDir + '\Suite\resources\app\Antigravity-Cat-Widget\assets\character-packs';
  Candidates[5] := LocalAppDataDir + '\Programs\Catstella-Tauri\assets\character-packs';
  Candidates[6] := LocalAppDataDir + '\Programs\Catstella\assets\character-packs';
  for J := 0 to 1 do begin
    if J = 0 then PackId := 'genai-pink' else PackId := 'lin-cat';
    for I := 0 to GetArrayLength(Candidates) - 1 do begin
      Source := Candidates[I] + '\' + PackId;
      if DirExists(Source) then begin
        if not ForceDirectories(BaseDir) then begin
          Log('Could not create the local character directory');
          exit;
        end;
        Staging := CreatePinkStagingDir(BaseDir);
        if Staging = '' then begin
          Log('Could not create a staging directory for genai-pink');
          exit;
        end;
        try
          if CopyLegacyPink(Source, Staging) then begin
            if RenameFile(Staging, Destination) then begin
              Log('Archived genai-pink as a local character');
              exit;
            end;
          end;
          Log('Could not archive pink character from ' + Source);
        finally
          if DirExists(Staging) then DelTree(Staging, True, True, True);
        end;
      end;
    end;
    end;
end;

// Older Tauri releases embedded the images directly in the executable.
// Retain the old file as inert data only until the new executable can read it.
procedure StageEmbeddedPink(const AppDir, LocalAppDataDir, UserHome: String);
var
  BaseDir, Previous, PreviewDir, Staged: String;
begin
  if (UserHome = '') or (not CoreSelected()) then exit;
  BaseDir := UserHome + '\.antigravity-cat-widget\character-packs';
  if DirExists(BaseDir + '\genai-pink') or FileExists(BaseDir + '\genai-pink') or
     DirExists(BaseDir + '\lin-cat') or FileExists(BaseDir + '\lin-cat') then exit;
  PreviewDir := LocalAppDataDir + '\Programs\Catstella-Tauri';
  Previous := AppDir + '\{#AppExe}';
  if not FileExists(Previous) then Previous := AppDir + '\catstella-tauri.exe';
  if not FileExists(Previous) then Previous := PreviewDir + '\{#AppExe}';
  if not FileExists(Previous) then Previous := PreviewDir + '\catstella-tauri.exe';
  if not FileExists(Previous) then exit;
  Staged := ExpandConstant('{tmp}\catstella-legacy-pink.dat');
  PreviousPinkStaged := FileCopy(Previous, Staged, True);
  if not PreviousPinkStaged then Log('Could not stage the previous embedded character assets');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  autoFlag, linkFlag, ResultCode: Integer;
  AppDir, AppExe, StartupKey, WatcherCmd, WebExtDir, TmpZip, TmpXpi: String;
begin
  if CurStep = ssInstall then begin
    try
      PreserveLegacyPink(ExpandConstant('{app}'), ExpandConstant('{localappdata}'), ExpandConstant('{%USERPROFILE|}'));
      StageEmbeddedPink(ExpandConstant('{app}'), ExpandConstant('{localappdata}'), ExpandConstant('{%USERPROFILE|}'));
    except
      Log('Could not archive lin-cat: ' + GetExceptionMessage);
    end;
  end;
  if CurStep = ssPostInstall then begin
    AppDir := ExpandConstant('{app}');
    AppExe := AppDir + '\{#AppExe}';
    if PreviousPinkStaged then begin
      if not Exec(AppExe, '--preserve-legacy-pink', ExpandConstant('{tmp}'), SW_HIDE, ewWaitUntilTerminated, ResultCode) then
        Log('Could not run the embedded character migration')
      else if ResultCode = 0 then
        Log('Local pink character preserved')
      else if ResultCode = 2 then
        Log('No known embedded pink character in the previous installation')
      else
        Log('Could not preserve the embedded character');
      DeleteFile(ExpandConstant('{tmp}\catstella-legacy-pink.dat'));
    end;
    StartupKey := 'Software\Catstella\Startup';
    autoFlag := 0;
    linkFlag := 0;
    if WizardIsTaskSelected('autostart') then autoFlag := 1;
    if WizardIsTaskSelected('hostlink') then linkFlag := 1;

    RegWriteDWordValue(HKEY_CURRENT_USER, StartupKey, 'AutoStart', autoFlag);
    RegWriteDWordValue(HKEY_CURRENT_USER, StartupKey, 'HostLink', linkFlag);
    RegWriteStringValue(HKEY_CURRENT_USER, StartupKey, 'InstallPath', AppDir);

    if (autoFlag = 1) or (linkFlag = 1) then begin
      WatcherCmd := '"' + AppExe + '" --watch-host';
      RegWriteStringValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'CatstellaWatcher', WatcherCmd);
      Exec(AppExe, '--watch-host', AppDir, SW_HIDE, ewNoWait, ResultCode);
    end else begin
      RegDeleteValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'CatstellaWatcher');
    end;

    if WizardIsTaskSelected('hostcdp') then begin
      Exec(AppExe, '--configure-host-shortcuts', AppDir, SW_HIDE, ewWaitUntilTerminated, ResultCode);
    end;

    if '{#IncludeWebExt}' <> '1' then begin
      WebExtDir := AppDir + '\web-extension';
      ForceDirectories(WebExtDir);
      TmpZip := ExpandConstant('{tmp}\kimino-gemini-companion-edge-chrome.zip');
      if DownloadChromiumQueued and FileExists(TmpZip) then begin
        FileCopy(TmpZip, WebExtDir + '\kimino-gemini-companion-edge-chrome.zip', False);
      end;
      TmpXpi := ExpandConstant('{tmp}\kimino-gemini-companion.xpi');
      if DownloadFirefoxQueued and FileExists(TmpXpi) then begin
        FileCopy(TmpXpi, WebExtDir + '\kimino-gemini-companion.xpi', False);
      end;
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
  AppDir, AppExe: String;
begin
  if CurUninstallStep = usUninstall then begin
    AppDir := ExpandConstant('{app}');
    AppExe := AppDir + '\{#AppExe}';
    if FileExists(AppExe) then begin
      Exec(AppExe, '--quit', AppDir, SW_HIDE, ewWaitUntilTerminated, ResultCode);
      Sleep(600);
    end;
  end;
  if CurUninstallStep = usPostUninstall then begin
    RegDeleteKeyIncludingSubkeys(HKEY_CURRENT_USER, 'Software\Catstella\Startup');
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'CatstellaWatcher');
  end;
end;
