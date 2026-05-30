/**
 * Currency calculation — the heart of the system.
 *
 * A person is "current" against a requirement when at least `requiredCount`
 * qualifying events fall within the recency window ending at `asOf`. Currency
 * expires when the oldest of those most-recent qualifying events drops out of
 * the window, i.e. its timestamp plus the window length.
 */

import { addDays, isBefore, parseISO, subDays } from "date-fns";
import type { EventRepository } from "../models/eventRepository.js";
import type { PersonRepository } from "../models/personRepository.js";
import type { RequirementRepository } from "../models/requirementRepository.js";
import type { CurrencyResult, Requirement, RosterEntry } from "../models/types.js";
import { NotFoundError } from "../utils/errors.js";

export class CurrencyService {
  constructor(
    private readonly persons: PersonRepository,
    private readonly requirements: RequirementRepository,
    private readonly events: EventRepository,
  ) {}

  getStatus(
    personId: string,
    requirementId: string,
    asOf: string,
  ): CurrencyResult {
    if (!this.persons.findById(personId)) {
      throw new NotFoundError(`Person ${personId} not found`);
    }
    const requirement = this.requirements.findById(requirementId);
    if (!requirement) {
      throw new NotFoundError(`Requirement ${requirementId} not found`);
    }
    return this.evaluate(personId, requirement, asOf);
  }

  getRoster(requirementId: string, asOf: string): RosterEntry[] {
    const requirement = this.requirements.findById(requirementId);
    if (!requirement) {
      throw new NotFoundError(`Requirement ${requirementId} not found`);
    }

    const entries = this.persons.list().map((person): RosterEntry => {
      const result = this.evaluate(person.id, requirement, asOf);
      return {
        personId: person.id,
        name: person.name,
        status: result.status,
        expiresOn: result.expiresOn,
      };
    });

    return entries.sort(compareByExpiry);
  }

  private evaluate(
    personId: string,
    requirement: Requirement,
    asOf: string,
  ): CurrencyResult {
    const { qualifyingEventTypes, requiredCount, recencyWindowDays } =
      requirement;

    // Most-recent-first; only events at or before asOf are considered.
    const qualifying = this.events.findQualifying(
      personId,
      qualifyingEventTypes,
      asOf,
    );

    if (qualifying.length < requiredCount) {
      return { status: "lapsed", expiresOn: null };
    }

    // The oldest of the N most-recent qualifying events governs currency.
    const governingEvent = qualifying[requiredCount - 1];
    const windowStart = subDays(parseISO(asOf), recencyWindowDays);

    if (isBefore(parseISO(governingEvent.timestamp), windowStart)) {
      return { status: "lapsed", expiresOn: null };
    }

    const expiresOn = addDays(
      parseISO(governingEvent.timestamp),
      recencyWindowDays,
    );
    return { status: "current", expiresOn: expiresOn.toISOString() };
  }
}

/** Lapsed entries (null expiry) sort last; otherwise ascending by expiry. */
function compareByExpiry(a: RosterEntry, b: RosterEntry): number {
  if (a.expiresOn === null && b.expiresOn === null) return 0;
  if (a.expiresOn === null) return 1;
  if (b.expiresOn === null) return -1;
  return a.expiresOn.localeCompare(b.expiresOn);
}
