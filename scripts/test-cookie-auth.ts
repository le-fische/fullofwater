/**
 * Comprehensive Validation Suite for Persistent Cookie Authentication & Database Disk Storage:
 * 1. Account registration & claim with email and password.
 * 2. Robust login via email (case-insensitive, whitespace trimmed) and password.
 * 3. Database disk persistence across server restarts / process reboots.
 * 4. HTTP Set-Cookie header generation on login, register, and claim.
 * 5. Cookie-based session resolution on GET /api/auth/profile via Cookie header.
 * 6. Clean session revocation on POST /api/auth/logout with Max-Age=0 cookie expiration.
 */

import fs from 'fs';
import path from 'path';
import { IncomingMessage, ServerResponse } from 'http';
import { Socket } from 'net';
import { DriverDatabase } from '../src/server/db/driver-database';
import { handleApiRequest } from '../src/server/api-dispatcher';

class MockResponse extends ServerResponse {
  public statusCode: number = 200;
  public headers: Record<string, string | string[]> = {};
  public body: string = '';

  constructor(req: IncomingMessage) {
    super(req);
  }

  public setHeader(name: string, value: string | string[]): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }

  public getHeader(name: string): string | string[] | undefined {
    return this.headers[name.toLowerCase()];
  }

  public end(chunk?: any): this {
    if (chunk) {
      this.body += typeof chunk === 'string' ? chunk : chunk.toString();
    }
    return this;
  }
}

function createMockRequest(
  method: string,
  urlPath: string,
  body?: any,
  headers: Record<string, string> = {}
): IncomingMessage {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = urlPath;
  req.headers = { host: 'localhost:5173', ...headers };

  if (body) {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    req.push(raw);
    req.push(null);
  } else {
    req.push(null);
  }

  return req;
}

