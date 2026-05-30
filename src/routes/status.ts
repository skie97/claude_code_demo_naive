/**
 * HTTP routes for currency status queries: a single person's status against a
 * requirement, and a requirement's full roster.
 */

import { Hono } from "hono";
import type { Container } from "../container.js";
import { ValidationError } from "../utils/errors.js";
import { asOfQuerySchema } from "./schemas.js";

/** Resolves the asOf query parameter, defaulting to now. */
function resolveAsOf(raw: string | undefined): string {
  const parsed = asOfQuerySchema.safeParse({ asOf: raw });
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid asOf");
  }
  return parsed.data.asOf ?? new Date().toISOString();
}

export function createStatusRoutes(container: Container): Hono {
  const routes = new Hono();

  routes.get("/persons/:id/status/:requirementId", (c) => {
    const asOf = resolveAsOf(c.req.query("asOf"));
    const result = container.currency.getStatus(
      c.req.param("id"),
      c.req.param("requirementId"),
      asOf,
    );
    return c.json(result);
  });

  routes.get("/requirements/:id/roster", (c) => {
    const asOf = resolveAsOf(c.req.query("asOf"));
    const roster = container.currency.getRoster(c.req.param("id"), asOf);
    return c.json(roster);
  });

  return routes;
}
