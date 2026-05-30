/**
 * Pure currency calculation, including grace periods and partial credit.
 *
 * The model (see README "Grace and partial credit" for the rationale):
 *
 *  - Each qualifying event contributes a *weight* toward the required count.
 *    Normally 1.0; a *restoration event* (one logged while the person was in
 *    their grace period) contributes 0.5 for the first 30 days after it, then
 *    reverts to 1.0.
 *  - A person is "current" at time t when the weighted count of qualifying
 *    events within the recency window (t - W, t] is at least the required
 *    count N.
 *  - When the weighted count drops below N the person lapses and enters a
 *    30-day grace period: status is "in_grace" for those 30 days, then
 *    "lapsed".
 *
 * Everything is a deterministic function of the events at or before the
 * evaluation time, so historical ("asOf") queries are correct: future events
 * never influence a past verdict.
 */

import { addDays, subDays } from "date-fns";

export const GRACE_DAYS = 30;
export const PARTIAL_CREDIT_DAYS = 30;

const PARTIAL_WEIGHT = 0.5;
const FULL_WEIGHT = 1.0;

export interface CalcEvent {
  readonly id: string;
  readonly time: Date;
}

export interface RequirementParams {
  readonly requiredCount: number;
  readonly recencyWindowDays: number;
}

export type Status = "current" | "in_grace" | "lapsed";

export interface Evaluation {
  readonly status: Status;
  readonly expiresOn: Date | null;
}

function eventWeight(
  event: CalcEvent,
  isRestoration: boolean,
  atTime: Date,
): number {
  if (!isRestoration) {
    return FULL_WEIGHT;
  }
  const maturesAt = addDays(event.time, PARTIAL_CREDIT_DAYS).getTime();
  return atTime.getTime() < maturesAt ? PARTIAL_WEIGHT : FULL_WEIGHT;
}

/** Sum of event weights within the recency window ending at `atTime`. */
function weightedWindowCount(
  events: readonly CalcEvent[],
  restorationIds: ReadonlySet<string>,
  atTime: Date,
  windowDays: number,
): number {
  const windowStart = subDays(atTime, windowDays).getTime();
  const at = atTime.getTime();
  let sum = 0;
  for (const event of events) {
    const time = event.time.getTime();
    if (time > windowStart && time <= at) {
      sum += eventWeight(event, restorationIds.has(event.id), atTime);
    }
  }
  return sum;
}

function isCurrentAt(
  events: readonly CalcEvent[],
  restorationIds: ReadonlySet<string>,
  atTime: Date,
  params: RequirementParams,
): boolean {
  const count = weightedWindowCount(
    events,
    restorationIds,
    atTime,
    params.recencyWindowDays,
  );
  return count >= params.requiredCount;
}

/**
 * Times at which the weighted count can change: each event, each event's
 * age-out, and each restoration event's maturation. The status is constant
 * between consecutive critical times.
 */
function criticalTimes(
  events: readonly CalcEvent[],
  restorationIds: ReadonlySet<string>,
  windowDays: number,
  upTo: Date,
): number[] {
  const times = new Set<number>();
  for (const event of events) {
    times.add(event.time.getTime());
    times.add(addDays(event.time, windowDays).getTime());
    if (restorationIds.has(event.id)) {
      times.add(addDays(event.time, PARTIAL_CREDIT_DAYS).getTime());
    }
  }
  const limit = upTo.getTime();
  return [...times].filter((time) => time <= limit).sort((a, b) => a - b);
}

/** The most recent instant at or before `at` where currency lapsed, if any. */
function mostRecentLapse(
  events: readonly CalcEvent[],
  restorationIds: ReadonlySet<string>,
  params: RequirementParams,
  at: Date,
): Date | null {
  let previousCurrent = false;
  let lapse: number | null = null;
  for (const time of criticalTimes(
    events,
    restorationIds,
    params.recencyWindowDays,
    at,
  )) {
    const current = isCurrentAt(events, restorationIds, new Date(time), params);
    if (previousCurrent && !current) {
      lapse = time;
    }
    previousCurrent = current;
  }
  return lapse === null ? null : new Date(lapse);
}

function isInGrace(lapse: Date | null, at: Date): boolean {
  if (lapse === null) {
    return false;
  }
  return at.getTime() < addDays(lapse, GRACE_DAYS).getTime();
}

/**
 * Determines which events are restoration events via a forward pass: an event
 * is a restoration event when the person is in their grace period at the
 * moment it occurs. Earlier flags feed later evaluations, mirroring how the
 * timeline unfolds, so the result is independent of evaluation order.
 */
function computeRestorationIds(
  eventsAscending: readonly CalcEvent[],
  params: RequirementParams,
): Set<string> {
  const restorationIds = new Set<string>();
  for (let index = 0; index < eventsAscending.length; index += 1) {
    const event = eventsAscending[index];
    const earlier = eventsAscending.slice(0, index);
    if (isCurrentAt(earlier, restorationIds, event.time, params)) {
      continue;
    }
    const lapse = mostRecentLapse(earlier, restorationIds, params, event.time);
    if (isInGrace(lapse, event.time)) {
      restorationIds.add(event.id);
    }
  }
  return restorationIds;
}

/** The next time (after `asOf`) the weighted count falls below the required count. */
function nextExpiry(
  events: readonly CalcEvent[],
  restorationIds: ReadonlySet<string>,
  params: RequirementParams,
  asOf: Date,
): Date | null {
  const ageOuts = new Set<number>();
  for (const event of events) {
    const ageOut = addDays(event.time, params.recencyWindowDays).getTime();
    if (ageOut > asOf.getTime()) {
      ageOuts.add(ageOut);
    }
  }
  for (const time of [...ageOuts].sort((a, b) => a - b)) {
    if (!isCurrentAt(events, restorationIds, new Date(time), params)) {
      return new Date(time);
    }
  }
  return null;
}

/**
 * Evaluates currency status and expiry for a set of qualifying events as of a
 * given instant. `eventsAscending` must be sorted oldest-first.
 */
export function evaluateCurrency(
  eventsAscending: readonly CalcEvent[],
  params: RequirementParams,
  asOf: Date,
): Evaluation {
  const relevant = eventsAscending.filter(
    (event) => event.time.getTime() <= asOf.getTime(),
  );
  const restorationIds = computeRestorationIds(relevant, params);

  if (isCurrentAt(relevant, restorationIds, asOf, params)) {
    return {
      status: "current",
      expiresOn: nextExpiry(relevant, restorationIds, params, asOf),
    };
  }

  const lapse = mostRecentLapse(relevant, restorationIds, params, asOf);
  return {
    status: isInGrace(lapse, asOf) ? "in_grace" : "lapsed",
    expiresOn: null,
  };
}
