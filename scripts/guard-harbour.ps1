param(
  [switch]$AllowSeams
)

$ErrorActionPreference = 'Stop'

$allowedPatterns = @(
  '^src/harbour/',
  '^docs/harbour/',
  '^scripts/',
  '^\.clinerules$',
  '^plan\.md$',
  '^TUNING_GUESSES\.md$'
)

$seamPatterns = @(
  '^src/sim/sailingPhysics\.ts$',
  '^src/sim/enginePhysics\.ts$',
  '^src/sim/physics\.ts$',
  '^src/world/croatiaCoast\.js$',
  '^src/three/dalmatiaLandmarks\.ts$',
  '^src/three/oceanScene\.ts$',
  '^src/audio/sailingAudio\.ts$',
  '^src/components/SailingHUD\.tsx$',
  '^src/components/ChandleryModal\.tsx$',
  '^src/App\.tsx$',
  '^package\.json$'
)

if ($AllowSeams) {
  $allowedPatterns += $seamPatterns
}

$statusLines = git status --porcelain
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to run 'git status --porcelain'."
  exit 2
}

$violations = @()

foreach ($line in $statusLines) {
  if ([string]::IsNullOrWhiteSpace($line)) {
    continue
  }
  $rawPath = $line.Substring(3).Trim()
  if ($rawPath -match ' -> ') {
    $rawPath = ($rawPath -split ' -> ')[-1].Trim()
  }
  $normPath = ($rawPath -replace '^"|"$', '') -replace '\\', '/'

  $isAllowed = $false
  foreach ($pattern in $allowedPatterns) {
    if ($normPath -match $pattern) {
      $isAllowed = $true
      break
    }
  }

  if (-not $isAllowed) {
    $violations += $normPath
  }
}

if ($violations.Count -gt 0) {
  Write-Host "HARBOUR GUARD FAILED: Unauthorized modified/untracked files detected:" -ForegroundColor Red
  foreach ($v in $violations) {
    Write-Host "  - $v" -ForegroundColor Red
  }
  exit 1
}

Write-Host "HARBOUR GUARD OK (AllowSeams=$AllowSeams)." -ForegroundColor Green
exit 0
