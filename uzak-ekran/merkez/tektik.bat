@echo off
rem Uzak Ekran - bu bilgisayari sisteme ekler (cift tiklayin).
rem Ayni dosya butun bilgisayarlarda kullanilabilir.
title Uzak Ekran kurulumu
echo ============================================================
echo   Bu bilgisayar Uzak Ekran sistemine ekleniyor.
echo   Kurulunca ekrani uzaktan gorulebilir ve kontrol edilebilir.
echo   Saatin yanindaki simgeden duraklatilabilir veya kaldirilabilir.
echo   Windows izin sorarsa "Evet" deyin.
echo ============================================================
echo.
set "EXE=%TEMP%\UzakEkran-Kur-%RANDOM%%RANDOM%.exe"
echo Program indiriliyor, bekleyin...
curl -fSL -H "X-Davet: __ANAHTAR__" -o "%EXE%" "__MERKEZ__/agent/kur"
if errorlevel 1 (
  echo.
  echo [HATA] Merkeze ulasilamadi veya kurulum dosyasinin suresi dolmus.
  echo Merkez bilgisayar ve internet acik mi? Panelden yeni dosya indirin.
  echo.
  pause
  exit /b 1
)
echo Kuruluyor...
"%EXE%" --tek-tik
set "RC=%ERRORLEVEL%"
del "%EXE%" >nul 2>&1
if not "%RC%"=="0" (
  echo [HATA] Kurulum tamamlanmadi.
  echo.
  pause
  exit /b 1
)
echo.
echo Tamam. Bu bilgisayar panelde gorunecek.
timeout /t 4 >nul
exit /b 0
