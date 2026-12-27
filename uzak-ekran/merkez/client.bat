@echo off
rem Uzak Ekran - bu bilgisayari merkeze ekler. Ayni dosya butun bilgisayarlarda calisir.
title Uzak Ekran kurulumu
echo.
echo   Uzak Ekran bu bilgisayara kuruluyor.
echo   Kurulunca merkez bu ekrani gorebilir ve kontrol edebilir.
echo.
echo   1. Windows izin sorarsa "Evet" deyin.
echo   2. Acilan pencerede bilgisayara bir ad verin ve sifreyi yazin.
echo.
set "EXE=%TEMP%\UzakEkran-Kur-%RANDOM%%RANDOM%.exe"
echo Indiriliyor, bekleyin...
curl -fsSL -o "%EXE%" "__MERKEZ__/kur/UzakEkran-Kur.exe"
if errorlevel 1 (
  echo.
  echo [HATA] Merkeze ulasilamadi. Merkez bilgisayar ve internet acik mi?
  echo.
  pause
  exit /b 1
)
"%EXE%"
set "RC=%ERRORLEVEL%"
del "%EXE%" >nul 2>&1
if not "%RC%"=="0" (
  echo.
  echo Kurulum tamamlanmadi.
  echo.
  pause
  exit /b 1
)
exit /b 0
