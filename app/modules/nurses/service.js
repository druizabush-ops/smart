import { conflict, notFound, validationError } from "../../core/http/errors.js";
import * as parse from "./schema.js";

export class NursesService {
  constructor({ storage, repository, audit, events, registry }) { Object.assign(this, { storage, repository, audit, events, registry }); }
  ensureSeedData() { this.repository.seed(); }
  overview(value) {
    this.ensureSeedData();
    const month = parse.month(value || currentMonth());
    const staff = this.repository.listStaff();
    const schedule = this.repository.shifts(month);
    const holidays = this.repository.holidays(month);
    const assignments = this.repository.assignments(month);
    const settings = this.repository.settings();
    const visitFacts = this.registry.call("nurses", "visits", "nursingMonthFacts", { month, dentistNames: settings.dentistNames }, { storage: this.storage });
    const payroll = calculatePayroll({ staff, schedule, assignments, settings, visitFacts });
    const comparison = optimizeNurseSchedule({ staff, schedule, assignments, settings, visitFacts, payroll });
    return { month, staff, schedule, holidays, assignments, settings, visitFacts, payroll, comparison };
  }
  createStaff(input, context) { const value = parse.staff(input); validateRotation(value, this.repository.listStaff()); const id = this.repository.addStaff(value, context.user.id); this.record(context, "staff.created", "staff", id); return { id }; }
  updateStaff(id, input, context) {
    id = Number(id); const current = Number.isInteger(id) ? this.repository.getStaff(id) : null;
    if (!current) throw notFound("Медсестра не найдена.");
    const value = parse.staff(input);
    this.storage.transaction((tx) => {
      if (value.rotationOrder && Number(value.rotationOrder) !== Number(current.rotationOrder)) {
        const occupant = this.repository.staffAtRotation(value.rotationOrder, id, tx);
        if (occupant) this.repository.setRotation(occupant.id, current.rotationOrder || null, context.user.id, tx);
      }
      this.repository.updateStaff(id, value, context.user.id, tx);
    });
    this.record(context, "staff.updated", "staff", id);
  }
  updateAllStaff(input, context) {
    const items = parse.staffBatch(input);
    const known = new Set(this.repository.listStaff().map((v) => Number(v.id)));
    if (items.some((v) => !known.has(v.id))) throw notFound("Одна из медсестёр не найдена.");
    this.storage.transaction((tx) => {
      for (const item of items) this.repository.setRotation(item.id, null, context.user.id, tx);
      for (const item of items) this.repository.updateStaff(item.id, item, context.user.id, tx);
    });
    this.record(context, "staff.batch_updated", "staff_directory", "all");
    return { updated: items.length };
  }
  replaceDay(input, context) {
    const value = parse.daySchedule(input), known = new Set(this.repository.listStaff().map((v) => v.id));
    if (value.shifts.some((shift) => !known.has(shift.staffId))) throw notFound("Медсестра не найдена.");
    this.storage.transaction((tx) => { this.repository.replaceDay(value.date, value.shifts, value.note, context.user.id, tx); this.event(context, tx, "nurses.schedule.updated.v1", value.date); });
    this.record(context, "schedule.updated", "schedule_day", value.date);
  }
  setHoliday(input, context) {
    const value = parse.holiday(input);
    this.repository.setHoliday(value, context.user.id);
    const result = this.autofill({ month: value.date.slice(0, 7) }, context);
    this.record(context, value.isHoliday ? "schedule.holiday_set" : "schedule.holiday_removed", "schedule_day", value.date);
    return { ok: true, ...result };
  }
  autofill(input, context) {
    const month = parse.month(input.month), rotation = this.repository.listStaff().filter((v) => v.isActive && v.employmentType === "staff" && v.rotationOrder).sort((a,b) => a.rotationOrder-b.rotationOrder);
    if (rotation.length !== 2) throw conflict("Для автозаполнения выберите двух активных штатных медсестёр: первую и вторую в цикле 2/2.");
    const previous = this.repository.recentPrimaryShifts(`${month}-01`);
    let staffIndex = 0, runDays = 0;
    if (previous.length) {
      const lastId = Number(previous[0].staffId), found = rotation.findIndex((v) => v.id === lastId);
      if (found >= 0) {
        staffIndex = found;
        runDays = previous.findIndex((v) => Number(v.staffId) !== lastId);
        if (runDays < 0) runDays = previous.length;
        runDays = Math.min(2, runDays);
        if (runDays >= 2) { staffIndex = (staffIndex + 1) % 2; runDays = 0; }
        const consumed = this.repository.consumedHolidaysAfter(previous[0].workDate, `${month}-01`);
        for (let index=0;index<consumed;index+=1) {
          runDays += 1;
          if (runDays === 2) { staffIndex = (staffIndex + 1) % 2; runDays = 0; }
        }
      }
    }
    const holidays = new Map(this.repository.holidays(month).map((v) => [v.workDate, v.behavior]));
    const rows = [];
    for (const date of daysInMonth(month)) {
      const behavior = holidays.get(date);
      if (!behavior) rows.push({ date, staffId: rotation[staffIndex].id });
      if (!behavior || behavior === "consume") {
        runDays += 1;
        if (runDays === 2) { staffIndex = (staffIndex + 1) % 2; runDays = 0; }
      }
    }
    this.storage.transaction((tx) => { this.repository.replaceMonth(month, rows, context.user.id, tx); this.event(context, tx, "nurses.schedule.updated.v1", month); });
    this.record(context, "schedule.autofilled", "schedule_month", month); return { shifts: rows.length };
  }
  saveAssignment(input, context) {
    const value = parse.assignment(input);
    if (!this.repository.getStaff(value.staffId)) throw notFound("Медсестра не найдена.");
    this.repository.upsertAssignment(value, context.user.id); this.record(context, "assistant.updated", "assistant_assignment", `${value.date}:${value.doctorId}`);
  }
  removeAssignment(input, context) { const date = parse.date(input.date), doctorId = String(input.doctorId || "").trim(); if (!doctorId) throw validationError("Выберите стоматолога."); this.repository.deleteAssignment(date, doctorId); this.record(context, "assistant.removed", "assistant_assignment", `${date}:${doctorId}`); }
  saveSettings(input, context) { const value = parse.settings(input); this.repository.saveSettings(value, context.user.id); this.record(context, "settings.updated", "settings", 1); }
  async sync(input, context) { const month = parse.month(input.month || currentMonth()); return this.registry.call("nurses", "visits", "syncForPeriod", { month },
    { storage: this.storage, audit: this.audit, events: this.events, registry: this.registry, user: context.user, requestId: context.requestId }); }
  record(context, action, entityType, entityId) { this.audit.record({ actorUserId: context.user.id, action, moduleId: "nurses", entityType, entityId, requestId: context.requestId }); }
  event(context, tx, eventType, entityId) { this.events.enqueue({ eventType, producer: "nurses", actorUserId: context.user.id, organizationId: context.user.organization_id, entityId, payload: {} }, tx); }
}

