param(
    [Parameter(Mandatory=$true)]
    [string]$MsixPath,

    [Parameter(Mandatory=$false)]
    [string]$CertName = "BinEye Test Certificate",

    [Parameter(Mandatory=$false)]
    [string]$Publisher = "CN=86D884EA-CC00-4428-BFF2-8F24FB58F871"
)

# Ensure script runs with appropriate permissions
if (-NOT ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole] "Administrator")) {
    Write-Warning "This script works best when run as Administrator to install the certificate."
    Write-Host "Continuing anyway, but you may need to manually install the certificate later." -ForegroundColor Yellow
}

# Validate MSIX file exists
if (-not (Test-Path $MsixPath)) {
    Write-Error "MSIX file not found: $MsixPath"
    exit 1
}

$MsixPath = Resolve-Path $MsixPath
Write-Host "Signing MSIX: $MsixPath" -ForegroundColor Cyan

# Find Windows SDK signtool.exe
$sdkPaths = @(
    "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe",
    "C:\Program Files\Windows Kits\10\bin\*\x64\signtool.exe"
)

$signToolPath = $null
foreach ($path in $sdkPaths) {
    $found = Get-ChildItem $path -ErrorAction SilentlyContinue | Sort-Object -Descending | Select-Object -First 1
    if ($found) {
        $signToolPath = $found.FullName
        break
    }
}

if (-not $signToolPath) {
    Write-Error "signtool.exe not found. Please install Windows SDK."
    Write-Host "Download from: https://developer.microsoft.com/en-us/windows/downloads/windows-sdk/" -ForegroundColor Yellow
    exit 1
}

Write-Host "Found signtool: $signToolPath" -ForegroundColor Green

# Check if certificate already exists
$existingCert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $Publisher -and $_.FriendlyName -eq $CertName }

if ($existingCert) {
    Write-Host "Using existing certificate: $($existingCert.Thumbprint)" -ForegroundColor Green
    $cert = $existingCert
} else {
    Write-Host "Creating new self-signed certificate..." -ForegroundColor Yellow

    # Create self-signed certificate
    $cert = New-SelfSignedCertificate `
        -Type Custom `
        -Subject $Publisher `
        -KeyUsage DigitalSignature `
        -FriendlyName $CertName `
        -CertStoreLocation "Cert:\CurrentUser\My" `
        -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}") `
        -NotAfter (Get-Date).AddYears(2)

    Write-Host "Certificate created: $($cert.Thumbprint)" -ForegroundColor Green
}

# Export certificate to CER for installation
$certDir = Split-Path $MsixPath -Parent
$certPath = Join-Path $certDir "BinEye-TestCert.cer"
Export-Certificate -Cert $cert -FilePath $certPath -Type CERT | Out-Null
Write-Host "Certificate exported to: $certPath" -ForegroundColor Green

# Export certificate to PFX with private key for signing
$pfxPassword = ConvertTo-SecureString -String "temp" -Force -AsPlainText
$pfxPath = Join-Path $certDir "BinEye-TestCert.pfx"
Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $pfxPassword | Out-Null
Write-Host "Certificate with private key exported to: $pfxPath" -ForegroundColor Green

# Sign the MSIX using PFX file
Write-Host "Signing MSIX package..." -ForegroundColor Yellow
$signArgs = @(
    "sign",
    "/fd", "SHA256",
    "/f", $pfxPath,
    "/p", "temp",
    $MsixPath
)

try {
    & $signToolPath $signArgs
    if ($LASTEXITCODE -eq 0) {
        Write-Host "`nMSIX signed successfully!" -ForegroundColor Green

        # Clean up PFX file (contains private key)
        Remove-Item $pfxPath -Force
        Write-Host "Cleaned up temporary PFX file" -ForegroundColor Gray

        Write-Host "`nNext steps:" -ForegroundColor Cyan
        Write-Host "1. Install the certificate to 'Trusted Root Certification Authorities' store:" -ForegroundColor White
        Write-Host "   - Double-click: $certPath" -ForegroundColor Yellow
        Write-Host "   - Click 'Install Certificate'" -ForegroundColor Yellow
        Write-Host "   - Select 'Local Machine' (requires admin)" -ForegroundColor Yellow
        Write-Host "   - Choose 'Place all certificates in the following store'" -ForegroundColor Yellow
        Write-Host "   - Browse and select 'Trusted Root Certification Authorities'" -ForegroundColor Yellow
        Write-Host "   - Click 'Finish'" -ForegroundColor Yellow
        Write-Host "`n2. Install the MSIX:" -ForegroundColor White
        Write-Host "   - Double-click: $MsixPath" -ForegroundColor Yellow
    } else {
        # Clean up PFX file even on failure
        if (Test-Path $pfxPath) {
            Remove-Item $pfxPath -Force
        }
        Write-Error "Signing failed with exit code: $LASTEXITCODE"
        exit 1
    }
} catch {
    # Clean up PFX file on exception
    if (Test-Path $pfxPath) {
        Remove-Item $pfxPath -Force
    }
    Write-Error "Error signing MSIX: $_"
    exit 1
}
