import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';

const base='http://127.0.0.1:3102';
const dburl=process.env.DATABASE_URL||'';
if (!dburl.includes(':55439/') || !dburl.includes('hms_p0_test')) throw new Error('Refusing to test any non-disposable database');
const db=new PrismaClient();
const roles=['ADMIN','RECEPTIONIST','DOCTOR','PHARMACIST'];
const users={};
const results=[];
const assertResult=(name,ok,status='')=>{results.push({name,pass:!!ok});console.log((ok?'PASS':'FAIL')+' '+name+' '+status)};
function client(){
 const jar=new Map();
 return async (path,{method='GET',form,body}={})=>{
  const headers={};if(jar.size)headers.cookie=[...jar].map(([k,v])=>k+'='+v).join('; ');
  if(form)headers['content-type']='application/x-www-form-urlencoded';
  if(body)headers['content-type']='application/json';
  const r=await fetch(base+path,{method,headers,body:form?new URLSearchParams(form):body?JSON.stringify(body):undefined,redirect:'manual'});
  for(const raw of r.headers.getSetCookie()){const m=/^([^=]+)=([^;]*)/.exec(raw);if(m)jar.set(m[1],m[2])}
  return r;
 };
}
async function signin(role,pass){
 const http=client();
 const csrf=await (await http('/api/auth/csrf')).json();
 const cb=await http('/api/auth/callback/credentials',{method:'POST',form:{csrfToken:csrf.csrfToken,email:users[role].email,password:pass,json:'true'}});
 const session=await (await http('/api/auth/session')).json();
 assertResult(role+' password sign-in',session?.user?.role===role,cb.status);
 return http;
}
try {
 for(const role of roles){
  const pwd=randomBytes(25).toString('base64url');
  const email='p0-'+role.toLowerCase()+'-'+randomUUID().slice(0,9)+'@example.invalid';
  const u=await db.user.create({data:{name:'P0 '+role,email,password:await bcrypt.hash(pwd,12),role}});
  users[role]={id:u.id,email,pwd};
 }
 const h={};
 for(const role of roles)h[role]=await signin(role,users[role].pwd);
 const adminUsers=await h.ADMIN('/api/admin/users');
 assertResult('ADMIN user directory',adminUsers.status===200,adminUsers.status);
 const json=adminUsers.status===200?await adminUsers.json():{users:[]};
 assertResult('No plaintext field exposed',json.users.every(u=>!('displayPassword'in u||'password'in u)));
 for(const role of roles.filter(x=>x!=='ADMIN')){
  const r=await h[role]('/api/admin/users');
  assertResult(role+' denied admin directory',[401,403,307].includes(r.status),r.status);
 }
 const idor=await h.RECEPTIONIST('/api/admin/users/'+users.DOCTOR.id);
 assertResult('Object ID cannot bypass admin authorization',[401,403,307].includes(idor.status),idor.status);
 const doctor=await h.DOCTOR('/api/receptionist/patients');
 assertResult('DOCTOR denied receptionist patients',[401,403,307].includes(doctor.status),doctor.status);
 const receptionist=await h.RECEPTIONIST('/api/receptionist/patients');
 assertResult('RECEPTIONIST patient directory',receptionist.status===200,receptionist.status);
 const pharma=await h.PHARMACIST('/api/pharmacist/medicines?page=1&pageSize=5');
 assertResult('PHARMACIST inventory read',pharma.status===200,pharma.status);
 const plain=await h.RECEPTIONIST('/api/pharmacist/medicines');
 assertResult('RECEPTIONIST denied pharmacy stock',[401,403,307].includes(plain.status),plain.status);
 const prev=h.RECEPTIONIST;const newpass=randomBytes(25).toString('base64url');
 const patch=await h.ADMIN('/api/admin/users',{method:'PATCH',body:{id:users.RECEPTIONIST.id,newPassword:newpass}});
 assertResult('ADMIN reset user password',patch.status===200,patch.status);
 const stale=await prev('/api/receptionist/patients');
 assertResult('Reset revokes old JWT',[401,403,307].includes(stale.status),stale.status);
 const again=await signin('RECEPTIONIST',newpass);
 const roleChange=await h.ADMIN('/api/admin/users',{method:'PATCH',body:{id:users.RECEPTIONIST.id,role:'DOCTOR'}});
 assertResult('ADMIN role change',roleChange.status===200,roleChange.status);
 const revoked=await h.ADMIN('/api/admin/users',{method:'PATCH',body:{id:users.PHARMACIST.id,revokeSessions:true}});
 assertResult('ADMIN explicit session revocation',revoked.status===200,revoked.status);
 const revokedSession=await h.PHARMACIST('/api/pharmacist/medicines');
 assertResult('Explicit revoke rejects existing JWT',[401,403,307].includes(revokedSession.status),revokedSession.status);
 const staleRole=await again('/api/receptionist/patients');
 assertResult('Role change revokes old JWT',[401,403,307].includes(staleRole.status),staleRole.status);
} finally {
 for(const role of roles)if(users[role])await db.user.delete({where:{id:users[role].id}}).catch(()=>{});
 await db.$disconnect();
}
console.log('E2E_SUMMARY '+results.filter(r=>r.pass).length+'/'+results.length);
if(results.some(r=>!r.pass))process.exitCode=1;