export function calculatePayroll({ staff, schedule, assignments, settings, visitFacts }) {
  const people = new Map(staff.map((v) => [Number(v.id), v]));
  const procedureByDate = new Map();
  const totals = new Map(staff.map((v) => [Number(v.id), { staffId:v.id,displayName:v.displayName,procedureShifts:0,procedureHours:0,procedurePay:0,manipulations:{im:0,iv:0,drip:0,sc:0},manipulationPay:0,assistantHours:0,assistantPay:0,total:0 }]));
  schedule.forEach((shift) => { const id=Number(shift.staffId),hours=shiftHours(shift); if (!procedureByDate.has(shift.workDate)) procedureByDate.set(shift.workDate,[]); procedureByDate.get(shift.workDate).push(id); const row=totals.get(id); if(row){row.procedureShifts+=hours/12;row.procedureHours+=hours;row.procedurePay+=Number(settings.procedureShiftRate||0)*(hours/12);} });
  const manipulationDays = [];
  for (const day of visitFacts.manipulations || []) {
    const nurses = procedureByDate.get(day.date) || []; manipulationDays.push({ ...day, staffIds:nurses });
    if (nurses.length !== 1) continue;
    const row=totals.get(nurses[0]); for(const key of ["im","iv","drip","sc"]){row.manipulations[key]+=Number(day[key]||0);row.manipulationPay+=Number(day[key]||0)*Number(settings.manipulationRates[key]||0);}
  }
  const doctorDay = new Map((visitFacts.doctorDays || []).map((v) => [`${v.date}:${v.doctorId}`,v]));
  const assistantOrders = automaticAssistantOrders(assignments, doctorDay);
  const assistantDetails = [];
  for(const item of assignments){ const person=people.get(Number(item.staffId)); const row=totals.get(Number(item.staffId)); if(!person||!row)continue;
    const fact=doctorDay.get(`${item.workDate}:${item.doctorId}`); const hours=item.manualHours==null ? Number(fact?.hours||0)+Number(settings.instrumentHours||0) : Number(item.manualHours);
    let rate=person.employmentType==="visiting"?settings.assistantVisitingRate:settings.assistantStaffRate;
    if((procedureByDate.get(item.workDate)||[]).includes(Number(item.staffId))) rate=settings.assistantProcedureRate;
    const cabinetOrder=assistantOrders.get(`${item.workDate}:${item.doctorId}`)||1;
    if(cabinetOrder===2) rate/=2;
    const pay=round(hours*rate); row.assistantHours+=hours;row.assistantPay+=pay; assistantDetails.push({...item,cabinetOrder,hours,rate,pay,source:item.manualHours==null?"mis":"manual",fact});
  }
  const rows=[...totals.values()].map((row)=>({...row,procedureShifts:round(row.procedureShifts),procedureHours:round(row.procedureHours),procedurePay:round(row.procedurePay),assistantHours:round(row.assistantHours),total:round(row.procedurePay+row.manipulationPay+row.assistantPay)}));
  return { rows, manipulationDays, assistantDetails, total:rows.reduce((sum,v)=>sum+v.total,0) };
}

