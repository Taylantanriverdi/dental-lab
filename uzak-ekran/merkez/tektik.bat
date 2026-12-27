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
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText('%~f0',[Text.Encoding]::UTF8); $m='#'+'POWERSHELL'; iex $t.Substring($t.IndexOf($m)+$m.Length)"
if errorlevel 1 ( echo. & pause )
exit /b

#POWERSHELL
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$exe = Join-Path ([IO.Path]::GetTempPath()) ('UzakEkran-Kur-' + [Guid]::NewGuid().ToString('N') + '.exe')
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Write-Host ''
  Write-Host 'Program indiriliyor, bekleyin...' -ForegroundColor Cyan
  try {
    Invoke-WebRequest -UseBasicParsing -Uri '__MERKEZ__/agent/kur' -Headers @{ 'X-Davet' = '__ANAHTAR__' } -OutFile $exe
  } catch {
    $k = 0
    if ($_.Exception.Response) { $k = [int]$_.Exception.Response.StatusCode }
    if ($k -eq 403) { throw 'Bu kurulum dosyasinin suresi dolmus veya iptal edilmis. Panelden yenisini indirin.' }
    throw 'Merkeze ulasilamadi (__MERKEZ__). Merkez bilgisayar ve internet acik mi?'
  }
  Write-Host 'Kuruluyor...' -ForegroundColor Cyan
  $p = Start-Process -FilePath $exe -ArgumentList '--tek-tik' -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw 'Kurulum tamamlanmadi.' }
  Write-Host 'Tamam. Bu bilgisayar panelde gorunecek.' -ForegroundColor Green
  Start-Sleep -Seconds 3
} catch {
  Write-Host ('[HATA] ' + $_.Exception.Message) -ForegroundColor Red
  exit 1
} finally {
  Remove-Item -LiteralPath $exe -Force -ErrorAction SilentlyContinue
}
