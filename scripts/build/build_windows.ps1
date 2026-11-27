[CmdletBinding()]
param(
    [string]$SpecPath = "build_support\specs\Ticket_AUTO_flat.spec",
    [switch]$SkipTests,
    [switch]$SkipDependencyInstall
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "[build] $Message" -ForegroundColor Cyan
}

function Invoke-NativeCommand {
    param(
        [string]$FilePath,
        [string[]]$Arguments
    )

    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Command failed ($LASTEXITCODE): $FilePath $($Arguments -join ' ')"
    }
}

function Assert-FileExists {
    param(
        [string]$Path,
        [string]$Message
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "$Message Path: $Path"
    }
}

function Assert-DirectoryExists {
    param(
        [string]$Path,
        [string]$Message
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        throw "$Message Path: $Path"
    }
}

$scriptRoot = Split-Path -Parent $PSCommandPath
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptRoot "..\..")).Path
Set-Location $repoRoot

$venvPython = Join-Path $repoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $venvPython -PathType Leaf)) {
    Write-Step "Create virtual environment"
    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($null -ne $pyLauncher) {
        Invoke-NativeCommand $pyLauncher.Source @("-3.13", "-m", "venv", ".venv")
    }
    else {
        Invoke-NativeCommand "python" @("-m", "venv", ".venv")
    }
}
Assert-FileExists $venvPython "Python virtual environment was not created."

if (-not $SkipDependencyInstall) {
    Write-Step "Install Python dependencies"
    Invoke-NativeCommand $venvPython @("-m", "pip", "install", "--upgrade", "pip")
    Invoke-NativeCommand $venvPython @("-m", "pip", "install", "-r", "requirements.txt")

    $devRequirements = Join-Path $repoRoot "requirements-dev.txt"
    if (Test-Path -LiteralPath $devRequirements -PathType Leaf) {
        Invoke-NativeCommand $venvPython @("-m", "pip", "install", "-r", "requirements-dev.txt")
    }
}

Write-Step "Install bundled Playwright Chromium"
$env:PLAYWRIGHT_BROWSERS_PATH = "0"
# 위치폼 처리와 자가 점검 모두 일반 Chromium(channel=chromium)을 쓰므로 headless shell은 받지 않는다.
Invoke-NativeCommand $venvPython @("-m", "playwright", "install", "--no-shell", "chromium")
# 예전에 받은 headless shell이 남아 있으면 collect_all('playwright')로 설치본에 섞이므로 지운다.
$packageBrowserRoot = Join-Path $repoRoot ".venv\Lib\site-packages\playwright\driver\package\.local-browsers"
Get-ChildItem -LiteralPath $packageBrowserRoot -Directory -Filter "chromium_headless_shell-*" -ErrorAction SilentlyContinue |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }

if (-not $SkipTests) {
    Write-Step "Run test suite"
    Invoke-NativeCommand $venvPython @("-m", "pytest")
}

$resolvedSpecPath = Join-Path $repoRoot $SpecPath
Assert-FileExists $resolvedSpecPath "PyInstaller spec file was not found."

Write-Step "Build executable with PyInstaller"
Invoke-NativeCommand $venvPython @("-m", "PyInstaller", "--clean", "--noconfirm", $SpecPath)

$distName = [System.IO.Path]::GetFileNameWithoutExtension($SpecPath)
$distRoot = Join-Path $repoRoot "dist\$distName"
$exePath = Join-Path $distRoot "$distName.exe"
Assert-FileExists $exePath "Build output executable was not created."
Assert-FileExists (Join-Path $distRoot "Resources\templates\receipt_layout.json") "Receipt template was not bundled."

# data.xlsx에는 개인정보가 들어있어 빌드 산출물에 포함되면 안 된다.
$bundledData = Get-ChildItem -LiteralPath $distRoot -Recurse -File -Filter "*.xlsx" -ErrorAction SilentlyContinue
if ($bundledData) {
    throw "Personal data workbook must not be bundled: $($bundledData.FullName -join ', ')"
}

$browserRoot = Join-Path $distRoot "playwright\driver\package\.local-browsers"
Assert-DirectoryExists $browserRoot "Bundled Playwright browser directory was not created."
$chromiumExe = Get-ChildItem -LiteralPath $browserRoot -Recurse -Filter "chrome.exe" |
    Where-Object { $_.FullName -match "chromium-[^\\]+\\chrome-win64\\chrome\.exe$" } |
    Select-Object -First 1
if ($null -eq $chromiumExe) {
    throw "Bundled Playwright Chromium executable was not found below: $browserRoot"
}
$headlessShell = Get-ChildItem -LiteralPath $browserRoot -Directory -Filter "chromium_headless_shell-*" -ErrorAction SilentlyContinue
if ($headlessShell) {
    throw "Unused Chromium headless shell must not be bundled: $($headlessShell.FullName -join ', ')"
}

$files = Get-ChildItem -LiteralPath $distRoot -Recurse -File
$sizeMb = [Math]::Round((($files | Measure-Object -Property Length -Sum).Sum / 1MB), 2)

Write-Host ""
Write-Host "[build] Output: $exePath"
Write-Host "[build] Bundled Chromium: $($chromiumExe.FullName)"
Write-Host "[build] Output size: $sizeMb MB"
