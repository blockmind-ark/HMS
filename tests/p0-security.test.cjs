const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=(name)=>fs.readFileSync(path.join(root,name),'utf8');
test('Admin APIs and UI cannot reveal stored plaintext passwords',()=>{
  for(const f of ['src/app/api/admin/users/route.ts','src/app/admin/page.tsx','prisma/schema.prisma','prisma/seed.ts','scripts/reset-production-db.ts']){
    assert.doesNotMatch(read(f),/displayPassword/,'plaintext password reference in '+f);
  }
  assert.match(read('src/app/api/admin/users/route.ts'),/bcrypt\.hash/);
});
test('New or reset passwords must satisfy minimum strength',()=>{
  const route=read('src/app/api/admin/users/route.ts');
  assert.match(route,/password\.length < 12/);
  assert.match(route,/newPassword\.length < 12/);
});
test('Secrets are not persisted as hardcoded authentication fallbacks',()=>{
  for(const f of ['src/lib/auth.ts','src/lib/biometrics/auth-token.ts','docker-compose.prod.yml','docker-compose.yml']){
    assert.doesNotMatch(read(f),/NEXTAUTH_SECRET\s*\|\||NEXTAUTH_SECRET:-/);
  }
  assert.match(read('.gitignore'),/\.env/);
});
test('Known sensitive information is not included in the doctor selection API',()=>{
  const api=read('src/app/api/doctors/route.ts');
  assert.doesNotMatch(api,/baseSalary: true|perPatientShare: true|payType: true/);
});
test('Production biometric authentication prohibits direct templates and test adapter',()=>{
  assert.match(read('src/app/api/auth/biometric-identify/route.ts'),/process\.env\.NODE_ENV === "production"/);
  assert.match(read('src/lib/biometrics/adapter.ts'),/requires a real scanner adapter in production/);
  for(const name of ['register-challenge','register-verify','auth-challenge','auth-verify']){
    assert.match(read('src/app/api/biometric/'+name+'/route.ts'),/process\.env\.NODE_ENV === "production"/);
  }
});
test('Public port is not published by production DB and application is proxy-only',()=>{
  const compose=read('docker-compose.prod.yml');
  assert.match(compose,/127\.0\.0\.1:\$\{APP_PORT/);
  assert.match(compose,/ALLOWED_IPS_ADMIN:\s*\$\{ALLOWED_IPS_ADMIN:\?/);
});
test('Passwords are one-way verifiable with bcrypt',async()=>{
  const bcrypt=require('bcryptjs');
  const original='P0_Audit_Credential_Example_2026!';
  const hash=await bcrypt.hash(original,12);
  assert.notEqual(hash,original);
  assert.equal(await bcrypt.compare(original,hash),true);
  assert.equal(await bcrypt.compare('not-the-password',hash),false);
});
