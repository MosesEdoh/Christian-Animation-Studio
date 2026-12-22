# Starts Frame & Faith Creative Studio locally on Windows.
#   .\start-local.ps1            -> API on http://localhost:8080, web studio on http://localhost:23522
#   .\start-local.ps1 -DbPush    -> also create/update database tables first
param([switch]$DbPush)

$root = $PSScriptRoot
Set-Location $root

# Load .env into this process
Get-Content "$root\.env" | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2].Trim(), 'Process')
  }
}

if (-not $env:CLERK_PUBLISHABLE_KEY -or -not $env:CLERK_SECRET_KEY) {
  Write-Warning "Clerk keys are empty in .env - sign-in will not work until you add them."
}

if ($DbPush) {
  pnpm --filter @workspace/db run push
  if ($LASTEXITCODE -ne 0) { throw "Database push failed" }
}

# Each part runs in its own window (run-local.ps1 loads .env again there)
$api = Start-Process powershell -PassThru -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', "$root\run-local.ps1", 'api'
$web = Start-Process powershell -PassThru -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', "$root\run-local.ps1", 'web'

Write-Host "API server:  http://localhost:8080   (window PID $($api.Id))"
Write-Host "Web studio:  http://localhost:23522  (window PID $($web.Id))"
