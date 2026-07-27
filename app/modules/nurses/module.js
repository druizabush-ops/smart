import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { migration002 } from "./migrations/002_shift_times.js";
import { migration003 } from "./migrations/003_holidays.js";
import { NursesRepository } from "./repository.js";
import { NursesService } from "./service.js";
import { registerRoutes } from "./routes.js";
export const nursesModule={manifest,migrations:[migration001,migration002,migration003],registerRoutes(router,context){const repository=new NursesRepository(context.storage);const service=new NursesService({...context,repository});service.ensureSeedData();registerRoutes(router,{service});},publicServices:{},registerSubscriptions(){}};
