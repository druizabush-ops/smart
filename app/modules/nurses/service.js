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
    const comparison = optimizeNurseSchedule({ month, staff, schedule, holidays, assignments, settings, visitFacts, payroll });
    return { month, staff, schedule, holidays, assignments, settings, visitFacts, payroll, comparison };
  }
  profitabilityCosts(input) {
    const dateFrom=parse.date(input.dateFrom),dateTo=parse.date(input.dateTo);
    if(dateFrom>dateTo)throw validationError("Дата начала не может быть позже даты окончания.");
    const months=[];let cursor=dateFrom.slice(0,7);while(cursor<=dateTo.slice(0,7)){months.push(cursor);cursor=nextMonthValue(cursor);}
    const days=new Map();
    for(const month of months){const data=this.overview(month),procedure=new Map();
      for(const shift of data.schedule){if(shift.workDate<dateFrom||shift.workDate>dateTo)continue;const pay=round(Number(data.settings.procedureShiftRate||0)*shiftHours(shift)/12);addDay(days,shift.workDate,"procedurePay",pay);procedure.set(shift.workDate,(procedure.get(shift.workDate)||0)+1);}
      for(const item of data.payroll.manipulationDays){if(item.date<dateFrom||item.date>dateTo||item.staffIds.length!==1)continue;let pay=0;for(const key of ["im","iv","drip","sc"])pay+=Number(item[key]||0)*Number(data.settings.manipulationRates[key]||0);addDay(days,item.date,"manipulationPay",pay);}
      for(const item of data.payroll.assistantDetails){if(item.workDate>=dateFrom&&item.workDate<=dateTo)addDay(days,item.workDate,"assistantPay",Number(item.pay||0));}
    }
    return [...days.entries()].map(([date,value])=>({date,...value,total:round(value.procedurePay+value.manipulationPay+value.assistantPay)})).sort((a,b)=>a.date.localeCompare(b.date));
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
    const month = parse.month(input.month), rotation = this.repository.listStaff().filter((v) => v.isActive && v.rotationOrder).sort((a,b) => a.rotationOrder-b.rotationOrder);
    if (rotation.length !== 2) throw conflict("Для автозаполнения выберите двух активных медсестёр: первую и вторую в цикле 2/2. Тип занятости не ограничивает участие.");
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
    const existingFixedPay = this.repository.fixedPayForDate(value.date);
    if (value.payMode === "fixed") {
      const settings = this.repository.settings();
      if (!settings.assistantFixedDayEnabled && existingFixedPay === null) throw conflict("Фиксированная оплата стоматологического дня выключена в настройках.");
      value.fixedPayAmount = existingFixedPay ?? Number(settings.assistantFixedDayRate || 0);
    } else {
      value.fixedPayAmount = null;
    }
    this.repository.upsertAssignment(value, context.user.id); this.record(context, "assistant.updated", "assistant_assignment", `${value.date}:${value.doctorId}`);
  }
  removeAssignment(input, context) { const date = parse.date(input.date), doctorId = String(input.doctorId || "").trim(); if (!doctorId) throw validationError("Выберите стоматолога."); this.repository.deleteAssignment(date, doctorId); this.record(context, "assistant.removed", "assistant_assignment", `${date}:${doctorId}`); }
  saveSettings(input, context) { const value = parse.settings(input); this.repository.saveSettings(value, context.user.id); this.record(context, "settings.updated", "settings", 1); }
  async sync(input, context) { const month = parse.month(input.month || currentMonth()); return this.registry.call("nurses", "visits", "syncForPeriod", { month },
    { storage: this.storage, audit: this.audit, events: this.events, registry: this.registry, user: context.user, requestId: context.requestId }); }
  record(context, action, entityType, entityId) { this.audit.record({ actorUserId: context.user.id, action, moduleId: "nurses", entityType, entityId, requestId: context.requestId }); }
  event(context, tx, eventType, entityId) { this.events.enqueue({ eventType, producer: "nurses", actorUserId: context.user.id, organizationId: context.user.organization_id, entityId, payload: {} }, tx); }
}

