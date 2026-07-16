import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));

if (!process.env.SMART_DATA_DIR) {
  process.env.SMART_DATA_DIR = path.join(root, args.has("--dev") ? "runtime-dev" : "runtime");
}

if (args.has("--dev")) {
  process.env.SMART_HOST ||= "127.0.0.1";
  process.env.SMART_PORT ||= "4280";
  process.env.NODE_ENV ||= "development";
}

if (args.has("--lan")) {
  process.env.SMART_HOST ||= "0.0.0.0";
  process.env.SMART_PORT ||= "4281";
  process.env.NODE_ENV ||= "production";
}

const { createApplication } = await import("../app/server.js");
const app = createApplication();
app.server.listen(app.context.config.port, app.context.config.host, () => {
  console.log(`Smart platform: http://${app.context.config.host}:${app.context.config.port}`);
});

const shutdown = () => app.server.close(() => { app.close(); process.exit(0); });
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
