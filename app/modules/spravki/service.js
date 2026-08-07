import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { forbidden, notFound, validationError } from "../../core/http/errors.js";
import { parseDocument, parseReception, parseSync, parseWorkflow } from "./schema.js";

const DOCTOR_ID="45317";
const SERVICES=new Map([
  ["by_1","Справка на ВУ"],["by_2","Справка на ВУ (Трактора)"],
  ["mkc_1","Медкомиссия (Работа / учеба)"],["mkc_2","МедКнижка + медкомиссия"]
]);
const transitions={reception:["doctor","cancelled"],doctor:["reception","ready","cancelled"],ready:["doctor","delivered"],delivered:[],cancelled:[]};

export class SpravkiService {
  constructor({storage,repository,audit,events,registry,platform,config,permissions}){Object.assign(this,{storage,repository,audit,events,registry,platform,config,permissions});}
  bootstrap(user){return {...this.repository.bootstrap(),capabilities:this.capabilities(user),serviceCodes:["ВУ_1","ВУ_2","МКС_1","МКС_2"],doctor:{id:DOCTOR_ID,name:"01 Лаборатория"}};}
  details(id,user){const item=this.repository.details(id);if(!item)throw notFound("Заявка не найдена.");return {...item,capabilities:this.capabilities(user)};}
  capabilities(user){return {reception:this.has(user,"spravki.reception")||this.has(user,"spravki.manage"),doctor:this.has(user,"spravki.doctor"),administrator:this.has(user,"spravki.administrator"),sync:this.has(user,"spravki.sync")};}
  has(user,permission){return this.permissions.has(user,permission);}
  async syncFromMis(input,ctx){const range=parseSync(input);await this.registry.call("spravki","visits","syncAppointmentsForPeriod",{...range,doctorId:DOCTOR_ID},{storage:this.storage,audit:this.audit,events:this.events,registry:this.registry,platform:this.platform,user:ctx.user,requestId:ctx.requestId});const visits=this.registry.call("spravki","visits","appointmentsByDoctor",{doctorId:DOCTOR_ID,...range},{storage:this.storage});const catalog=this.repository.ensureMisCatalog();let created=0,matched=0;for(const visit of visits){for(const service of visit.services||[]){const code=canonicalCode(service.code);if(!SERVICES.has(code))continue;matched++;const serviceId=catalog.ensureService(code,SERVICES.get(code));const result=this.repository.importRequest(visit,service,serviceId,catalog.clinicId,ctx.user.id);if(result.created){created++;this.repository.addHistory(result.id,"imported_from_mis",null,"reception",`Визит ${visit.appointmentId}`,ctx.user.id);}}}const result={...range,doctorId:DOCTOR_ID,visits:visits.length,matched,created,finishedAt:new Date().toISOString()};this.repository.saveLastSync(result,ctx.user.id);this.audit.record({actorUserId:ctx.user.id,action:"mis.synced",moduleId:"spravki",entityType:"requests",entityId:`${range.dateFrom}:${range.dateTo}`,details:result,requestId:ctx.requestId});return result;}
  saveReception(id,input,ctx){const current=this.repository.request(id);if(!current)throw notFound("Заявка не найдена.");if(!["reception","doctor"].includes(current.workflowStatus))throw validationError("Эту заявку уже нельзя редактировать на ресепшене.");this.repository.updateReception(id,parseReception(input),ctx.user.id);return this.repository.details(id);}
  workflow(id,input,ctx){const current=this.repository.request(id);if(!current)throw notFound("Заявка не найдена.");const data=parseWorkflow(input);if(!(transitions[current.workflowStatus]||[]).includes(data.status))throw validationError("Такой переход статуса недоступен.");const caps=this.capabilities(ctx.user);if(data.status==="doctor"&&!caps.reception&&!caps.doctor)throw forbidden();if(data.status==="ready"&&!caps.doctor)throw forbidden();if(data.status==="delivered"&&!caps.administrator)throw forbidden();if(data.status==="cancelled"&&!caps.reception&&!caps.doctor)throw forbidden();this.repository.updateWorkflow(id,current.workflowStatus,data.status,data.comment,ctx.user.id);return this.repository.details(id);}
  addDocument(id,input,ctx){if(!this.repository.request(id))throw notFound("Заявка не найдена.");const data=parseDocument(input);const dir=path.join(this.config.uploadDir,"spravki",String(id));fs.mkdirSync(dir,{recursive:true});const ext=extension(data.mimeType);const relative=path.join("spravki",String(id),`${randomUUID()}${ext}`);fs.writeFileSync(path.join(this.config.uploadDir,relative),data.buffer,{mode:0o600});const documentId=this.repository.addDocument(id,data,ctx.user.id,relative);return this.repository.document(documentId);}
  downloadDocument(id,user,res){const doc=this.repository.document(id);if(!doc)throw notFound("Документ не найден.");const file=path.resolve(this.config.uploadDir,doc.storagePath);const root=path.resolve(this.config.uploadDir)+path.sep;if(!file.startsWith(root)||!fs.existsSync(file))throw notFound("Файл документа не найден.");res.writeHead(200,{"content-type":doc.mimeType,"content-length":fs.statSync(file).size,"content-disposition":`inline; filename*=UTF-8''${encodeURIComponent(doc.originalName)}`,"cache-control":"no-store","x-content-type-options":"nosniff"});fs.createReadStream(file).pipe(res);}
}
function canonicalCode(value){return String(value||"").trim().toLocaleLowerCase("ru-RU").replace(/[вb]/g,"b").replace(/[уy]/g,"y").replace(/[мm]/g,"m").replace(/[кk]/g,"k").replace(/[сcs]/g,"c");}
function extension(mime){return mime==="application/pdf"?".pdf":mime==="image/png"?".png":mime==="image/heic"?".heic":".jpg";}