function addDay(map,date,key,value){const row=map.get(date)||{procedurePay:0,manipulationPay:0,assistantPay:0};row[key]=round(row[key]+value);map.set(date,row);}
function nextMonthValue(month){const [y,m]=month.split("-").map(Number),d=new Date(Date.UTC(y,m,1));return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,"0")}`;}

export function calculatePayroll({ staff, schedule, assignments, settings, visitFacts }) {
  const people = new Map(staff.map((v) => [Number(v.id), v]));
  const procedureByDate = new Map();
  const totals = new Map(staff.map((v) => [Number(v.id), { staffId:v.id,displayName:v.displayName,procedureShifts:0,procedureHours:0,procedurePay:0,manipulations:{im:0,iv:0,drip:0,sc:0},manipulationPay:0,assistantHours:0,assistantFixedDays:0,assistantPay:0,total:0 }]));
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
  const creditedFixedDays = new Set();
  for(const item of assignments){ const person=people.get(Number(item.staffId)); const row=totals.get(Number(item.staffId)); if(!person||!row)continue;
    const fact=doctorDay.get(`${item.workDate}:${item.doctorId}`); const hours=item.manualHours==null ? Number(fact?.hours||0)+Number(settings.instrumentHours||0) : Number(item.manualHours);
    if(item.payMode==="fixed"){
      const fixedKey=`${item.workDate}:${item.staffId}`,fixedDuplicate=creditedFixedDays.has(fixedKey),fixedPay=Number(item.fixedPayAmount??settings.assistantFixedDayRate??0),pay=fixedDuplicate?0:round(fixedPay);
      if(!fixedDuplicate){creditedFixedDays.add(fixedKey);row.assistantFixedDays+=1;row.assistantPay+=pay;}
      assistantDetails.push({...item,cabinetOrder:assistantOrders.get(`${item.workDate}:${item.doctorId}`)||1,hours:round(hours),rate:0,pay,dayPay:round(fixedPay),fixedDuplicate,source:"fixed",fact});
      continue;
    }
    let rate=person.employmentType==="visiting"?settings.assistantVisitingRate:settings.assistantStaffRate;
    if(procedureOverlapEnabled(settings)&&(procedureByDate.get(item.workDate)||[]).includes(Number(item.staffId))) rate=settings.assistantProcedureRate;
    const cabinetOrder=assistantOrders.get(`${item.workDate}:${item.doctorId}`)||1;
    if(cabinetOrder===2) rate/=2;
    const pay=round(hours*rate); row.assistantHours+=hours;row.assistantPay+=pay; assistantDetails.push({...item,cabinetOrder,hours,rate,pay,source:item.manualHours==null?"mis":"manual",fact});
  }
  const rows=[...totals.values()].map((row)=>({...row,procedureShifts:round(row.procedureShifts),procedureHours:round(row.procedureHours),procedurePay:round(row.procedurePay),assistantHours:round(row.assistantHours),total:round(row.procedurePay+row.manipulationPay+row.assistantPay)}));
  return { rows, manipulationDays, assistantDetails, total:rows.reduce((sum,v)=>sum+v.total,0) };
}

export function optimizeNurseSchedule({ month, staff, schedule, holidays = [], assignments, settings, visitFacts, payroll = null }) {
  payroll ||= calculatePayroll({ staff, schedule, assignments, settings, visitFacts });
  month ||= schedule[0]?.workDate?.slice(0,7) || visitFacts.doctorDays?.[0]?.date?.slice(0,7) || currentMonth();
  const people = new Map(staff.map((v) => [Number(v.id), v]));
  const permanentStaff = staff.map((person) => ({ ...person, employmentType:"staff" }));
  const procedureEligible = staff.filter((person) => person.isActive && person.rotationOrder);
  const permanentProcedure = rotatingProcedureSchedule(month, procedureEligible, holidays);
  const superProcedure = rotatingProcedureSchedule(month, staff.filter((person) => person.isActive), holidays);
  const currentStatus = buildIdealScenario({ staff, schedule, assignments, settings, visitFacts });
  const allPermanent = buildIdealScenario({ staff:permanentStaff, schedule:permanentProcedure, assignments, settings, visitFacts });
  const allProcedure = buildIdealScenario({ staff, schedule:superProcedure, assignments, settings, visitFacts });
  const superIdeal = buildIdealScenario({ staff:permanentStaff, schedule:superProcedure, assignments, settings, visitFacts });
  const balancedIdeal = buildIdealScenario({ staff:permanentStaff, schedule:superProcedure, assignments, settings, visitFacts, balancePay:true });
  const currentStatusNoFixed = buildIdealScenario({ staff, schedule, assignments, settings, visitFacts, preserveFixed:false });
  const allPermanentNoFixed = buildIdealScenario({ staff:permanentStaff, schedule:permanentProcedure, assignments, settings, visitFacts, preserveFixed:false });
  const allProcedureNoFixed = buildIdealScenario({ staff, schedule:superProcedure, assignments, settings, visitFacts, preserveFixed:false });
  const superIdealNoFixed = buildIdealScenario({ staff:permanentStaff, schedule:superProcedure, assignments, settings, visitFacts, preserveFixed:false });
  const balancedIdealNoFixed = buildIdealScenario({ staff:permanentStaff, schedule:superProcedure, assignments, settings, visitFacts, preserveFixed:false, balancePay:true });
  const currentByDay = groupBy(payroll.assistantDetails, "workDate"), doctorByDay = groupBy(visitFacts.doctorDays||[], "date");
  const currentProcedureByDay = groupBy(schedule, "workDate"), permanentProcedureByDay = groupBy(permanentProcedure, "workDate"), superProcedureByDay = groupBy(superProcedure, "workDate");
  const dates = [...new Set([...currentProcedureByDay.keys(), ...permanentProcedureByDay.keys(), ...superProcedureByDay.keys(), ...doctorByDay.keys()])].sort();
  const days = dates.map((date) => {
    const doctors = [...(doctorByDay.get(date)||[])].sort((a,b)=>String(a.start||"99:99").localeCompare(String(b.start||"99:99"))||String(a.doctorName).localeCompare(String(b.doctorName),"ru"));
    return {
      date,
      procedure: procedurePeople(currentProcedureByDay.get(date), people),
      permanentProcedure: procedurePeople(permanentProcedureByDay.get(date), people),
      superProcedure: procedurePeople(superProcedureByDay.get(date), people),
      current: comparisonAssignments(doctors, currentByDay.get(date), people, settings),
      ideal: comparisonAssignments(doctors, currentStatus.detailsByDay.get(date), people, settings),
      permanent: comparisonAssignments(doctors, allPermanent.detailsByDay.get(date), people, settings),
      allProcedure: comparisonAssignments(doctors, allProcedure.detailsByDay.get(date), people, settings),
      superIdeal: comparisonAssignments(doctors, superIdeal.detailsByDay.get(date), people, settings),
      balancedIdeal: comparisonAssignments(doctors, balancedIdeal.detailsByDay.get(date), people, settings),
      idealNoFixed: comparisonAssignments(doctors, currentStatusNoFixed.detailsByDay.get(date), people, settings),
      permanentNoFixed: comparisonAssignments(doctors, allPermanentNoFixed.detailsByDay.get(date), people, settings),
      allProcedureNoFixed: comparisonAssignments(doctors, allProcedureNoFixed.detailsByDay.get(date), people, settings),
      superIdealNoFixed: comparisonAssignments(doctors, superIdealNoFixed.detailsByDay.get(date), people, settings),
      balancedIdealNoFixed: comparisonAssignments(doctors, balancedIdealNoFixed.detailsByDay.get(date), people, settings)
    };
  });
  const currentTotal=round(payroll.total||0),idealTotal=round(currentStatus.payroll.total||0),permanentTotal=round(allPermanent.payroll.total||0),allProcedureTotal=round(allProcedure.payroll.total||0),superIdealTotal=round(superIdeal.payroll.total||0),balancedIdealTotal=round(balancedIdeal.payroll.total||0);
  const currentAssistantPay=sumPayrollField(payroll.rows,"assistantPay"),idealAssistantPay=sumPayrollField(currentStatus.payroll.rows,"assistantPay");
  return {
    days,currentTotal,idealTotal,permanentTotal,allProcedureTotal,superIdealTotal,balancedIdealTotal,
    currentRows:payroll.rows,idealRows:currentStatus.payroll.rows,permanentRows:allPermanent.payroll.rows,allProcedureRows:allProcedure.payroll.rows,superIdealRows:superIdeal.payroll.rows,balancedIdealRows:balancedIdeal.payroll.rows,
    idealNoFixedTotal:round(currentStatusNoFixed.payroll.total||0),permanentNoFixedTotal:round(allPermanentNoFixed.payroll.total||0),allProcedureNoFixedTotal:round(allProcedureNoFixed.payroll.total||0),superIdealNoFixedTotal:round(superIdealNoFixed.payroll.total||0),balancedIdealNoFixedTotal:round(balancedIdealNoFixed.payroll.total||0),
    idealNoFixedRows:currentStatusNoFixed.payroll.rows,permanentNoFixedRows:allPermanentNoFixed.payroll.rows,allProcedureNoFixedRows:allProcedureNoFixed.payroll.rows,superIdealNoFixedRows:superIdealNoFixed.payroll.rows,balancedIdealNoFixedRows:balancedIdealNoFixed.payroll.rows,
    currentAssistantPay,idealAssistantPay,
    gain:round(idealTotal-currentTotal),permanentGain:round(permanentTotal-currentTotal),superIdealGain:round(superIdealTotal-currentTotal)
  };
}

function buildIdealScenario({ staff, schedule, assignments, settings, visitFacts, preserveFixed = true, balancePay = false }) {
  const candidates=staff.filter((person)=>person.isActive),doctorByDay=groupBy(visitFacts.doctorDays||[],"date"),procedureByDay=groupBy(schedule,"workDate");
  const fixedDates=new Set(preserveFixed?assignments.filter((item)=>item.payMode==="fixed").map((item)=>item.workDate):[]),scenarioAssignments=[];
  let runningTotals=new Map(calculatePayroll({staff,schedule,assignments:[],settings,visitFacts}).rows.map((row)=>[Number(row.staffId),Number(row.total||0)]));
  const assistantCounts=new Map(candidates.map((person)=>[Number(person.id),0]));
  for(const [date,doctors] of [...doctorByDay].sort(([left],[right])=>String(left).localeCompare(String(right)))){
    if(fixedDates.has(date)){
      const fixedAssignments=assignments.filter((item)=>item.workDate===date);
      scenarioAssignments.push(...fixedAssignments);
      if(balancePay){
        runningTotals=new Map(calculatePayroll({staff,schedule,assignments:scenarioAssignments,settings,visitFacts}).rows.map((row)=>[Number(row.staffId),Number(row.total||0)]));
        for(const item of fixedAssignments)assistantCounts.set(Number(item.staffId),(assistantCounts.get(Number(item.staffId))||0)+1);
      }
      continue;
    }
    const procedureIds=new Set((procedureByDay.get(date)||[]).map((item)=>Number(item.staffId)));
    const orderedDoctors=[...doctors].sort((a,b)=>String(a.start||"99:99").localeCompare(String(b.start||"99:99"))||String(a.doctorName).localeCompare(String(b.doctorName),"ru"));
    const ideal=balancePay?balancedDayAssignments({doctors:orderedDoctors,candidates,procedureIds,settings,runningTotals,assistantCounts}):bestDayAssignments({doctors:orderedDoctors,candidates,procedureIds,settings});
    scenarioAssignments.push(...ideal.rows.map((item)=>({workDate:date,doctorId:item.doctorId,doctorName:item.doctorName,staffId:item.staffId,cabinetOrder:item.cabinetOrder,manualHours:null,payMode:"hourly",fixedPayAmount:null,note:""})));
    if(balancePay)for(const item of ideal.rows){const staffId=Number(item.staffId);runningTotals.set(staffId,(runningTotals.get(staffId)||0)+Number(item.pay||0));assistantCounts.set(staffId,(assistantCounts.get(staffId)||0)+1);}
  }
  const payroll=calculatePayroll({staff,schedule,assignments:scenarioAssignments,settings,visitFacts});
  return {payroll,detailsByDay:groupBy(payroll.assistantDetails,"workDate")};
}

function rotatingProcedureSchedule(month, staff, holidays) {
  const ordered=[...staff].sort((a,b)=>(Number(a.rotationOrder)||99)-(Number(b.rotationOrder)||99)||Number(a.id)-Number(b.id));
  if(!ordered.length)return [];
  const holidayByDate=new Map((holidays||[]).map((item)=>[item.workDate,item.behavior])),rows=[];
  let cycleDay=0;
  for(const date of daysInMonth(month)){
    const holidayBehavior=holidayByDate.get(date);
    if(!holidayBehavior)rows.push({workDate:date,staffId:ordered[Math.floor(cycleDay/2)%ordered.length].id,startTime:"07:00",endTime:"19:00",note:""});
    if(!holidayBehavior||holidayBehavior==="consume")cycleDay+=1;
  }
  return rows;
}

function comparisonAssignments(doctors, details = [], people, settings) {
  return doctors.map((doctor)=>{const item=details.find((detail)=>String(detail.doctorId)===String(doctor.doctorId));return {doctorId:doctor.doctorId,doctorName:doctor.doctorName,start:doctor.start,end:doctor.end,hours:round(Number(doctor.hours||0)+Number(settings.instrumentHours||0)),staffId:item?.staffId||null,staffName:item?people.get(Number(item.staffId))?.displayName||"—":"Не назначена",rate:item?.rate||0,pay:item?.pay||0,source:item?.source||"hourly"};});
}

function procedurePeople(shifts = [], people) { return shifts.map((shift)=>({staffId:Number(shift.staffId),displayName:people.get(Number(shift.staffId))?.displayName||"—"})); }
function groupBy(rows, key) { return (rows||[]).reduce((map,item)=>(map.set(item[key],[...(map.get(item[key])||[]),item]),map),new Map()); }
function sumPayrollField(rows, field) { return round((rows||[]).reduce((sum,row)=>sum+Number(row[field]||0),0)); }

function bestDayAssignments({ doctors, candidates, procedureIds, settings }) {
  if (!doctors.length || !candidates.length) return { total:0, rows:[] };
  let best={overlaps:Number.POSITIVE_INFINITY,total:-1,rows:[]};
  const search=(index,used,total,rows)=>{
    if(index===doctors.length){const overlaps=new Set(rows.filter((row)=>procedureIds.has(Number(row.staffId))).map((row)=>Number(row.staffId))).size;if(overlaps<best.overlaps||(overlaps===best.overlaps&&total>best.total))best={overlaps,total:round(total),rows:[...rows]};return;}
    const doctor=doctors[index],hours=round(Number(doctor.hours||0)+Number(settings.instrumentHours||0));
    for(const person of candidates){
      let rate=procedureOverlapEnabled(settings)&&procedureIds.has(Number(person.id))?Number(settings.assistantProcedureRate):person.employmentType==="visiting"?Number(settings.assistantVisitingRate):Number(settings.assistantStaffRate);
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
function balancedDayAssignments({ doctors, candidates, procedureIds, settings, runningTotals, assistantCounts }) {
  if (!doctors.length || !candidates.length) return { total:0, rows:[] };
  let best={score:null,total:0,rows:[]};
  const search=(index,used,total,dayPay,rows)=>{
    if(index===doctors.length){
      const projected=candidates.map((person)=>Number(runningTotals.get(Number(person.id))||0)+Number(dayPay.get(Number(person.id))||0));
      const average=projected.reduce((sum,value)=>sum+value,0)/projected.length;
      const range=Math.max(...projected)-Math.min(...projected),deviation=projected.reduce((sum,value)=>sum+(value-average)**2,0);
      const projectedCounts=candidates.map((person)=>Number(assistantCounts.get(Number(person.id))||0)+Number(used.get(Number(person.id))||0));
      const countSpread=Math.max(...projectedCounts)-Math.min(...projectedCounts);
      const overlaps=new Set(rows.filter((row)=>procedureIds.has(Number(row.staffId))).map((row)=>Number(row.staffId))).size;
      const repeated=[...used.values()].reduce((sum,count)=>sum+Math.max(0,count-1),0);
      const score=[round(range),round(deviation),countSpread,overlaps,repeated,-round(total)];
      if(!best.score||scoreBefore(score,best.score))best={score,total:round(total),rows:[...rows]};
      return;
    }
    const doctor=doctors[index],hours=round(Number(doctor.hours||0)+Number(settings.instrumentHours||0));
    for(const person of candidates){
      let rate=procedureOverlapEnabled(settings)&&procedureIds.has(Number(person.id))?Number(settings.assistantProcedureRate):Number(settings.assistantStaffRate);
      const useCount=used.get(Number(person.id))||0;
      if(useCount>0)rate/=2;
      const pay=round(hours*rate),staffId=Number(person.id);
      used.set(staffId,useCount+1);dayPay.set(staffId,(dayPay.get(staffId)||0)+pay);
      rows.push({doctorId:doctor.doctorId,doctorName:doctor.doctorName,start:doctor.start,end:doctor.end,hours,staffId:person.id,staffName:person.displayName,rate,pay,cabinetOrder:useCount>0?2:1});
      search(index+1,used,total+pay,dayPay,rows);
      rows.pop();dayPay.set(staffId,dayPay.get(staffId)-pay);
      if(!dayPay.get(staffId))dayPay.delete(staffId);
      if(useCount)used.set(staffId,useCount);else used.delete(staffId);
    }
  };
  search(0,new Map(),0,new Map(),[]);
  return best;
}
function scoreBefore(left,right){for(let index=0;index<left.length;index+=1){if(left[index]!==right[index])return left[index]<right[index];}return false;}
function validateRotation(value, others){ if(value.rotationOrder && others.some((v)=>Number(v.rotationOrder)===value.rotationOrder)) throw conflict(`Номер ротации ${value.rotationOrder} уже занят.`); }
function procedureOverlapEnabled(settings){return ![0,false,"0"].includes(settings.assistantProcedureOverlapEnabled);}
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
