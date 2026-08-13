import { createApplication } from "../app/server.js";
import { createFullBackup } from "../app/core/storage/backup.js";

const app = createApplication();
try {
  console.log(createFullBackup(app.context.storage, app.context.config, "cli"));
} finally {
  app.close();
}
