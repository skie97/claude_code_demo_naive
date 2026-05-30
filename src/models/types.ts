/**
 * Core domain types for the currency tracking system.
 */

export interface Person {
  readonly id: string;
  readonly name: string;
}

export interface Event {
  readonly id: string;
  readonly personId: string;
  readonly eventType: string;
  /** ISO 8601 timestamp (UTC). */
  readonly timestamp: string;
}

export interface Requirement {
  readonly id: string;
  readonly name: string;
  /** Event types that count towards this requirement. */
  readonly qualifyingEventTypes: readonly string[];
  readonly requiredCount: number;
  readonly recencyWindowDays: number;
}

export type CurrencyStatus = "current" | "in_grace" | "lapsed";

export interface CurrencyResult {
  readonly status: CurrencyStatus;
  /** ISO 8601 timestamp at which currency lapses, or null when already lapsed. */
  readonly expiresOn: string | null;
}

export interface RosterEntry {
  readonly personId: string;
  readonly name: string;
  readonly status: CurrencyStatus;
  readonly expiresOn: string | null;
}
