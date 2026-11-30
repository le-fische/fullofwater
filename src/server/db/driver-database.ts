import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  UserAccount,
  DriverProfile,
  DriverStats,
  PersonalRecord,
  LeaderboardEntry,
  LeaderboardFilter,
  LapSubmissionPayload,
  LapSubmissionResult,
  GhostKeyframePayload,
  SessionPairingToken,
  RegisterPayload,
  LoginPayload,
  ClaimGuestPayload,
  AuthResponse,
  CIRCUIT_HOMOLOGATION,
  isDeveloperTag,
} from '../../common/auth/driver-types';
import {
  validateDriverTag,
  validateDisplayName,
  DEVELOPER_EMAIL,
} from '../../common/auth/moderation';
import { SECTOR_LAYOUT_VERSION } from '../../common/track-sectors';

export interface ServerlessSignalMessage {
  id: string;
  roomCode: string;
  from: string;
  to?: string;
  type: string;
  payload: any;
  timestamp: number;
}

export interface ServerlessSignalRoom {
  roomCode: string;
  circuit: string;
  sessionStage: string;
  lapCount: number;
  maxDrivers: number;
  collisionEnabled: boolean;
  isPublic: boolean;
  peers: Map<string, { peerId: string; driverTag: string; isHost: boolean; lastSeen: number }>;
  peerInboxes: Map<string, ServerlessSignalMessage[]>;
  lastActivity: number;
}

export interface PairSignalMessage {
  type: string;
  payload: any;
  timestamp: number;
}

