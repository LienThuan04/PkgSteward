$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath 'dist/main.js')) {
  throw 'Expected built backend entrypoint at dist/main.js'
}

$port = 24681
if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
  throw "The backend smoke-test port $port is already in use"
}

$data = Join-Path $env:RUNNER_TEMP 'pkgsteward-data'
$scan = Join-Path $env:RUNNER_TEMP 'pkgsteward-scan'
New-Item -ItemType Directory -Force $data, $scan | Out-Null

$env:PKGSTEWARD_DATA_DIR = $data
$env:SCAN_ROOT_PATHS = $scan
$env:HOST = '127.0.0.1'
$env:PORT = [string]$port
$env:MODE = 'production'
$env:GLOBAL_PREFIX = 'api'
$env:VERSION = '1'

$log = Join-Path $env:RUNNER_TEMP 'backend.log'
$p = Start-Process node -ArgumentList 'dist/main.js' -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru -WindowStyle Hidden
try {
  $status = 0
  $elapsed = [System.Diagnostics.Stopwatch]::StartNew()
  do {
    if ($p.HasExited) {
      throw "The backend exited during startup (exit code $($p.ExitCode))"
    }
    try {
      $status = (Invoke-WebRequest -TimeoutSec 2 "http://127.0.0.1:$port/api/v1").StatusCode
    } catch {
      $status = 0
    }
    if ($status -ne 200) {
      Start-Sleep -Seconds 1
    }
  } while ($status -ne 200 -and $elapsed.Elapsed.TotalSeconds -lt 60)

  if ($status -ne 200) {
    throw "The backend did not answer on Node $(node -v) (status $status)"
  }
  if (Select-String -LiteralPath "$log.err" -Pattern '\[PkgSteward\]' -Quiet) {
    throw 'Unexpected Node version warning'
  }
} finally {
  try {
    if (-not $p.HasExited) {
      Stop-Process -InputObject $p -Force -ErrorAction SilentlyContinue
      if (-not $p.WaitForExit(5000)) {
        throw 'The backend smoke-test process did not stop'
      }
    }
  } finally {
    Get-Content -LiteralPath $log, "$log.err" -ErrorAction SilentlyContinue
  }
}