export function optimizeNurseSchedule({ staff, schedule, assignments, settings, visitFacts, payroll = null }) {
  payroll ||= calculatePayroll({ staff, schedule, assignments, settings, visitFacts });
  const active = staff.filter((v) => v.isActive);
  const people = new Map(staff.map((v) => [Number(v.id), v]));
  const procedureByDate = new Map();
  for (const shift of schedule) procedureByDate.set(shift.workDate, [...(procedureByDate.get(shift.workDate)||[]), Number(shift.staffId)]);
  const currentByDay = new Map();
  for (const item of payroll.assistantDetails) currentByDay.set(item.workDate, [...(currentByDay.get(item.workDate)||[]), item]);
  const doctorByDay = new Map();
  for (const fact of visitFacts.doctorDays||[]) doctorByDay.set(fact.date, [...(doctorByDay.get(fact.date)||[]), fact]);
  const dates = [...new Set([...procedureByDate.keys(), ...doctorByDay.keys()])].sort();
  const days = [];
  let currentAssistantPay=0, idealAssistantPay=0;
  for (const date of dates) {
    const doctors = [...(doctorByDay.get(date)||[])].sort((a,b)=>String(a.start||"99:99").localeCompare(String(b.start||"99:99"))||String(a.doctorName).localeCompare(String(b.doctorName),"ru"));
    const procedureIds = new Set(procedureByDate.get(date)||[]);
    const current = currentByDay.get(date)||[];
    currentAssistantPay += current.reduce((sum,v)=>sum+Number(v.pay||0),0);
    const ideal = bestDayAssignments({ doctors, candidates:active, procedureIds, settings });
    idealAssistantPay += ideal.total;
    days.push({
      date,
      procedure: (procedureByDate.get(date)||[]).map((id)=>({ staffId:id, displayName:people.get(id)?.displayName||"—" })),
      current: doctors.map((doctor)=>{
        const item=current.find((v)=>String(v.doctorId)===String(doctor.doctorId));
        return { doctorId:doctor.doctorId,doctorName:doctor.doctorName,start:doctor.start,end:doctor.end,hours:round(Number(doctor.hours||0)+Number(settings.instrumentHours||0)),
          staffId:item?.staffId||null,staffName:item?people.get(Number(item.staffId))?.displayName||"—":"Не назначена",rate:item?.rate||0,pay:item?.pay||0 };
      }),
      ideal: ideal.rows
    });
  }
  const currentTotal=Number(payroll.total||0);
  const idealTotal=round(currentTotal-currentAssistantPay+idealAssistantPay);
  return { days,currentTotal,idealTotal,currentAssistantPay:round(currentAssistantPay),idealAssistantPay:round(idealAssistantPay),gain:round(idealTotal-currentTotal) };
}