export function formatLapTime(ms: number): string {
  if (ms <= 0 || !isFinite(ms)) return '--:--.---';
  const totalSeconds = ms / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const millis = Math.floor(ms % 1000);
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

export class DriverDatabase {
  private users = new Map<string, UserAccount>(); // id -> user
  private tagToUserId = new Map<string, string>(); // lowercase tag -> id
  private emailToUserId = new Map<string, string>(); // lowercase email -> id
  private passwords = new Map<string, string>(); // userId -> password_hash
  private sessions = new Map<string, string>(); // sessionToken -> userId

  private profiles = new Map<string, DriverProfile>(); // userId -> profile
  private stats = new Map<string, DriverStats>(); // userId -> stats
  private personalRecords = new Map<string, PersonalRecord[]>(); // userId -> records

  // Leaderboards: circuitId -> LeaderboardEntry[]
  private leaderboards = new Map<string, LeaderboardEntry[]>();

  // World Record Ghost Trajectories: key `${circuitId}_${vehicleClass}_${weather}` -> GhostKeyframePayload[]
  private wrGhosts = new Map<string, GhostKeyframePayload[]>();

  // Pairing tokens: pairToken -> SessionPairingToken
  private pairingTokens = new Map<string, SessionPairingToken>();

  // Email verification OTP codes: email -> { code, expiresAt }
  private emailVerificationCodes = new Map<string, { code: string; expiresAt: number }>();

  // Emergency Phase II-A: Serverless WebRTC signaling rooms
  private signalRooms = new Map<string, ServerlessSignalRoom>();

  // Emergency Phase II-A: Serverless WebRTC Phone-to-Desktop pairing signaling
  private pairSignals = new Map<string, { hostInbox: PairSignalMessage[]; controllerInbox: PairSignalMessage[]; lastActivity: number }>();

  // Authorized short tags (2 or 3 letters) approved by developer
  private authorizedShortTags = new Set<string>(['le']);
  private revokedTokens = new Set<string>();
  private readonly sessionSecret =
    process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

  private hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `scrypt$${salt}$${hash}`;
  }

  private verifyPassword(password: string, stored: string): boolean {
    if (stored.startsWith('scrypt$')) {
      const [, salt, expectedHex] = stored.split('$');
      if (!salt || !expectedHex) return false;
      const expected = Buffer.from(expectedHex, 'hex');
      const actual = crypto.scryptSync(password, salt, expected.length);
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    }
    const expected = Buffer.from(stored);
    const actual = Buffer.from(password);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  private migratePasswordHashes(): void {
    let changed = false;
    for (const [userId, stored] of this.passwords.entries()) {
      if (!stored.startsWith('scrypt$')) {
        this.passwords.set(userId, this.hashPassword(stored));
        changed = true;
      }
    }
    if (changed) this.saveToDisk();
  }

  private createSignedSessionToken(account: UserAccount): string {
    const rand = Math.random().toString(36).substring(2, 10);
    const payload = Buffer.from(
      JSON.stringify({
        id: account.id,
        driverTag: account.driverTag,
        displayName: account.displayName,
        email: account.email,
        countryCode: account.countryCode,
        avatarColor: account.avatarColor,
        preferredUnits: account.preferredUnits,
        isGuest: account.isGuest,
        isDeveloper: Boolean(account.isDeveloper),
        createdAt: account.createdAt,
      }),
      'utf-8'
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(payload)
      .digest('base64url')
      .slice(0, 22);
    return `tok_${account.id}_${rand}.${payload}.${sig}`;
  }

  private verifyAndExtractTokenAccount(token: string): UserAccount | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, payload, sig] = parts;
    if (!payload || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(payload)
      .digest('base64url')
      .slice(0, 22);
    if (sig.length !== expectedSig.length) return null;
    try {
      const match = crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig));
      if (!match) return null;
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
      if (!parsed || !parsed.id || !parsed.driverTag) return null;
      return parsed as UserAccount;
    } catch {
      return null;
    }
  }

  private persistPath: string | null = null;
  private enablePersistence: boolean = false;

  constructor(options?: { persistPath?: string; enablePersistence?: boolean }) {
    if (options && options.enablePersistence === true) {
      this.enablePersistence = true;
      if (options.persistPath) {
        this.persistPath = options.persistPath;
      } else {
        const rootDir = typeof process !== 'undefined' && process.cwd ? process.cwd() : '.';
        this.persistPath = path.resolve(rootDir, 'data/driver-database.json');
      }
      this.loadFromDisk();
    } else {
      this.enablePersistence = false;
    }
  }

  public saveToDisk(): void {
    if (!this.enablePersistence || !this.persistPath) return;
    try {
      const data = {
        version: 2,
        users: Array.from(this.users.entries()),
        passwords: Array.from(this.passwords.entries()),
        sessions: Array.from(this.sessions.entries()),
        profiles: Array.from(this.profiles.entries()),
        stats: Array.from(this.stats.entries()),
        personalRecords: Array.from(this.personalRecords.entries()),
        leaderboards: Array.from(this.leaderboards.entries()),
        authorizedShortTags: Array.from(this.authorizedShortTags),
      };
      const dir = path.dirname(this.persistPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {
      if (this.persistPath !== '/tmp/fullofwater-driver-database.json') {
        try {
          this.persistPath = '/tmp/fullofwater-driver-database.json';
          const data = {
            version: 2,
            users: Array.from(this.users.entries()),
            passwords: Array.from(this.passwords.entries()),
            sessions: Array.from(this.sessions.entries()),
            profiles: Array.from(this.profiles.entries()),
            stats: Array.from(this.stats.entries()),
            personalRecords: Array.from(this.personalRecords.entries()),
            leaderboards: Array.from(this.leaderboards.entries()),
            authorizedShortTags: Array.from(this.authorizedShortTags),
          };
          fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2), 'utf-8');
        } catch {
          // Ignore fallback failure
        }
      }
    }
  }

  public loadFromDisk(): void {
    if (!this.enablePersistence || !this.persistPath) return;
    try {
      let targetPath = this.persistPath;
      if (!fs.existsSync(targetPath)) {
        const tmpPath = '/tmp/fullofwater-driver-database.json';
        if (fs.existsSync(tmpPath)) {
          targetPath = tmpPath;
        } else {
          return;
        }
      }
      const raw = fs.readFileSync(targetPath, 'utf-8');
      if (!raw) return;
      const data = JSON.parse(raw);
      if (Array.isArray(data.users)) {
        this.users = new Map(data.users);
        this.tagToUserId.clear();
        this.emailToUserId.clear();
        for (const [id, user] of this.users.entries()) {
          if (user.driverTag) {
            this.tagToUserId.set(user.driverTag.trim().toLowerCase(), id);
          }
          if (user.email && !user.isGuest) {
            this.emailToUserId.set(user.email.trim().toLowerCase(), id);
          }
        }
      }
      if (Array.isArray(data.passwords)) {
        this.passwords = new Map(data.passwords);
      }
      if (Array.isArray(data.sessions)) {
        this.sessions = new Map(data.sessions);
      }
      if (Array.isArray(data.profiles)) {
        this.profiles = new Map(data.profiles);
      }
      if (Array.isArray(data.stats)) {
        this.stats = new Map(data.stats);
      }
      if (Array.isArray(data.personalRecords)) {
        this.personalRecords = new Map(data.personalRecords);
      }
      if (Array.isArray(data.leaderboards)) {
        this.leaderboards = new Map(data.leaderboards);
      }
      if (Array.isArray(data.authorizedShortTags)) {
        for (const tag of data.authorizedShortTags) {
          this.authorizedShortTags.add(tag.trim().toLowerCase());
        }
      }
      this.migratePasswordHashes();
      this.migrateSectorLayouts();
    } catch (err) {
      console.warn('[DriverDatabase] Error reading persisted state:', err);
    }
  }

  private migrateSectorLayouts(): void {
    let changed = false;
    const migrate = (record: PersonalRecord | LeaderboardEntry): void => {
      const circuitId = String(record.circuitId || '').toLowerCase();
      const expectedCount = CIRCUIT_HOMOLOGATION[circuitId]?.sectorCount ?? -1;
      const splits = record.sectorSplitsMs;
      const isValid =
        Array.isArray(splits) &&
        splits.length === expectedCount &&
        splits.every((value) => Number.isFinite(value) && value > 0);

      if (record.sectorLayoutVersion !== SECTOR_LAYOUT_VERSION || !isValid) {
        record.sectorSplitsMs = isValid ? [...splits] : [];
        record.sectorLayoutVersion = SECTOR_LAYOUT_VERSION;
        changed = true;
      }
    };

    for (const records of this.personalRecords.values()) {
      records.forEach(migrate);
    }
    for (const entries of this.leaderboards.values()) {
      entries.forEach(migrate);
    }
    if (changed) this.saveToDisk();
  }

  public deleteSession(token: string): boolean {
    const cleanToken = (token || '').trim();
    if (!cleanToken) return false;
    this.revokedTokens.add(cleanToken);
    const removed = this.sessions.delete(cleanToken);
    if (removed) {
      this.saveToDisk();
    }
    return removed;
  }

  /**
   * Grants authorization for a 2-character or 3-character driver tag.
   * Only callable by the developer (hzguo117@gmail.com).
   */
  public grantShortTagAccess(tag: string, authorizedByEmail: string): { success: boolean; message: string } {
    const callerEmail = (authorizedByEmail || '').trim().toLowerCase();
    if (callerEmail !== DEVELOPER_EMAIL.toLowerCase()) {
      return {
        success: false,
        message: `Unauthorized. Only developer (${DEVELOPER_EMAIL}) can grant 2-letter or 3-letter tags.`,
      };
    }
    const cleanTag = (tag || '').trim().toLowerCase();
    if (cleanTag.length < 2 || cleanTag.length > 3) {
      return { success: false, message: 'Tag must be 2 or 3 characters long to grant short tag access.' };
    }
    this.authorizedShortTags.add(cleanTag);
    this.saveToDisk();
    return { success: true, message: `Short tag "${cleanTag.toUpperCase()}" granted authorization.` };
  }

  // ==========================================
  // EMAIL VERIFICATION CODES (PASSWORDLESS / 2FA)
  // ==========================================

  public sendVerificationCode(email: string): { success: boolean; code?: string; message: string } {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return { success: false, message: 'Please provide a valid email address.' };
    }
    if (process.env.NODE_ENV === 'production') {
      return {
        success: false,
        message: 'Email verification is not configured in production. Please use a password.',
      };
    }
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes
    this.emailVerificationCodes.set(cleanEmail, { code, expiresAt });
    return {
      success: true,
      code,
      message: `Development verification code for ${cleanEmail}: ${code}`,
    };
  }

  public verifyEmail(email: string, code: string): boolean {
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanCode = (code || '').trim();
    if (!cleanCode) return false;
    const stored = this.emailVerificationCodes.get(cleanEmail);
    if (!stored) return false;
    if (Date.now() > stored.expiresAt) {
      this.emailVerificationCodes.delete(cleanEmail);
      return false;
    }
    const match = stored.code === cleanCode;
    if (match) {
      this.emailVerificationCodes.delete(cleanEmail);
    }
    return match;
  }

  // ==========================================
  // AUTHENTICATION & DRIVER ACCOUNTS
  // ==========================================

  public register(payload: RegisterPayload, isGuest = false): AuthResponse {
    const cleanTag = payload.driverTag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');

    // Full validation: length (min 4 for standard, 2-3 restricted), profanity/hate-speech filter
    if (!isGuest || cleanTag.length < 4 || !cleanTag.startsWith('GUEST_')) {
      const tagValidation = validateDriverTag(payload.driverTag, payload.email, this.authorizedShortTags);
      if (!tagValidation.valid) {
        return { success: false, message: tagValidation.message || 'Invalid driver tag.' };
      }
    }

    if (payload.displayName) {
      const nameValidation = validateDisplayName(payload.displayName);
      if (!nameValidation.valid) {
        return { success: false, message: nameValidation.message || 'Invalid display name.' };
      }
    }

    const tagKey = cleanTag.toLowerCase();
    if (this.tagToUserId.has(tagKey)) {
      return { success: false, message: `Driver tag "${cleanTag}" is already registered.` };
    }

    const emailKey = (payload.email || '').trim().toLowerCase();
    if (!isGuest && emailKey && this.emailToUserId.has(emailKey)) {
      return { success: false, message: `Email "${payload.email}" is already in use.` };
    }

    const isDev = isDeveloperTag(cleanTag, payload.email);
    const isEmailVerified = isDev || (payload.verificationCode ? this.verifyEmail(payload.email, payload.verificationCode) : false);

    const userId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = Date.now();

    const countryCode = (payload.countryCode || 'GLOBAL').toUpperCase();

    const account: UserAccount = {
      id: userId,
      driverTag: cleanTag,
      email: payload.email || `${cleanTag.toLowerCase()}@guest.local`,
      emailVerified: isEmailVerified,
      displayName: payload.displayName || cleanTag,
      countryCode,
      avatarColor: payload.avatarColor || (isDev ? '#f59e0b' : '#38bdf8'),
      preferredUnits: payload.preferredUnits || 'km/h',
      isGuest,
      isDeveloper: isDev,
      createdAt: now,
    };

    const profile: DriverProfile = {
      userId,
      driverTag: cleanTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      preferredUnits: account.preferredUnits,
      isDeveloper: isDev,
      joinedDate: now,
    };

    const initialStats: DriverStats = {
      userId,
      driverTag: cleanTag,
      totalDistanceKm: 0,
      totalLapsCompleted: 0,
      cleanLapsCompleted: 0,
      cleanLapRatio: 100,
      favoriteVehicle: 'Porsche 911 RSR-19 (992)',
      favoriteLivery: 'Rexy Green #80',
      totalFlightTimeSeconds: 0,
      maxTopSpeedKmh: 0,
      lastActive: now,
      vehiclesDriven: {},
      liveriesUsed: {},
    };

    this.users.set(userId, account);
    this.tagToUserId.set(tagKey, userId);
    if (!isGuest && emailKey) {
      this.emailToUserId.set(emailKey, userId);
    }
    if (payload.password) {
      this.passwords.set(userId, this.hashPassword(payload.password.trim()));
    }

    this.profiles.set(userId, profile);
    this.stats.set(userId, initialStats);
    this.personalRecords.set(userId, []);

    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();

    return {
      success: true,
      account,
      profile,
      stats: initialStats,
      personalRecords: [],
      sessionToken,
    };
  }

  public login(payload: LoginPayload): AuthResponse {
    const rawKey = (payload.driverTagOrEmail || '').trim();
    const key = rawKey.toLowerCase();
    let userId = this.tagToUserId.get(key) || this.emailToUserId.get(key);

    if (!userId) {
      // Direct lookup fallback across users in case of formatting or tag variations
      for (const user of this.users.values()) {
        if (
          user.driverTag.trim().toLowerCase() === key ||
          (user.email && user.email.trim().toLowerCase() === key)
        ) {
          userId = user.id;
          break;
        }
      }
    }

    if (!userId) {
      return { success: false, message: 'Driver tag or email not found.' };
    }

    const account = this.users.get(userId);
    if (!account) {
      return { success: false, message: 'Account not found.' };
    }

    const storedPassword = this.passwords.get(userId);
    let authenticated = false;

    if (payload.verificationCode) {
      authenticated = this.verifyEmail(account.email, payload.verificationCode);
      if (authenticated) {
        account.emailVerified = true;
      }
    } else if (storedPassword && payload.password) {
      authenticated = this.verifyPassword(payload.password.trim(), storedPassword);
    }

    if (!authenticated) {
      return {
        success: false,
        message: storedPassword
          ? 'Invalid password. (Or log in with a 6-digit email verification code)'
          : 'Invalid or expired email verification code.',
      };
    }

    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();

    return {
      success: true,
      account,
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || [],
      sessionToken,
    };
  }

  public getAccountBySession(token: string): AuthResponse {
    if (!token || this.revokedTokens.has(token)) {
      return { success: false, message: 'Invalid or expired session token.' };
    }
    let userId = this.sessions.get(token);

    // Stateless HMAC rehydration across Vercel serverless cold starts
    if (!userId) {
      const restored = this.verifyAndExtractTokenAccount(token);
      if (restored) {
        userId = restored.id;
        if (!this.users.has(userId)) {
          this.users.set(userId, restored);
          this.tagToUserId.set(restored.driverTag.trim().toLowerCase(), userId);
          if (!restored.isGuest && restored.email) {
            this.emailToUserId.set(restored.email.trim().toLowerCase(), userId);
          }
          this.profiles.set(userId, {
            userId,
            driverTag: restored.driverTag,
            displayName: restored.displayName,
            countryCode: restored.countryCode,
            avatarColor: restored.avatarColor,
            preferredUnits: restored.preferredUnits,
            isDeveloper: restored.isDeveloper,
            joinedDate: restored.createdAt,
          });
          this.stats.set(userId, {
            userId,
            driverTag: restored.driverTag,
            totalDistanceKm: 0,
            totalLapsCompleted: 0,
            cleanLapsCompleted: 0,
            cleanLapRatio: 100,
            favoriteVehicle: 'Porsche 911 RSR-19 (992)',
            favoriteLivery: 'Rexy Green #80',
            totalFlightTimeSeconds: 0,
            maxTopSpeedKmh: 0,
            lastActive: Date.now(),
            vehiclesDriven: {},
            liveriesUsed: {},
          });
          this.personalRecords.set(userId, []);
        }
        this.sessions.set(token, userId);
      }
    }

    if (!userId) {
      return { success: false, message: 'Invalid or expired session token.' };
    }
    const account = this.users.get(userId);
    if (!account) {
      return { success: false, message: 'User not found.' };
    }
    return {
      success: true,
      account,
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || [],
      sessionToken: token,
    };
  }

  public claimGuestAccount(payload: ClaimGuestPayload): AuthResponse {
    const guestKey = payload.guestTag.trim().toLowerCase();
    const guestUserId = this.tagToUserId.get(guestKey);

    const cleanNewTag = payload.newDriverTag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');

    const tagValidation = validateDriverTag(payload.newDriverTag, payload.email, this.authorizedShortTags);
    if (!tagValidation.valid) {
      return { success: false, message: tagValidation.message || 'Invalid driver tag.' };
    }

    if (payload.displayName) {
      const nameValidation = validateDisplayName(payload.displayName);
      if (!nameValidation.valid) {
        return { success: false, message: nameValidation.message || 'Invalid display name.' };
      }
    }

    const newTagKey = cleanNewTag.toLowerCase();
    if (newTagKey !== guestKey && this.tagToUserId.has(newTagKey)) {
      return { success: false, message: `Driver tag "${cleanNewTag}" is already taken.` };
    }

    const emailKey = payload.email.trim().toLowerCase();
    if (this.emailToUserId.has(emailKey)) {
      return { success: false, message: `Email "${payload.email}" is already registered.` };
    }

    let userId = guestUserId;
    let existingStats: DriverStats | undefined;
    let existingRecords: PersonalRecord[] = [];

    if (userId) {
      existingStats = this.stats.get(userId);
      existingRecords = this.personalRecords.get(userId) || [];
      // Remove old tag index
      this.tagToUserId.delete(guestKey);
    } else {
      userId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    }

    const isDev = isDeveloperTag(cleanNewTag, payload.email);
    const countryCode = (payload.countryCode || 'GLOBAL').toUpperCase();
    const isEmailVerified = isDev || (payload.verificationCode ? this.verifyEmail(payload.email, payload.verificationCode) : false);

    const now = Date.now();
    const account: UserAccount = {
      id: userId,
      driverTag: cleanNewTag,
      email: payload.email,
      emailVerified: isEmailVerified,
      displayName: payload.displayName || cleanNewTag,
      countryCode,
      avatarColor: payload.avatarColor || (isDev ? '#f59e0b' : '#10b981'),
      preferredUnits: payload.preferredUnits || 'km/h',
      isGuest: false,
      isDeveloper: isDev,
      createdAt: now,
    };

    const profile: DriverProfile = {
      userId,
      driverTag: cleanNewTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      preferredUnits: account.preferredUnits,
      isDeveloper: isDev,
      joinedDate: now,
    };

    const stats: DriverStats = existingStats
      ? { ...existingStats, userId, driverTag: cleanNewTag, lastActive: now }
      : {
          userId,
          driverTag: cleanNewTag,
          totalDistanceKm: 0,
          totalLapsCompleted: 0,
          cleanLapsCompleted: 0,
          cleanLapRatio: 100,
          favoriteVehicle: 'Porsche 911 RSR-19 (992)',
          favoriteLivery: 'Rexy Green #80',
          totalFlightTimeSeconds: 0,
          maxTopSpeedKmh: 0,
          lastActive: now,
          vehiclesDriven: {},
          liveriesUsed: {},
        };

    this.users.set(userId, account);
    this.tagToUserId.set(newTagKey, userId);
    this.emailToUserId.set(emailKey, userId);
    if (payload.password) {
      this.passwords.set(userId, this.hashPassword(payload.password.trim()));
    }

    this.profiles.set(userId, profile);
    this.stats.set(userId, stats);
    this.personalRecords.set(userId, existingRecords);

    // Update driver tag across existing leaderboard submissions
    for (const [circuitId, entries] of this.leaderboards.entries()) {
      let modified = false;
      for (const entry of entries) {
        if (entry.id.startsWith(userId)) {
          entry.driverTag = cleanNewTag;
          entry.displayName = account.displayName;
          entry.countryCode = account.countryCode;
          entry.avatarColor = account.avatarColor;
          modified = true;
        }
      }
      if (modified) {
        this.leaderboards.set(circuitId, entries);
      }
    }

    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();

    return {
      success: true,
      account,
      profile,
      stats,
      personalRecords: existingRecords,
      sessionToken,
    };
  }

  // ==========================================
  // DRIVER ACTIVITY & TELEMETRY STATS
  // ==========================================

  public updateDriverActivity(
    driverTag: string,
    deltaKm: number,
    lapCompleted: boolean,
    isCleanLap: boolean,
    vehicleId: string,
    liveryName: string,
    flightTimeDeltaSeconds: number,
    currentSpeedKmh: number
  ): DriverStats | null {
    const key = driverTag.trim().toLowerCase();
    const userId = this.tagToUserId.get(key);
    if (!userId) return null;

    const stats = this.stats.get(userId);
    if (!stats) return null;

    stats.totalDistanceKm = Math.round((stats.totalDistanceKm + deltaKm) * 100) / 100;
    stats.totalFlightTimeSeconds = Math.round((stats.totalFlightTimeSeconds + flightTimeDeltaSeconds) * 10) / 10;
    if (currentSpeedKmh > stats.maxTopSpeedKmh) {
      stats.maxTopSpeedKmh = Math.round(currentSpeedKmh * 10) / 10;
    }

    if (lapCompleted) {
      stats.totalLapsCompleted += 1;
      if (isCleanLap) {
        stats.cleanLapsCompleted += 1;
      }
      stats.cleanLapRatio = Math.round((stats.cleanLapsCompleted / stats.totalLapsCompleted) * 100);
    }

    // Vehicle usage tracking
    if (vehicleId) {
      stats.vehiclesDriven[vehicleId] = (stats.vehiclesDriven[vehicleId] || 0) + deltaKm;
      let topVehicle = stats.favoriteVehicle;
      let maxDist = 0;
      for (const [vId, d] of Object.entries(stats.vehiclesDriven)) {
        if (d > maxDist) {
          maxDist = d;
          topVehicle = vId;
        }
      }
      stats.favoriteVehicle = topVehicle;
    }

    // Livery usage tracking
    if (liveryName) {
      stats.liveriesUsed[liveryName] = (stats.liveriesUsed[liveryName] || 0) + 1;
      let topLivery = stats.favoriteLivery;
      let maxCount = 0;
      for (const [lName, c] of Object.entries(stats.liveriesUsed)) {
        if (c > maxCount) {
          maxCount = c;
          topLivery = lName;
        }
      }
      stats.favoriteLivery = topLivery;
    }

    stats.lastActive = Date.now();
    this.stats.set(userId, stats);
    this.saveToDisk();
    return stats;
  }

  public getDriverProfile(driverTag: string): {
    account?: UserAccount;
    profile?: DriverProfile;
    stats?: DriverStats;
    personalRecords?: PersonalRecord[];
  } | null {
    const key = driverTag.trim().toLowerCase();
    const userId = this.tagToUserId.get(key);
    if (!userId) return null;

    return {
      account: this.users.get(userId),
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || [],
    };
  }

  // ==========================================
  // SERVERLESS ANTI-CHEAT & LAP SUBMISSION
  // ==========================================

  public submitLap(submission: LapSubmissionPayload): LapSubmissionResult {
    const tagKey = submission.driverTag.trim().toLowerCase();
    let userId = this.tagToUserId.get(tagKey);

    // Auto-create guest user if not yet known
    if (!userId) {
      const reg = this.register({ driverTag: submission.driverTag, email: '' }, true);
      if (!reg.account) {
        return { accepted: false, reason: 'Could not register guest driver.', newPersonalBest: false, newWorldRecord: false };
      }
      userId = reg.account.id;
    }

    const account = this.users.get(userId)!;
    const circuitId = (submission.circuitId || 'nordschleife').toLowerCase();
    const bounds = CIRCUIT_HOMOLOGATION[circuitId];
    if (!bounds) {
      return {
        accepted: false,
        reason: 'Anti-Cheat: Unknown circuit.',
        newPersonalBest: false,
        newWorldRecord: false,
      };
    }

    // 1. Clean Lap Integrity Check
    if (!submission.isLapValid) {
      return {
        accepted: false,
        reason: 'Anti-Cheat: Lap is marked invalid (wall collision, cut track, or recovery respawn).',
        newPersonalBest: false,
        newWorldRecord: false,
      };
    }

    // 2. Circuit-specific monotonic sector timing verification
    if (bounds.sectorCount === 0) {
      return {
        accepted: false,
        reason: 'Anti-Cheat: This circuit does not support timed lap submissions.',
        newPersonalBest: false,
        newWorldRecord: false,
      };
    }
    if (
      !submission.sectorSplitsMs ||
      submission.sectorSplitsMs.length !== bounds.sectorCount ||
      submission.sectorSplitsMs.some((sectorMs) => !Number.isFinite(sectorMs) || sectorMs <= 0)
    ) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Expected ${bounds.sectorCount} positive sector checkpoint splits for ${bounds.name}.`,
        newPersonalBest: false,
        newWorldRecord: false,
      };
    }

    const sectorSum = submission.sectorSplitsMs.reduce((sum, s) => sum + s, 0);
    const sectorDelta = Math.abs(sectorSum - submission.totalLapTimeMs);
    // Allow up to 50ms floating-point delta between split timer summation and total lap elapsed
    if (sectorDelta > 50) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Sector timing non-monotonic. Sum of sectors (${sectorSum.toFixed(1)}ms) does not equal total lap time (${submission.totalLapTimeMs.toFixed(1)}ms). Delta: ${sectorDelta.toFixed(1)}ms.`,
        newPersonalBest: false,
        newWorldRecord: false,
      };
    }

    // 3. Homologation Physical Boundary Envelope Check
    if (bounds) {
      if (submission.totalLapTimeMs < bounds.minPlausibleLapTimeMs) {
        return {
          accepted: false,
          reason: `Anti-Cheat: Lap time (${(submission.totalLapTimeMs / 1000).toFixed(2)}s) exceeds physical minimum homologation threshold (${(bounds.minPlausibleLapTimeMs / 1000).toFixed(2)}s) for ${bounds.name}.`,
          newPersonalBest: false,
          newWorldRecord: false,
        };
      }

      // Check average speed
      let circuitLengthKm = 20.832;
      if (circuitId === '24h') circuitLengthKm = 25.378;
      else if (circuitId === 'gp_strecke') circuitLengthKm = 5.148;
      else if (circuitId === 'proving_ground') circuitLengthKm = 6.000;

      const lapHours = submission.totalLapTimeMs / (1000 * 3600);
      const avgSpeedKmh = circuitLengthKm / lapHours;
      if (avgSpeedKmh > bounds.maxPlausibleAverageSpeedKmh) {
        return {
          accepted: false,
          reason: `Anti-Cheat: Average speed (${avgSpeedKmh.toFixed(1)} km/h) exceeds physical limit (${bounds.maxPlausibleAverageSpeedKmh} km/h).`,
          newPersonalBest: false,
          newWorldRecord: false,
        };
      }
    }

    // 4. Physical Vehicle Top Speed Check
    if (submission.topSpeedKmh > 350.0) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Recorded top speed (${submission.topSpeedKmh.toFixed(1)} km/h) exceeds homologated speed envelope.`,
        newPersonalBest: false,
        newWorldRecord: false,
      };
    }

    // 5. Ghost Keyframe Trajectory Monotonicity (if submitted)
    if (submission.ghostTrajectory && submission.ghostTrajectory.length > 0) {
      const frames = submission.ghostTrajectory;
      if (frames.length < 5) {
        return {
          accepted: false,
          reason: 'Anti-Cheat: Ghost trajectory frame count insufficient for verification.',
          newPersonalBest: false,
          newWorldRecord: false,
        };
      }
      for (let i = 1; i < frames.length; i++) {
        if (frames[i].timeMs < frames[i - 1].timeMs) {
          return {
            accepted: false,
            reason: 'Anti-Cheat: Ghost trajectory contains backwards timestamp regression.',
            newPersonalBest: false,
            newWorldRecord: false,
          };
        }
      }
    }

    // All Anti-Cheat checks passed! Commit to database
    let userRecords = this.personalRecords.get(userId) || [];
    const existingRecIdx = userRecords.findIndex(
      (r) => r.circuitId === circuitId && r.vehicleId === submission.vehicleId && r.weather === submission.weather
    );

    let newPersonalBest = false;
    if (existingRecIdx >= 0) {
      if (submission.totalLapTimeMs < userRecords[existingRecIdx].bestLapTimeMs) {
        userRecords[existingRecIdx].bestLapTimeMs = submission.totalLapTimeMs;
        userRecords[existingRecIdx].sectorSplitsMs = submission.sectorSplitsMs;
        userRecords[existingRecIdx].sectorLayoutVersion = SECTOR_LAYOUT_VERSION;
        userRecords[existingRecIdx].topSpeedKmh = Math.max(userRecords[existingRecIdx].topSpeedKmh, submission.topSpeedKmh);
        userRecords[existingRecIdx].achievedAt = Date.now();
        newPersonalBest = true;
      }
    } else {
      userRecords.push({
        circuitId,
        vehicleId: submission.vehicleId,
        weather: submission.weather,
        bestLapTimeMs: submission.totalLapTimeMs,
        sectorSplitsMs: submission.sectorSplitsMs,
        sectorLayoutVersion: SECTOR_LAYOUT_VERSION,
        topSpeedKmh: submission.topSpeedKmh,
        achievedAt: Date.now(),
      });
      newPersonalBest = true;
    }
    this.personalRecords.set(userId, userRecords);

    // Commit to global leaderboard (strictly ONE personal best entry per driver account per circuit)
    let board = this.leaderboards.get(circuitId) || [];
    const entryId = `${userId}_${circuitId}`;
    const existingEntryIdx = board.findIndex(
      (e) => e.driverTag.toLowerCase() === account.driverTag.toLowerCase() || e.id === entryId || e.id.startsWith(`${userId}_${circuitId}`)
    );

    const vehicleName = submission.vehicleId.includes('rsr')
      ? 'Porsche 911 RSR-19 (992)'
      : submission.vehicleId;

    const newEntry: LeaderboardEntry = {
      rank: 1,
      id: entryId,
      driverTag: account.driverTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      circuitId,
      vehicleId: submission.vehicleId,
      vehicleName,
      vehicleClass: submission.vehicleClass || 'GTE',
      weather: submission.weather || 'clear',
      inputCategory: submission.inputCategory || 'keyboard',
      lapTimeMs: submission.totalLapTimeMs,
      lapTimeFormatted: formatLapTime(submission.totalLapTimeMs),
      deltaToLeaderMs: 0,
      sectorSplitsMs: submission.sectorSplitsMs,
      sectorLayoutVersion: SECTOR_LAYOUT_VERSION,
      topSpeedKmh: submission.topSpeedKmh,
      timestamp: Date.now(),
      hasGhostTrajectory: !!(submission.ghostTrajectory && submission.ghostTrajectory.length > 0),
    };

    if (existingEntryIdx >= 0) {
      if (submission.totalLapTimeMs < board[existingEntryIdx].lapTimeMs) {
        board[existingEntryIdx] = newEntry;
      }
    } else {
      board.push(newEntry);
    }

    // Sort leaderboard ascending by lap time
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);

    // Recalculate ranks & deltas
    const leaderTime = board[0].lapTimeMs;
    board.forEach((entry, idx) => {
      entry.rank = idx + 1;
      entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
    });

    this.leaderboards.set(circuitId, board);

    const updatedEntry = board.find((e) => e.id === entryId);
    const leaderboardRank = updatedEntry ? updatedEntry.rank : 1;
    const isWorldRecord = leaderboardRank === 1;

    // If new World Record, persist active WR ghost trajectory
    if (isWorldRecord && submission.ghostTrajectory && submission.ghostTrajectory.length > 0) {
      const wrKey = `${circuitId}_${submission.vehicleClass || 'GTE'}_${submission.weather || 'clear'}`;
      this.wrGhosts.set(wrKey, submission.ghostTrajectory);
    }

    this.saveToDisk();

    return {
      accepted: true,
      newPersonalBest,
      newWorldRecord: isWorldRecord,
      leaderboardRank,
      deltaToLeaderMs: updatedEntry ? updatedEntry.deltaToLeaderMs : 0,
      entry: updatedEntry,
    };
  }

  // ==========================================
  // MULTI-DIMENSIONAL LEADERBOARD QUERIES
  // ==========================================

  public queryLeaderboard(filter: LeaderboardFilter): {
    total: number;
    entries: LeaderboardEntry[];
  } {
    const circuitId = (filter.circuitId || 'nordschleife').toLowerCase();
    let board = this.leaderboards.get(circuitId) || [];

    // Filter by vehicle class
    if (filter.vehicleClass && filter.vehicleClass !== 'all') {
      const targetClass = filter.vehicleClass.toLowerCase();
      board = board.filter((e) => e.vehicleClass.toLowerCase() === targetClass);
    }

    // Filter by weather
    if (filter.weather && filter.weather !== 'all') {
      const targetWeather = filter.weather.toLowerCase();
      board = board.filter((e) => e.weather.toLowerCase() === targetWeather);
    }

    // Filter by input category (gyro, keyboard, wheel)
    if (filter.inputCategory && filter.inputCategory !== 'all') {
      board = board.filter((e) => e.inputCategory === filter.inputCategory);
    }

    // Recalculate filtered ranks and delta to filtered leader
    if (board.length > 0) {
      const filteredLeaderTime = board[0].lapTimeMs;
      board = board.map((entry, idx) => ({
        ...entry,
        rank: idx + 1,
        deltaToLeaderMs: Math.round(entry.lapTimeMs - filteredLeaderTime),
      }));
    }

    const total = board.length;
    const offset = filter.offset || 0;
    const limit = Math.min(filter.limit || 25, 25);
    const paged = board.slice(offset, offset + limit);

    return { total, entries: paged };
  }

  // ==========================================
  // WORLD RECORD GHOST RETRIEVAL
  // ==========================================

  public getWorldRecordGhost(
    circuitId: string,
    vehicleClass = 'GTE',
    weather = 'clear'
  ): {
    hasGhost: boolean;
    circuitId: string;
    vehicleClass: string;
    weather: string;
    lapTimeMs: number;
    driverTag: string;
    keyframes: GhostKeyframePayload[];
  } | null {
    const cid = circuitId.toLowerCase();
    const wrKey = `${cid}_${vehicleClass}_${weather}`;
    let frames = this.wrGhosts.get(wrKey);

    // Fallback to any ghost for this circuit if exact class/weather not found
    if (!frames || frames.length === 0) {
      for (const [key, f] of this.wrGhosts.entries()) {
        if (key.startsWith(cid) && f.length > 0) {
          frames = f;
          break;
        }
      }
    }

    if (!frames || frames.length === 0) {
      return null;
    }

    // Find corresponding leaderboard entry
    const board = this.leaderboards.get(cid) || [];
    const leader = board[0];

    return {
      hasGhost: true,
      circuitId: cid,
      vehicleClass,
      weather,
      lapTimeMs: leader ? leader.lapTimeMs : (frames[frames.length - 1]?.timeMs || 0),
      driverTag: leader ? leader.driverTag : '',
      keyframes: frames,
    };
  }

  // ==========================================
  // AUTOMATED PHONE CONTROLLER DEVICE PAIRING
  // ==========================================

  public createPairingSession(driverTag: string, hostIp = 'localhost'): SessionPairingToken {
    const cleanTag = driverTag.trim().toUpperCase();
    let pairToken = '';
    for (let attempt = 0; attempt < 1000; attempt++) {
      const candidate = Math.floor(100000 + Math.random() * 900000).toString();
      if (!this.pairingTokens.has(candidate)) {
        pairToken = candidate;
        break;
      }
    }
    if (!pairToken) {
      throw new Error('Unable to allocate a unique pairing token.');
    }
    const now = Date.now();
    const tokenObj: SessionPairingToken = {
      pairToken,
      driverTag: cleanTag,
      hostIp,
      createdAt: now,
      expiresAt: now + 15 * 60 * 1000, // 15 minutes validity
      paired: false,
    };

    this.pairingTokens.set(pairToken, tokenObj);
    return tokenObj;
  }

  public verifyPairingSession(pairToken: string, driverTag?: string): {
    success: boolean;
    tokenObj?: SessionPairingToken;
    message?: string;
  } {
    const tokenObj = this.pairingTokens.get(pairToken);
    if (!tokenObj) {
      return { success: false, message: 'Invalid pairing token.' };
    }

    if (Date.now() > tokenObj.expiresAt) {
      this.pairingTokens.delete(pairToken);
      return { success: false, message: 'Pairing token has expired.' };
    }

    if (driverTag && tokenObj.driverTag !== driverTag.trim().toUpperCase()) {
      return { success: false, message: 'Driver tag does not match host pairing session.' };
    }

    tokenObj.paired = true;
    this.pairingTokens.set(pairToken, tokenObj);
    return { success: true, tokenObj };
  }

  public checkPairingStatus(pairToken: string): {
    paired: boolean;
    driverTag?: string;
    expiresAt?: number;
  } {
    const tokenObj = this.pairingTokens.get(pairToken);
    if (!tokenObj) return { paired: false };
    if (Date.now() > tokenObj.expiresAt) {
      this.pairingTokens.delete(pairToken);
      return { paired: false };
    }
    return {
      paired: tokenObj.paired,
      driverTag: tokenObj.driverTag,
      expiresAt: tokenObj.expiresAt,
    };
  }

  // ==========================================
  // EMERGENCY PHASE II-A: SERVERLESS WEBRTC SIGNALING
  // ==========================================

  public joinSignalRoom(
    roomCode: string,
    peerId: string,
    driverTag = 'RSR_RACER',
    isHost = false
  ): {
    success: boolean;
    inProgress?: boolean;
    message?: string;
    roomCode: string;
    peerId: string;
    isHost: boolean;
    activePeers: string[];
    circuit: string;
    sessionStage: string;
    lapCount: number;
    collisionEnabled: boolean;
    maxDrivers: number;
    isPublic: boolean;
  } {
    const code = (roomCode || '4821').trim().toUpperCase();
    let room = this.signalRooms.get(code);
    const now = Date.now();

    if (!room) {
      room = {
        roomCode: code,
        circuit: 'nordschleife',
        sessionStage: 'lobby',
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: new Map(),
        peerInboxes: new Map(),
        lastActivity: now,
      };
      this.signalRooms.set(code, room);
    }

    room.lastActivity = now;

    // Reject joining a session in progress (anti-disruption policy)
    if (room.sessionStage && room.sessionStage !== 'lobby' && !room.peers.has(peerId)) {
      return {
        success: false,
        inProgress: true,
        message: `Session is currently in progress (${room.sessionStage.toUpperCase()}). Please wait for the host to restart or finish the race.`,
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic,
      };
    }

    // Purge ghost peers inactive for > 3.5 seconds (except the calling peer)
    for (const [id, peer] of room.peers.entries()) {
      if (id !== peerId && now - peer.lastSeen > 3500) {
        room.peers.delete(id);
        room.peerInboxes.delete(id);
      }
    }

    // Determine host status: if no host exists or caller isHost, establish host
    const hostPeer = Array.from(room.peers.values()).find((p) => p.isHost);
    const existingPeer = room.peers.get(peerId);
    if (isHost && hostPeer && hostPeer.peerId !== peerId) {
      return {
        success: false,
        message: 'That room code is already in use. Generate another room or join as a driver.',
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic,
      };
    }
    if (!existingPeer && room.peers.size >= room.maxDrivers) {
      return {
        success: false,
        message: `This room is full (${room.maxDrivers} drivers).`,
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic,
      };
    }

    // Determine host status: if no host exists or caller isHost, establish host
    const hostExists = Array.from(room.peers.values()).some((p) => p.isHost);
    const actualHost = existingPeer?.isHost || isHost || !hostExists;

    room.peers.set(peerId, {
      peerId,
      driverTag,
      isHost: actualHost,
      lastSeen: now,
    });

    if (!room.peerInboxes.has(peerId)) {
      room.peerInboxes.set(peerId, []);
    }

    // Notify other peers in the room
    const existingPeers: string[] = [];
    for (const otherPeerId of room.peers.keys()) {
      if (otherPeerId !== peerId) {
        existingPeers.push(otherPeerId);
        const inbox = room.peerInboxes.get(otherPeerId);
        if (inbox) {
          inbox.push({
            id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
            roomCode: code,
            from: peerId,
            to: otherPeerId,
            type: 'peer_joined',
            payload: { peerId, driverTag, isHost: actualHost },
            timestamp: now,
          });
        }
      }
    }

    return {
      success: true,
      roomCode: code,
      peerId,
      isHost: actualHost,
      activePeers: existingPeers,
      circuit: room.circuit,
      sessionStage: room.sessionStage,
      lapCount: room.lapCount,
      collisionEnabled: room.collisionEnabled,
      maxDrivers: room.maxDrivers,
        isPublic: room.isPublic,
    };
  }

  public sendSignalMessage(
    roomCode: string,
    from: string,
    to: string | undefined,
    type: string,
    payload: any
  ): { success: boolean; deliveredTo: number } {
    const code = (roomCode || '').trim().toUpperCase();
    let room = this.signalRooms.get(code);
    if (!room) {
      room = {
        roomCode: code,
        circuit: 'nordschleife',
        sessionStage: 'lobby',
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: new Map(),
        peerInboxes: new Map(),
        lastActivity: Date.now(),
      };
      this.signalRooms.set(code, room);
    }

    const now = Date.now();
    room.lastActivity = now;

    const sender = room.peers.get(from);
    const canControlSession = !!sender?.isHost;
    const config = payload?.config ?? payload;

    // Update room configuration state if config payload
    if (type === 'lobby_config_update' && config && canControlSession) {
      if (config.circuit) room.circuit = config.circuit;
      if (typeof config.lapCount === 'number') room.lapCount = config.lapCount;
      if (typeof config.collisionEnabled === 'boolean') room.collisionEnabled = config.collisionEnabled;
      if (typeof config.isPublic === 'boolean') room.isPublic = config.isPublic;
      if (typeof config.maxDrivers === 'number') {
        room.maxDrivers = Math.max(room.peers.size, Math.max(2, Math.min(16, Math.floor(config.maxDrivers))));
      }
      if (config.sessionStage) room.sessionStage = config.sessionStage;
    } else if (type === 'race_start_qualifying' && canControlSession) {
      room.sessionStage = 'qualifying';
    } else if (type === 'race_start_launch' && canControlSession) {
      room.sessionStage = 'race';
    } else if (type === 'lobby_stage_reset' && canControlSession) {
      room.sessionStage = 'lobby';
    }

    const msg: ServerlessSignalMessage = {
      id: `msg_${now}_${Math.random().toString(36).substring(2, 8)}`,
      roomCode: code,
      from,
      to,
      type,
      payload,
      timestamp: now,
    };

    let count = 0;
    if (to && to !== 'all') {
      let inbox = room.peerInboxes.get(to);
      if (!inbox) {
        inbox = [];
        room.peerInboxes.set(to, inbox);
      }
      inbox.push(msg);
      count++;
    } else {
      // Broadcast to all other peers in room
      for (const [peerId, inbox] of room.peerInboxes.entries()) {
        if (peerId !== from) {
          inbox.push(msg);
          count++;
        }
      }
    }

    return { success: true, deliveredTo: count };
  }

  private ensureSignalHost(room: ServerlessSignalRoom): string | null {
    const existingHost = Array.from(room.peers.values()).find((peer) => peer.isHost);
    if (existingHost) return existingHost.peerId;

    const nextHost = room.peers.values().next().value as { peerId: string; isHost: boolean } | undefined;
    if (!nextHost) return null;
    nextHost.isHost = true;
    const now = Date.now();
    for (const inbox of room.peerInboxes.values()) {
      inbox.push({
        id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
        roomCode: room.roomCode,
        from: nextHost.peerId,
        to: '',
        type: 'host_changed',
        payload: { hostPeerId: nextHost.peerId },
        timestamp: now,
      });
    }
    return nextHost.peerId;
  }

  public leaveSignalRoom(roomCode: string, peerId: string): { success: boolean; remainingPeers: number } {
    const code = (roomCode || '').trim().toUpperCase();
    const room = this.signalRooms.get(code);
    if (!room) return { success: true, remainingPeers: 0 };

    room.peers.delete(peerId);
    room.peerInboxes.delete(peerId);

    const now = Date.now();
    room.lastActivity = now;

    // Broadcast departure notice to all remaining peers
    for (const [otherId, inbox] of room.peerInboxes.entries()) {
      inbox.push({
        id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
        roomCode: code,
        from: peerId,
        to: otherId,
        type: 'webrtc_peer_left',
        payload: { peerId },
        timestamp: now,
      });
    }

    if (room.peers.size === 0) {
      this.signalRooms.delete(code);
      return { success: true, remainingPeers: 0 };
    }

    this.ensureSignalHost(room);
    return { success: true, remainingPeers: room.peers.size };
  }

  public pollSignalMessages(
    roomCode: string,
    peerId: string
  ): {
    success: boolean;
    messages: ServerlessSignalMessage[];
    activePeers: string[];
    circuit?: string;
    sessionStage?: string;
    lapCount?: number;
    collisionEnabled?: boolean;
    maxDrivers?: number;
    isPublic?: boolean;
  } {
    const code = (roomCode || '').trim().toUpperCase();
    let room = this.signalRooms.get(code);
    if (!room) {
      room = {
        roomCode: code,
        circuit: 'nordschleife',
        sessionStage: 'lobby',
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: new Map(),
        peerInboxes: new Map(),
        lastActivity: Date.now(),
      };
      this.signalRooms.set(code, room);
    }

    const now = Date.now();
    room.lastActivity = now;

    let peer = room.peers.get(peerId);
    if (!peer) {
      return {
        success: false,
        messages: [],
        activePeers: Array.from(room.peers.keys()),
      };
    }
    peer.lastSeen = now;

    // Prune stale ghost peers who have not polled within 8000ms
    for (const [pid, p] of room.peers.entries()) {
      if (pid !== peerId && now - p.lastSeen > 8000) {
        room.peers.delete(pid);
        room.peerInboxes.delete(pid);
        // Broadcast departure notice to remaining peers
        for (const [otherId, otherInbox] of room.peerInboxes.entries()) {
          otherInbox.push({
            id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
            roomCode: code,
            from: pid,
            to: otherId,
            type: 'webrtc_peer_left',
            payload: { peerId: pid },
            timestamp: now,
          });
        }
      }
    }

    this.ensureSignalHost(room);

    let inbox = room.peerInboxes.get(peerId);
    if (!inbox) {
      inbox = [];
      room.peerInboxes.set(peerId, inbox);
    }
    const messages = [...inbox];
    inbox.length = 0; // Drain messages atomically

    const activePeers = Array.from(room.peers.keys()).filter((id) => id !== peerId);

    return {
      success: true,
      messages,
      activePeers,
      circuit: room.circuit,
      sessionStage: room.sessionStage,
      lapCount: room.lapCount,
      collisionEnabled: room.collisionEnabled,
      maxDrivers: room.maxDrivers,
      isPublic: room.isPublic,
    };
  }

  public getSignalRoomInfo(roomCode: string): ServerlessSignalRoom | null {
    const code = (roomCode || '').trim().toUpperCase();
    return this.signalRooms.get(code) || null;
  }

  public listPublicSignalRooms(): Array<{
    roomCode: string;
    hostTag: string;
    circuit: string;
    lapCount: number;
    driverCount: number;
    maxDrivers: number;
  }> {
    const now = Date.now();
    return Array.from(this.signalRooms.values())
      .filter((room) =>
        room.isPublic &&
        room.peers.size > 0 &&
        now - room.lastActivity < 30000 &&
        (room.sessionStage === 'lobby' || room.sessionStage === 'paddock')
      )
      .map((room) => {
        const host = Array.from(room.peers.values()).find((peer) => peer.isHost);
        return {
          roomCode: room.roomCode,
          hostTag: host?.driverTag || 'HOST',
          circuit: room.circuit,
          lapCount: room.lapCount,
          driverCount: room.peers.size,
          maxDrivers: room.maxDrivers,
        };
      })
      .sort((a, b) => a.roomCode.localeCompare(b.roomCode));
  }

  // ==========================================
  // DIRECT PHONE-TO-DESKTOP WEBRTC PAIRING SIGNALING
  // ==========================================

  public sendPairSignal(
    pairToken: string,
    from: 'host' | 'controller',
    type: string,
    payload: any
  ): { success: boolean; message?: string } {
    const token = (pairToken || '').trim();
    if (!token) return { success: false, message: 'Missing pairing token.' };

    const now = Date.now();
    this.pruneStalePairSignals(now);

    let session = this.pairSignals.get(token);
    if (!session) {
      session = { hostInbox: [], controllerInbox: [], lastActivity: now };
      this.pairSignals.set(token, session);
    }
    session.lastActivity = now;

    const msg: PairSignalMessage = { type, payload, timestamp: now };
    const inbox = from === 'host' ? session.controllerInbox : session.hostInbox;
    inbox.push(msg);
    if (inbox.length > 64) {
      inbox.splice(0, inbox.length - 64);
    }

    return { success: true };
  }

  public pollPairSignal(
    pairToken: string,
    role: 'host' | 'controller'
  ): { success: boolean; messages: PairSignalMessage[] } {
    const token = (pairToken || '').trim();
    const now = Date.now();
    this.pruneStalePairSignals(now);

    const session = this.pairSignals.get(token);
    if (!session) return { success: true, messages: [] };

    session.lastActivity = now;
    const inbox = role === 'host' ? session.hostInbox : session.controllerInbox;
    const messages = [...inbox];
    inbox.length = 0; // Drain messages

    return { success: true, messages };
  }

  private pruneStalePairSignals(now: number): void {
    const maxAgeMs = 10 * 60 * 1000;
    for (const [key, session] of this.pairSignals.entries()) {
      if (now - session.lastActivity > maxAgeMs) {
        this.pairSignals.delete(key);
      }
    }
  }

}

// Global singleton instance for the server runtime with disk persistence enabled
export const globalDriverDatabase = new DriverDatabase({ enablePersistence: true });
