# Runs one part of the studio in this window with .env loaded.
#   .\run-local.ps1 api   -> API server on http://localhost:8080
#   .\run-local.ps1 web   -> web studio on http://localhost:23522
param([ValidateSet('api', 'web')][string]$Target = 'web')

Set-Location $PSScriptRoot
Get-Content "$PSScriptRoot\.env" | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2].Trim(), 'Process')
  }
}

# The package scripts are written for bash, so use Git's bash as pnpm's script shell.
$bash = 'D:\Git\bin\bash.exe', "$env:ProgramFiles\Git\bin\bash.exe" | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($bash) { $env:npm_config_script_shell = $bash }

# Stop Git-bash (used as pnpm's script shell) from rewriting "/" into "C:/Program Files/Git/"
$env:MSYS_NO_PATHCONV = '1'
$env:MSYS2_ARG_CONV_EXCL = '*'
$env:MSYS2_ENV_CONV_EXCL = '*'

if ($Target -eq 'api') {
  $env:PORT = '8080'
  pnpm --filter @workspace/api-server run dev
} else {
  $env:PORT = '23522'
  $env:BASE_PATH = '/'
  $env:LOCAL_API_URL = 'http://localhost:8080'
  pnpm --filter @workspace/creative-studio run dev
}
