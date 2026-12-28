[Setup]
AppName=boCut Studio 3.0
AppVersion=3.0.0
DefaultDirName={localappdata}\boCutStudio3
DefaultGroupName=boCut Studio 3.0
OutputBaseFilename=boCut-Studio-3.0-Setup
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\bocut_desktop.exe

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "dist\*"; DestDir: "{app}\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "dist-server\*"; DestDir: "{app}\dist-server"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "desktop\bocut_desktop.py"; DestDir: "{app}\desktop"; Flags: ignoreversion

[Icons]
Name: "{group}\boCut Studio 3.0"; Filename: "{app}\bocut_desktop.exe"
Name: "{autodesktop}\boCut Studio 3.0"; Filename: "{app}\bocut_desktop.exe"
