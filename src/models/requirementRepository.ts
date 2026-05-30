/**
 * Data access for requirements. The qualifying event types are stored as a
 * JSON array in a single TEXT column.
 */

import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../db/index.js";
import type { Requirement } from "./types.js";

interface RequirementRow {
  readonly id: string;
  readonly name: string;
  readonly qualifying_event_types: string;
  readonly required_count: number;
  readonly recency_window_days: number;
}

interface CreateRequirementInput {
  readonly name: string;
  readonly qualifyingEventTypes: readonly string[];
  readonly requiredCount: number;
  readonly recencyWindowDays: number;
}

function toRequirement(row: RequirementRow): Requirement {
  return {
    id: row.id,
    name: row.name,
    qualifyingEventTypes: JSON.parse(row.qualifying_event_types) as string[],
    requiredCount: row.required_count,
    recencyWindowDays: row.recency_window_days,
  };
}

export class RequirementRepository {
  constructor(private readonly db: DatabaseConnection) {}

  create(input: CreateRequirementInput): Requirement {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO requirements
           (id, name, qualifying_event_types, required_count, recency_window_days)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        JSON.stringify(input.qualifyingEventTypes),
        input.requiredCount,
        input.recencyWindowDays,
      );
    return { id, ...input };
  }

  findById(id: string): Requirement | undefined {
    const row = this.db
      .prepare("SELECT * FROM requirements WHERE id = ?")
      .get(id) as RequirementRow | undefined;
    return row ? toRequirement(row) : undefined;
  }

  list(): Requirement[] {
    const rows = this.db
      .prepare("SELECT * FROM requirements ORDER BY name")
      .all() as RequirementRow[];
    return rows.map(toRequirement);
  }
}
