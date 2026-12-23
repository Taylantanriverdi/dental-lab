@echo off
rem DIGICAD Teknisyen Paneli - masaustune kisayol olusturur (cift tiklayin).
rem Asagidaki PowerShell bolumunu calistirir; hicbir program kurmaz.
title DIGICAD Teknisyen Paneli kisayolu
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText('%~f0',[Text.Encoding]::UTF8); $m='#'+'POWERSHELL'; iex $t.Substring($t.IndexOf($m)+$m.Length)"
echo.
pause
exit /b

#POWERSHELL
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$base = 'https://taylantanriverdi.github.io/dental-lab'

$apps = @(
  @{ Name = 'DIGICAD Teknisyen Paneli'; Page = 'TeknisyenPaneli.html'; Icon = 'teknisyen' }
)

$desktop = [Environment]::GetFolderPath('Desktop')
$iconDir = Join-Path $env:LOCALAPPDATA 'DIGICAD\ikonlar'
New-Item -ItemType Directory -Force -Path $iconDir | Out-Null

# Uygulama penceresi icin tarayici: once Chrome, yoksa Edge (adres cubugu olmadan acilir)
$browser = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$shell = New-Object -ComObject WScript.Shell
Write-Host ''
Write-Host 'DIGICAD Teknisyen Paneli kısayolu oluşturuluyor...' -ForegroundColor Cyan
Write-Host ''

$failed = 0
foreach ($a in $apps) {
  try {
    $url = "$base/$($a.Page)"
    $ico = Join-Path $iconDir "$($a.Icon).ico"
    try { Invoke-WebRequest -UseBasicParsing -Uri "$base/icons/$($a.Icon).ico" -OutFile $ico } catch { $ico = $null }

    # Eski kisayollari temizle (yeniden calistirinca cift olusmasin)
    foreach ($old in @("$($a.Name).lnk", "$($a.Name).url")) {
      $op = Join-Path $desktop $old
      if (Test-Path -LiteralPath $op) { Remove-Item -LiteralPath $op -Force -ErrorAction SilentlyContinue }
    }

    if ($browser) {
      $lnk = $shell.CreateShortcut((Join-Path $desktop "$($a.Name).lnk"))
      $lnk.TargetPath = $browser
      $lnk.Arguments = "--app=$url --start-maximized"
      $lnk.WorkingDirectory = Split-Path $browser
      $lnk.Description = $a.Name
      if ($ico) { $lnk.IconLocation = "$ico,0" }
      $lnk.Save()
    } else {
      # Chrome/Edge bulunamadi: varsayilan tarayicida acan internet kisayolu
      $lines = @('[InternetShortcut]', "URL=$url")
      if ($ico) { $lines += "IconFile=$ico"; $lines += 'IconIndex=0' }
      [IO.File]::WriteAllLines((Join-Path $desktop "$($a.Name).url"), $lines)
    }
    $mark = if ($ico) { '' } else { '  (ikon indirilemedi, standart ikon kullanıldı)' }
    Write-Host ("  [OK] " + $a.Name + $mark) -ForegroundColor Green
  } catch {
    $failed++
    Write-Host ("  [HATA] " + $a.Name + ' : ' + $_.Exception.Message) -ForegroundColor Red
  }
}

Write-Host ''
Write-Host 'Masaüstündeki DIGICAD kısayolları:' -ForegroundColor Cyan
Get-ChildItem -LiteralPath $desktop -Filter 'DIGICAD*' -ErrorAction SilentlyContinue | ForEach-Object { Write-Host ('  - ' + $_.Name) }
if ($failed) { Write-Host ''; Write-Host "$failed kısayol oluşturulamadı — yukarıdaki HATA satırını DIGICAD Dental Laboratuvarı'na iletin." -ForegroundColor Yellow }
Write-Host ''
if ($browser) { Write-Host ("Kısayollar uygulama penceresinde açılır: " + (Split-Path $browser -Leaf)) }
else { Write-Host 'Kısayollar varsayılan tarayıcıda açılır.' }
Write-Host 'Bitti. Masaüstünüzdeki "DIGICAD Teknisyen Paneli" simgesine çift tıklayarak açabilirsiniz.' -ForegroundColor Cyan
