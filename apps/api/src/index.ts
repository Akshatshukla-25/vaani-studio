import { disconnectPrisma } from "@vaani/database";
import { createApp } from "./app.js";

const instance = createApp();
const { app, config } = instance;

const server = app.listen(config.port, () => {
  console.log(
    `[vaani:api] Listening on http://127.0.0.1:${config.port} (env=${config.nodeEnv}, devBypass=${config.devAuthBypass})`,
  );
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[vaani:api] Received ${signal}, shutting down cleanly...`);

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  await instance.close();
  await disconnectPrisma();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
