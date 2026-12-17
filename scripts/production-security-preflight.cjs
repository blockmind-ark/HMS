'use strict';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Required production configuration is missing: ${name}`);
  return value;
}

function main() {
  if (process.env.NODE_ENV !== 'production') {
    console.log('Production preflight skipped outside production.');
    return;
  }
  if (required('NEXTAUTH_SECRET').length < 32) {
    throw new Error('NEXTAUTH_SECRET must be at least 32 characters.');
  }
  if (!required('NEXTAUTH_URL').startsWith('https://')) {
    throw new Error('NEXTAUTH_URL must use HTTPS.');
  }
  if (!required('DATABASE_URL').startsWith('postgresql://')) {
    throw new Error('DATABASE_URL must use PostgreSQL.');
  }
  if (process.env.BIOMETRIC_ENABLED === 'true') {
    required('BIOMETRIC_AGENT_TOKEN');
    if (process.env.BIOMETRIC_ADAPTER_TYPE !== 'local_service') {
      throw new Error('Real biometric scanner adapter required when biometric enabled.');
    }
  }
  const cloud = process.env.VERCEL === '1' && process.env.HMS_ACCESS_PROFILE === 'vercel_public';
  if (cloud) {
    if (process.env.BIOMETRIC_ENABLED !== 'false') throw new Error('Cloud biometric must be explicitly disabled.');
    if (process.env.PORTAL_IP_RESTRICTIONS_ENABLED !== 'true') throw new Error('Cloud domain restrictions must be enabled.');
    const host = new URL(required('NEXTAUTH_URL')).hostname;
    for (const role of ['ADMIN','RECEPTIONIST','DOCTOR','PHARMACIST']) {
      if (required('ALLOWED_DOMAINS_' + role) !== host) throw new Error('Cloud portal hostname mismatch: ' + role);
      if (required('ALLOWED_IPS_' + role) !== '*') throw new Error('Cloud IP access policy mismatch: ' + role);
    }
    console.log('HMS Vercel public access preflight passed.');
    return;
  }
  if (process.env.PORTAL_IP_RESTRICTIONS_ENABLED !== 'true') {
    throw new Error('Portal restrictions must be enabled in production.');
  }
  for (const key of ['ALLOWED_IPS_ADMIN','ALLOWED_DOMAINS_ADMIN']) {
    const value = required(key).trim();
    if (value === '*' || value.includes('*')) throw new Error(`${key} must not contain wildcard access.`);
  }
  // The reverse proxy must be network-isolated and overwrite any client-supplied
  // X-Forwarded-For / X-Real-IP headers before TRUST_PROXY_HEADERS is enabled.
  if (process.env.TRUST_PROXY_HEADERS !== 'true') {
    throw new Error('Configure the trusted reverse proxy and enable TRUST_PROXY_HEADERS.');
  }
  console.log('HMS production configuration preflight passed. Secret values were not displayed.');
}
try { main(); } catch(err) { console.error(err.message); process.exit(1); }