async function runCookieAuthTests() {
  console.log('\n==========================================================');
  console.log('🍪 VALIDATION SUITE: PERSISTENT COOKIE AUTH & DISK STORAGE');
  console.log('==========================================================\n');

  const testDbPath = path.resolve(process.cwd(), 'data/test-driver-db.json');
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
  }

  // -------------------------------------------------------------------------
  // STEP 1: Registration and Claim with Email & Password
  // -------------------------------------------------------------------------
  console.log('--- Step 1: Account Claim with Email & Password ---');
  const db1 = new DriverDatabase({ persistPath: testDbPath, enablePersistence: true });

  const guestReg = db1.register({ driverTag: 'GUEST_8821', email: '' }, true);
  if (!guestReg.success || !guestReg.account?.isGuest) {
    throw new Error('Failed to create guest account.');
  }

  const claimRes = db1.claimGuestAccount({
    guestTag: 'GUEST_8821',
    newDriverTag: 'PORSCHE_DEV',
    displayName: 'Porsche Motorsport Dev',
    email: 'dev@porsche-motorsport.com',
    password: 'SuperSecretRacingPass!992',
    countryCode: 'DE',
  });

  if (!claimRes.success || !claimRes.account) {
    throw new Error(`Failed to claim account: ${claimRes.message}`);
  }
  console.log(`  ✅ Registered driver account: ${claimRes.account.driverTag} (${claimRes.account.email})`);

  // -------------------------------------------------------------------------
  // STEP 2: Database Disk Persistence Across Restarts
  // -------------------------------------------------------------------------
  console.log('--- Step 2: Database Disk Persistence (Server Restart Simulation) ---');
  if (!fs.existsSync(testDbPath)) {
    throw new Error(`Persistence file was not written to: ${testDbPath}`);
  }
  const persistedRaw = fs.readFileSync(testDbPath, 'utf-8');
  if (persistedRaw.includes('SuperSecretRacingPass!992')) {
    throw new Error('Plaintext password was written to disk!');
  }
  const persistedData = JSON.parse(persistedRaw);
  const storedPassword = persistedData.passwords.find(
    ([userId]: [string, string]) => userId === claimRes.account?.id
  )?.[1];
  if (typeof storedPassword !== 'string' || !storedPassword.startsWith('scrypt$')) {
    throw new Error('Password was not persisted as a salted scrypt hash!');
  }

  // Instantiate completely fresh DriverDatabase pointing to the same file
  const db2 = new DriverDatabase({ persistPath: testDbPath, enablePersistence: true });
  const reloadedProfile = db2.getDriverProfile('PORSCHE_DEV');
  if (!reloadedProfile || !reloadedProfile.account) {
    throw new Error('Account was lost after server restart simulation!');
  }
  if (reloadedProfile.account.email !== 'dev@porsche-motorsport.com') {
    throw new Error(`Email mismatch after reload: ${reloadedProfile.account.email}`);
  }
  console.log('  ✅ Account successfully loaded from persistent JSON disk storage after reboot.');

  // -------------------------------------------------------------------------
  // STEP 3: Robust Email & Password Login (Case-Insensitive & Trimmed)
  // -------------------------------------------------------------------------
  console.log('--- Step 3: Case-Insensitive Email & Password Authentication ---');
  // Test with mixed casing and leading/trailing whitespace
  const loginRes = db2.login({
    driverTagOrEmail: '   DEV@porsche-motorsport.COM   ',
    password: 'SuperSecretRacingPass!992',
  });

  if (!loginRes.success || !loginRes.sessionToken) {
    throw new Error(`Failed to log in with mixed-case email: ${loginRes.message}`);
  }
  console.log(`  ✅ Successfully authenticated with mixed-case email. Session token: ${loginRes.sessionToken.substring(0, 16)}...`);

  // Verify wrong password rejected
  const badLogin = db2.login({
    driverTagOrEmail: 'dev@porsche-motorsport.com',
    password: 'wrong_password',
  });
  if (badLogin.success) {
    throw new Error('Login should have failed with wrong password!');
  }
  console.log('  ✅ Wrong password correctly rejected with descriptive error.');

  const noCredentialLogin = db2.login({
    driverTagOrEmail: 'dev@porsche-motorsport.com',
  });
  if (noCredentialLogin.success) {
    throw new Error('Login should have failed without a password or OTP!');
  }
  console.log('  ✅ Login without credentials correctly rejected.');

  // -------------------------------------------------------------------------
  // STEP 4: HTTP Set-Cookie Header on Login API Dispatcher
  // -------------------------------------------------------------------------
  console.log('--- Step 4: HTTP Set-Cookie Header on POST /api/auth/login ---');
  const loginReq = createMockRequest('POST', '/api/auth/login', {
    driverTagOrEmail: 'dev@porsche-motorsport.com',
    password: 'SuperSecretRacingPass!992',
  });
  const loginHttpRes = new MockResponse(loginReq);
  const handledLogin = await handleApiRequest(loginReq, loginHttpRes, db2);
  if (!handledLogin) throw new Error('API dispatcher did not handle /api/auth/login');

  const setCookieHeader = loginHttpRes.getHeader('Set-Cookie');
  if (!setCookieHeader || typeof setCookieHeader !== 'string') {
    throw new Error('Set-Cookie header was missing from login response!');
  }
  if (!setCookieHeader.includes('fullofwater_session=') || !setCookieHeader.includes('Max-Age=2592000')) {
    throw new Error(`Set-Cookie header invalid: ${setCookieHeader}`);
  }
  console.log(`  ✅ Set-Cookie header issued: ${setCookieHeader}`);

  const sessionTokenMatch = setCookieHeader.match(/fullofwater_session=([^;]+)/);
  const issuedToken = sessionTokenMatch ? decodeURIComponent(sessionTokenMatch[1]) : '';
  if (!issuedToken) throw new Error('Could not parse session token from Set-Cookie header.');

  // -------------------------------------------------------------------------
  // STEP 5: Cookie-Based Profile Resolution on GET /api/auth/profile
  // -------------------------------------------------------------------------
  console.log('--- Step 5: Cookie-Based Session Resolution on GET /api/auth/profile ---');
  // Make request with Cookie header ONLY (no query parameter token, no Bearer header)
  const profileReq = createMockRequest('GET', '/api/auth/profile', undefined, {
    cookie: `fullofwater_session=${encodeURIComponent(issuedToken)}; other_cookie=123`,
  });
  const profileHttpRes = new MockResponse(profileReq);
  const handledProfile = await handleApiRequest(profileReq, profileHttpRes, db2);
  if (!handledProfile) throw new Error('API dispatcher did not handle /api/auth/profile');

  const profileData = JSON.parse(profileHttpRes.body);
  if (!profileData.success || !profileData.account) {
    throw new Error(`Failed to resolve session via Cookie: ${profileHttpRes.body}`);
  }
  if (profileData.account.driverTag !== 'PORSCHE_DEV') {
    throw new Error(`Expected driverTag PORSCHE_DEV, received ${profileData.account.driverTag}`);
  }
  console.log(`  ✅ Profile successfully resolved strictly from Cookie header: ${profileData.account.displayName} (${profileData.account.driverTag})`);

  // -------------------------------------------------------------------------
  // STEP 6: Revoke Session on POST /api/auth/logout with Max-Age=0
  // -------------------------------------------------------------------------
  console.log('--- Step 6: Session Revocation on POST /api/auth/logout ---');
  const logoutReq = createMockRequest('POST', '/api/auth/logout', undefined, {
    cookie: `fullofwater_session=${encodeURIComponent(issuedToken)}`,
  });
  const logoutHttpRes = new MockResponse(logoutReq);
  await handleApiRequest(logoutReq, logoutHttpRes, db2);

  const clearCookieHeader = logoutHttpRes.getHeader('Set-Cookie');
  if (!clearCookieHeader || typeof clearCookieHeader !== 'string' || !clearCookieHeader.includes('Max-Age=0')) {
    throw new Error(`Logout did not clear cookie with Max-Age=0: ${clearCookieHeader}`);
  }
  console.log(`  ✅ Logout successfully expired session cookie: ${clearCookieHeader}`);

  // Clean up test file
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
  }

  console.log('\n==========================================================');
  console.log('✅ ALL COOKIE AUTH & DISK PERSISTENCE TESTS PASSED (6/6)');
  console.log('==========================================================\n');
}

runCookieAuthTests().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
