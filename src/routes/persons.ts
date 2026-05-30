/**
 * HTTP routes for persons. Handlers stay thin and delegate to repositories.
 */

import { Hono } from "hono";
import type { Container } from "../container.js";
import { ValidationError } from "../utils/errors.js";
import { createPersonSchema } from "./schemas.js";

export function createPersonRoutes(container: Container): Hono {
  const routes = new Hono();

  routes.post("/persons", async (c) => {
    const parsed = createPersonSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid body");
    }
    const person = container.persons.create(parsed.data.name);
    return c.json(person, 201);
  });

  routes.get("/persons", (c) => {
    return c.json(container.persons.list());
  });

  return routes;
}
