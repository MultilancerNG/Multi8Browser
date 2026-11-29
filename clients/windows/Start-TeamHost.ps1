<#
.SYNOPSIS
Starts the installed Multi8Browser team server with HTTPS.
.DESCRIPTION
Supply a reachable HTTPS origin and the paths to its PEM certificate chain and
private key. On first start use -InitializeAdmin to enter the administrator's
credentials. Close the server with Ctrl+C. See the project README for details.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][uri]$WorkspaceOrigin,
    [Parameter(Mandatory=$true)][string]$Certificate,
    [Parameter(Mandatory=$true)][string]$PrivateKey,
    [switch]$InitializeAdmin
)
$ErrorActionPreference = 'Stop'
if (-not $WorkspaceOrigin.IsAbsoluteUri -or $WorkspaceOrigin.Scheme -ne 'https' -or
    $WorkspaceOrigin.UserInfo -or $WorkspaceOrigin.Query -or $WorkspaceOrigin.Fragment -or
    $WorkspaceOrigin.AbsolutePath -ne '/') {
    throw 'Enter an HTTPS workspace origin with an optional port, such as https://browser.example.org:8443.'
}
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'node.exe')).FullName
$start.WorkingDirectory = $PSScriptRoot
$start.Arguments = 'server/index.js'
$start.UseShellExecute = $false
$settings = $start.EnvironmentVariables
$settings['NODE_ENV'] = 'production'
$settings['DEMO_MODE'] = '0'
$settings['HOST'] = '0.0.0.0'
$settings['PORT'] = $WorkspaceOrigin.Port.ToString()
$settings['MULTI8_PUBLIC_ORIGIN'] = $WorkspaceOrigin.GetLeftPart([System.UriPartial]::Authority)
$settings['MULTI8_TLS_CERT'] = (Get-Item -LiteralPath $Certificate).FullName
$settings['MULTI8_TLS_KEY'] = (Get-Item -LiteralPath $PrivateKey).FullName

if ($InitializeAdmin) {
    $settings['MULTI8_ADMIN_EMAIL'] = Read-Host 'Administrator email'
    $secret = Read-Host 'New administrator password (12-256 characters)' -AsSecureString
    try {
        $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        try {
            $settings['MULTI8_ADMIN_PASSWORD'] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
        }
    } finally {
        $secret.Dispose()
    }
}
try {
    $serverProcess = [System.Diagnostics.Process]::Start($start)
} finally {
    $settings.Remove('MULTI8_ADMIN_PASSWORD')
}
try {
    $serverProcess.WaitForExit()
    exit $serverProcess.ExitCode
} finally {
    $serverProcess.Dispose()
}
