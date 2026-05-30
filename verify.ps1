# verify.ps1 — end-to-end smoke test of the currency tracking API.
#
# Seeds the database, starts the server in the background, hits each of the
# seven endpoints with curl, prints every response, and exits 0 only if all
# of them return a 2xx status. The server is stopped cleanly on exit.

$ErrorActionPreference = "Stop"
$BaseUrl = "http://localhost:3000"
$script:Failures = 0

function Stop-Server {
    # Kill whatever is listening on port 3000 (the tsx/node child process).
    Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue |
        ForEach-Object {
            Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
        }
}

# curl.exe (not the PowerShell alias). Prints the response body and records a
# failure if the HTTP status code is not 2xx.
function Invoke-Endpoint {
    param(
        [string]$Method,
        [string]$Path,
        [string]$Body
    )

    $url = "$BaseUrl$Path"
    $args = @("-s", "-S", "-X", $Method, "-w", "`nHTTP_STATUS:%{http_code}", $url)
    if ($Body) {
        $args += @("-H", "Content-Type: application/json", "-d", $Body)
    }

    Write-Host ""
    Write-Host ">>> $Method $Path" -ForegroundColor Cyan

    $response = & curl.exe @args
    $text = ($response -join "`n")
    $statusMatch = [regex]::Match($text, "HTTP_STATUS:(\d+)")
    $code = if ($statusMatch.Success) { [int]$statusMatch.Groups[1].Value } else { 0 }
    $bodyText = $text -replace "HTTP_STATUS:\d+", ""

    Write-Host $bodyText.Trim()
    if ($code -ge 200 -and $code -lt 300) {
        Write-Host "OK ($code)" -ForegroundColor Green
    } else {
        Write-Host "FAIL ($code)" -ForegroundColor Red
        $script:Failures++
    }

    return $bodyText
}

try {
    Stop-Server  # ensure a clean slate if a previous run left a server up

    Write-Host "Seeding database..." -ForegroundColor Yellow
    npm run seed | Out-Host

    Write-Host "Starting server..." -ForegroundColor Yellow
    # Launch via cmd.exe so the npx.cmd shim resolves; the node child binds
    # port 3000 and is stopped by Stop-Server (which kills by port).
    Start-Process -FilePath "cmd.exe" `
        -ArgumentList "/c", "npx tsx src/index.ts > verify-server.log 2>&1" `
        -WindowStyle Hidden

    # Wait for readiness.
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        try {
            Invoke-WebRequest -Uri "$BaseUrl/persons" -UseBasicParsing -TimeoutSec 2 | Out-Null
            $ready = $true
            break
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    if (-not $ready) {
        throw "Server did not become ready on port 3000."
    }

    # 1. GET /persons — also gives us a person id for later.
    $personsJson = Invoke-Endpoint -Method "GET" -Path "/persons"
    $personId = ($personsJson | ConvertFrom-Json)[0].id

    # 2. GET /requirements — gives us a requirement id for later.
    $reqsJson = Invoke-Endpoint -Method "GET" -Path "/requirements"
    $requirementId = ($reqsJson | ConvertFrom-Json)[0].id

    # 3. POST /persons
    $newPersonJson = Invoke-Endpoint -Method "POST" -Path "/persons" -Body '{"name":"Verify Pilot"}'
    $newPersonId = ($newPersonJson | ConvertFrom-Json).id

    # 4. POST /requirements
    Invoke-Endpoint -Method "POST" -Path "/requirements" `
        -Body '{"name":"Verify Currency","qualifyingEventTypes":["verify_landing"],"requiredCount":3,"recencyWindowDays":90}' | Out-Null

    # 5. POST /events
    $timestamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    $eventBody = "{`"personId`":`"$newPersonId`",`"eventType`":`"verify_landing`",`"timestamp`":`"$timestamp`"}"
    Invoke-Endpoint -Method "POST" -Path "/events" -Body $eventBody | Out-Null

    # 6. GET /persons/:id/status/:requirementId
    Invoke-Endpoint -Method "GET" -Path "/persons/$personId/status/$requirementId" | Out-Null

    # 7. GET /requirements/:id/roster
    Invoke-Endpoint -Method "GET" -Path "/requirements/$requirementId/roster" | Out-Null

    Write-Host ""
    if ($script:Failures -eq 0) {
        Write-Host "All endpoints returned 2xx." -ForegroundColor Green
    } else {
        Write-Host "$($script:Failures) endpoint(s) failed." -ForegroundColor Red
    }
}
finally {
    Write-Host "Stopping server..." -ForegroundColor Yellow
    Stop-Server
}

exit $script:Failures
