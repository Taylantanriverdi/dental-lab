#!/bin/sh
# Linux/macOS/WSL üzerinde derler. Gerekenler: Go 1.24+, x86_64-w64-mingw32-windres
set -e
cd "$(dirname "$0")"
V=$(sed -n 's/^const V = "\(.*\)"/\1/p' surum/surum.go)
VC=$(echo "$V" | tr . ,),0
res() { # klasör, açıklama, dosya adı
cat > kaynak/$1.manifest <<M
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo><compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility><dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency></assembly>
M
cat > kaynak/$1.rc <<R
#pragma code_page(65001)
1 ICON "kaynak/simge.ico"
1 24 "kaynak/$1.manifest"
1 VERSIONINFO
FILEVERSION $VC
PRODUCTVERSION $VC
BEGIN
 BLOCK "StringFileInfo"
 BEGIN
  BLOCK "041f04b0"
  BEGIN
   VALUE "FileDescription", "$2"
   VALUE "ProductName", "Uzak Ekran"
   VALUE "FileVersion", "$V"
   VALUE "ProductVersion", "$V"
   VALUE "OriginalFilename", "$3"
  END
 END
 BLOCK "VarFileInfo"
 BEGIN
  VALUE "Translation", 0x41f, 1200
 END
END
R
x86_64-w64-mingw32-windres --preprocessor=cpp kaynak/$1.rc -O coff -o $1/kaynak_windows_amd64.syso
}
res ajan "Uzak Ekran Ajan" UzakEkranAjan.exe
res merkez "Uzak Ekran Merkez" UzakEkran-Merkez.exe
export CGO_ENABLED=0 GOARCH=amd64
F="-trimpath"
mkdir -p merkez/gomulu; rm -f merkez/gomulu/ajan.exe
GOOS=windows go build $F -ldflags "-s -w -H windowsgui" -o merkez/gomulu/ajan.exe ./ajan
mkdir -p cikti
GOOS=windows go build $F -ldflags "-s -w -H windowsgui" -o cikti/UzakEkran-Merkez.exe ./merkez
GOOS=linux go build $F -ldflags "-s -w" -o cikti/uzakekran-merkez-linux ./merkez
ls -l cikti merkez/gomulu
