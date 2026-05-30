/**
 * HTTP routes for events.
 */

import { Hono } from "hono";
import type { Container } from "../container.js";
import { NotFoundError, ValidationError } from "../utils/errors.js";
import { createEventSchema } from "./schemas.js";

export function createEventRoutes(container: Container): Hono {
  const routes = new Hono();

  routes.post("/events", async (c) => {
    const parsed = createEventSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid body");
    }

    if (!container.persons.findById(parsed.data.personId)) {
      throw new NotFoundError(`Person ${parsed.data.personId} not found`);
    }

    const event = container.events.create(parsed.data);
    return c.json(event, 201);
  });

  return routes;
}
