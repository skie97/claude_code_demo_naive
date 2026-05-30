/**
 * Behavioural tests for the currency calculation, including grace periods and
 * partial credit, using an in-memory database.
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

/** An asOf string a given number of days before the reference instant. */
function asOfDaysAgo(days: number): string {
  return subDays(new Date(AS_OF), days).toISOString();
}

describe("CurrencyService", () => {
  let container: Container;
  let personId: string;
  let requirement: Requirement;

  beforeEach(() => {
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

  function statusAt(asOf: string): string {
    return container.currency.getStatus(personId, requirement.id, asOf).status;
  }

  describe("basic currency", () => {
    it("reports lapsed when no qualifying events exist", () => {
      const result = container.currency.getStatus(personId, requirement.id, AS_OF);
      expect(result.status).toBe("lapsed");
      expect(result.expiresOn).toBeNull();
    });

    it("reports lapsed when the person was never current", () => {
      logLanding(10);
      logLanding(20);
      expect(statusAt(AS_OF)).toBe("lapsed");
    });

    it("reports current when the required count are within the window", () => {
      logLanding(10);
      logLanding(20);
      logLanding(30);
      expect(statusAt(AS_OF)).toBe("current");
    });

    it("ignores qualifying events of an unrelated type", () => {
      logLanding(10, "day_landing");
      logLanding(20, "day_landing");
      logLanding(30, "day_landing");
      expect(statusAt(AS_OF)).toBe("lapsed");
    });

    it("expires the window length after the oldest of the most-recent N events", () => {
      logLanding(10);
      logLanding(20);
      logLanding(30);
      const result = container.currency.getStatus(personId, requirement.id, AS_OF);
      const expected = addDays(new Date(daysBefore(30)), 90).toISOString();
      expect(result.expiresOn).toBe(expected);
    });

    it("uses only the N most recent events to determine expiry", () => {
      logLanding(5);
      logLanding(15);
      logLanding(25);
      logLanding(80);
      const result = container.currency.getStatus(personId, requirement.id, AS_OF);
      const expected = addDays(new Date(daysBefore(25)), 90).toISOString();
      expect(result.expiresOn).toBe(expected);
    });
  });

  describe("grace period", () => {
    it("reports in_grace within 30 days of lapsing", () => {
      // Qualified, then the oldest event aged out ~7 days ago.
      logLanding(95);
      logLanding(96);
      logLanding(97);
      expect(statusAt(AS_OF)).toBe("in_grace");
    });

    it("reports lapsed once the 30-day grace period has elapsed", () => {
      logLanding(121);
      logLanding(122);
      logLanding(123);
      expect(statusAt(AS_OF)).toBe("lapsed");
    });

    it("answers historical queries across the current/in_grace transition", () => {
      logLanding(95);
      logLanding(96);
      logLanding(97);
      // 10 days ago all three were still in the window; now the oldest has aged out.
      expect(statusAt(asOfDaysAgo(10))).toBe("current");
      expect(statusAt(AS_OF)).toBe("in_grace");
    });
  });

  describe("partial credit", () => {
    it("restores currency when qualifying during grace, carrying partial credit", () => {
      // Two full landings remain in the window after a lapse ~20 days ago;
      // two landings logged during grace (8 and 6 days ago) restore currency
      // at half credit each: 1 + 1 + 0.5 + 0.5 = 3.
      logLanding(110);
      logLanding(70);
      logLanding(69);
      logLanding(8);
      logLanding(6);
      expect(statusAt(asOfDaysAgo(12))).toBe("in_grace");
      expect(statusAt(AS_OF)).toBe("current");
    });

    it("treats a restoration event as full credit once it is 30 days old", () => {
      // Restoration landing 40 days ago: at half credit (20 days ago) the
      // weighted count is 2.5 -> in_grace; once matured to full it is 3 -> current.
      logLanding(135);
      logLanding(80);
      logLanding(79);
      logLanding(40);
      expect(statusAt(asOfDaysAgo(20))).toBe("in_grace");
      expect(statusAt(AS_OF)).toBe("current");
    });
  });

  describe("roster", () => {
    it("sorts by expiry ascending with non-current persons last", () => {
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

      expect(names.indexOf("Soon To Expire")).toBeLessThan(names.indexOf("Later"));

      const firstNullExpiry = roster.findIndex((entry) => entry.expiresOn === null);
      expect(names.indexOf("Soon To Expire")).toBeLessThan(firstNullExpiry);
      expect(names.indexOf("Later")).toBeLessThan(firstNullExpiry);
      expect(roster[roster.length - 1]?.expiresOn).toBeNull();
    });
  });
});
