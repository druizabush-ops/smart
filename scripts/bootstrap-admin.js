import { createApplication } from "../app/server.js";

function args(values) {
  const result = {};
  for (let index = 0; index < values.length; index += 1) {
    if (!values[index].startsWith("--")) continue;
    result[values[index].slice(2)] = values[index + 1];
    index += 1;
  }
  return result;
}

const input = args(process.argv.slice(2));
const password = process.env.SMART_ADMIN_PASSWORD || input.password;
if (!input.username || !input.name || !password) {
  console.error("Usage: set SMART_ADMIN_PASSWORD=<password> && npm run bootstrap-admin -- --username admin --name \"Administrator\"");
  process.exit(1);
}

const app = createApplication();
try {
  const id = app.context.platform.bootstrapAdmin({ username: input.username, fullName: input.name, password });
  console.log(`Administrator created with id ${id}.`);
} finally {
  app.close();
}
