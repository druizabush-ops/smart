import "dotenv/config";
import { loadConfig } from "../config.js";
import { openDatabase } from "./database.js";

const config = loadConfig();
const database = openDatabase(config);

console.log(`SQLite database initialized: ${database.path}`);
console.log(JSON.stringify(database.health(), null, 2));

database.close();
