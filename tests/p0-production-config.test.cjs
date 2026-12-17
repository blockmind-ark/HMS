const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const path=require('node:path');
const runner=path.resolve(__dirname,'../scripts/production-security-preflight.cjs');
const valid={
  ...process.env,
  NODE_ENV:'production',
  NEXTAUTH_SECRET:randomBytes(40).toString('hex'),
  NEXTAUTH_URL:'https://hms.example.com',
  DATABASE_URL:'postgresql://test:test@127.0.0.1:55439/hms_p0_test',
  BIOMETRIC_ENABLED:'false',
  PORTAL_IP_RESTRICTIONS_ENABLED:'true',
  ALLOWED_IPS_ADMIN:'192.0.2.10',
  ALLOWED_DOMAINS_ADMIN:'hms.example.com',
  TRUST_PROXY_HEADERS:'true',
};
const run=changes=>spawnSync(process.execPath,[runner],{env:{...valid,...changes},encoding:'utf8'});
test('P0 production preflight supports password-only deployment',()=>{
  const p=run({});
  assert.equal(p.status,0,p.stderr);
});
test('P0 production preflight rejects insecure HTTP and wildcard Admin access',()=>{
  assert.notEqual(run({NEXTAUTH_URL:'http://localhost:3000'}).status,0);
  assert.notEqual(run({ALLOWED_IPS_ADMIN:'*'}).status,0);
});
test('P0 production preflight requires real scanner only when biometric is explicitly enabled',()=>{
  assert.notEqual(run({BIOMETRIC_ENABLED:'true',BIOMETRIC_ADAPTER_TYPE:'mock',BIOMETRIC_AGENT_TOKEN:''}).status,0);
});

const cloud = {VERCEL:'1', HMS_ACCESS_PROFILE:'vercel_public', NEXTAUTH_URL:'https://hms.example.com', BIOMETRIC_ENABLED:'false', TRUST_PROXY_HEADERS:'false', ...Object.fromEntries(['ADMIN','RECEPTIONIST','DOCTOR','PHARMACIST'].flatMap(r=>[['ALLOWED_IPS_'+r,'*'],['ALLOWED_DOMAINS_'+r,'hms.example.com']]))};
test('Approved cloud profile allows global IPs only with exact host and disabled biometrics',()=>{
  assert.equal(run(cloud).status,0);
  assert.notEqual(run({...cloud,VERCEL:'0'}).status,0);
  assert.notEqual(run({...cloud,ALLOWED_DOMAINS_ADMIN:'*'}).status,0);
  assert.notEqual(run({...cloud,BIOMETRIC_ENABLED:'true'}).status,0);
});
