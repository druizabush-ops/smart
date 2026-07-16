import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const modulesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "modules");
const violations = [];

for (const moduleName of fs.readdirSync(modulesRoot)) {
  const moduleRoot = path.join(modulesRoot, moduleName);
  if (!fs.statSync(moduleRoot).isDirectory()) continue;
  for (const fileName of ["repository.js", "service.js", "routes.js", "public.js"]) {
    const file = path.join(moduleRoot, fileName);
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    if (/\bplatform_[a-z0-9_]+\b/i.test(source)) violations.push(`${moduleName}/${fileName}: direct platform table access`);
    if (/from\s+["']\.\.\/[^.][^"']*\/(repository|service)\.js["']/.test(source)) violations.push(`${moduleName}/${fileName}: imports another module internals`);
  }
}

if (violations.length) {
  console.error(violations.join("\n"));
  process.exit(1);
}
console.log("Module boundaries: OK");
