# Love Coated Nail - scheduled publishing runner
# Pinterest keeps running when the recorded Meta user token expires.
$ErrorActionPreference = "Stop"
$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectDir

$LogDir = Join-Path $ProjectDir "logs"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$LogFile = Join-Path $LogDir ("scheduled-run-" + (Get-Date -Format "yyyyMMdd") + ".log")
Start-Transcript -Path $LogFile -Append | Out-Null

function Read-DotEnvValue([string]$Key) {
    $envPath = Join-Path $ProjectDir ".env"
    if (!(Test-Path $envPath)) { throw ".env not found in $ProjectDir" }
    $line = Get-Content $envPath | Where-Object { $_ -match "^\s*$([regex]::Escape($Key))\s*=" } | Select-Object -Last 1
    if (!$line) { return "" }
    return (($line -split "=",2)[1]).Trim().Trim('"').Trim("'")
}

function Show-MetaWarning([string]$State, [string]$Message) {
    # Show at most once per day/state so multiple scheduled runs do not spam the desktop.
    $marker = Join-Path $LogDir ("meta-warning-" + (Get-Date -Format "yyyyMMdd") + "-$State.shown")
    if (Test-Path $marker) { return }
    try {
        $shell = New-Object -ComObject WScript.Shell
        # 48 = warning icon; 0x40000 = keep the dialog on top.
        [void]$shell.Popup($Message, 20, "Love Coated Nail - Meta Token", 48 + 0x40000)
        New-Item -ItemType File -Force -Path $marker | Out-Null
    } catch {
        Write-Warning "Could not show Windows popup (the scheduled task may be running without an interactive desktop): $_"
    }
}

try {
    Write-Host "=== LCN scheduled run: $(Get-Date -Format o) ==="
    $publish = (Read-DotEnvValue "PUBLISH_ENABLED").ToLowerInvariant() -eq "true"
    $expiryRaw = Read-DotEnvValue "META_USER_TOKEN_EXPIRES_AT"
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $expiryMs = 0L

    if ($expiryRaw -match '^\d+$') {
        $expiryMs = [long]$expiryRaw
    } elseif ($expiryRaw) {
        try { $expiryMs = ([DateTimeOffset]::Parse($expiryRaw)).ToUnixTimeMilliseconds() } catch { $expiryMs = 0L }
    }

    if ($expiryMs -gt 0) {
        $daysLeft = [math]::Ceiling(($expiryMs - $nowMs) / 86400000)
        $expiryDate = [DateTimeOffset]::FromUnixTimeMilliseconds($expiryMs).ToLocalTime()
        Write-Host "Meta long-lived USER token recorded expiry: $expiryDate ($daysLeft days left)"
        if ($expiryMs -le $nowMs) {
            $message = "Meta User Token đã hết hạn. Facebook và Instagram sẽ tạm dừng đăng bài. Pinterest vẫn tiếp tục hoạt động bình thường.`n`nHãy mở thư mục dự án và chạy: npm run meta:auth"
            Write-Warning $message
            Show-MetaWarning "expired" $message
        } elseif ($daysLeft -le 7) {
            $message = "Meta User Token sắp hết hạn (còn khoảng $daysLeft ngày). Facebook và Instagram vẫn tiếp tục đăng nếu token còn hiệu lực. Pinterest không bị ảnh hưởng.`n`nHãy xác thực lại Meta trước ngày hết hạn bằng: npm run meta:auth"
            Write-Warning $message
            Show-MetaWarning "expiring" $message
        }
    } else {
        $message = "Không đọc được META_USER_TOKEN_EXPIRES_AT. Không thể dự báo ngày hết hạn Meta. Pinterest vẫn sẽ chạy; Facebook/Instagram sẽ được thử và báo lỗi nếu token không còn hợp lệ."
        Write-Warning $message
        Show-MetaWarning "unknown" $message
    }

    Write-Host "Starting LCN automation. PUBLISH_ENABLED=$publish"
    & npm run run
    if ($LASTEXITCODE -ne 0) { throw "LCN automation exited with code $LASTEXITCODE" }
    Write-Host "LCN automation completed successfully."
} catch {
    Write-Error $_
    exit 1
} finally {
    Stop-Transcript | Out-Null
}
