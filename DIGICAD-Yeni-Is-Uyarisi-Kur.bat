@echo off
rem DIGICAD Yeni Is Uyarisi - panel ve tarayici kapaliyken de uyari verir (cift tiklayin).
rem Kucuk programi bu bilgisayarda hazirlar ve Windows acilisina ekler. Yonetici yetkisi istemez.
title DIGICAD Yeni Is Uyarisi kurulumu
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText('%~f0',[Text.Encoding]::UTF8); $m='#'+'POWERSHELL'; iex $t.Substring($t.IndexOf($m)+$m.Length)"
echo.
pause
exit /b

#POWERSHELL
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$base = 'https://taylantanriverdi.github.io/dental-lab'
$dir  = Join-Path $env:LOCALAPPDATA 'DIGICAD\YeniIsUyarisi'
$exe  = Join-Path $dir 'DIGICAD-YeniIsUyarisi.exe'
$cs   = Join-Path $dir 'YeniIsUyarisi.cs'
$ico  = Join-Path $dir 'personel.ico'

Write-Host ''
Write-Host 'DIGICAD Yeni İş Uyarısı kuruluyor...' -ForegroundColor Cyan
Write-Host ''
try {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  # Calisan eski surumu kapat
  Get-Process -Name 'DIGICAD-YeniIsUyarisi' -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Milliseconds 700

  Write-Host '  1/3 Dosyalar indiriliyor...'
  $n = [DateTime]::Now.Ticks
  Invoke-WebRequest -UseBasicParsing -Uri "$base/uyari/YeniIsUyarisi.cs?t=$n" -OutFile $cs
  Invoke-WebRequest -UseBasicParsing -Uri "$base/icons/personel.ico" -OutFile $ico

  Write-Host '  2/3 Program hazırlanıyor...'
  $csc = @("$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe", "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $csc) { throw 'Windows .NET bileşeni bulunamadı.' }
  if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe -Force }
  $out = & $csc /nologo /target:winexe /optimize+ /codepage:65001 "/win32icon:$ico" "/out:$exe" /r:System.dll /r:System.Core.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.Security.dll $cs
  if (-not (Test-Path -LiteralPath $exe)) { throw ('Program hazırlanamadı: ' + ($out -join ' ')) }

  Write-Host '  3/3 Windows açılışına ekleniyor...'
  $shell = New-Object -ComObject WScript.Shell
  $lnk = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'DIGICAD Yeni İş Uyarısı.lnk'))
  $lnk.TargetPath = $exe
  $lnk.WorkingDirectory = $dir
  $lnk.IconLocation = "$ico,0"
  $lnk.Description = 'DIGICAD Yeni İş Uyarısı'
  $lnk.Save()

  Start-Process -FilePath $exe -ArgumentList '--deneme' -WorkingDirectory $dir
  Start-Sleep -Seconds 3
  if (-not (Get-Process -Name 'DIGICAD-YeniIsUyarisi' -ErrorAction SilentlyContinue)) { throw 'Program hazırlandı ama açılmadı. Virüs programı engellemiş olabilir.' }

  Write-Host ''
  Write-Host '  TAMAM! Ekranın sağ altında bir deneme uyarısı açıldı.' -ForegroundColor Green
  Write-Host '  Açılan küçük pencereye PERSONEL şifresini yazın (Gelen İş Paneli şifresi).' -ForegroundColor Yellow
  Write-Host '  Bundan sonra bilgisayar açıkken her yeni işte uyarı gelir.'
} catch {
  Write-Host ''
  Write-Host ('  [HATA] ' + $_.Exception.Message) -ForegroundColor Red
  Write-Host '  Bu ekranın fotoğrafını gönderin.' -ForegroundColor Yellow
}
