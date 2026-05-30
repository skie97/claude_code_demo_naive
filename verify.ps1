# verify.ps1 — end-to-end smoke test of the currency tracking API.
#
# Seeds the database, starts the server in the background, hits each of the
# seven endpoints with curl, prints every response, then exercises the grace
# and partial-credit behaviour against the engineered seed personas:
#
#   1. in_grace            — Grace Greg, now.
#   2. restored in grace   — Restored Rita: in_grace 12 days ago, current now,
#                            carrying two partial-credit events.
#   3. partial aged to full— Mature Max: in_grace 20 days ago (half credit),
#                            current now (the restoration event matured to full).
#   4. historical crossing — the same queries at a past asOf return the status
#                            as it was then.
#
# Exits 0 only if every endpoint returns 2xx AND every scenario status matches.
# The server is stopped cleanly on exit.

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

# Hits the status endpoint for a persona and asserts the returned status.
function Assert-Status {
    param(
        [string]$PersonId,
        [string]$RequirementId,
        [string]$AsOf,
        [string]$Expected,
        [string]$Label
    )

    $path = "/persons/$PersonId/status/$RequirementId"
    if ($AsOf) { $path += "?asOf=$AsOf" }

    $body = Invoke-Endpoint -Method "GET" -Path $path
    $actual = ($body | ConvertFrom-Json).status
    if ($actual -eq $Expected) {
        Write-Host "SCENARIO OK: $Label -> $actual" -ForegroundColor Green
    } else {
        Write-Host "SCENARIO FAIL: $Label -> expected '$Expected', got '$actual'" -ForegroundColor Red
        $script:Failures++
    }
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

    # Resolve the Night Landing Currency requirement and engineered personas.
    $persons = $personsJson | ConvertFrom-Json
    $reqs = $reqsJson | ConvertFrom-Json
    $night = ($reqs | Where-Object { $_.name -eq "Night Landing Currency" }).id
    function PersonId([string]$name) { ($persons | Where-Object { $_.name -eq $name }).id }

    # 7. GET /requirements/:id/roster — Night roster shows all three statuses.
    $rosterJson = Invoke-Endpoint -Method "GET" -Path "/requirements/$night/roster"
    $roster = $rosterJson | ConvertFrom-Json
    foreach ($expected in @("current", "in_grace", "lapsed")) {
        if ($roster.status -contains $expected) {
            Write-Host "SCENARIO OK: roster contains '$expected'" -ForegroundColor Green
        } else {
            Write-Host "SCENARIO FAIL: roster missing '$expected'" -ForegroundColor Red
            $script:Failures++
        }
    }

    # Grace and partial-credit scenarios against the engineered personas.
    $now = (Get-Date).ToUniversalTime()
    function AsOfDaysAgo([int]$days) { $now.AddDays(-$days).ToString("yyyy-MM-ddTHH:mm:ssZ") }

    Write-Host ""
    Write-Host "=== Grace and partial-credit scenarios ===" -ForegroundColor Yellow

    # Scenario 1: a person currently in grace.
    Assert-Status (PersonId "Grace Greg") $night $null "in_grace" "Grace Greg now (in grace)"

    # Scenario 2: restored during grace, now current carrying partial credit.
    Assert-Status (PersonId "Restored Rita") $night (AsOfDaysAgo 12) "in_grace" "Restored Rita 12d ago (in grace before restoring)"
    Assert-Status (PersonId "Restored Rita") $night $null "current" "Restored Rita now (restored, carrying partial credit)"

    # Scenario 3: a partial-credit event that has aged out and now counts as full.
    Assert-Status (PersonId "Mature Max") $night (AsOfDaysAgo 20) "in_grace" "Mature Max 20d ago (restoration event at half credit)"
    Assert-Status (PersonId "Mature Max") $night $null "current" "Mature Max now (restoration event matured to full credit)"

    # Scenario 4: a historical query crossing a grace transition.
    Assert-Status (PersonId "Grace Greg") $night (AsOfDaysAgo 10) "current" "Grace Greg 10d ago (was current before lapsing)"

    # Baseline: a fully lapsed person.
    Assert-Status (PersonId "Lapsed Larry") $night $null "lapsed" "Lapsed Larry now (fully lapsed)"

    Write-Host ""
    if ($script:Failures -eq 0) {
        Write-Host "All endpoints returned 2xx and all scenarios matched." -ForegroundColor Green
    } else {
        Write-Host "$($script:Failures) check(s) failed." -ForegroundColor Red
    }
}
finally {
    Write-Host "Stopping server..." -ForegroundColor Yellow
    Stop-Server
}

exit $script:Failures
