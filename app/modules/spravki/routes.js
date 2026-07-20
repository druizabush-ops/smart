import { readJson } from "../../core/http/body.js";
export function registerRoutes(router,{service}){
  router.get("/api/modules/spravki/bootstrap",()=>service.bootstrap(),{permission:"spravki.view"});
  router.get("/api/modules/spravki/settings",()=>service.settings(),{permission:"spravki.admin"});
  router.post("/api/modules/spravki/requests",async({req,session,requestId})=>service.create(await readJson(req),{user:session.user,requestId}),{permission:"spravki.manage"});
  router.put("/api/modules/spravki/requests/:id/status",async({req,params,session,requestId})=>service.status(Number(params.id),await readJson(req),{user:session.user,requestId}),{permission:"spravki.manage"});
  router.post("/api/modules/spravki/clinics",async({req,session,requestId})=>service.saveClinic(await readJson(req),{user:session.user,requestId}),{permission:"spravki.admin"});
  router.post("/api/modules/spravki/services",async({req,session,requestId})=>service.saveService(await readJson(req),{user:session.user,requestId}),{permission:"spravki.admin"});
  router.post("/api/modules/spravki/payments",async({req,session,requestId})=>service.payment(await readJson(req),{user:session.user,requestId}),{permission:"spravki.finance"});
  router.post("/api/modules/spravki/cash/expenses",async({req,session,requestId})=>service.expense(await readJson(req),{user:session.user,requestId}),{permission:"spravki.finance"});
}
