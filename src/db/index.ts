/**
 * Database setup. Opens (or creates) the SQLite file and ensures the schema
 * exists. Exposes a single shared connection for the application.
 */

import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DB_PATH = "./data/currency.db";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS persons (
    id   TEXT PRIMARY KEY,
    name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS requirements (
    id                    TEXT PRIMARY KEY,
    name                  TEXT NOT NULL,
    qualifying_event_types TEXT NOT NULL, -- JSON array of strings
    required_count        INTEGER NOT NULL,
    recency_window_days   INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id         TEXT PRIMARY KEY,
    person_id  TEXT NOT NULL REFERENCES persons(id),
    event_type TEXT NOT NULL,
    timestamp  TEXT NOT NULL -- ISO 8601 UTC
  );

  CREATE INDEX IF NOT EXISTS idx_events_person ON events(person_id);
  CREATE INDEX IF NOT EXISTS idx_events_type ON events(event_type);
`;

export type DatabaseConnection = Database.Database;

export function createDatabase(path: string = DB_PATH): DatabaseConnection {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}

let sharedDb: DatabaseConnection | undefined;

export function getDatabase(): DatabaseConnection {
  if (!sharedDb) {
    sharedDb = createDatabase();
  }
  return sharedDb;
}
