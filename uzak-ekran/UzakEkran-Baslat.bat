@echo off
rem Uzak Ekran - baslatma dosyasi (cift tiklayin).
rem Ilk calistirmada programi GitHub'dan indirip kurar, sonra paneli acar.
title Uzak Ekran
setlocal enableextensions
set "BASE=https://raw.githubusercontent.com/Taylantanriverdi/dental-lab/main/uzak-ekran/yayin"
set "DIR=%LOCALAPPDATA%\UzakEkranMerkez\program"
set "EXE=%DIR%\UzakEkran-Merkez.exe"

if not exist "%EXE%" if exist "%EXE%.eski" move /y "%EXE%.eski" "%EXE%" >nul 2>&1
if exist "%EXE%" goto run

echo Uzak Ekran indiriliyor, bekleyin...
if not exist "%DIR%" mkdir "%DIR%"
curl -fSL -o "%DIR%\yeni.exe" "%BASE%/UzakEkran-Merkez-son.exe"
if errorlevel 1 goto indhata
curl -fsSL -o "%DIR%\yeni.sha" "%BASE%/UzakEkran-Merkez-son.exe.sha256"
if errorlevel 1 goto indhata

set "GOT="
for /f "skip=1 delims=" %%h in ('certutil -hashfile "%DIR%\yeni.exe" SHA256') do if not defined GOT set "GOT=%%h"
set "GOT=%GOT: =%"
set /p WANT=<"%DIR%\yeni.sha"
set "WANT=%WANT: =%"
del "%DIR%\yeni.sha" >nul 2>&1
if /i not "%GOT%"=="%WANT%" (
  del "%DIR%\yeni.exe" >nul 2>&1
  echo [HATA] Indirilen dosya dogrulanamadi. Birkac dakika sonra yeniden deneyin.
  echo.
  pause
  exit /b 1
)
move /y "%DIR%\yeni.exe" "%EXE%" >nul

powershell -NoProfile -Command "$w=New-Object -ComObject WScript.Shell;$s=$w.CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Desktop'),'Uzak Ekran.lnk'));$s.TargetPath=$env:EXE;$s.WorkingDirectory=$env:DIR;$s.Save()" >nul 2>&1
echo Kuruldu. Masaustune "Uzak Ekran" kisayolu kondu.

:run
rem Baska klasorden acilmis eski kopya varsa kapat; sifre ve bilgisayar listesi korunur.
taskkill /F /IM UzakEkran-Merkez.exe >nul 2>&1
ping -n 3 127.0.0.1 >nul
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v UzakEkranMerkez /t REG_SZ /d "\"%EXE%\" -sessiz" /f >nul
start "" "%EXE%"
timeout /t 2 >nul
exit /b 0

:indhata
echo.
echo [HATA] Indirme basarisiz. Internet baglantisini kontrol edip yeniden deneyin.
echo (Windows 10 veya 11 gerekir.)
echo.
pause
exit /b 1
