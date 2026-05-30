/**
 * HTTP routes for requirements.
 */

import { Hono } from "hono";
import type { Container } from "../container.js";
import { ValidationError } from "../utils/errors.js";
import { createRequirementSchema } from "./schemas.js";

export function createRequirementRoutes(container: Container): Hono {
  const routes = new Hono();

  routes.post("/requirements", async (c) => {
    const parsed = createRequirementSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid body");
    }
    const requirement = container.requirements.create(parsed.data);
    return c.json(requirement, 201);
  });

  routes.get("/requirements", (c) => {
    return c.json(container.requirements.list());
  });

  return routes;
}
