import { sqlNow } from "../../core/storage/database.js";

const requestSelect = `SELECT r.id,r.number,r.patient_name AS patientName,r.patient_phone AS patientPhone,
 r.patient_birth_date AS patientBirthDate,r.patient_number AS patientNumber,r.visit_date AS visitDate,
 r.external_appointment_id AS externalAppointmentId,r.external_patient_id AS externalPatientId,
 r.external_service_id AS externalServiceId,r.external_service_code AS externalServiceCode,
 r.workflow_status AS workflowStatus,r.categories_json AS categoriesJson,r.comment,r.created_at AS createdAt,
 r.updated_at AS updatedAt,r.version,c.name AS clinicName,s.name AS serviceName
 FROM spravki_requests r JOIN spravki_clinics c ON c.id=r.clinic_id JOIN spravki_services s ON s.id=r.service_id`;

export class SpravkiRepository {
  constructor(storage) { this.storage = storage; }
  bootstrap() { return { requests: this.requests(), counts: this.counts(), sync: this.lastSync() }; }
  requests() { return this.storage.prepare(`${requestSelect} ORDER BY CASE r.workflow_status WHEN 'ready' THEN 0 WHEN 'doctor' THEN 1 WHEN 'reception' THEN 2 ELSE 3 END,r.updated_at DESC LIMIT 500`).all().map(mapRequest); }
  request(id) { const row=this.storage.prepare(`${requestSelect} WHERE r.id=?`).get(id); return row?mapRequest(row):null; }
  details(id) { const request=this.request(id); if(!request)return null; return {...request,documents:this.documents(id),history:this.history(id)}; }
  counts() { const rows=this.storage.prepare("SELECT workflow_status AS status,COUNT(*) AS count FROM spravki_requests GROUP BY workflow_status").all(); return Object.fromEntries(rows.map(r=>[r.status,r.count])); }
  lastSync() { const row=this.storage.prepare("SELECT value_json FROM spravki_sync_state WHERE id=1").get(); try{return row?JSON.parse(row.value_json):null;}catch{return null;} }
  saveLastSync(value,userId){this.storage.prepare(`INSERT INTO spravki_sync_state(id,value_json,updated_at,updated_by_user_id) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id`).run(JSON.stringify(value),sqlNow(),userId);}
  ensureMisCatalog() {
    const now=sqlNow();
    this.storage.prepare("INSERT OR IGNORE INTO spravki_clinics(name,active,created_at,updated_at) VALUES('МИС — 01 Лаборатория',1,?,?)").run(now,now);
    const clinicId=this.storage.prepare("SELECT id FROM spravki_clinics WHERE name='МИС — 01 Лаборатория'").get().id;
    return { clinicId, ensureService:(code,title)=>{let row=this.storage.prepare("SELECT id FROM spravki_services WHERE name=?").get(title);if(!row){const id=Number(this.storage.prepare("INSERT INTO spravki_services(name,active,created_at,updated_at) VALUES(?,1,?,?)").run(title,now,now).lastInsertRowid);row={id};}this.storage.prepare("INSERT OR IGNORE INTO spravki_clinic_services(clinic_id,service_id) VALUES(?,?)").run(clinicId,row.id);return row.id;} };
  }
  importRequest(visit,service,localServiceId,clinicId,userId){const now=sqlNow();const existing=this.storage.prepare("SELECT id FROM spravki_requests WHERE external_appointment_id=? AND external_service_id=?").get(String(visit.appointmentId),String(service.id));if(existing)return {id:existing.id,created:false};const sequence=this.storage.prepare("SELECT COALESCE(MAX(id),0)+1 AS value FROM spravki_requests").get().value;const result=this.storage.prepare(`INSERT INTO spravki_requests(number,patient_name,patient_phone,clinic_id,service_id,status,fields_json,comment,created_by_user_id,created_at,updated_at,source,external_appointment_id,external_patient_id,external_service_id,external_service_code,visit_date,patient_birth_date,patient_number,workflow_status) VALUES(?,?,?,?,?,'created','{}','',?,?,?,'mis',?,?,?,?,?,?,?,'reception')`).run(`СП-${String(sequence).padStart(6,"0")}`,visit.patientName||"Без имени",visit.patientPhone||"",clinicId,localServiceId,userId,now,now,String(visit.appointmentId),String(visit.patientId||""),String(service.id),String(service.code||""),visit.visitDate,visit.patientBirthDate||null,visit.patientNumber||"");return {id:Number(result.lastInsertRowid),created:true};}
  updateReception(id,data,userId){const now=sqlNow();this.storage.prepare("UPDATE spravki_requests SET categories_json=?,comment=?,updated_at=?,version=version+1 WHERE id=?").run(JSON.stringify(data.categories),data.comment,now,id);this.addHistory(id,"reception_saved",null,null,"",userId);}
  updateWorkflow(id,from,to,comment,userId){const now=sqlNow();const fields=to==="doctor"?",reception_completed_at=?":to==="ready"?",doctor_completed_at=?":to==="delivered"?",delivered_at=?":"";const params=fields?[to,now,now,id]:[to,now,id];this.storage.prepare(`UPDATE spravki_requests SET workflow_status=?,updated_at=?,version=version+1${fields} WHERE id=?`).run(...params);this.addHistory(id,"status_changed",from,to,comment,userId);}
  addDocument(id,data,userId,storagePath){const now=sqlNow();const result=this.storage.prepare("INSERT INTO spravki_documents(request_id,document_type,original_name,mime_type,size_bytes,storage_path,created_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?)").run(id,data.type,data.originalName,data.mimeType,data.buffer.length,storagePath,userId,now);this.addHistory(id,"document_added",null,null,data.originalName,userId);return Number(result.lastInsertRowid);}
  document(id){return this.storage.prepare("SELECT id,request_id AS requestId,document_type AS documentType,original_name AS originalName,mime_type AS mimeType,size_bytes AS sizeBytes,storage_path AS storagePath FROM spravki_documents WHERE id=?").get(id);}
  documents(id){return this.storage.prepare("SELECT id,document_type AS documentType,original_name AS originalName,mime_type AS mimeType,size_bytes AS sizeBytes,created_at AS createdAt FROM spravki_documents WHERE request_id=? ORDER BY created_at").all(id);}
  history(id){return this.storage.prepare("SELECT action,from_status AS fromStatus,to_status AS toStatus,comment,actor_user_id AS actorUserId,created_at AS createdAt FROM spravki_history WHERE request_id=? ORDER BY created_at DESC").all(id);}
  addHistory(id,action,from,to,comment,userId){this.storage.prepare("INSERT INTO spravki_history(request_id,action,from_status,to_status,comment,actor_user_id,created_at) VALUES(?,?,?,?,?,?,?)").run(id,action,from,to,comment||"",userId,sqlNow());}
}
function mapRequest(row){return {...row,categories:safeJson(row.categoriesJson,[]),categoriesJson:undefined};}
function safeJson(value,fallback){try{return JSON.parse(value||JSON.stringify(fallback));}catch{return fallback;}}
