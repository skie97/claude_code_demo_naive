/**
 * Builds the Hono application: wires routes onto a container and installs a
 * single error handler that translates known errors into HTTP status codes.
 */

import { Hono } from "hono";
import type { Container } from "./container.js";
import { createEventRoutes } from "./routes/events.js";
import { createPersonRoutes } from "./routes/persons.js";
import { createRequirementRoutes } from "./routes/requirements.js";
import { createStatusRoutes } from "./routes/status.js";
import { NotFoundError, ValidationError } from "./utils/errors.js";

export function createApp(container: Container): Hono {
  const app = new Hono();

  app.route("/", createPersonRoutes(container));
  app.route("/", createRequirementRoutes(container));
  app.route("/", createEventRoutes(container));
  app.route("/", createStatusRoutes(container));

  app.onError((err, c) => {
    if (err instanceof ValidationError) {
      return c.json({ error: err.message }, 400);
    }
    if (err instanceof NotFoundError) {
      return c.json({ error: err.message }, 404);
    }
    console.error(err);
    return c.json({ error: "Internal server error" }, 500);
  });

  return app;
}
