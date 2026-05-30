# Currency Tracking System

A backend HTTP service for tracking **currency** in the aviation sense: whether
a person has performed enough qualifying activities recently to remain
"current" against a defined requirement (e.g. *"3 night landings in the last
90 days"*).

There is no UI — the deliverable is the HTTP API below.

## Domain model

- **Person** — an `id` and a `name`.
- **Event** — a qualifying activity logged against a person: `id`, `personId`,
  `eventType` (string), and a `timestamp` (ISO 8601, UTC).
- **Requirement** — defines what "current" means: `id`, `name`, a set of
  qualifying event types, a required count, and a recency window in days.

For any `(person, requirement, asOf)` the system answers:

- **What is their status?** — `"current"`, `"in_grace"`, or `"lapsed"`
  (see [Grace and partial credit](#grace-and-partial-credit) below).
- **When does currency expire?** — for a `current` person, the moment the
  weighted count of qualifying events in the window next drops below the
  required count (the governing event's timestamp plus the window length).
  `null` otherwise.

## Grace and partial credit

When a person's currency lapses they are not immediately treated as fully
lapsed. The model has three states:

- **current** — the weighted count of qualifying events in the recency window
  is at least the required count.
- **in_grace** — the person has lapsed within the last **30 days**. Grace runs
  for 30 days from the lapse date.
- **lapsed** — not current and the 30-day grace period has elapsed (or they
  were never current).

**Partial credit.** A qualifying event logged while a person is *in grace* is a
**restoration event**. It contributes only **0.5** toward the required count for
its first 30 days, then reverts to **1.0**. Restoration events are identified by
replaying the timeline: an event is a restoration event when the person is in
grace at the moment it occurs. Because that depends only on earlier events, the
classification — and therefore every status — is a deterministic function of the
events at or before `asOf`, so **historical queries are always correct**: a
query for a past date returns the status as it was on that date, and future
events never change a past verdict.

Worked example (3 night landings in 90 days, the seeded *Mature Max* persona):
after lapsing, a single landing logged during grace restores currency. For the
first 30 days that landing counts as 0.5, so a query in that window can read
`in_grace` (the weighted count is only 2.5); once the landing is 30 days old it
counts as a full 1.0, the weighted count reaches 3, and the same person reads
`current`.

> **Interpretation note.** The brief is explicit that a single grace event
> "restores currency from that event's timestamp" yet also "counts as 0.5 toward
> the count". Taken together with integer required counts these can only be
> reconciled one way: restoration is realised through the weighted count
> reaching the threshold (immediately if enough in-window credit remains, or as
> the half-credit event matures / further activity is logged), rather than as a
> status flag that ignores the count. This keeps a single, consistent rule —
> *current ⇔ weighted count ≥ required count* — and makes partial credit
> observable. See `src/services/currencyCalculator.ts`.

## Tech stack

TypeScript · Node 20+ · [Hono](https://hono.dev) · better-sqlite3 · Zod

## Project layout

```
src/
  db/        database setup, schema, and the seed script
  models/    domain types and data-access repositories
  services/  currencyService (orchestration) + currencyCalculator (pure logic)
  routes/    HTTP route handlers and Zod request schemas
  utils/     shared helpers (error types)
  app.ts     wires routes onto the Hono app + error handling
  container.ts  composition root (builds repositories + services)
  index.ts   server entry point
```

The grace-period and partial-credit logic lives in the pure, dependency-free
`src/services/currencyCalculator.ts`; `currencyService.ts` only fetches data and
delegates to it.

## Install

```bash
npm install
```

Requires Node 20 or newer. `better-sqlite3` installs a prebuilt native binary.

## Seed

Populates the database with 20 random persons, 3 requirements, and ~200 events
spanning the last 6 months, with a realistic mix so that some persons are
current and some are lapsed against each requirement. Existing data is cleared
first, so the script is repeatable.

It also adds **4 engineered personas** (against *Night Landing Currency*) that
deterministically exhibit the grace and partial-credit scenarios that `verify`
checks: *Grace Greg* (in grace now), *Restored Rita* (restored during grace,
carrying partial credit), *Mature Max* (a restoration event aged to full
credit), and *Lapsed Larry* (fully lapsed). Their event dates sit several days
clear of every grace/maturation boundary so the scenarios are stable.

```bash
npm run seed
```

The SQLite database lives at `./data/currency.db` (created on first use).

## Run

```bash
npm run dev
```

The server listens on **http://localhost:3000**.

## Verify

`verify.ps1` (PowerShell, for Windows) seeds the database, starts the server,
calls every endpoint with `curl`, and prints each response. It then exercises
the grace and partial-credit behaviour against the engineered personas:

1. a person **in grace** (Grace Greg, now);
2. a person **restored during grace** carrying a partial-credit event (Restored
   Rita: `in_grace` 12 days ago → `current` now);
3. a **partial-credit event that has aged out** and now counts as full (Mature
   Max: `in_grace` 20 days ago at half credit → `current` now at full credit);
4. a **historical query crossing a grace transition** (Grace Greg: `current` 10
   days ago → `in_grace` now).

It stops the server and exits `0` only if every endpoint returned 2xx **and**
every scenario status matched.

```powershell
./verify.ps1
```

## Test

Unit tests for the currency logic run against an in-memory database:

```bash
npm test
```

## HTTP API

| Method | Path | Description |
| ------ | ---- | ----------- |
| `POST` | `/persons` | Create a person. Body: `{ "name": string }` |
| `GET`  | `/persons` | List persons |
| `POST` | `/requirements` | Create a requirement (see body below) |
| `GET`  | `/requirements` | List requirements |
| `POST` | `/events` | Log an event (see body below) |
| `GET`  | `/persons/:id/status/:requirementId?asOf=ISO8601` | `{ status, expiresOn }` |
| `GET`  | `/requirements/:id/roster?asOf=ISO8601` | Array of `{ personId, name, status, expiresOn }`, sorted by `expiresOn` ascending |

`asOf` defaults to the current time when omitted. `status` is `"current"`,
`"in_grace"`, or `"lapsed"`; `expiresOn` is an ISO 8601 timestamp for `current`
persons and `null` otherwise. The roster distinguishes all three statuses.

### Request bodies

Create requirement:

```json
{
  "name": "Night Landing Currency",
  "qualifyingEventTypes": ["night_landing"],
  "requiredCount": 3,
  "recencyWindowDays": 90
}
```

Log event:

```json
{
  "personId": "<uuid>",
  "eventType": "night_landing",
  "timestamp": "2026-05-01T18:30:00.000Z"
}
```

### Errors

Errors return `{ "error": string }` with an appropriate status code:

- `400` — request body or query parameter failed validation.
- `404` — referenced person or requirement does not exist.
- `500` — unexpected server error.

### Example

```bash
curl http://localhost:3000/persons
curl "http://localhost:3000/requirements/<id>/roster?asOf=2026-05-30T00:00:00Z"
```

## Assumptions

These choices were made where the brief left room for interpretation:

- **Window boundary is inclusive.** An event whose timestamp equals
  `asOf - recencyWindowDays` still counts as within the window. `expiresOn` is
  therefore the exact instant the governing event reaches the window's trailing
  edge.
- **`expiresOn` is a full ISO 8601 timestamp**, not just a calendar date, so
  the precise expiry moment is preserved.
- **Only events at or before `asOf` are considered.** Future-dated events
  (relative to `asOf`) are ignored, allowing historical "as of" queries.
- **Roster ordering:** persons with no expiry (`in_grace` and `lapsed`) sort
  *after* all `current` persons; current persons are ordered by ascending
  `expiresOn`. `expiresOn` is `null` for `in_grace` (currency has already
  lapsed; the meaningful date is the lapse, not a future expiry).
- **IDs are server-generated UUIDs.** Clients do not supply them.
- **Requirement qualifying event types** are stored as a JSON array in a single
  column; a requirement matches an event if the event's type is in that set.
- **Logging an event does not validate the requirement** — events are
  independent of requirements and may match zero, one, or many of them.
- **Grace is 30 days and partial credit lasts 30 days** (`GRACE_DAYS` /
  `PARTIAL_CREDIT_DAYS` in `currencyCalculator.ts`). Restoration is modelled
  through the weighted count rather than as a count-ignoring override; see the
  interpretation note under [Grace and partial credit](#grace-and-partial-credit).
- The seed produces ~263 events; the count exceeds 200 because the instrument
  requirement needs 6 events per qualifying person and the engineered personas
  add a further 17 night-landing events.
```
