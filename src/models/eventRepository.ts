/**
 * Data access for events.
 */

import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../db/index.js";
import type { Event } from "./types.js";

interface EventRow {
  readonly id: string;
  readonly person_id: string;
  readonly event_type: string;
  readonly timestamp: string;
}

interface CreateEventInput {
  readonly personId: string;
  readonly eventType: string;
  readonly timestamp: string;
}

function toEvent(row: EventRow): Event {
  return {
    id: row.id,
    personId: row.person_id,
    eventType: row.event_type,
    timestamp: row.timestamp,
  };
}

export class EventRepository {
  constructor(private readonly db: DatabaseConnection) {}

  create(input: CreateEventInput): Event {
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO events (id, person_id, event_type, timestamp) VALUES (?, ?, ?, ?)",
      )
      .run(id, input.personId, input.eventType, input.timestamp);
    return { id, ...input };
  }

  /**
   * Returns a person's events whose type is in the given set and whose
   * timestamp is at or before `asOf`, ordered most-recent first.
   */
  findQualifying(
    personId: string,
    eventTypes: readonly string[],
    asOf: string,
  ): Event[] {
    if (eventTypes.length === 0) {
      return [];
    }
    const placeholders = eventTypes.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT * FROM events
         WHERE person_id = ?
           AND event_type IN (${placeholders})
           AND timestamp <= ?
         ORDER BY timestamp DESC`,
      )
      .all(personId, ...eventTypes, asOf) as EventRow[];
    return rows.map(toEvent);
  }
}
