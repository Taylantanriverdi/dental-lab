@echo off
chcp 65001 >nul
title DIGICAD Asistan Kurulumu
echo ============================================
echo   DIGICAD Yonetim Asistani - Tek Tikla Kurulum
echo ============================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo [HATA] Node.js kurulu degil. https://nodejs.org adresinden "LTS" surumunu kurup bu dosyayi tekrar calistirin.
  pause & exit /b 1
)
where firebase >nul 2>nul
if errorlevel 1 (
  echo Firebase araci kuruluyor, bekleyin...
  call npm install -g firebase-tools
  if errorlevel 1 ( echo [HATA] Kurulum basarisiz. & pause & exit /b 1 )
)
echo.
echo 1/4 En guncel dosyalar indiriliyor...
set "W=%TEMP%\digicad-kur"
if exist "%W%" rmdir /s /q "%W%"
mkdir "%W%"
powershell -NoProfile -Command "Invoke-WebRequest -UseBasicParsing https://github.com/Taylantanriverdi/dental-lab/archive/refs/heads/main.zip -OutFile '%W%\k.zip'; Expand-Archive '%W%\k.zip' '%W%' -Force"
if errorlevel 1 ( echo [HATA] Indirme basarisiz. & pause & exit /b 1 )
cd /d "%W%\dental-lab-main"
if errorlevel 1 ( echo [HATA] Klasor bulunamadi. & pause & exit /b 1 )
echo.
echo 2/4 Firebase girisi (tarayici acilirsa Google hesabinizla girin)...
call firebase projects:list >nul 2>nul
if errorlevel 1 call firebase login
echo.
echo 3/4 Paketler hazirlaniyor...
cd functions
call npm install --no-audit --no-fund
cd ..
echo.
echo 4/4 DeepSeek anahtari:
echo     Asagida anahtari yapistirip ENTER'a basin (yazdiginiz gorunmez).
echo.
call firebase functions:secrets:set DEEPSEEK_API_KEY --project primer-dental
if errorlevel 1 ( echo [HATA] Anahtar kaydedilemedi. & pause & exit /b 1 )
echo.
echo Asistan yayinlaniyor (2-5 dakika surebilir)...
call firebase deploy --only functions:asistan --project primer-dental --force
if errorlevel 1 ( echo [HATA] Yayin basarisiz, ekrandaki mesaji bana gonderin. & pause & exit /b 1 )
echo.
echo ============================================
echo   TAMAM! Yonetim Sistemi'nde sag alttaki
echo   robot dugmesinden asistana soru sorabilirsiniz.
echo ============================================
pause
