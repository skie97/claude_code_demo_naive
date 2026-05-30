/**
 * Seed script. Populates the database with a realistic mix of persons,
 * requirements, and events so that some persons are current and some are
 * lapsed against each requirement.
 *
 * Run with `npm run seed`. Existing data is cleared first so the script is
 * repeatable. A seeded PRNG keeps the generated data stable across runs.
 */

import { addDays, subDays } from "date-fns";
import { createContainer } from "../container.js";
import { createDatabase } from "./index.js";
import type { Requirement } from "../models/types.js";

const PERSON_NAMES: readonly string[] = [
  "Amelia Hart", "Charles Lindqvist", "Bessie Coleman", "Chuck Reager",
  "Howard Hughes", "Jacqueline Cochrane", "Wiley Post", "Beryl Markham",
  "Glenn Curtiss", "Harriet Quimby", "Jimmy Doolittle", "Pancho Barnes",
  "Eddie Rickenbacker", "Anne Lindbergh", "Frank Whittle", "Geoffrey de Havilland",
  "Lincoln Beachey", "Ruth Law", "Wilbur Post", "Elinor Smith",
];

const REQUIREMENTS: ReadonlyArray<Omit<Requirement, "id">> = [
  {
    name: "Night Landing Currency",
    qualifyingEventTypes: ["night_landing"],
    requiredCount: 3,
    recencyWindowDays: 90,
  },
  {
    name: "Passenger Day Currency",
    qualifyingEventTypes: ["day_landing"],
    requiredCount: 3,
    recencyWindowDays: 90,
  },
  {
    name: "Instrument Currency",
    qualifyingEventTypes: ["instrument_approach"],
    requiredCount: 6,
    recencyWindowDays: 180,
  },
];

/**
 * Personas engineered to exhibit grace-period and partial-credit behaviour
 * against the "Night Landing Currency" requirement (3 night landings in 90
 * days). `daysAgo` values are chosen with several days of margin around every
 * grace / maturation boundary so the scenarios are stable regardless of the
 * exact moment the seed runs. See verify.ps1 for the assertions.
 */
const NIGHT_LANDING = "night_landing";

interface EngineeredPersona {
  readonly name: string;
  readonly daysAgo: readonly number[];
  readonly note: string;
}

const ENGINEERED_PERSONAS: readonly EngineeredPersona[] = [
  {
    name: "Grace Greg",
    daysAgo: [97, 96, 95],
    note: "lapsed ~7 days ago; in_grace now, was current 10 days ago",
  },
  {
    name: "Restored Rita",
    daysAgo: [110, 70, 69, 8, 6],
    note: "restored during grace; in_grace ~12 days ago, current now carrying two partial-credit events",
  },
  {
    name: "Mature Max",
    daysAgo: [135, 80, 79, 40],
    note: "restoration event matured to full credit; current now, in_grace 20 days ago",
  },
  {
    name: "Lapsed Larry",
    daysAgo: [202, 201, 200],
    note: "qualified long ago; fully lapsed now",
  },
];

/** Deterministic PRNG (mulberry32) so seeding is reproducible. */
function createRng(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

interface PlannedEvent {
  readonly eventType: string;
  readonly daysAgo: number;
}

/**
 * Plans qualifying events for one person/requirement. Roughly 60% of the time
 * the person ends up current; otherwise lapsed (either too few events, or
 * enough but all stale).
 */
function planEvents(
  rng: () => number,
  requirement: Omit<Requirement, "id">,
): PlannedEvent[] {
  const eventType = requirement.qualifyingEventTypes[0];
  const { requiredCount, recencyWindowDays } = requirement;
  const events: PlannedEvent[] = [];

  const makeCurrent = rng() < 0.6;
  if (makeCurrent) {
    const count = requiredCount + randomInt(rng, 0, 2);
    for (let i = 0; i < count; i += 1) {
      events.push({ eventType, daysAgo: randomInt(rng, 1, recencyWindowDays - 5) });
    }
    return events;
  }

  if (rng() < 0.5) {
    // Too few events inside the window.
    const count = randomInt(rng, 0, requiredCount - 1);
    for (let i = 0; i < count; i += 1) {
      events.push({ eventType, daysAgo: randomInt(rng, 1, recencyWindowDays - 5) });
    }
    return events;
  }

  // Enough events, but all stale (older than the window, within 6 months).
  for (let i = 0; i < requiredCount; i += 1) {
    events.push({ eventType, daysAgo: randomInt(rng, recencyWindowDays + 5, 180) });
  }
  return events;
}

function seed(): void {
  const db = createDatabase();
  const container = createContainer(db);

  db.exec("DELETE FROM events; DELETE FROM requirements; DELETE FROM persons;");

  const persons = PERSON_NAMES.map((name) => container.persons.create(name));
  const requirements = REQUIREMENTS.map((req) => container.requirements.create(req));

  const rng = createRng(42);
  const now = new Date();
  let eventCount = 0;

  for (const person of persons) {
    for (const requirement of requirements) {
      for (const planned of planEvents(rng, requirement)) {
        const base = subDays(now, planned.daysAgo);
        // Spread within the day so timestamps are not all identical.
        const timestamp = addDays(base, 0);
        timestamp.setUTCHours(randomInt(rng, 0, 23), randomInt(rng, 0, 59), 0, 0);
        container.events.create({
          personId: person.id,
          eventType: planned.eventType,
          timestamp: timestamp.toISOString(),
        });
        eventCount += 1;
      }
    }
  }

  eventCount += seedEngineeredPersonas(container, now);

  const totalPersons = persons.length + ENGINEERED_PERSONAS.length;
  console.log(
    `Seeded ${totalPersons} persons, ${requirements.length} requirements, ${eventCount} events.`,
  );
  db.close();
}

/**
 * Adds the engineered grace/partial-credit personas. Their events are pinned
 * to noon UTC (no random jitter) so the scenarios stay clear of boundaries.
 * Returns the number of events created.
 */
function seedEngineeredPersonas(
  container: ReturnType<typeof createContainer>,
  now: Date,
): number {
  let count = 0;
  for (const persona of ENGINEERED_PERSONAS) {
    const person = container.persons.create(persona.name);
    for (const daysAgo of persona.daysAgo) {
      const timestamp = subDays(now, daysAgo);
      timestamp.setUTCHours(12, 0, 0, 0);
      container.events.create({
        personId: person.id,
        eventType: NIGHT_LANDING,
        timestamp: timestamp.toISOString(),
      });
      count += 1;
    }
  }
  return count;
}

seed();
