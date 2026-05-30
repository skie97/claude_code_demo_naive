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

- **Is the person current?** — `"current"` if at least `requiredCount`
  qualifying events fall within the recency window ending at `asOf`,
  otherwise `"lapsed"`.
- **When does currency expire?** — the moment the oldest of the most-recent
  `requiredCount` qualifying events drops out of the window (its timestamp plus
  the window length). `null` when already lapsed.

## Tech stack

TypeScript · Node 20+ · [Hono](https://hono.dev) · better-sqlite3 · Zod

## Project layout

```
src/
  db/        database setup, schema, and the seed script
  models/    domain types and data-access repositories
  services/  business logic (currency calculation)
  routes/    HTTP route handlers and Zod request schemas
  utils/     shared helpers (error types)
  app.ts     wires routes onto the Hono app + error handling
  container.ts  composition root (builds repositories + services)
  index.ts   server entry point
```

## Install

```bash
npm install
```

Requires Node 20 or newer. `better-sqlite3` installs a prebuilt native binary.

## Seed

Populates the database with 20 persons, 3 requirements, and ~200 events
spanning the last 6 months, with a realistic mix so that some persons are
current and some are lapsed against each requirement. Existing data is cleared
first, so the script is repeatable.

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
calls every endpoint with `curl`, prints each response, stops the server, and
exits `0` only if all endpoints returned a 2xx status.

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

`asOf` defaults to the current time when omitted. `status` is `"current"` or
`"lapsed"`; `expiresOn` is an ISO 8601 timestamp or `null`.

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
- **Roster ordering:** lapsed persons (with `null` expiry) sort *after* all
  current persons; current persons are ordered by ascending `expiresOn`.
- **IDs are server-generated UUIDs.** Clients do not supply them.
- **Requirement qualifying event types** are stored as a JSON array in a single
  column; a requirement matches an event if the event's type is in that set.
- **Logging an event does not validate the requirement** — events are
  independent of requirements and may match zero, one, or many of them.
- The seed produces ~248 events; the count exceeds 200 slightly because the
  instrument requirement needs 6 events per qualifying person.
```
