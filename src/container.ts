/**
 * Composition root. Builds repositories and services from a database
 * connection so the wiring lives in one place and tests can inject an
 * in-memory database.
 */

import type { DatabaseConnection } from "./db/index.js";
import { EventRepository } from "./models/eventRepository.js";
import { PersonRepository } from "./models/personRepository.js";
import { RequirementRepository } from "./models/requirementRepository.js";
import { CurrencyService } from "./services/currencyService.js";

export interface Container {
  readonly persons: PersonRepository;
  readonly requirements: RequirementRepository;
  readonly events: EventRepository;
  readonly currency: CurrencyService;
}

export function createContainer(db: DatabaseConnection): Container {
  const persons = new PersonRepository(db);
  const requirements = new RequirementRepository(db);
  const events = new EventRepository(db);
  const currency = new CurrencyService(persons, requirements, events);
  return { persons, requirements, events, currency };
}
