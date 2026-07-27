import "dotenv/config";
import { appendFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { createBot } from "./bot/bot.js";
import { createServer } from "./server/app.js";
import { startReminderScheduler } from "./services/reminderScheduler.js";
import { openDatabase } from "./storage/database.js";

const config = loadConfig();
const database = openDatabase(config);
const bot = config.botEnabled ? createBot(config, database) : null;
const server = createServer(database, config, bot?.api ?? null);

await server.listen({ host: "0.0.0.0", port: config.port });
startBotWithRetry();
startReminderScheduler(database, bot?.api ?? null);

console.log(`SPRAVKI V2 server started on port ${config.port}`);
console.log(`MAX bot is ${bot ? "enabled" : "disabled"}`);
writeRuntimeLog(`server started port=${config.port} bot=${bot ? "enabled" : "disabled"}`);

function startBotWithRetry(): void {
  if (!bot) {
    return;
  }

  void runBotLoop();
}

async function runBotLoop(): Promise<void> {
  if (!bot) {
    return;
  }

  try {
    writeRuntimeLog("MAX bot polling starting");
    await bot.start();
    writeRuntimeLog("MAX bot polling stopped");
    console.warn("MAX bot polling stopped. Restarting in 10 seconds.");
  } catch (error: unknown) {
    writeRuntimeLog(`MAX bot polling error: ${error instanceof Error ? error.message : String(error)}`);
    console.error("MAX bot connection failed. Retrying in 10 seconds.", error);
  } finally {
    bot.stop();
    setTimeout(() => {
      void runBotLoop();
    }, 10_000);
  }
}

function writeRuntimeLog(message: string): void {
  const logDir = resolve(config.dataDir);
  mkdirSync(logDir, { recursive: true });
  appendFileSync(resolve(logDir, "runtime.log"), `${new Date().toISOString()} ${message}\n`, "utf-8");
}
