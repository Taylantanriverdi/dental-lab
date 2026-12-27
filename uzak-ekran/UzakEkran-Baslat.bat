@echo off
rem Uzak Ekran - baslatma dosyasi (cift tiklayin).
rem Ilk calistirmada programi GitHub'dan indirip kurar, sonraki calistirmalarda paneli acar.
title Uzak Ekran
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText('%~f0',[Text.Encoding]::UTF8); $m='#'+'POWERSHELL'; iex $t.Substring($t.IndexOf($m)+$m.Length)"
if errorlevel 1 ( echo. & pause )
exit /b

#POWERSHELL
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $base = 'https://raw.githubusercontent.com/Taylantanriverdi/dental-lab/main/uzak-ekran/yayin'
  $dir = Join-Path $env:LOCALAPPDATA 'UzakEkranMerkez\program'
  $exe = Join-Path $dir 'UzakEkran-Merkez.exe'

  # Yarida kalmis bir guncelleme varsa onceki surume don
  if (-not (Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath "$exe.eski")) { Move-Item -LiteralPath "$exe.eski" $exe }

  if (-not (Test-Path -LiteralPath $exe)) {
    Write-Host 'Uzak Ekran indiriliyor, bekleyin...' -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $s = Invoke-RestMethod -UseBasicParsing -Uri "$base/surum.json"
    if ($s.file -notmatch '^[A-Za-z0-9._-]+\.zip$') { throw 'Sürüm bilgisi okunamadı.' }
    $zip = Join-Path $dir 'indirilen.zip'
    $tmp = Join-Path $dir 'indirilen'
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$($s.file)" -OutFile $zip
    Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
    $new = Join-Path $tmp 'UzakEkran-Merkez.exe'
    if ((Get-FileHash -LiteralPath $new -Algorithm SHA256).Hash -ne $s.sha256) { throw 'İndirilen dosya doğrulanamadı. Birkaç dakika sonra yeniden deneyin.' }
    # Baska klasorden acilmis eski kopya varsa kapat (veriler ayni yerde kalir)
    Get-Process -Name 'UzakEkran-Merkez' -ErrorAction SilentlyContinue | Where-Object { $_.Path -ne $exe } | Stop-Process -Force
    Start-Sleep -Seconds 1
    Move-Item -LiteralPath $new $exe -Force
    Remove-Item -LiteralPath $zip, $tmp -Recurse -Force

    # Windows acilinca kendiliginden baslasin
    Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'UzakEkranMerkez' -Value "`"$exe`" -sessiz"

    # Masaustu kisayolu
    try {
    $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Uzak Ekran.lnk'))
    $lnk.TargetPath = $exe
    $lnk.WorkingDirectory = $dir
    $lnk.Description = 'Uzak Ekran paneli'
    $lnk.Save()
    } catch { Write-Host 'Masaüstü kısayolu oluşturulamadı; panel saatin yanındaki simgeden açılır.' -ForegroundColor Yellow }
    Write-Host "Kuruldu (sürüm $($s.version))." -ForegroundColor Green
  }
  # Program zaten aciksa yalniz panel acilir
  Start-Process -FilePath $exe
  Start-Sleep -Seconds 2
} catch {
  Write-Host ('[HATA] ' + $_.Exception.Message) -ForegroundColor Red
  exit 1
}
