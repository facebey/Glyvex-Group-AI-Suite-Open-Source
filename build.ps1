# build.ps1 — Sidecar backend para el empaquetado Tauri (T-1, Fase 1).
# Pipeline: npm run build → PyInstaller (backend/glyvex.spec sidecar +
# backend/glyvex-cli.spec CLI headless) → smoke test del exe + glyvex-cli doctor.
# El instalador se genera aparte con `tauri build` (NSIS).
# Uso: .\build.ps1 [-SkipFrontend] [-SkipSmoke] [-SkipSidecar]
# -SkipSidecar: no correr PyInstaller; usar el bundle ya existente en
# backend\dist\glyvex-backend.

param(
    [switch]$SkipFrontend,
    [switch]$SkipSmoke,
    [switch]$SkipSidecar
)

$ErrorActionPreference = "Stop"
$repo = $PSScriptRoot

$py = "D:\Proyectos\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) { $py = "python" }

Write-Host "==> [1/3] Build frontend" -ForegroundColor Cyan
if ($SkipFrontend) {
    Write-Host "    omitido (-SkipFrontend)"
} else {
    Push-Location (Join-Path $repo "frontend")
    try { npm run build } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { throw "npm run build falló (exit $LASTEXITCODE)" }
}

if ($SkipSidecar) {
    Write-Host "==> [2/3] Sidecar: omitido (-SkipSidecar, usar bundle existente)" -ForegroundColor Cyan
} else {
    Write-Host "==> [2/3] PyInstaller (onedir: sidecar + glyvex-cli)" -ForegroundColor Cyan
    # Los paths relativos de los specs se resuelven desde backend/: se corre ahí.
    Push-Location (Join-Path $repo "backend")
    try {
        & $py -m PyInstaller glyvex.spec --noconfirm
        if ($LASTEXITCODE -ne 0) { throw "PyInstaller (sidecar) falló (exit $LASTEXITCODE)" }
        & $py -m PyInstaller glyvex-cli.spec --noconfirm
        if ($LASTEXITCODE -ne 0) { throw "PyInstaller (glyvex-cli) falló (exit $LASTEXITCODE)" }
    } finally { Pop-Location }
}

function Ensure-Junction([string]$Link, [string]$Target) {
    if (Test-Path $Link) {
        $j = Get-Item $Link
        if ($j.LinkType -ne 'Junction' -or $j.Target -ne @($Target)) {
            Remove-Item $Link -Force
            New-Item -ItemType Junction -Path $Link -Target $Target | Out-Null
        }
    } else {
        New-Item -ItemType Junction -Path $Link -Target $Target | Out-Null
    }
}

$bundle = Join-Path $repo "backend\dist\glyvex-backend"
$exe = Join-Path $bundle "glyvex-backend.exe"
if (-not (Test-Path $exe)) { throw "exe no generado: $exe" }
$cliBundle = Join-Path $repo "backend\dist\glyvex-cli"
$cliExe = Join-Path $cliBundle "glyvex-cli.exe"
if (-not (Test-Path $cliExe)) { throw "exe no generado: $cliExe" }
# Junction src-tauri\resources\... -> backend\dist\...:
# tauri-bundler instala cada ".." fuera de src-tauri como "_up_", asi los
# resources deben vivir DENTRO de src-tauri para que caigan aplanados en
# $INSTDIR (resources/glyvex-backend/ y resources/glyvex-cli/, lo que
# documenta QUICKSTART y resuelve el shell Rust para el sidecar).
$resDir = Join-Path $repo "src-tauri\resources"
New-Item -ItemType Directory -Force -Path $resDir | Out-Null
Ensure-Junction (Join-Path $resDir "glyvex-backend") $bundle
Ensure-Junction (Join-Path $resDir "glyvex-cli") $cliBundle
# babel\locale-data (28 MB, 1000+ .dat por locale; entra via courlan/trafilatura
# solo para formatear fechas): la app trabaja en en/es, el resto se recorta
# post-build. babel sigue importable: Locale cae a fallback si falta un .dat.
$ld = Join-Path $bundle "_internal\babel\locale-data"
if (Test-Path $ld) {
    $keep = @("en.dat","en_US.dat","en_001.dat","es.dat","es_MX.dat","es_419.dat","es_ES.dat")
    $antes = (Get-ChildItem $ld -File | Measure-Object Length -Sum).Sum / 1MB
    Get-ChildItem $ld -File | Where-Object { $keep -notcontains $_.Name } | Remove-Item -Force
    $despues = (Get-ChildItem $ld -File | Measure-Object Length -Sum).Sum / 1MB
    Write-Host "    locale-data babel: $([math]::Round($antes,1)) MB -> $([math]::Round($despues,1)) MB"
}
$mb = [math]::Round((Get-ChildItem $bundle -Recurse -File | Measure-Object Length -Sum).Sum / 1MB)
Write-Host "    bundle: $mb MB ($exe)"
$mbCli = [math]::Round((Get-ChildItem $cliBundle -Recurse -File | Measure-Object Length -Sum).Sum / 1MB)
Write-Host "    glyvex-cli: $mbCli MB ($cliExe)"

if ($SkipSmoke) {
    Write-Host "==> [3/3] Smoke test: omitido (-SkipSmoke)" -ForegroundColor Cyan
} else {

Write-Host "==> [3/3] Smoke test del exe" -ForegroundColor Cyan
if (Get-NetTCPConnection -LocalPort 7981 -State Listen -ErrorAction SilentlyContinue) {
    throw "puerto 7981 ocupado: detener la instancia en marcha antes de build"
}

# GLYVEX_NO_BROWSER=1: el bundle sin consola abre el navegador cuando la API
# responde; en el pipeline de build eso no se quiere.
$env:GLYVEX_NO_BROWSER = "1"
$p = Start-Process -FilePath $exe -WindowStyle Hidden -PassThru
$ok = $false
$t0 = Get-Date
try {
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 2
        if ($p.HasExited) { break }
        try {
            $r = Invoke-RestMethod "http://127.0.0.1:7981/api/health" -TimeoutSec 2
            if ($r.status -eq "ok") { $ok = $true; break }
        } catch {}
    }
    if ($ok) {
        # -UseBasicParsing: sin él, Invoke-WebRequest exige el motor IE/COM y
        # falla en shell no-interactivo (runner CI, sesión sin consola).
        $spa = (Invoke-WebRequest "http://127.0.0.1:7981/" -TimeoutSec 5 -UseBasicParsing).Content
        if ($spa.Length -lt 100) { throw "SPA no servida ($($spa.Length) bytes)" }
        Write-Host "    health OK en $([math]::Round(((Get-Date) - $t0).TotalSeconds, 1))s, SPA $($spa.Length) bytes"
        # Smoke de la CLI empaquetada: el binario que va al instalador contra el
        # sidecar recién levantado (doctor sale 0 solo si la API responde OK).
        $cliOut = & $cliExe doctor --base-url "http://127.0.0.1:7981" 2>&1
        if ($LASTEXITCODE -ne 0) { throw "glyvex-cli doctor falló (exit $LASTEXITCODE): $cliOut" }
        Write-Host "    glyvex-cli doctor OK"
    }
}
finally {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    Remove-Item Env:GLYVEX_NO_BROWSER -ErrorAction SilentlyContinue
}
    if (-not $ok) { throw "smoke test falló: /api/health no respondió en 60s" }
}

Write-Host "==> Build listo: $exe" -ForegroundColor Green
