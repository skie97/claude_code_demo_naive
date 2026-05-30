/**
 * Currency service — orchestrates data access and the pure currency
 * calculation. Status may be "current", "in_grace", or "lapsed"; see
 * currencyCalculator for the grace-period and partial-credit model.
 */

import { parseISO } from "date-fns";
import type { EventRepository } from "../models/eventRepository.js";
import type { PersonRepository } from "../models/personRepository.js";
import type { RequirementRepository } from "../models/requirementRepository.js";
import type { CurrencyResult, Requirement, RosterEntry } from "../models/types.js";
import { NotFoundError } from "../utils/errors.js";
import {
  evaluateCurrency,
  type CalcEvent,
  type RequirementParams,
} from "./currencyCalculator.js";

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
    // findQualifying returns most-recent-first; the calculator wants oldest-first.
    const events: CalcEvent[] = this.events
      .findQualifying(personId, requirement.qualifyingEventTypes, asOf)
      .map((event) => ({ id: event.id, time: parseISO(event.timestamp) }))
      .reverse();

    const params: RequirementParams = {
      requiredCount: requirement.requiredCount,
      recencyWindowDays: requirement.recencyWindowDays,
    };

    const result = evaluateCurrency(events, params, parseISO(asOf));
    return {
      status: result.status,
      expiresOn: result.expiresOn ? result.expiresOn.toISOString() : null,
    };
  }
}

/** Entries with no expiry (in_grace, lapsed) sort last; otherwise by expiry ascending. */
function compareByExpiry(a: RosterEntry, b: RosterEntry): number {
  if (a.expiresOn === null && b.expiresOn === null) return 0;
  if (a.expiresOn === null) return 1;
  if (b.expiresOn === null) return -1;
  return a.expiresOn.localeCompare(b.expiresOn);
}
