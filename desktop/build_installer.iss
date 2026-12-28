[Setup]
AppName=boCut Studio 3.0
AppVersion=3.0.0
DefaultDirName={localappdata}\boCutStudio3
DefaultGroupName=boCut Studio 3.0
OutputBaseFilename=boCut-Studio-3.0-Setup
OutputDir=..\release-installer
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\boCutStudio3.exe

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\release\boCutStudio3.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\release\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\release\dist\*"; DestDir: "{app}\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\release\dist-server\*"; DestDir: "{app}\dist-server"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\release\node_modules\*"; DestDir: "{app}\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\boCut Studio 3.0"; Filename: "{app}\boCutStudio3.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\boCut Studio 3.0"; Filename: "{app}\boCutStudio3.exe"; WorkingDir: "{app}"

[Run]
Filename: "{app}\boCutStudio3.exe"; Description: "Запустить boCut Studio 3.0"; Flags: nowait postinstall skipifsilent
