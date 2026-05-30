/**
 * Data access for persons.
 */

import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../db/index.js";
import type { Person } from "./types.js";

interface PersonRow {
  readonly id: string;
  readonly name: string;
}

function toPerson(row: PersonRow): Person {
  return { id: row.id, name: row.name };
}

export class PersonRepository {
  constructor(private readonly db: DatabaseConnection) {}

  create(name: string): Person {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO persons (id, name) VALUES (?, ?)")
      .run(id, name);
    return { id, name };
  }

  findById(id: string): Person | undefined {
    const row = this.db
      .prepare("SELECT id, name FROM persons WHERE id = ?")
      .get(id) as PersonRow | undefined;
    return row ? toPerson(row) : undefined;
  }

  list(): Person[] {
    const rows = this.db
      .prepare("SELECT id, name FROM persons ORDER BY name")
      .all() as PersonRow[];
    return rows.map(toPerson);
  }
}