function bestDayAssignments({ doctors, candidates, procedureIds, settings }) {
  if (!doctors.length || !candidates.length) return { total:0, rows:[] };
  let best={total:-1,rows:[]};
  const search=(index,used,total,rows)=>{
    if(index===doctors.length){if(total>best.total)best={total:round(total),rows:[...rows]};return;}
    const doctor=doctors[index],hours=round(Number(doctor.hours||0)+Number(settings.instrumentHours||0));
    for(const person of candidates){
      let rate=procedureIds.has(Number(person.id))?Number(settings.assistantProcedureRate):person.employmentType==="visiting"?Number(settings.assistantVisitingRate):Number(settings.assistantStaffRate);
      const useCount=used.get(Number(person.id))||0;
      if(useCount>0)rate/=2;
      const pay=round(hours*rate);
      used.set(Number(person.id),useCount+1);
      rows.push({doctorId:doctor.doctorId,doctorName:doctor.doctorName,start:doctor.start,end:doctor.end,hours,staffId:person.id,staffName:person.displayName,rate,pay,cabinetOrder:useCount>0?2:1});
      search(index+1,used,total+pay,rows);
      rows.pop();
      if(useCount)used.set(Number(person.id),useCount);else used.delete(Number(person.id));
    }
  };
  search(0,new Map(),0,[]);
  return best;
}
function validateRotation(value, others){ if(value.rotationOrder && others.some((v)=>Number(v.rotationOrder)===value.rotationOrder)) throw conflict(`Номер ротации ${value.rotationOrder} уже занят.`); }
function daysInMonth(month){const [y,m]=month.split("-").map(Number),count=new Date(Date.UTC(y,m,0)).getUTCDate();return Array.from({length:count},(_,i)=>`${month}-${String(i+1).padStart(2,"0")}`);}
const round=(v)=>Math.round((v+Number.EPSILON)*100)/100;
function shiftHours(shift){const start=clockMinutes(shift.startTime||"07:00"),end=clockMinutes(shift.endTime||"19:00");return start===null||end===null||end<=start?12:(end-start)/60;}
function clockMinutes(value){const match=String(value||"").match(/^(\d{2}):(\d{2})$/);if(!match)return null;return Number(match[1])*60+Number(match[2]);}
function automaticAssistantOrders(assignments, doctorDay) {
  const groups=new Map(),result=new Map();
  for(const item of assignments){const key=`${item.workDate}:${item.staffId}`;groups.set(key,[...(groups.get(key)||[]),item]);}
  for(const items of groups.values()){
    items.sort((a,b)=>{
      const factA=doctorDay.get(`${a.workDate}:${a.doctorId}`),factB=doctorDay.get(`${b.workDate}:${b.doctorId}`);
      return String(factA?.start||"99:99").localeCompare(String(factB?.start||"99:99"))||String(a.doctorName).localeCompare(String(b.doctorName),"ru");
    });
    items.forEach((item,index)=>result.set(`${item.workDate}:${item.doctorId}`,index===0?1:2));
  }
  return result;
}
function currentMonth(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;}
