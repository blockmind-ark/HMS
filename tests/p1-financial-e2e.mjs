import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import {randomBytes,randomUUID} from 'node:crypto';
const dburl=process.env.DATABASE_URL||'';
if(!dburl.includes(':55440/')||!dburl.includes('hms_p1_test'))throw new Error('Only disposable P1 DB permitted');
const db=new PrismaClient();
const base='http://127.0.0.1:3104';
const run=randomUUID().slice(0,9);
const results=[];
const check=(title,ok,info='')=>{console.log((ok?'PASS ':'FAIL ')+title+' '+info);results.push({title,ok})};
function client(){
 const jar=new Map();
 return async (path,{method='GET',form,body}={})=>{
 const headers={};if(jar.size)headers.cookie=[...jar].map(([k,v])=>k+'='+v).join('; ');
 if(form)headers['content-type']='application/x-www-form-urlencoded';
 if(body)headers['content-type']='application/json';
 const r=await fetch(base+path,{method,headers,body:form?new URLSearchParams(form):body?JSON.stringify(body):undefined,redirect:'manual'});
 for (const raw of r.headers.getSetCookie()) { const m=/^([^=]+)=([^;]*)/.exec(raw); if(m)jar.set(m[1],m[2]); }
 const json=await r.json().catch(()=>({}));
 return {status:r.status,json,headers:r.headers,setCookies:r.headers.getSetCookie(),jar};
 };
}
async function login(email,password){
 const h=client();const csrf=await h('/api/auth/csrf');
 const callback=await h('/api/auth/callback/credentials',{method:'POST',form:{email,password,csrfToken:csrf.json.csrfToken,json:'true'}});
 const session=await h('/api/auth/session');
 check('Authenticated '+email.split('@')[0],!!session.json.user?.id,'sessionStatus='+session.status+' hasUser='+!!session.json.user);
 return h;
}
try{
 const seed=async role=>{
 const password=randomBytes(25).toString('base64url');
 const user=await db.user.create({data:{name:role+' P1',email:'p1-'+role.toLowerCase()+'-'+run+'@example.invalid',password:await bcrypt.hash(password,12),role}});
 return {user,password,http:await login(user.email,password)};
 };
 const admin=await seed('ADMIN');
 const receptionist=await seed('RECEPTIONIST');
 const pharmacist=await seed('PHARMACIST');
 const doctorUser=await seed('DOCTOR');
 for(const [role,actor,page] of [['ADMIN',admin,'/admin'],['RECEPTIONIST',receptionist,'/receptionist'],['PHARMACIST',pharmacist,'/pharmacist'],['DOCTOR',doctorUser,'/doctor']]) {
   const pageResponse=await actor.http(page);
   check(role+' portal renders',pageResponse.status===200,pageResponse.status);
 }
 const durations=[];
 for(let n=0;n<25;n++){
  const started=performance.now();
  const response=await receptionist.http('/api/receptionist/patients?query=P1');
  if(response.status!==200)throw new Error('Performance benchmark patient lookup failed');
  durations.push(performance.now()-started);
 }
 durations.sort((a,b)=>a-b);
 const p50=Math.round(durations[Math.floor(durations.length*0.5)]);
 const p95=Math.round(durations[Math.floor(durations.length*0.95)]);
 console.log('P1_PERFORMANCE_SAMPLE','requests=25','endpoint=patient-search','p50_ms='+p50,'p95_ms='+p95);
 check('P1 patient search local p95 within 2000ms',p95<2000,'p95='+p95+'ms');
 const beforeRollback=await db.patient.count();
 try {
   await db.$transaction(async tx => { await tx.patient.create({data:{patientUid:'P1-ROLLBACK-'+run,name:'Rollback Patient',phone:'03001234567',age:30,gender:'MALE'}}); throw new Error('deliberate-rollback'); });
 } catch(e) { if(e.message!=='deliberate-rollback')throw e; }
 check('Failed transaction completely rolls back',await db.patient.count()===beforeRollback);
 const patient=await db.patient.create({data:{patientUid:'P1-'+run,name:'Test Patient '+run,phone:'03001234567',age:30,gender:'MALE'}});
 const med=await db.medicine.create({data:{name:'P1 Test Medicine '+run,genericName:'P1 Test',category:'Test',itemType:'MEDICINE'}});
 const stock=await db.stockBatch.create({data:{medicineId:med.id,batchNumber:'P1-'+run,quantity:5,purchasePrice:60,sellingPrice:100,mfgDate:new Date('2026-01-01'),expiryDate:new Date('2028-12-31'),approvalStatus:'APPROVED'}});
 const invpayload={patientId:patient.id,serviceType:'OPD',fee:300,discount:20};
 const visits=await Promise.all(Array.from({length:5},()=>receptionist.http('/api/receptionist/visits',{method:'POST',body:invpayload})));
 check('Five concurrent receptionist invoices succeed',visits.every(r=>r.status===200),visits.map(r=>r.status).join(','));
 const nums=visits.filter(x=>x.status===200).map(x=>x.json.invoice?.invoiceNumber);
 check('Concurrent invoice numbers unique',new Set(nums).size===nums.length,nums.length);
 const invalid=await receptionist.http('/api/receptionist/visits',{method:'POST',body:{...invpayload,discount:500}});
 check('Discount larger than fee rejected',invalid.status===400,invalid.status);
 const row={medicineId:med.id,batchId:stock.id,medicineName:med.name,quantity:4,unitPrice:100,itemType:'MEDICINE'};
 const checkouts=await Promise.all([pharmacist.http('/api/pharmacist/pos/checkout',{method:'POST',body:{items:[row],discount:0}}),pharmacist.http('/api/pharmacist/pos/checkout',{method:'POST',body:{items:[row],discount:0}})]);
 check('Concurrent oversell allows exactly one sale',checkouts.filter(r=>r.status===200).length===1 && checkouts.filter(r=>r.status===409).length===1,checkouts.map(r=>r.status).join(','));
 const validSale=checkouts.find(r=>r.status===200)?.json?.sale;
 if(validSale?.id){
   const invalidRefund=await pharmacist.http('/api/pharmacy/returns',{method:'POST',body:{saleId:validSale.id,reason:'Incorrect item',items:[{medicineId:med.id,batchId:stock.id,quantityReturned:1,unitPrice:999}]}});
   check('Inflated refund price rejected',invalidRefund.status===400,invalidRefund.status);
   const validRefund=await pharmacist.http('/api/pharmacy/returns',{method:'POST',body:{saleId:validSale.id,reason:'Customer return',items:[{medicineId:med.id,batchId:stock.id,quantityReturned:1,unitPrice:100}]}});
   check('Valid sale-linked return accepted pending approval',validRefund.status===200,validRefund.status);
   const excessiveRefund=await pharmacist.http('/api/pharmacy/returns',{method:'POST',body:{saleId:validSale.id,reason:'Repeated return',items:[{medicineId:med.id,batchId:stock.id,quantityReturned:4,unitPrice:100}]}});
   check('Excessive return quantity rejected',excessiveRefund.status===400,excessiveRefund.status);
 }
 const remaining=await db.stockBatch.findUnique({where:{id:stock.id}});
 check('Stock remains nonnegative and correct',remaining.quantity===1,remaining.quantity);
 const duplicate=await pharmacist.http('/api/pharmacist/pos/checkout',{method:'POST',body:{items:[{...row,quantity:1},{...row,quantity:1}]}});
 check('Duplicate batch cart rejected',duplicate.status===400,duplicate.status);
 const excessive=await pharmacist.http('/api/pharmacist/pos/checkout',{method:'POST',body:{items:[{...row,quantity:1}],discount:10000}});
 check('POS excess discount rejected',excessive.status===400,excessive.status);
 const unlinkedList=await doctorUser.http('/api/doctor/patients');
 check('Unlinked Doctor account cannot enumerate patients',unlinkedList.status===403,unlinkedList.status);
 const doctorCreate=await admin.http('/api/admin/doctors',{method:'POST',body:{name:'P1 Doctor '+run,specialization:'General',baseSalary:10000,payType:'MONTHLY',perPatientShare:0,isActive:true,userId:doctorUser.user.id}});
 check('Admin doctor create',doctorCreate.status===200||doctorCreate.status===201,doctorCreate.status);
 if(doctorCreate.json.doctor?.id){
   const docid=doctorCreate.json.doctor.id;
   const assignedVisit=await receptionist.http('/api/receptionist/visits',{method:'POST',body:{...invpayload,doctorId:docid}});
   check('Reception assigns patient visit to doctor',assignedVisit.status===200,assignedVisit.status);
   const foreignPatient=await db.patient.create({data:{patientUid:'P1-F-'+run,name:'Other Test Patient',phone:'03001234567',age:31,gender:'FEMALE'}});
   const foreignVisit=await receptionist.http('/api/receptionist/visits',{method:'POST',body:{...invpayload,patientId:foreignPatient.id}});
   check('Reception creates unrelated clinical visit',foreignVisit.status===200,foreignVisit.status);
   const scopedList=await doctorUser.http('/api/doctor/patients');
   check('Doctor roster only includes assigned patient',scopedList.status===200 && scopedList.json.patients?.some(x=>x.id===patient.id) && !scopedList.json.patients?.some(x=>x.id===foreignPatient.id),scopedList.status);
   const forbiddenDossier=await doctorUser.http('/api/doctor/patients/'+foreignPatient.id);
   check('Doctor denied unrelated patient dossier by ID',forbiddenDossier.status===404,forbiddenDossier.status);
   const wrongVisit=await doctorUser.http('/api/doctor/patients/'+patient.id,{method:'POST',body:{visitId:foreignVisit.json.visit?.id,diagnosis:'Unauthorized clinical change'}});
   check('Doctor cannot edit visit from unrelated patient',wrongVisit.status===404,wrongVisit.status);
   const clinicalWrite=await doctorUser.http('/api/doctor/patients/'+patient.id,{method:'POST',body:{visitId:assignedVisit.json.visit?.id,diagnosis:'Clinical review',notes:'Synthetic P1 notes'}});
   check('Assigned doctor can update permitted clinical notes',clinicalWrite.status===200,clinicalWrite.status);
   const noteStored=await db.visit.findUnique({where:{id:assignedVisit.json.visit?.id}});
   check('Clinical note persisted for assigned visit',noteStored?.diagnosis==='Clinical review');
   const attendance=await admin.http('/api/admin/doctors/attendance',{method:'POST',body:{doctorId:docid,dateStr:'2026-12-07',status:'PRESENT'}});
   check('Active doctor attendance allowed',attendance.status===200,attendance.status);
   const disable=await admin.http('/api/admin/doctors/'+docid,{method:'PATCH',body:{isActive:false}});
   check('Admin disables doctor',disable.status===200,disable.status);
   const activeList=await receptionist.http('/api/doctors');
   check('Disabled doctor hidden from active selection',activeList.status===200&&!activeList.json.doctors.some(d=>d.id===docid),activeList.status);
   const disabledDoctorRead=await doctorUser.http('/api/doctor/patients');
   check('Disabled doctor access to patients denied',disabledDoctorRead.status===403,disabledDoctorRead.status);
   const payroll=await admin.http('/api/admin/doctors/payroll',{method:'POST',body:{doctorId:docid,year:2026,month:12,basePay:10000,bonuses:500,manualDeductions:100,status:'DRAFT'}});
   check('Admin saves payroll with deductions',payroll.status===200 && payroll.json.payroll?.netPay===10400,payroll.status);
   const payrollList=await admin.http('/api/admin/doctors/payroll?year=2026&month=12');
   check('Inactive doctor payroll remains visible',payrollList.status===200 && JSON.stringify(payrollList.json).includes(docid),payrollList.status);
   const finalized=await admin.http('/api/admin/doctors/payroll',{method:'POST',body:{doctorId:docid,year:2026,month:12,status:'PAID'}});
   check('Admin finalizes doctor payroll',finalized.status===200,finalized.status);
   const lockedPayroll=await admin.http('/api/admin/doctors/payroll',{method:'POST',body:{doctorId:docid,year:2026,month:12,bonuses:900}});
   check('Finalized payroll cannot be modified',lockedPayroll.status===409,lockedPayroll.status);
   const historical=await db.doctorAttendance.count({where:{doctorId:docid}});
   check('Historical attendance preserved',historical===1,historical);
   const blocked=await admin.http('/api/admin/doctors/attendance',{method:'POST',body:{doctorId:docid,dateStr:'2026-12-08',status:'PRESENT'}});
   check('Disabled doctor attendance blocked',blocked.status===409,blocked.status);
   const deleteDoc=await admin.http('/api/admin/doctors/'+docid,{method:'DELETE'});
   check('Historical doctor deletion prevented',deleteDoc.status===409,deleteDoc.status);
 }
 const purchaseBody={itemName:'P1 Test Surgical Supply '+run,specification:'Sterile Size M',pkgPacks:2,nosPerPack:10,perPackCost:1000,perUnitSellingPrice:130,batchNo:'P1-BATCH-'+run,expiryDate:'2028-12-31',isCredit:true};
 const purchase=await pharmacist.http('/api/inventory/purchases',{method:'POST',body:purchaseBody});
 check('Pharmacist creates inventory purchase',purchase.status===200 && purchase.json.purchase?.qtyPurchased===20,purchase.status);
 if(purchase.json.purchase?.id){
  const purchaseId=purchase.json.purchase.id;
  const purchasesList=await admin.http('/api/inventory/purchases');
  check('Admin views stock purchase',purchasesList.status===200&&purchasesList.json.purchases?.some(x=>x.id===purchaseId),purchasesList.status);
  const updatePurchase=await admin.http('/api/inventory/purchases/'+purchaseId,{method:'PUT',body:{perPackCost:1200}});
  check('Admin updates inventory purchase',updatePurchase.status===200,updatePurchase.status);
  const remove=await admin.http('/api/inventory/purchases/'+purchaseId,{method:'DELETE'});
  check('Admin removes disposable inventory purchase',remove.status===200,remove.status);
 }
 const shiftDate=new Date().toISOString().slice(0,10);
 const recepClose=await receptionist.http('/api/receptionist/accountability/close',{method:'POST',body:{shiftDate,countedCash:0,notes:'P1 isolated shift'}});
 check('Reception shift submitted for approval',recepClose.status===200&&recepClose.json.closing?.status==='PENDING_APPROVAL',recepClose.status);
 const pharmacyClose=await pharmacist.http('/api/pharmacist/accountability/close',{method:'POST',body:{shiftDate,countedCash:0,notes:'P1 isolated shift'}});
 check('Pharmacy shift submitted for approval',pharmacyClose.status===200&&pharmacyClose.json.closing?.status==='PENDING_APPROVAL',pharmacyClose.status);
 const pending=await admin.http('/api/admin/approvals');
 check('Admin approval inbox lists both shifts',pending.status===200&&pending.json.shiftClosings?.some(x=>x.id===recepClose.json.closing?.id)&&pending.json.shiftClosings?.some(x=>x.id===pharmacyClose.json.closing?.id),pending.status);
 if(recepClose.json.closing?.id){
  const reject=await admin.http('/api/admin/approvals',{method:'POST',body:{type:'SHIFT_CLOSING',id:recepClose.json.closing.id,status:'REJECTED',comment:'P1 discrepancy'}});
  check('Admin rejects reception closing',reject.status===200,reject.status);
  const resubmit=await receptionist.http('/api/receptionist/accountability/close',{method:'POST',body:{shiftDate,countedCash:0,notes:'P1 correction'}});
  check('Reception can resubmit rejected closing',resubmit.status===200&&resubmit.json.closing?.status==='PENDING_APPROVAL',resubmit.status);
  const approve=await admin.http('/api/admin/approvals',{method:'POST',body:{type:'SHIFT_CLOSING',id:recepClose.json.closing.id,status:'APPROVED',comment:'Verified'}});
  check('Admin approves corrected reception shift',approve.status===200,approve.status);
  const rerun=await receptionist.http('/api/receptionist/accountability/close',{method:'POST',body:{shiftDate,countedCash:10}});
  check('Approved reception closing cannot be reopened',rerun.status===409,rerun.status);
  const repeat=await admin.http('/api/admin/approvals',{method:'POST',body:{type:'SHIFT_CLOSING',id:recepClose.json.closing.id,status:'APPROVED'}});
  check('Repeat reception approval rejected',repeat.status===409,repeat.status);
 }
 if(pharmacyClose.json.closing?.id){
  const approve=await admin.http('/api/admin/approvals',{method:'POST',body:{type:'SHIFT_CLOSING',id:pharmacyClose.json.closing.id,status:'APPROVED',comment:'Verified'}});
  check('Admin approves pharmacy closing',approve.status===200,approve.status);
  const afterRestock=await db.stockBatch.findUnique({where:{id:stock.id}});
  check('Approved return restocked exactly one unit',afterRestock.quantity===2,afterRestock.quantity);
  const duplicate=await admin.http('/api/admin/approvals',{method:'POST',body:{type:'SHIFT_CLOSING',id:pharmacyClose.json.closing.id,status:'APPROVED'}});
  check('Repeat pharmacy approval rejected',duplicate.status===409,duplicate.status);
  const afterDuplicate=await db.stockBatch.findUnique({where:{id:stock.id}});
  check('No duplicate stock restock after repeated approval',afterDuplicate.quantity===2,afterDuplicate.quantity);
  const reopen=await pharmacist.http('/api/pharmacist/accountability/close',{method:'POST',body:{shiftDate,countedCash:20}});
  check('Approved pharmacy closing cannot be reopened',reopen.status===409,reopen.status);
 }
 const invoices=await db.invoice.findMany({where:{patientId:patient.id}});
 check('Invoice and visit foreign keys consistent',invoices.length===6&&invoices.every(x=>!!x.visitId),invoices.length);
}finally{
 await db.$disconnect();
}
console.log('P1_E2E_SUMMARY',results.filter(x=>x.ok).length+'/'+results.length);
if(results.some(x=>!x.ok))process.exitCode=1;
