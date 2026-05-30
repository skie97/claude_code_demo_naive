/**
 * Behavioural tests for the currency calculation, using an in-memory database.
 */

import { addDays, subDays } from "date-fns";
import { beforeEach, describe, expect, it } from "vitest";
import { createContainer, type Container } from "../container.js";
import { createDatabase } from "../db/index.js";
import type { Requirement } from "../models/types.js";

const AS_OF = "2026-05-30T12:00:00.000Z";

function daysBefore(days: number): string {
  return subDays(new Date(AS_OF), days).toISOString();
}

describe("CurrencyService", () => {
  let container: Container;
  let personId: string;
  let requirement: Requirement;

  beforeEach(() => {
    // ":memory:" gives each test an isolated database.
    container = createContainer(createDatabase(":memory:"));
    personId = container.persons.create("Test Pilot").id;
    requirement = container.requirements.create({
      name: "Night Landing Currency",
      qualifyingEventTypes: ["night_landing"],
      requiredCount: 3,
      recencyWindowDays: 90,
    });
  });

  function logLanding(daysAgo: number, type = "night_landing"): void {
    container.events.create({
      personId,
      eventType: type,
      timestamp: daysBefore(daysAgo),
    });
  }

  it("reports lapsed when no qualifying events exist", () => {
    const result = container.currency.getStatus(personId, requirement.id, AS_OF);
    expect(result.status).toBe("lapsed");
    expect(result.expiresOn).toBeNull();
  });

  it("reports lapsed when fewer than the required count are within the window", () => {
    logLanding(10);
    logLanding(20);
    const result = container.currency.getStatus(personId, requirement.id, AS_OF);
    expect(result.status).toBe("lapsed");
  });

  it("reports current when exactly the required count are within the window", () => {
    logLanding(10);
    logLanding(20);
    logLanding(30);
    const result = container.currency.getStatus(personId, requirement.id, AS_OF);
    expect(result.status).toBe("current");
  });

  it("ignores qualifying events of an unrelated type", () => {
    logLanding(10, "day_landing");
    logLanding(20, "day_landing");
    logLanding(30, "day_landing");
    const result = container.currency.getStatus(personId, requirement.id, AS_OF);
    expect(result.status).toBe("lapsed");
  });

  it("expires the window length after the oldest of the most-recent N events", () => {
    logLanding(10);
    logLanding(20);
    logLanding(30); // governing event: oldest of the three most recent
    const result = container.currency.getStatus(personId, requirement.id, AS_OF);
    const expected = addDays(new Date(daysBefore(30)), 90).toISOString();
    expect(result.expiresOn).toBe(expected);
  });

  it("uses only the N most recent events to determine expiry", () => {
    logLanding(5);
    logLanding(15);
    logLanding(25);
    logLanding(80); // older extra event must not govern expiry
    const result = container.currency.getStatus(personId, requirement.id, AS_OF);
    const expected = addDays(new Date(daysBefore(25)), 90).toISOString();
    expect(result.expiresOn).toBe(expected);
  });

  it("reports lapsed when enough events exist but all are stale", () => {
    logLanding(100);
    logLanding(110);
    logLanding(120);
    const result = container.currency.getStatus(personId, requirement.id, AS_OF);
    expect(result.status).toBe("lapsed");
    expect(result.expiresOn).toBeNull();
  });

  it("sorts the roster by expiry ascending with lapsed persons last", () => {
    const soon = container.persons.create("Soon To Expire");
    const later = container.persons.create("Later");
    const lapsed = container.persons.create("Lapsed");

    for (const days of [85, 86, 87]) {
      container.events.create({ personId: soon.id, eventType: "night_landing", timestamp: daysBefore(days) });
    }
    for (const days of [1, 2, 3]) {
      container.events.create({ personId: later.id, eventType: "night_landing", timestamp: daysBefore(days) });
    }
    container.events.create({ personId: lapsed.id, eventType: "night_landing", timestamp: daysBefore(1) });

    const roster = container.currency.getRoster(requirement.id, AS_OF);
    const names = roster.map((entry) => entry.name);

    // "Later" is current with the soonest events, so it expires after "Soon To
    // Expire" — ascending expiry puts "Soon To Expire" first.
    expect(names.indexOf("Soon To Expire")).toBeLessThan(names.indexOf("Later"));

    // Both current persons precede every lapsed (null-expiry) person.
    const firstLapsedIndex = roster.findIndex((entry) => entry.expiresOn === null);
    expect(names.indexOf("Soon To Expire")).toBeLessThan(firstLapsedIndex);
    expect(names.indexOf("Later")).toBeLessThan(firstLapsedIndex);
    expect(roster[roster.length - 1]?.expiresOn).toBeNull();
  });
});
