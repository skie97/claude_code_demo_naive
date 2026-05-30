/**
 * Server entry point. Opens the database, builds the app, and listens on
 * port 3000.
 */

import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createContainer } from "./container.js";
import { getDatabase } from "./db/index.js";

const PORT = 3000;

const container = createContainer(getDatabase());
const app = createApp(container);

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`Currency tracking service listening on http://localhost:${info.port}`);
});
