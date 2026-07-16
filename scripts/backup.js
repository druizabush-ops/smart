import { createApplication } from "../app/server.js";
import { createBackup } from "../app/core/storage/backup.js";

const app = createApplication();
try {
  console.log(createBackup(app.context.storage, app.context.config.backupDir, "cli"));
} finally {
  app.close();
}
