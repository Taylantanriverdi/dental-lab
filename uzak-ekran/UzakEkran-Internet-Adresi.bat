@echo off
rem Uzak Ekran - merkeze internet adresi verir (yalniz merkez bilgisayarda bir kez calistirin).
title Uzak Ekran internet adresi
net session >nul 2>nul
if errorlevel 1 (
  echo Yonetici izni isteniyor...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
echo ============================================================
echo   Bu islem Uzak Ekran panelinizi internetten acilir yapar.
echo   Panel sifreniz uzun olmali; iki adimli girisi de acin.
echo   Vazgecmek icin bu pencereyi kapatin.
echo ============================================================
pause
set "TS=%ProgramFiles%\Tailscale\tailscale.exe"
if not exist "%TS%" (
  echo Tailscale kuruluyor...
  winget install --id Tailscale.Tailscale -e --accept-source-agreements --accept-package-agreements
)
if not exist "%TS%" (
  echo [HATA] Tailscale kurulamadi. https://tailscale.com/download adresinden kurup bu dosyayi yeniden calistirin.
  pause
  exit /b 1
)
echo.
echo Tailscale girisi: tarayici acilirsa hesabinizla girin...
"%TS%" up --unattended
if errorlevel 1 goto hata
echo.
echo Adres aciliyor. Izin baglantisi cikarsa tarayicida acip onaylayin...
"%TS%" funnel --bg 8480
if errorlevel 1 goto hata
echo.
"%TS%" funnel status
echo.
echo TAMAM. Yukaridaki https://....ts.net adresi panelinizin adresidir.
echo Calismaya baslamasi 10 dakikayi bulabilir.
echo Kapatmak isterseniz: "%TS%" funnel --https=443 off
pause
exit /b 0
:hata
echo [HATA] Islem tamamlanamadi. Yukaridaki mesaji okuyup yeniden deneyin.
pause
exit /b 1
