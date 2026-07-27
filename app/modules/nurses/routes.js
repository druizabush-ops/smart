import { readJson } from "../../core/http/body.js";
export function registerRoutes(router,{service}){
  router.get("/api/modules/nurses/overview",({url})=>service.overview(url.searchParams.get("month")),{permission:"nurses.view"});
  router.post("/api/modules/nurses/staff",async({req,session,requestId})=>service.createStaff(await readJson(req),{user:session.user,requestId}),{permission:"nurses.manage"});
  router.put("/api/modules/nurses/staff",async({req,session,requestId})=>service.updateAllStaff(await readJson(req),{user:session.user,requestId}),{permission:"nurses.manage"});
  router.put("/api/modules/nurses/staff/:id",async({req,params,session,requestId})=>{service.updateStaff(params.id,await readJson(req),{user:session.user,requestId});return{ok:true};},{permission:"nurses.manage"});
  router.put("/api/modules/nurses/schedule/day",async({req,session,requestId})=>{service.replaceDay(await readJson(req),{user:session.user,requestId});return{ok:true};},{permission:"nurses.manage"});
  router.put("/api/modules/nurses/schedule/holiday",async({req,session,requestId})=>service.setHoliday(await readJson(req),{user:session.user,requestId}),{permission:"nurses.manage"});
  router.post("/api/modules/nurses/schedule/autofill",async({req,session,requestId})=>service.autofill(await readJson(req),{user:session.user,requestId}),{permission:"nurses.manage"});
  router.put("/api/modules/nurses/assistant",async({req,session,requestId})=>{service.saveAssignment(await readJson(req),{user:session.user,requestId});return{ok:true};},{permission:"nurses.manage"});
  router.delete("/api/modules/nurses/assistant",async({req,session,requestId})=>{service.removeAssignment(await readJson(req),{user:session.user,requestId});return{ok:true};},{permission:"nurses.manage"});
  router.put("/api/modules/nurses/settings",async({req,session,requestId})=>{service.saveSettings(await readJson(req),{user:session.user,requestId});return{ok:true};},{permission:"nurses.payroll"});
  router.post("/api/modules/nurses/sync",async({req,session,requestId})=>service.sync(await readJson(req),{user:session.user,requestId}),{permission:"nurses.payroll"});
}
