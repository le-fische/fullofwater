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
  computeLapAverageSpeedKmh,
  isDeveloperTag,
  normalizeLeaderboardClassBucket,
} from '../../common/auth/driver-types';
import {
  validateDriverTag,
  validateDisplayName,
  DEVELOPER_EMAIL,
} from '../../common/auth/moderation';
import { SECTOR_LAYOUT_VERSION } from '../../common/track-sectors';
import { VehicleRegistry } from '../../common/vehicle-registry';
import { CarSetup } from '../../common/types';
import {
  SavedCarSetupPreset,
  sanitizeCarSetup,
  validateSetupPresetName,
} from '../../common/car-setup';
import {
  AdminAction,
  AdminDiagnostics,
  AdminDriverRow,
  AdminGhostSummary,
  AdminOverview,
  AdminRoomRow,
  AdminTimeRow,
  AuditLogEntry,
  ChatMessage,
  CheckoutReceipt,
  CheckoutRequest,
  COSMETIC_CATALOG,
  COSMETICS_BY_ID,
  CurrencyCode,
  CurrencyLedgerEntry,
  CustomizationLoadout,
  InventoryEntry,
  LedgerReason,
  Membership,
  SocialAccountState,
  Wallet,
  getCosmetic,
} from '../../common/auth/social-types';
import type { SharedAccountSnapshot } from '../account-store';

const MAX_CREDITED_DISTANCE_KM_PER_REQUEST = 5;
const SIGNAL_STALE_PEER_MS = 65_000;
const VALID_SIGNAL_STAGES = new Set(['lobby', 'paddock', 'qualifying', 'race']);

function resolveSessionSecret(): string {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) return explicit;
  const seed = [
    process.env.VERCEL_PROJECT_ID || '',
    process.env.VERCEL_PROJECT_PRODUCTION_URL || '',
    process.env.VERCEL_GIT_REPO_ID || '',
    process.env.VERCEL_ORG_ID || '',
    'fow-local-dev-session-secret-v1',
  ].join('|');
  return crypto.createHash('sha256').update(`${seed}|fow-session-hmac-v2`).digest('hex');
}

function normalizeClassKey(vehicleClass?: string): string {
  const clean = (vehicleClass || 'GTE').trim().toLowerCase();
  return clean || 'gte';
}

export interface SignalRoomConfigPatch {
  circuit?: string;
  lapCount?: number;
  collisionEnabled?: boolean;
  maxDrivers?: number;
  isPublic?: boolean;
  sessionStage?: string;
}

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

  private wallets = new Map<string, Wallet>();
  private ledgers = new Map<string, CurrencyLedgerEntry[]>();
  private inventories = new Map<string, InventoryEntry[]>();
  private loadouts = new Map<string, CustomizationLoadout>();
  private memberships = new Map<string, Membership>();
  private chatMessages: ChatMessage[] = [];
  private auditLogs: AuditLogEntry[] = [];
  private chatMutes = new Map<string, number>();
  private testOrders = new Map<string, CheckoutReceipt & { userId: string; createdAt: number }>();
  private carSetups = new Map<string, SavedCarSetupPreset[]>(); // userId -> presets
  private chatLastSentAt = new Map<string, number>();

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
  private deletedUserIds = new Set<string>();
  private bannedUsers = new Map<string, { reason: string; bannedAt: number; bannedBy: string }>();
  private revokedTokens = new Set<string>();
  private readonly sessionSecret = resolveSessionSecret();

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

  private serializeState() {
    return {
      version: 4,
      users: Array.from(this.users.entries()),
      passwords: Array.from(this.passwords.entries()),
      sessions: Array.from(this.sessions.entries()),
      profiles: Array.from(this.profiles.entries()),
      stats: Array.from(this.stats.entries()),
      personalRecords: Array.from(this.personalRecords.entries()),
      leaderboards: Array.from(this.leaderboards.entries()),
      wrGhosts: Array.from(this.wrGhosts.entries()),
      wallets: Array.from(this.wallets.entries()),
      ledgers: Array.from(this.ledgers.entries()),
      inventories: Array.from(this.inventories.entries()),
      loadouts: Array.from(this.loadouts.entries()),
      memberships: Array.from(this.memberships.entries()),
      chatMessages: this.chatMessages,
      auditLogs: this.auditLogs,
      chatMutes: Array.from(this.chatMutes.entries()),
      testOrders: Array.from(this.testOrders.entries()),
      carSetups: Array.from(this.carSetups.entries()),
      authorizedShortTags: Array.from(this.authorizedShortTags),
      deletedUserIds: Array.from(this.deletedUserIds),
      bannedUsers: Array.from(this.bannedUsers.entries()),
    };
  }

  public exportSharedAccountSnapshot(): SharedAccountSnapshot {
    return {
      version: 1,
      updatedAt: Date.now(),
      users: Array.from(this.users.entries()),
      passwords: Array.from(this.passwords.entries()),
      profiles: Array.from(this.profiles.entries()),
      stats: Array.from(this.stats.entries()),
      personalRecords: Array.from(this.personalRecords.entries()),
      wallets: Array.from(this.wallets.entries()),
      ledgers: Array.from(this.ledgers.entries()),
      inventories: Array.from(this.inventories.entries()),
      loadouts: Array.from(this.loadouts.entries()),
      memberships: Array.from(this.memberships.entries()),
      chatMessages: this.chatMessages.slice(-1000),
      auditLogs: this.auditLogs.slice(0, 500),
      chatMutes: Array.from(this.chatMutes.entries()),
      authorizedShortTags: Array.from(this.authorizedShortTags),
      deletedUserIds: Array.from(this.deletedUserIds),
      bannedUsers: Array.from(this.bannedUsers.entries()),
    };
  }

  public hydrateSharedAccountSnapshot(snapshot: SharedAccountSnapshot): void {
    if (!snapshot || typeof snapshot !== 'object') return;
    if (Array.isArray(snapshot.deletedUserIds)) {
      for (const id of snapshot.deletedUserIds) {
        if (typeof id === 'string' && id) {
          this.deletedUserIds.add(id);
          const u = this.users.get(id);
          if (u) {
            this.tagToUserId.delete(u.driverTag.trim().toLowerCase());
            if (!u.isGuest && u.email) this.emailToUserId.delete(u.email.trim().toLowerCase());
            this.users.delete(id);
            this.profiles.delete(id);
            this.stats.delete(id);
            this.passwords.delete(id);
            this.personalRecords.delete(id);
          }
        }
      }
    }
    if (Array.isArray(snapshot.bannedUsers)) {
      for (const [id, info] of snapshot.bannedUsers) {
        if (id && info && typeof info.reason === 'string') {
          this.bannedUsers.set(id, info);
        }
      }
    }
    if (Array.isArray(snapshot.users)) {
      for (const [id, user] of snapshot.users) {
        if (!id || !user || this.deletedUserIds.has(id)) continue;
        if (!this.users.has(id)) {
          this.users.set(id, user);
          if (user.driverTag) this.tagToUserId.set(String(user.driverTag).trim().toLowerCase(), id);
          if (user.email && !user.isGuest) this.emailToUserId.set(String(user.email).trim().toLowerCase(), id);
        }
      }
    }
    if (Array.isArray(snapshot.passwords)) {
      for (const [id, hash] of snapshot.passwords) {
        if (!this.deletedUserIds.has(id) && !this.passwords.has(id)) this.passwords.set(id, hash);
      }
    }
    if (Array.isArray(snapshot.profiles)) {
      for (const [id, profile] of snapshot.profiles) {
        if (!this.deletedUserIds.has(id) && !this.profiles.has(id)) this.profiles.set(id, profile);
      }
    }
    if (Array.isArray(snapshot.stats)) {
      for (const [id, st] of snapshot.stats) {
        if (!this.deletedUserIds.has(id) && !this.stats.has(id)) this.stats.set(id, st);
      }
    }
    if (Array.isArray(snapshot.personalRecords)) {
      for (const [id, recs] of snapshot.personalRecords) {
        if (!this.deletedUserIds.has(id) && !this.personalRecords.has(id)) this.personalRecords.set(id, recs);
      }
    }
    if (Array.isArray(snapshot.wallets)) {
      for (const [id, wallet] of snapshot.wallets) {
        if (!this.deletedUserIds.has(id) && !this.wallets.has(id)) this.wallets.set(id, wallet);
      }
    }
    if (Array.isArray(snapshot.ledgers)) {
      for (const [id, ledger] of snapshot.ledgers) {
        if (!this.deletedUserIds.has(id) && !this.ledgers.has(id)) this.ledgers.set(id, ledger);
      }
    }
    if (Array.isArray(snapshot.inventories)) {
      for (const [id, inv] of snapshot.inventories) {
        if (!this.deletedUserIds.has(id) && !this.inventories.has(id)) this.inventories.set(id, inv);
      }
    }
    if (Array.isArray(snapshot.loadouts)) {
      for (const [id, loadout] of snapshot.loadouts) {
        if (!this.deletedUserIds.has(id) && !this.loadouts.has(id)) this.loadouts.set(id, loadout);
      }
    }
    if (Array.isArray(snapshot.memberships)) {
      for (const [id, mem] of snapshot.memberships) {
        if (!this.deletedUserIds.has(id) && !this.memberships.has(id)) this.memberships.set(id, mem);
      }
    }
    if (Array.isArray(snapshot.chatMutes)) {
      for (const [id, until] of snapshot.chatMutes) {
        if (!this.deletedUserIds.has(id) && !this.chatMutes.has(id)) this.chatMutes.set(id, until);
      }
    }
    if (Array.isArray(snapshot.chatMessages) && snapshot.chatMessages.length > 0) {
      const byId = new Map<string, ChatMessage>();
      for (const msg of [...snapshot.chatMessages, ...this.chatMessages]) {
        if (msg?.id) byId.set(msg.id, msg);
      }
      this.chatMessages = Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt).slice(-1000);
    }
    if (Array.isArray(snapshot.auditLogs) && snapshot.auditLogs.length > 0) {
      const byId = new Map<string, AuditLogEntry>();
      for (const entry of [...snapshot.auditLogs, ...this.auditLogs]) {
        if (entry?.id) byId.set(entry.id, entry);
      }
      this.auditLogs = Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 500);
    }
    if (Array.isArray(snapshot.authorizedShortTags)) {
      for (const tag of snapshot.authorizedShortTags) {
        if (typeof tag === 'string' && tag.trim()) this.authorizedShortTags.add(tag.trim().toLowerCase());
      }
    }
  }

  public saveToDisk(): void {
    if (!this.enablePersistence || !this.persistPath) return;
    try {
      const data = this.serializeState();
      const dir = path.dirname(this.persistPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {
      if (this.persistPath !== '/tmp/fullofwater-driver-database.json') {
        try {
          this.persistPath = '/tmp/fullofwater-driver-database.json';
          fs.writeFileSync(this.persistPath, JSON.stringify(this.serializeState(), null, 2), 'utf-8');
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
      if (Array.isArray(data.wrGhosts)) {
        this.wrGhosts = new Map(data.wrGhosts);
      }
      if (Array.isArray(data.wallets)) {
        this.wallets = new Map(data.wallets);
      }
      if (Array.isArray(data.ledgers)) {
        this.ledgers = new Map(data.ledgers);
      }
      if (Array.isArray(data.inventories)) {
        this.inventories = new Map(data.inventories);
      }
      if (Array.isArray(data.loadouts)) {
        this.loadouts = new Map(data.loadouts);
      }
      if (Array.isArray(data.memberships)) {
        this.memberships = new Map(data.memberships);
      }
      if (Array.isArray(data.chatMessages)) {
        this.chatMessages = data.chatMessages;
      }
      if (Array.isArray(data.auditLogs)) {
        this.auditLogs = data.auditLogs;
      }
      if (Array.isArray(data.chatMutes)) {
        this.chatMutes = new Map(data.chatMutes);
      }
      if (Array.isArray(data.testOrders)) {
        this.testOrders = new Map(data.testOrders);
      }
      if (Array.isArray(data.carSetups)) {
        this.carSetups = new Map(data.carSetups);
      }
      if (Array.isArray(data.authorizedShortTags)) {
        for (const tag of data.authorizedShortTags) {
          this.authorizedShortTags.add(tag.trim().toLowerCase());
        }
      }
      if (Array.isArray(data.deletedUserIds)) {
        this.deletedUserIds = new Set(data.deletedUserIds.filter((id: unknown) => typeof id === 'string'));
      }
      if (Array.isArray(data.bannedUsers)) {
        this.bannedUsers = new Map(data.bannedUsers);
      }
      this.migratePasswordHashes();
      this.migrateSectorLayouts();
      for (const userId of this.users.keys()) {
        this.ensureSocialState(userId);
      }
      this.saveToDisk();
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
  // COMMUNITY, CUSTOMIZATION, ECONOMY & ADMIN
  // ==========================================

  private ensureSocialState(userId: string): void {
    if (!this.users.has(userId)) return;
    if (!this.wallets.has(userId)) this.wallets.set(userId, { credits: 0, tokens: 0 });
    if (!this.ledgers.has(userId)) this.ledgers.set(userId, []);
    if (!this.inventories.has(userId)) {
      const starters = COSMETIC_CATALOG.filter((item) => item.source === 'starter').map((item) => ({
        cosmeticId: item.id,
        acquiredAt: Date.now(),
        source: item.source,
      }));
      this.inventories.set(userId, starters);
    }
    if (!this.loadouts.has(userId)) {
      this.loadouts.set(userId, { bannerId: 'banner_obsidian', iconId: 'icon_helmet', badgeIds: ['badge_rookie'] });
    }
    const membership = this.getActiveMembership(userId);
    if (membership) {
      this.grantCosmetic(userId, membership.badgeId, 'membership', membership.expiresAt);
      this.grantCosmetic(userId, 'banner_member_gold', 'membership', membership.expiresAt);
    }
    const loadout = this.loadouts.get(userId);
    if (loadout) this.loadouts.set(userId, this.sanitizeLoadout(userId, loadout));
  }

  private getActiveMembership(userId: string): Membership | null {
    const membership = this.memberships.get(userId);
    return membership && membership.expiresAt > Date.now() ? membership : null;
  }

  private getOwnedCosmetic(userId: string, cosmeticId: string): InventoryEntry | undefined {
    const now = Date.now();
    return this.inventories.get(userId)?.find((item) => item.cosmeticId === cosmeticId && (!item.expiresAt || item.expiresAt > now));
  }

  private grantCosmetic(userId: string, cosmeticId: string, source: InventoryEntry['source'], expiresAt?: number): boolean {
    const definition = getCosmetic(cosmeticId);
    if (!definition) return false;
    const inventory = this.inventories.get(userId) || [];
    const existing = inventory.find((item) => item.cosmeticId === cosmeticId);
    if (existing && (!existing.expiresAt || existing.expiresAt > Date.now())) {
      if (expiresAt && (!existing.expiresAt || existing.expiresAt < expiresAt)) {
        existing.expiresAt = expiresAt;
        this.inventories.set(userId, inventory);
        return true;
      }
      return false;
    }
    const next = inventory.filter((item) => item.cosmeticId !== cosmeticId);
    next.push({ cosmeticId, acquiredAt: Date.now(), source, ...(expiresAt ? { expiresAt } : {}) });
    this.inventories.set(userId, next);
    return true;
  }

  private sanitizeLoadout(userId: string, candidate: CustomizationLoadout): CustomizationLoadout {
    const ownsActive = (id: string | null, kind: 'banner' | 'icon' | 'badge') =>
      Boolean(id && getCosmetic(id)?.kind === kind && this.getOwnedCosmetic(userId, id));
    const badgeIds = Array.isArray(candidate.badgeIds)
      ? candidate.badgeIds.filter((id, index, list) => ownsActive(id, 'badge') && list.indexOf(id) === index).slice(0, 3)
      : [];
    return {
      bannerId: ownsActive(candidate.bannerId, 'banner') ? candidate.bannerId : 'banner_obsidian',
      iconId: ownsActive(candidate.iconId, 'icon') ? candidate.iconId : 'icon_helmet',
      badgeIds: badgeIds.length > 0 ? badgeIds : ['badge_rookie'],
    };
  }

  private addCurrency(
    userId: string,
    currency: CurrencyCode,
    amount: number,
    reason: LedgerReason,
    reference?: string
  ): CurrencyLedgerEntry | null {
    this.ensureSocialState(userId);
    const wallet = this.wallets.get(userId);
    if (!wallet || !Number.isFinite(amount)) return null;
    const rounded = Math.trunc(amount);
    const nextBalance = wallet[currency] + rounded;
    if (nextBalance < 0) return null;
    wallet[currency] = nextBalance;
    const entry: CurrencyLedgerEntry = {
      id: crypto.randomUUID(),
      userId,
      currency,
      amount: rounded,
      balanceAfter: nextBalance,
      reason,
      reference,
      createdAt: Date.now(),
    };
    const ledger = this.ledgers.get(userId) || [];
    ledger.unshift(entry);
    this.ledgers.set(userId, ledger.slice(0, 100));
    return entry;
  }

  private refreshAchievementBadges(userId: string): void {
    const stats = this.stats.get(userId);
    const records = this.personalRecords.get(userId) || [];
    const account = this.users.get(userId);
    const isWorldRecord = account
      ? Array.from(this.leaderboards.values()).some((board) =>
          board.some((entry) => entry.rank === 1 && (entry.userId === userId || entry.id.startsWith(`${userId}_`) || entry.driverTag.toLowerCase() === account.driverTag.toLowerCase()))
        )
      : false;
    if (stats && stats.totalLapsCompleted >= 1) this.grantCosmetic(userId, 'badge_first_lap', 'achievement');
    if (stats && stats.cleanLapsCompleted >= 10) this.grantCosmetic(userId, 'badge_clean_10', 'achievement');
    if (stats && stats.totalDistanceKm >= 100) this.grantCosmetic(userId, 'badge_distance_100', 'achievement');
    if (records.length > 0) this.grantCosmetic(userId, 'badge_personal_best', 'achievement');
    if (isWorldRecord) this.grantCosmetic(userId, 'badge_world_record', 'achievement');
  }

  private requireDeveloper(userId: string): boolean {
    return this.users.get(userId)?.isDeveloper === true;
  }

  private recordAudit(
    adminUserId: string,
    action: AdminAction,
    targetType: AuditLogEntry['targetType'],
    targetId: string,
    reason: string,
    metadata?: Record<string, unknown>
  ): void {
    const admin = this.users.get(adminUserId);
    if (!admin) return;
    this.auditLogs.unshift({
      id: crypto.randomUUID(),
      actorUserId: adminUserId,
      actorTag: admin.driverTag,
      action,
      targetType,
      targetId,
      reason,
      metadata,
      createdAt: Date.now(),
    });
    this.auditLogs = this.auditLogs.slice(0, 500);
  }

  public getSocialAccountState(userId: string): SocialAccountState | null {
    if (!this.users.has(userId)) return null;
    this.ensureSocialState(userId);
    const loadout = this.loadouts.get(userId) || { bannerId: null, iconId: null, badgeIds: [] };
    return {
      wallet: { ...(this.wallets.get(userId) || { credits: 0, tokens: 0 }) },
      inventory: (this.inventories.get(userId) || []).filter((item) => !item.expiresAt || item.expiresAt > Date.now()),
      loadout: this.sanitizeLoadout(userId, loadout),
      membership: this.getActiveMembership(userId),
      ledger: (this.ledgers.get(userId) || []).slice(0, 20),
    };
  }

  public updateCustomization(userId: string, input: Partial<CustomizationLoadout>): SocialAccountState | null {
    this.ensureSocialState(userId);
    const current = this.loadouts.get(userId) || { bannerId: null, iconId: null, badgeIds: [] };
    const next = this.sanitizeLoadout(userId, {
      bannerId: input.bannerId !== undefined ? input.bannerId : current.bannerId,
      iconId: input.iconId !== undefined ? input.iconId : current.iconId,
      badgeIds: input.badgeIds !== undefined ? input.badgeIds : current.badgeIds,
    });
    this.loadouts.set(userId, next);
    this.saveToDisk();
    return this.getSocialAccountState(userId);
  }

  public purchaseCosmetic(userId: string, cosmeticId: string): { success: boolean; message?: string; social?: SocialAccountState } {
    const definition = COSMETICS_BY_ID.get(cosmeticId);
    if (!definition || definition.source !== 'shop' || !definition.price) {
      return { success: false, message: 'This item is not available in the shop.' };
    }
    if (this.getOwnedCosmetic(userId, cosmeticId)) {
      return { success: false, message: 'You already own this item.' };
    }
    const payment = this.addCurrency(userId, definition.price.currency, -definition.price.amount, 'purchase', cosmeticId);
    if (!payment) return { success: false, message: 'Insufficient balance.' };
    this.grantCosmetic(userId, cosmeticId, 'shop');
    this.saveToDisk();
    return { success: true, social: this.getSocialAccountState(userId) || undefined };
  }

  private extendMembership(userId: string, days: number): Membership {
    const now = Date.now();
    const current = this.getActiveMembership(userId);
    const startedAt = current?.startedAt || now;
    const base = current?.expiresAt || now;
    const expiresAt = base + Math.max(1, Math.trunc(days)) * 24 * 60 * 60 * 1000;
    const badgeYear = new Date(startedAt).getFullYear();
    const badge = COSMETIC_CATALOG.find((item) => item.kind === 'badge' && item.membershipYear === badgeYear)
      || COSMETIC_CATALOG.find((item) => item.kind === 'badge' && item.source === 'membership');
    const membership: Membership = {
      tier: 'annual',
      startedAt,
      expiresAt,
      badgeId: badge?.id || 'badge_annual_2026',
    };
    this.memberships.set(userId, membership);
    this.grantCosmetic(userId, membership.badgeId, 'membership', expiresAt);
    this.grantCosmetic(userId, 'banner_member_gold', 'membership', expiresAt);
    return membership;
  }

  public checkoutProduct(userId: string, request: CheckoutRequest): { success: boolean; message?: string; receipt?: CheckoutReceipt; social?: SocialAccountState } {
    if (process.env.NODE_ENV === 'production') {
      return { success: false, message: 'Test checkout is disabled in production.' };
    }
    if (request.paymentMethod !== 'test') return { success: false, message: 'Only the local test checkout is available.' };
    const tokenPack = ['tokens_500', 'tokens_1200', 'tokens_2500']
      .map((id, index) => [{ id, tokens: [500, 1200, 2500][index] }] as const)
      .flat()
      .find((pack) => pack.id === request.productId);
    const orderId = `test_${crypto.randomUUID()}`;
    if (tokenPack) {
      this.addCurrency(userId, 'tokens', tokenPack.tokens, 'test_checkout', orderId);
      const receipt: CheckoutReceipt = { orderId, productId: tokenPack.id, testMode: true, tokensAdded: tokenPack.tokens };
      this.testOrders.set(orderId, { ...receipt, userId, createdAt: Date.now() });
      this.saveToDisk();
      return { success: true, receipt, social: this.getSocialAccountState(userId) || undefined };
    }
    if (request.productId === 'membership_annual') {
      const membership = this.extendMembership(userId, 365);
      const receipt: CheckoutReceipt = {
        orderId,
        productId: request.productId,
        testMode: true,
        tokensAdded: 0,
        membershipExpiresAt: membership.expiresAt,
      };
      this.testOrders.set(orderId, { ...receipt, userId, createdAt: Date.now() });
      this.saveToDisk();
      return { success: true, receipt, social: this.getSocialAccountState(userId) || undefined };
    }
    return { success: false, message: 'Unknown checkout product.' };
  }

  public getChatHistory(scope: 'global' | 'room', roomCode?: string, limit = 50, includeHidden = false): ChatMessage[] {
    const normalizedRoom = scope === 'room' ? (roomCode || '').trim().toUpperCase() : undefined;
    if (scope === 'room' && !normalizedRoom) return [];
    const boundedLimit = Math.max(1, Math.min(100, Math.trunc(limit) || 50));
    return this.chatMessages
      .filter((message) =>
        message.scope === scope &&
        (!normalizedRoom || message.roomCode === normalizedRoom) &&
        (includeHidden || !message.hidden)
      )
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-boundedLimit);
  }

  public sendChatMessage(userId: string, scope: 'global' | 'room', roomCode: string | undefined, body: string): { success: boolean; message?: string; chatMessage?: ChatMessage; mutedUntil?: number } {
    const account = this.users.get(userId);
    if (!account) return { success: false, message: 'Sign in to chat.' };
    const cleanBody = String(body || '').replace(/\s+/g, ' ').trim();
    if (!cleanBody) return { success: false, message: 'Message cannot be empty.' };
    if (cleanBody.length > 300) return { success: false, message: 'Messages are limited to 300 characters.' };
    const now = Date.now();
    const mutedUntil = this.chatMutes.get(userId) || 0;
    if (mutedUntil > now) {
      return { success: false, message: 'Chat is muted for this account.', mutedUntil };
    }
    if (now - (this.chatLastSentAt.get(userId) || 0) < 1200) {
      return { success: false, message: 'Slow down slightly before sending another message.' };
    }
    const normalizedRoom = scope === 'room' ? String(roomCode || '').trim().toUpperCase().slice(0, 16) : undefined;
    if (scope === 'room' && !normalizedRoom) return { success: false, message: 'Room code is required.' };
    this.ensureSocialState(userId);
    const loadout = this.loadouts.get(userId) || { bannerId: null, iconId: null, badgeIds: [] };
    const icon = getCosmetic(loadout.iconId);
    const chatMessage: ChatMessage = {
      id: crypto.randomUUID(),
      scope,
      roomCode: normalizedRoom,
      userId,
      driverTag: account.driverTag,
      displayName: account.displayName,
      avatarColor: account.avatarColor,
      iconGlyph: icon?.glyph || account.driverTag.slice(0, 2).toUpperCase(),
      iconAccent: icon?.accent || account.avatarColor,
      badgeGlyphs: loadout.badgeIds.map((id) => getCosmetic(id)?.glyph).filter((glyph): glyph is string => Boolean(glyph)),
      body: cleanBody,
      createdAt: now,
    };
    this.chatMessages.push(chatMessage);
    this.chatMessages = this.chatMessages.slice(-1000);
    this.chatLastSentAt.set(userId, now);
    this.saveToDisk();
    return { success: true, chatMessage };
  }

  private isProductionEnv(): boolean {
    return process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
  }

  private resolveDeveloperGrant(cleanTag: string, email: string | undefined, isGuest: boolean, hasPassword: boolean): boolean {
    if (isGuest) return false;
    const cleanEmail = (email || '').trim().toLowerCase();
    if (this.isProductionEnv()) {
      return cleanEmail === DEVELOPER_EMAIL.toLowerCase() && hasPassword;
    }
    return isDeveloperTag(cleanTag, email);
  }

  private getMaxTopSpeedForClass(vehicleClass?: string): number {
    const cls = (vehicleClass || '').trim().toUpperCase();
    if (cls.includes('GT4')) return 280;
    if (cls.includes('GT3') || cls.includes('GTE') || cls.includes('LMGT3') || cls.includes('GTD')) return 315;
    if (cls.includes('LMP2')) return 345;
    if (cls.includes('HYPERCAR') || cls.includes('LMH') || cls.includes('LMDH') || cls.includes('GTP')) return 375;
    if (cls.includes('F1') || cls.includes('FORMULA')) return 395;
    return 410;
  }

  public computeLapAnomalies(entry: LeaderboardEntry): {
    anomalyFlags: string[];
    homologationMinMs: number | null;
    homologationMaxAvgKmh: number | null;
    sectorSumMs: number | null;
    sectorMismatchMs: number | null;
  } {
    const cid = (entry.circuitId || '').trim().toLowerCase();
    const bounds = CIRCUIT_HOMOLOGATION[cid];
    const flags: string[] = [];
    let sectorSumMs: number | null = null;
    let sectorMismatchMs: number | null = null;

    if (bounds) {
      if (entry.lapTimeMs < bounds.minPlausibleLapTimeMs) {
        flags.push('BELOW_HOMOLOGATION_MIN');
      }
      const avgSpeed = entry.averageSpeedKmh ?? computeLapAverageSpeedKmh(cid, entry.lapTimeMs);
      if (avgSpeed !== null && avgSpeed > bounds.maxPlausibleAverageSpeedKmh * 0.96) {
        flags.push('HIGH_AVG_SPEED');
      }
    }

    const maxTopSpeed = this.getMaxTopSpeedForClass(entry.vehicleClass);
    if (entry.topSpeedKmh > maxTopSpeed) {
      flags.push('EXTREME_TOP_SPEED');
    }

    if (Array.isArray(entry.sectorSplitsMs) && entry.sectorSplitsMs.length > 0) {
      sectorSumMs = Math.round(entry.sectorSplitsMs.reduce((sum, s) => sum + (Number.isFinite(s) ? s : 0), 0));
      sectorMismatchMs = Math.round(Math.abs(sectorSumMs - entry.lapTimeMs));
      if (sectorMismatchMs > 150) {
        flags.push('SECTOR_SUM_MISMATCH');
      }
    }

    if (entry.rank === 1 && !entry.hasGhostTrajectory) {
      flags.push('NO_GHOST_WR');
    }

    if (entry.verificationStatus === 'flagged') {
      flags.push('FLAGGED_BY_STEWARD');
    }

    return {
      anomalyFlags: flags,
      homologationMinMs: bounds ? bounds.minPlausibleLapTimeMs : null,
      homologationMaxAvgKmh: bounds ? bounds.maxPlausibleAverageSpeedKmh : null,
      sectorSumMs,
      sectorMismatchMs,
    };
  }

  private enrichAdminTimeRow(entry: LeaderboardEntry): AdminTimeRow {
    const base = this.enrichLeaderboardEntry(entry);
    const anomaly = this.computeLapAnomalies(base);
    return {
      ...base,
      ...anomaly,
    };
  }

  private recomputeCircuitBoard(cid: string): { clearedGhostKeys: Array<{ circuitId: string; vehicleClass: string; weather: string }> } {
    const board = this.leaderboards.get(cid);
    const clearedGhostKeys: Array<{ circuitId: string; vehicleClass: string; weather: string }> = [];
    if (!board) return { clearedGhostKeys };
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const leaderTime = board[0]?.lapTimeMs || 0;
    board.forEach((entry, idx) => {
      entry.rank = idx + 1;
      entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
    });
    return { clearedGhostKeys };
  }

  private purgeDriverLapsInternal(driverTag: string, userId?: string): {
    removedCount: number;
    clearedGhosts: Array<{ circuitId: string; vehicleClass: string; weather: string }>;
  } {
    const tagKey = driverTag.trim().toLowerCase();
    let removedCount = 0;
    const clearedGhosts: Array<{ circuitId: string; vehicleClass: string; weather: string }> = [];
    for (const [cid, board] of this.leaderboards.entries()) {
      const toRemove = board.filter(
        (entry) =>
          (tagKey && entry.driverTag.trim().toLowerCase() === tagKey) ||
          (userId && entry.userId === userId)
      );
      if (toRemove.length === 0) continue;
      removedCount += toRemove.length;
      const remaining = board.filter((entry) => !toRemove.includes(entry));
      let hadLeader = false;
      for (const removed of toRemove) {
        if (removed.rank === 1) {
          hadLeader = true;
          const vClass = removed.vehicleClass || 'GTE';
          const weather = removed.weather || 'clear';
          this.wrGhosts.delete(`${cid}_${vClass}_${weather}`);
          clearedGhosts.push({ circuitId: cid, vehicleClass: vClass, weather });
        }
      }
      remaining.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
      const leaderTime = remaining[0]?.lapTimeMs || 0;
      remaining.forEach((entry, idx) => {
        entry.rank = idx + 1;
        entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
        if (hadLeader) entry.hasGhostTrajectory = false;
      });
      this.leaderboards.set(cid, remaining);
    }
    if (userId) {
      this.personalRecords.set(userId, []);
    }
    return { removedCount, clearedGhosts };
  }

  public getAdminOverview(adminUserId: string, diagnostics?: Partial<AdminDiagnostics>): AdminOverview | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    let creditsOutstanding = 0;
    let tokensOutstanding = 0;
    let activeMemberships = 0;
    let registeredDrivers = 0;
    let guestDrivers = 0;
    let bannedDrivers = 0;
    for (const [userId, account] of this.users.entries()) {
      const wallet = this.wallets.get(userId);
      creditsOutstanding += wallet?.credits || 0;
      tokensOutstanding += wallet?.tokens || 0;
      if (this.getActiveMembership(userId)) activeMemberships += 1;
      if (account.isGuest) guestDrivers += 1;
      else registeredDrivers += 1;
      if (this.bannedUsers.has(userId)) bannedDrivers += 1;
    }

    let verifiedTimes = 0;
    let flaggedTimes = 0;
    let anomalyTimes = 0;
    let verifiedStatusTimes = 0;
    let circuitsWithTimes = 0;
    for (const board of this.leaderboards.values()) {
      if (board.length > 0) circuitsWithTimes += 1;
      for (const entry of board) {
        verifiedTimes += 1;
        if (entry.verificationStatus === 'flagged') flaggedTimes += 1;
        if (entry.verificationStatus === 'verified') verifiedStatusTimes += 1;
        const { anomalyFlags } = this.computeLapAnomalies(entry);
        if (anomalyFlags.some((f) => f !== 'NO_GHOST_WR')) anomalyTimes += 1;
      }
    }

    const activeRooms = this.listAdminRooms(adminUserId)?.length || 0;

    return {
      drivers: this.users.size,
      registeredDrivers,
      guestDrivers,
      bannedDrivers,
      verifiedTimes,
      flaggedTimes,
      anomalyTimes,
      verifiedStatusTimes,
      activeSignalRooms: activeRooms,
      circuitsWithTimes,
      chatMessages: this.chatMessages.filter((message) => !message.hidden).length,
      creditsOutstanding,
      tokensOutstanding,
      activeMemberships,
      diagnostics: diagnostics ? {
        leaderboardBackend: diagnostics.leaderboardBackend || 'memory',
        accountBackend: diagnostics.accountBackend || 'memory',
        signalBackend: diagnostics.signalBackend || 'memory',
        setupBackend: diagnostics.setupBackend || 'memory',
        runtime: diagnostics.runtime || (process.env.VERCEL === '1' ? 'vercel' : 'local'),
        nodeVersion: process.version,
        uptimeSec: Math.round(process.uptime()),
        serverTime: Date.now(),
        adminSecretEnabled: Boolean(diagnostics.adminSecretEnabled),
      } : undefined,
      recentAudit: this.auditLogs.slice(0, 12),
    };
  }

  public listAdminUsers(adminUserId: string): AdminDriverRow[] | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    const now = Date.now();
    const lapCountsByTag = new Map<string, number>();
    const leaderboardMetaByTag = new Map<string, LeaderboardEntry>();
    for (const board of this.leaderboards.values()) {
      for (const entry of board) {
        const tagKey = entry.driverTag.trim().toLowerCase();
        lapCountsByTag.set(tagKey, (lapCountsByTag.get(tagKey) || 0) + 1);
        const prev = leaderboardMetaByTag.get(tagKey);
        if (!prev || entry.timestamp > prev.timestamp) {
          leaderboardMetaByTag.set(tagKey, entry);
        }
      }
    }

    const rows: AdminDriverRow[] = Array.from(this.users.values()).map((account) => {
      const ban = this.bannedUsers.get(account.id);
      const muteUntil = this.chatMutes.get(account.id);
      const tagKey = account.driverTag.trim().toLowerCase();
      return {
        userId: account.id,
        driverTag: account.driverTag,
        displayName: account.displayName,
        countryCode: account.countryCode,
        email: account.email,
        emailVerified: Boolean(account.emailVerified),
        isGuest: account.isGuest,
        isDeveloper: Boolean(account.isDeveloper),
        isBanned: Boolean(ban),
        banReason: ban?.reason,
        bannedAt: ban?.bannedAt,
        mutedUntil: muteUntil && muteUntil > now ? muteUntil : null,
        leaderboardLapCount: lapCountsByTag.get(tagKey) || 0,
        savedSetupsCount: (this.carSetups.get(account.id) || []).length,
        source: 'account',
        createdAt: account.createdAt,
        stats: this.stats.get(account.id) || null,
        wallet: this.wallets.get(account.id) || { credits: 0, tokens: 0 },
        membershipExpiresAt: this.memberships.get(account.id)?.expiresAt || null,
      };
    });

    // Include leaderboard-only drivers whose accounts haven't synced into this lambda yet
    for (const [tagKey, latest] of leaderboardMetaByTag.entries()) {
      if (this.tagToUserId.has(tagKey)) continue;
      rows.push({
        userId: latest.userId || `lb_${tagKey}`,
        driverTag: latest.driverTag,
        displayName: latest.displayName || latest.driverTag,
        countryCode: latest.countryCode || 'GLOBAL',
        email: undefined,
        emailVerified: false,
        isGuest: true,
        isDeveloper: false,
        isBanned: false,
        mutedUntil: null,
        leaderboardLapCount: lapCountsByTag.get(tagKey) || 0,
        savedSetupsCount: 0,
        source: 'leaderboard-only',
        createdAt: latest.timestamp,
        stats: null,
        wallet: { credits: 0, tokens: 0 },
        membershipExpiresAt: null,
      });
    }

    return rows.sort((a, b) => (b.stats?.lastActive || b.createdAt) - (a.stats?.lastActive || a.createdAt));
  }

  private enrichLeaderboardEntry(entry: LeaderboardEntry): LeaderboardEntry {
    const averageSpeedKmh = entry.averageSpeedKmh ?? computeLapAverageSpeedKmh(entry.circuitId, entry.lapTimeMs) ?? undefined;
    const userId = entry.userId || this.tagToUserId.get(entry.driverTag.trim().toLowerCase());
    if (!userId) {
      return averageSpeedKmh !== undefined && entry.averageSpeedKmh === undefined
        ? { ...entry, averageSpeedKmh }
        : entry;
    }
    this.ensureSocialState(userId);
    const loadout = this.loadouts.get(userId);
    const banner = getCosmetic(loadout?.bannerId);
    const icon = getCosmetic(loadout?.iconId);
    return {
      ...entry,
      averageSpeedKmh,
      userId,
      bannerBackground: banner?.background,
      iconGlyph: icon?.glyph,
      iconAccent: icon?.accent,
      badgeGlyphs: (loadout?.badgeIds || []).map((id) => getCosmetic(id)?.glyph).filter((glyph): glyph is string => Boolean(glyph)),
    };
  }

  public listAdminTimes(
    adminUserId: string,
    circuitId?: string,
    search = '',
    limit = 100,
    options?: { vehicleClass?: string; status?: string; sort?: 'newest' | 'fastest' | 'suspicious' }
  ): { entries: AdminTimeRow[]; total: number } | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    const query = search.trim().toLowerCase();
    const classFilter = (options?.vehicleClass || '').trim().toLowerCase();
    const statusFilter = (options?.status || 'all').trim().toLowerCase();
    const sortMode = options?.sort || 'newest';

    const all = Array.from(this.leaderboards.entries())
      .filter(([circuit]) => !circuitId || circuit === circuitId.toLowerCase())
      .flatMap(([, board]) => board)
      .map((entry) => this.enrichAdminTimeRow(entry))
      .filter((entry) => {
        if (query) {
          const hay = [entry.driverTag, entry.displayName, entry.vehicleName, entry.vehicleId, entry.id].join(' ').toLowerCase();
          if (!hay.includes(query)) return false;
        }
        if (classFilter && (entry.vehicleClass || '').trim().toLowerCase() !== classFilter) return false;
        if (statusFilter === 'flagged') return entry.verificationStatus === 'flagged';
        if (statusFilter === 'verified') return entry.verificationStatus === 'verified';
        if (statusFilter === 'unreviewed') return !entry.verificationStatus || entry.verificationStatus === 'unreviewed';
        if (statusFilter === 'anomalies') return entry.anomalyFlags.length > 0;
        return true;
      });

    if (sortMode === 'fastest') {
      all.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    } else if (sortMode === 'suspicious') {
      all.sort((a, b) => b.anomalyFlags.length - a.anomalyFlags.length || a.lapTimeMs - b.lapTimeMs);
    } else {
      all.sort((a, b) => b.timestamp - a.timestamp);
    }

    return { entries: all.slice(0, Math.max(1, Math.min(500, limit))), total: all.length };
  }

  public getAdminLapDetail(
    adminUserId: string,
    circuitId: string,
    entryId: string,
    externalGhostFrames?: GhostKeyframePayload[] | null
  ): { entry: AdminTimeRow; classPeers: AdminTimeRow[]; ghostSummary: AdminGhostSummary | null } | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    const cid = circuitId.trim().toLowerCase();
    const board = this.leaderboards.get(cid);
    if (!board) return null;
    const raw = board.find((e) => e.id === entryId);
    if (!raw) return null;

    const entry = this.enrichAdminTimeRow(raw);
    const classKey = normalizeClassKey(raw.vehicleClass);
    const classPeers = board
      .filter((e) => normalizeClassKey(e.vehicleClass) === classKey)
      .slice()
      .sort((a, b) => a.lapTimeMs - b.lapTimeMs)
      .slice(0, 5)
      .map((e) => this.enrichAdminTimeRow(e));

    const ghostFrames =
      externalGhostFrames && externalGhostFrames.length > 0
        ? externalGhostFrames
        : this.wrGhosts.get(`${cid}_${raw.vehicleClass}_${raw.weather}`) || null;

    let ghostSummary: AdminGhostSummary | null = null;
    if (ghostFrames && ghostFrames.length > 0) {
      let maxFrameJumpM = 0;
      let maxInferredSpeedKmh = 0;
      for (let i = 1; i < ghostFrames.length; i++) {
        const a = ghostFrames[i - 1];
        const b = ghostFrames[i];
        const dx = (b.x ?? 0) - (a.x ?? 0);
        const dy = (b.y ?? 0) - (a.y ?? 0);
        const dz = (b.z ?? 0) - (a.z ?? 0);
        const dist = Math.hypot(dx, dy, dz);
        const dtSec = Math.max(0.001, ((b.timeMs ?? 0) - (a.timeMs ?? 0)) / 1000);
        if (dist > maxFrameJumpM) maxFrameJumpM = dist;
        const speedKmh = (dist / dtSec) * 3.6;
        if (speedKmh > maxInferredSpeedKmh && speedKmh < 2000) maxInferredSpeedKmh = speedKmh;
      }
      ghostSummary = {
        frameCount: ghostFrames.length,
        durationMs: Math.round(ghostFrames[ghostFrames.length - 1].timeMs - ghostFrames[0].timeMs),
        maxFrameJumpM: Math.round(maxFrameJumpM * 100) / 100,
        maxInferredSpeedKmh: Math.round(maxInferredSpeedKmh * 10) / 10,
      };
    }

    return { entry, classPeers, ghostSummary };
  }

  public updateLeaderboardTime(
    adminUserId: string,
    payload: {
      circuitId: string;
      entryId: string;
      lapTimeMs?: number;
      topSpeedKmh?: number;
      vehicleClass?: string;
      weather?: string;
      verificationStatus?: 'unreviewed' | 'verified' | 'flagged';
      reviewNote?: string;
      clearGhost?: boolean;
      reason: string;
    }
  ): {
    success: boolean;
    message?: string;
    entry?: AdminTimeRow;
    clearedGhostKey?: { circuitId: string; vehicleClass: string; weather: string };
  } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    const cleanReason = String(payload.reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: 'Provide a moderation reason between 3 and 300 characters.' };
    }
    const cid = payload.circuitId.trim().toLowerCase();
    const board = this.leaderboards.get(cid);
    if (!board) return { success: false, message: 'Leaderboard not found.' };
    const entry = board.find((e) => e.id === payload.entryId);
    if (!entry) return { success: false, message: 'Timed entry not found.' };

    const admin = this.users.get(adminUserId);
    const changes: Record<string, unknown> = {};
    let isDataEdit = false;

    if (typeof payload.lapTimeMs === 'number') {
      if (!Number.isFinite(payload.lapTimeMs) || payload.lapTimeMs < 5000 || payload.lapTimeMs > 3_600_000) {
        return { success: false, message: 'Lap time must be between 5 seconds and 60 minutes.' };
      }
      if (Math.round(payload.lapTimeMs) !== Math.round(entry.lapTimeMs)) {
        changes.prevLapTimeMs = entry.lapTimeMs;
        changes.lapTimeMs = Math.round(payload.lapTimeMs);
        entry.lapTimeMs = Math.round(payload.lapTimeMs);
        entry.lapTimeFormatted = formatLapTime(entry.lapTimeMs);
        entry.averageSpeedKmh = computeLapAverageSpeedKmh(cid, entry.lapTimeMs) ?? undefined;
        isDataEdit = true;
      }
    }

    if (typeof payload.topSpeedKmh === 'number') {
      if (!Number.isFinite(payload.topSpeedKmh) || payload.topSpeedKmh < 0 || payload.topSpeedKmh > 600) {
        return { success: false, message: 'Top speed must be between 0 and 600 km/h.' };
      }
      const nextTop = Math.round(payload.topSpeedKmh * 10) / 10;
      if (nextTop !== entry.topSpeedKmh) {
        changes.prevTopSpeedKmh = entry.topSpeedKmh;
        changes.topSpeedKmh = nextTop;
        entry.topSpeedKmh = nextTop;
        isDataEdit = true;
      }
    }

    if (typeof payload.vehicleClass === 'string' && payload.vehicleClass.trim()) {
      const nextClass = payload.vehicleClass.trim().slice(0, 24);
      if (nextClass !== entry.vehicleClass) {
        changes.prevVehicleClass = entry.vehicleClass;
        changes.vehicleClass = nextClass;
        entry.vehicleClass = nextClass;
        isDataEdit = true;
      }
    }

    if (typeof payload.weather === 'string' && payload.weather.trim()) {
      const nextWeather = payload.weather.trim().toLowerCase().slice(0, 24);
      if (nextWeather !== entry.weather) {
        changes.prevWeather = entry.weather;
        changes.weather = nextWeather;
        entry.weather = nextWeather;
        isDataEdit = true;
      }
    }

    if (
      payload.verificationStatus &&
      ['unreviewed', 'verified', 'flagged'].includes(payload.verificationStatus)
    ) {
      changes.verificationStatus = payload.verificationStatus;
      entry.verificationStatus = payload.verificationStatus;
      entry.reviewedBy = admin?.driverTag || 'ADMIN';
      entry.reviewedAt = Date.now();
    }

    if (typeof payload.reviewNote === 'string') {
      entry.reviewNote = payload.reviewNote.trim().slice(0, 300);
      entry.reviewedBy = admin?.driverTag || 'ADMIN';
      entry.reviewedAt = Date.now();
      changes.reviewNote = entry.reviewNote;
    }

    let clearedGhostKey: { circuitId: string; vehicleClass: string; weather: string } | undefined;
    if (payload.clearGhost) {
      entry.hasGhostTrajectory = false;
      const key = `${cid}_${entry.vehicleClass}_${entry.weather}`;
      this.wrGhosts.delete(key);
      clearedGhostKey = { circuitId: cid, vehicleClass: entry.vehicleClass, weather: entry.weather };
      changes.clearedGhost = true;
    }

    this.recomputeCircuitBoard(cid);
    this.recordAudit(
      adminUserId,
      isDataEdit ? 'edit_time' : 'verify_time',
      'time',
      entry.id,
      cleanReason,
      { circuitId: cid, driverTag: entry.driverTag, ...changes }
    );
    this.saveToDisk();
    return {
      success: true,
      entry: this.enrichAdminTimeRow(entry),
      clearedGhostKey,
    };
  }

  public bulkDeleteLeaderboardTimes(
    adminUserId: string,
    targets: Array<{ circuitId: string; entryId: string }>,
    reason: string
  ): {
    success: boolean;
    message?: string;
    deleted: number;
    failed: number;
    clearedGhostKeys: Array<{ circuitId: string; vehicleClass: string; weather: string }>;
  } {
    if (!this.requireDeveloper(adminUserId)) {
      return { success: false, message: 'Admin authorization required.', deleted: 0, failed: 0, clearedGhostKeys: [] };
    }
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: 'Provide a moderation reason between 3 and 300 characters.', deleted: 0, failed: 0, clearedGhostKeys: [] };
    }
    if (!Array.isArray(targets) || targets.length === 0 || targets.length > 100) {
      return { success: false, message: 'Select between 1 and 100 laps to delete.', deleted: 0, failed: 0, clearedGhostKeys: [] };
    }

    let deleted = 0;
    let failed = 0;
    const clearedGhostKeys: Array<{ circuitId: string; vehicleClass: string; weather: string }> = [];
    for (const target of targets) {
      if (!target?.circuitId || !target?.entryId) {
        failed += 1;
        continue;
      }
      const cid = target.circuitId.trim().toLowerCase();
      const board = this.leaderboards.get(cid);
      const existing = board?.find((e) => e.id === target.entryId);
      const res = this.deleteLeaderboardTime(adminUserId, cid, target.entryId, cleanReason);
      if (res.success) {
        deleted += 1;
        if (existing && existing.rank === 1) {
          clearedGhostKeys.push({ circuitId: cid, vehicleClass: existing.vehicleClass || 'GTE', weather: existing.weather || 'clear' });
        }
      } else {
        failed += 1;
      }
    }
    this.recordAudit(adminUserId, 'bulk_delete_times', 'time', `bulk:${deleted}`, cleanReason, { deleted, failed });
    this.saveToDisk();
    return { success: deleted > 0, deleted, failed, clearedGhostKeys };
  }

  public updateUserAccount(
    adminUserId: string,
    payload: {
      userId: string;
      driverTag?: string;
      displayName?: string;
      countryCode?: string;
      email?: string;
      isDeveloper?: boolean;
      isGuest?: boolean;
      reason: string;
    }
  ): { success: boolean; message?: string; account?: UserAccount } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    const cleanReason = String(payload.reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: 'Provide a reason between 3 and 300 characters.' };
    }
    const account = this.users.get(payload.userId);
    if (!account) return { success: false, message: 'Driver account not found.' };
    if (payload.userId === adminUserId && payload.isDeveloper === false) {
      return { success: false, message: 'You cannot remove developer access from your own active session.' };
    }

    const oldTagKey = account.driverTag.trim().toLowerCase();
    const oldEmailKey = (account.email || '').trim().toLowerCase();
    const changes: Record<string, unknown> = {};

    if (typeof payload.driverTag === 'string' && payload.driverTag.trim()) {
      const nextTag = payload.driverTag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      if (nextTag.length < 2 || nextTag.length > 16) {
        return { success: false, message: 'Driver tag must be 2–16 alphanumeric characters.' };
      }
      const nextTagKey = nextTag.toLowerCase();
      const owner = this.tagToUserId.get(nextTagKey);
      if (owner && owner !== account.id) {
        return { success: false, message: `Driver tag "${nextTag}" is already taken.` };
      }
      if (nextTag !== account.driverTag) {
        changes.prevDriverTag = account.driverTag;
        changes.driverTag = nextTag;
        this.tagToUserId.delete(oldTagKey);
        this.tagToUserId.set(nextTagKey, account.id);
        account.driverTag = nextTag;
      }
    }

    if (typeof payload.displayName === 'string' && payload.displayName.trim()) {
      const nextName = payload.displayName.trim().slice(0, 32);
      if (nextName !== account.displayName) {
        changes.displayName = nextName;
        account.displayName = nextName;
      }
    }

    if (typeof payload.countryCode === 'string' && payload.countryCode.trim()) {
      const nextCountry = payload.countryCode.trim().toUpperCase().slice(0, 8);
      if (nextCountry !== account.countryCode) {
        changes.countryCode = nextCountry;
        account.countryCode = nextCountry;
      }
    }

    if (typeof payload.email === 'string' && payload.email.trim()) {
      const nextEmail = payload.email.trim().toLowerCase();
      const owner = this.emailToUserId.get(nextEmail);
      if (owner && owner !== account.id) {
        return { success: false, message: `Email "${nextEmail}" is already registered.` };
      }
      if (nextEmail !== oldEmailKey) {
        this.emailToUserId.delete(oldEmailKey);
        account.email = nextEmail;
        if (!account.isGuest) this.emailToUserId.set(nextEmail, account.id);
        changes.email = nextEmail;
      }
    }

    if (typeof payload.isDeveloper === 'boolean' && payload.isDeveloper !== Boolean(account.isDeveloper)) {
      account.isDeveloper = payload.isDeveloper;
      changes.isDeveloper = payload.isDeveloper;
    }

    if (typeof payload.isGuest === 'boolean' && payload.isGuest !== account.isGuest) {
      account.isGuest = payload.isGuest;
      if (account.isGuest) this.emailToUserId.delete((account.email || '').trim().toLowerCase());
      else if (account.email) this.emailToUserId.set(account.email.trim().toLowerCase(), account.id);
      changes.isGuest = payload.isGuest;
    }

    const profile = this.profiles.get(account.id);
    if (profile) {
      profile.driverTag = account.driverTag;
      profile.displayName = account.displayName;
      profile.countryCode = account.countryCode;
      profile.isDeveloper = account.isDeveloper;
    }
    const stats = this.stats.get(account.id);
    if (stats) stats.driverTag = account.driverTag;

    // Sync renamed driver tag across leaderboards
    for (const [cid, board] of this.leaderboards.entries()) {
      let modified = false;
      for (const entry of board) {
        if (entry.userId === account.id || entry.driverTag.trim().toLowerCase() === oldTagKey) {
          entry.driverTag = account.driverTag;
          entry.displayName = account.displayName;
          entry.countryCode = account.countryCode;
          modified = true;
        }
      }
      if (modified) this.leaderboards.set(cid, board);
    }

    this.recordAudit(adminUserId, 'edit_user', 'user', account.id, cleanReason, changes);
    this.saveToDisk();
    return { success: true, account };
  }

  public setUserBan(
    adminUserId: string,
    targetUserId: string,
    banned: boolean,
    reason: string,
    purgeLaps = false
  ): {
    success: boolean;
    message?: string;
    removedLaps?: number;
    clearedGhosts?: Array<{ circuitId: string; vehicleClass: string; weather: string }>;
    driverTag?: string;
  } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    if (targetUserId === adminUserId) return { success: false, message: 'You cannot ban your own developer account.' };
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: 'Provide a moderation reason between 3 and 300 characters.' };
    }
    const account = this.users.get(targetUserId);
    if (!account) return { success: false, message: 'Driver account not found.' };
    const admin = this.users.get(adminUserId);

    let removedLaps = 0;
    let clearedGhosts: Array<{ circuitId: string; vehicleClass: string; weather: string }> = [];
    if (banned) {
      this.bannedUsers.set(targetUserId, {
        reason: cleanReason,
        bannedAt: Date.now(),
        bannedBy: admin?.driverTag || 'ADMIN',
      });
      // Revoke active sessions immediately
      for (const [tok, uid] of this.sessions.entries()) {
        if (uid === targetUserId) {
          this.revokedTokens.add(tok);
          this.sessions.delete(tok);
        }
      }
      if (purgeLaps) {
        const purged = this.purgeDriverLapsInternal(account.driverTag, targetUserId);
        removedLaps = purged.removedCount;
        clearedGhosts = purged.clearedGhosts;
      }
    } else {
      this.bannedUsers.delete(targetUserId);
    }

    this.recordAudit(adminUserId, banned ? 'ban_user' : 'unban_user', 'user', targetUserId, cleanReason, {
      driverTag: account.driverTag,
      purgeLaps,
      removedLaps,
    });
    this.saveToDisk();
    return { success: true, removedLaps, clearedGhosts, driverTag: account.driverTag };
  }

  public deleteUserAccount(
    adminUserId: string,
    targetUserId: string,
    reason: string,
    purgeLaps = true,
    fallbackDriverTag?: string
  ): {
    success: boolean;
    message?: string;
    removedLaps?: number;
    clearedGhosts?: Array<{ circuitId: string; vehicleClass: string; weather: string }>;
    driverTag?: string;
  } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    if (targetUserId === adminUserId) return { success: false, message: 'You cannot delete your own developer account.' };
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: 'Provide a reason between 3 and 300 characters.' };
    }

    const account = this.users.get(targetUserId);
    const driverTag = account?.driverTag || fallbackDriverTag?.trim() || '';
    if (!account && !driverTag) {
      return { success: false, message: 'Driver account not found.' };
    }

    let removedLaps = 0;
    let clearedGhosts: Array<{ circuitId: string; vehicleClass: string; weather: string }> = [];
    if (purgeLaps && driverTag) {
      const purged = this.purgeDriverLapsInternal(driverTag, account ? targetUserId : undefined);
      removedLaps = purged.removedCount;
      clearedGhosts = purged.clearedGhosts;
    }

    if (account) {
      this.tagToUserId.delete(account.driverTag.trim().toLowerCase());
      if (account.email && !account.isGuest) {
        this.emailToUserId.delete(account.email.trim().toLowerCase());
      }
      this.users.delete(targetUserId);
      this.passwords.delete(targetUserId);
      this.profiles.delete(targetUserId);
      this.stats.delete(targetUserId);
      this.personalRecords.delete(targetUserId);
      this.wallets.delete(targetUserId);
      this.ledgers.delete(targetUserId);
      this.inventories.delete(targetUserId);
      this.loadouts.delete(targetUserId);
      this.memberships.delete(targetUserId);
      this.chatMutes.delete(targetUserId);
      this.carSetups.delete(targetUserId);
      this.bannedUsers.delete(targetUserId);
      this.deletedUserIds.add(targetUserId);
      for (const [tok, uid] of this.sessions.entries()) {
        if (uid === targetUserId) {
          this.revokedTokens.add(tok);
          this.sessions.delete(tok);
        }
      }
    }

    this.recordAudit(adminUserId, 'delete_user', 'user', targetUserId, cleanReason, {
      driverTag,
      source: account ? 'account' : 'leaderboard-only',
      purgeLaps,
      removedLaps,
    });
    this.saveToDisk();
    return { success: true, removedLaps, clearedGhosts, driverTag };
  }

  public listAuthorizedShortTags(adminUserId: string): string[] | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    return Array.from(this.authorizedShortTags).sort();
  }

  public setAuthorizedShortTag(
    adminUserId: string,
    tag: string,
    enabled: boolean,
    reason: string
  ): { success: boolean; message?: string; tags?: string[] } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    const cleanTag = String(tag || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (cleanTag.length < 2 || cleanTag.length > 3) {
      return { success: false, message: 'Short tag must be 2 or 3 characters long.' };
    }
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
      return { success: false, message: 'Provide a reason between 3 and 300 characters.' };
    }
    if (!enabled && cleanTag === 'le') {
      return { success: false, message: 'The primary developer tag "le" cannot be revoked.' };
    }
    if (enabled) this.authorizedShortTags.add(cleanTag);
    else this.authorizedShortTags.delete(cleanTag);

    this.recordAudit(
      adminUserId,
      enabled ? 'grant_short_tag' : 'revoke_short_tag',
      'system',
      cleanTag.toUpperCase(),
      cleanReason
    );
    this.saveToDisk();
    return { success: true, tags: Array.from(this.authorizedShortTags).sort() };
  }

  public listAdminRooms(adminUserId: string): AdminRoomRow[] | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    const now = Date.now();
    return Array.from(this.signalRooms.values())
      .filter((room) => now - room.lastActivity <= SIGNAL_STALE_PEER_MS && room.peers.size > 0)
      .map((room) => {
        const host = Array.from(room.peers.values()).find((p) => p.isHost);
        return {
          roomCode: room.roomCode,
          hostTag: host?.driverTag || 'HOST',
          circuit: room.circuit,
          sessionStage: room.sessionStage,
          lapCount: room.lapCount,
          driverCount: room.peers.size,
          maxDrivers: room.maxDrivers,
          collisionEnabled: room.collisionEnabled,
          isPublic: room.isPublic,
          lastActivity: room.lastActivity,
        };
      })
      .sort((a, b) => b.lastActivity - a.lastActivity);
  }

  public exportAdminSanitizedSnapshot(adminUserId: string): Record<string, unknown> | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    return {
      exportedAt: new Date().toISOString(),
      users: Array.from(this.users.values()).map((u) => ({
        ...u,
        isBanned: this.bannedUsers.has(u.id),
        ban: this.bannedUsers.get(u.id) || null,
      })),
      stats: Array.from(this.stats.entries()),
      personalRecords: Array.from(this.personalRecords.entries()),
      leaderboards: Array.from(this.leaderboards.entries()),
      wallets: Array.from(this.wallets.entries()),
      memberships: Array.from(this.memberships.entries()),
      chatMessages: this.chatMessages,
      chatMutes: Array.from(this.chatMutes.entries()),
      auditLogs: this.auditLogs,
      authorizedShortTags: Array.from(this.authorizedShortTags).sort(),
      deletedUserIds: Array.from(this.deletedUserIds),
    };
  }

  public ensureDeveloperOwnerSession(): AuthResponse {
    const devEmail = DEVELOPER_EMAIL.toLowerCase();
    let userId = this.emailToUserId.get(devEmail) || this.tagToUserId.get('le');
    let account = userId ? this.users.get(userId) : undefined;
    if (!account) {
      userId = `usr_dev_owner`;
      const now = Date.now();
      account = {
        id: userId,
        driverTag: 'LE',
        email: DEVELOPER_EMAIL,
        emailVerified: true,
        displayName: 'le',
        countryCode: 'GLOBAL',
        avatarColor: '#f59e0b',
        preferredUnits: 'km/h',
        isGuest: false,
        isDeveloper: true,
        createdAt: now,
      };
      this.users.set(userId, account);
      this.tagToUserId.set('le', userId);
      this.emailToUserId.set(devEmail, userId);
      this.profiles.set(userId, {
        userId,
        driverTag: 'LE',
        displayName: 'le',
        countryCode: 'GLOBAL',
        avatarColor: '#f59e0b',
        preferredUnits: 'km/h',
        isDeveloper: true,
        joinedDate: now,
      });
      this.stats.set(userId, {
        userId,
        driverTag: 'LE',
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
      });
      this.personalRecords.set(userId, []);
    } else if (!account.isDeveloper) {
      account.isDeveloper = true;
      const profile = this.profiles.get(account.id);
      if (profile) profile.isDeveloper = true;
    }
    this.deletedUserIds.delete(account.id);
    this.bannedUsers.delete(account.id);
    this.ensureSocialState(account.id);
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, account.id);
    this.saveToDisk();
    return {
      success: true,
      account,
      profile: this.profiles.get(account.id),
      stats: this.stats.get(account.id),
      personalRecords: this.personalRecords.get(account.id) || [],
      sessionToken,
    };
  }

  public deleteLeaderboardTime(adminUserId: string, circuitId: string, entryId: string, reason: string): { success: boolean; message?: string } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) return { success: false, message: 'Provide a moderation reason between 3 and 300 characters.' };
    const cid = circuitId.trim().toLowerCase();
    const board = this.leaderboards.get(cid);
    if (!board) return { success: false, message: 'Leaderboard not found.' };
    const index = board.findIndex((entry) => entry.id === entryId);
    if (index < 0) return { success: false, message: 'Timed entry not found.' };
    const [removed] = board.splice(index, 1);
    const wasLeader = removed.rank === 1;
    const records = this.personalRecords.get(removed.userId || '') || [];
    const nextRecords = records.filter((record) =>
      !(record.circuitId === removed.circuitId && record.vehicleId === removed.vehicleId && record.weather === removed.weather && Math.abs(record.bestLapTimeMs - removed.lapTimeMs) <= 1)
    );
    if (removed.userId) this.personalRecords.set(removed.userId, nextRecords);
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const leaderTime = board[0]?.lapTimeMs || 0;
    board.forEach((entry, idx) => {
      entry.rank = idx + 1;
      entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
      if (wasLeader) entry.hasGhostTrajectory = false;
    });
    if (wasLeader) {
      this.wrGhosts.delete(`${cid}_${removed.vehicleClass}_${removed.weather}`);
    }
    this.recordAudit(adminUserId, 'delete_time', 'time', removed.id, cleanReason, {
      circuitId: cid,
      driverTag: removed.driverTag,
      lapTimeMs: removed.lapTimeMs,
    });
    this.saveToDisk();
    return { success: true };
  }

  public listAdminChat(adminUserId: string, limit = 100): ChatMessage[] | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    return this.chatMessages.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, Math.max(1, Math.min(200, limit)));
  }

  public moderateChatMessage(adminUserId: string, messageId: string, action: 'delete' | 'restore', reason: string): { success: boolean; message?: string } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) return { success: false, message: 'Provide a moderation reason.' };
    const message = this.chatMessages.find((item) => item.id === messageId);
    if (!message) return { success: false, message: 'Message not found.' };
    const admin = this.users.get(adminUserId);
    message.hidden = action === 'delete';
    message.moderatedAt = Date.now();
    message.moderatedBy = admin?.driverTag;
    this.recordAudit(adminUserId, action === 'delete' ? 'delete_chat' : 'restore_chat', 'chat', message.id, cleanReason, {
      driverTag: message.driverTag,
      scope: message.scope,
    });
    this.saveToDisk();
    return { success: true };
  }

  public setChatMute(adminUserId: string, targetUserId: string, minutes: number, reason: string): { success: boolean; message?: string } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    if (!this.users.has(targetUserId)) return { success: false, message: 'Driver not found.' };
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) return { success: false, message: 'Provide a moderation reason.' };
    if (Math.trunc(minutes) === 0) {
      this.chatMutes.delete(targetUserId);
      this.recordAudit(adminUserId, 'unmute_chat', 'user', targetUserId, cleanReason, { minutes: 0 });
      this.saveToDisk();
      return { success: true };
    }
    const duration = Math.max(1, Math.min(10080, Math.trunc(minutes) || 60));
    this.chatMutes.set(targetUserId, Date.now() + duration * 60 * 1000);
    this.recordAudit(adminUserId, 'mute_chat', 'user', targetUserId, cleanReason, { minutes: duration });
    this.saveToDisk();
    return { success: true };
  }

  public adjustCurrency(adminUserId: string, targetUserId: string, currency: CurrencyCode, amount: number, reason: string): { success: boolean; message?: string } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    if (!this.users.has(targetUserId)) return { success: false, message: 'Driver not found.' };
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) return { success: false, message: 'Provide an adjustment reason.' };
    if (!Number.isFinite(amount) || Math.trunc(amount) === 0) return { success: false, message: 'Amount must be a non-zero whole number.' };
    const result = this.addCurrency(targetUserId, currency, Math.trunc(amount), 'admin_adjustment', cleanReason);
    if (!result) return { success: false, message: 'Adjustment would create a negative balance.' };
    this.recordAudit(adminUserId, 'adjust_currency', 'economy', targetUserId, cleanReason, { currency, amount: Math.trunc(amount) });
    this.saveToDisk();
    return { success: true };
  }

  public grantMembership(adminUserId: string, targetUserId: string, days: number, reason: string): { success: boolean; message?: string } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    if (!this.users.has(targetUserId)) return { success: false, message: 'Driver not found.' };
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) return { success: false, message: 'Provide a grant reason.' };
    const membership = this.extendMembership(targetUserId, days);
    this.recordAudit(adminUserId, 'grant_membership', 'membership', targetUserId, cleanReason, { expiresAt: membership.expiresAt });
    this.saveToDisk();
    return { success: true };
  }

  public grantCosmeticToUser(adminUserId: string, targetUserId: string, cosmeticId: string, reason: string): { success: boolean, message?: string } {
    if (!this.requireDeveloper(adminUserId)) return { success: false, message: 'Admin authorization required.' };
    if (!this.users.has(targetUserId)) return { success: false, message: 'Driver not found.' };
    if (!getCosmetic(cosmeticId)) return { success: false, message: 'Cosmetic not found.' };
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) return { success: false, message: 'Provide a grant reason.' };
    this.ensureSocialState(targetUserId);
    this.grantCosmetic(targetUserId, cosmeticId, 'admin');
    this.recordAudit(adminUserId, 'grant_cosmetic', 'cosmetic', targetUserId, cleanReason, { cosmeticId });
    this.saveToDisk();
    return { success: true };
  }

  public listAuditLog(adminUserId: string, limit = 100): AuditLogEntry[] | null {
    if (!this.requireDeveloper(adminUserId)) return null;
    return this.auditLogs.slice(0, Math.max(1, Math.min(200, limit)));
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
    const existingUserId = this.tagToUserId.get(tagKey);
    if (existingUserId) {
      const existingAccount = this.users.get(existingUserId);
      if (isGuest && existingAccount?.isGuest) {
        const existingProfile = this.profiles.get(existingUserId);
        if (payload.displayName) {
          existingAccount.displayName = payload.displayName;
          if (existingProfile) existingProfile.displayName = payload.displayName;
        }
        if (payload.countryCode) {
          const updatedCountry = payload.countryCode.toUpperCase();
          existingAccount.countryCode = updatedCountry;
          if (existingProfile) existingProfile.countryCode = updatedCountry;
        }
        if (payload.avatarColor) {
          existingAccount.avatarColor = payload.avatarColor;
          if (existingProfile) existingProfile.avatarColor = payload.avatarColor;
        }
        this.ensureSocialState(existingUserId);
        const sessionToken = this.createSignedSessionToken(existingAccount);
        this.sessions.set(sessionToken, existingUserId);
        this.saveToDisk();
        return {
          success: true,
          account: existingAccount,
          profile: existingProfile,
          stats: this.stats.get(existingUserId),
          personalRecords: this.personalRecords.get(existingUserId) || [],
          sessionToken,
        };
      }
      return { success: false, message: `Driver tag "${cleanTag}" is already registered.` };
    }

    const emailKey = (payload.email || '').trim().toLowerCase();
    if (!isGuest && emailKey && this.emailToUserId.has(emailKey)) {
      return { success: false, message: `Email "${payload.email}" is already in use.` };
    }

    const isDev = this.resolveDeveloperGrant(cleanTag, payload.email, isGuest, Boolean(payload.password?.trim()));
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
    this.ensureSocialState(userId);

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
    if (this.deletedUserIds.has(userId)) {
      return { success: false, message: 'This account has been deleted.' };
    }
    const ban = this.bannedUsers.get(userId);
    if (ban) {
      return { success: false, message: `This account is banned: ${ban.reason}` };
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
        if (this.deletedUserIds.has(restored.id)) {
          return { success: false, message: 'This account has been deleted.' };
        }
        if (this.bannedUsers.has(restored.id)) {
          return { success: false, message: 'This account has been suspended.' };
        }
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
    if (this.deletedUserIds.has(userId)) {
      return { success: false, message: 'This account has been deleted.' };
    }
    const ban = this.bannedUsers.get(userId);
    if (ban) {
      return { success: false, message: `This account is suspended: ${ban.reason}` };
    }
    const account = this.users.get(userId);
    if (!account) {
      return { success: false, message: 'User not found.' };
    }
    this.ensureSocialState(userId);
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

    const isDev = this.resolveDeveloperGrant(cleanNewTag, payload.email, false, Boolean(payload.password?.trim()));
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
    this.ensureSocialState(userId);

    // Update driver tag across existing leaderboard submissions
    for (const [circuitId, entries] of this.leaderboards.entries()) {
      let modified = false;
      for (const entry of entries) {
        if (entry.userId === userId || entry.id.startsWith(`${userId}_`)) {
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
    currentSpeedKmh: number,
    rewardUserId?: string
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
    if (rewardUserId === userId) {
      const creditedDistanceKm = Math.min(Math.max(0, deltaKm), MAX_CREDITED_DISTANCE_KM_PER_REQUEST);
      const distanceCredits = Math.round(creditedDistanceKm * 20);
      if (distanceCredits > 0) this.addCurrency(userId, 'credits', distanceCredits, 'driving_distance');
      if (lapCompleted) {
        this.addCurrency(userId, 'credits', 150, 'clean_lap');
        if (isCleanLap) this.addCurrency(userId, 'credits', 50, 'clean_lap');
      }
    }
    this.refreshAchievementBadges(userId);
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
    if (submission.sessionToken) {
      const session = this.getAccountBySession(submission.sessionToken);
      if (!session.success || !session.account) {
        return { accepted: false, reason: 'Invalid or expired lap submission session.', newPersonalBest: false, newWorldRecord: false };
      }
      if (session.account.driverTag.trim().toLowerCase() !== tagKey) {
        return { accepted: false, reason: 'Lap driverTag does not match the signed-in account.', newPersonalBest: false, newWorldRecord: false };
      }
    }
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
    if (this.bannedUsers.has(userId) || this.deletedUserIds.has(userId)) {
      return {
        accepted: false,
        reason: 'This driver account is suspended or deleted and cannot submit laps.',
        newPersonalBest: false,
        newWorldRecord: false,
      };
    }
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
    const avgSpeedKmh = computeLapAverageSpeedKmh(circuitId, submission.totalLapTimeMs);

    if (bounds) {
      if (submission.totalLapTimeMs < bounds.minPlausibleLapTimeMs) {
        return {
          accepted: false,
          reason: `Anti-Cheat: Lap time (${(submission.totalLapTimeMs / 1000).toFixed(2)}s) exceeds physical minimum homologation threshold (${(bounds.minPlausibleLapTimeMs / 1000).toFixed(2)}s) for ${bounds.name}.`,
          newPersonalBest: false,
          newWorldRecord: false,
        };
      }

      if (avgSpeedKmh !== null && avgSpeedKmh > bounds.maxPlausibleAverageSpeedKmh) {
        return {
          accepted: false,
          reason: `Anti-Cheat: Average speed (${avgSpeedKmh.toFixed(1)} km/h) exceeds physical limit (${bounds.maxPlausibleAverageSpeedKmh} km/h).`,
          newPersonalBest: false,
          newWorldRecord: false,
        };
      }
    }

    // 4. Physical Vehicle Top Speed Check (allows 2026 F1 Straight Mode + ERS / Le Mans top speeds)
    if (submission.topSpeedKmh > 415.0) {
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

    // Commit to global leaderboard (ONE personal best entry per driver account per circuit + vehicle class)
    let board = this.leaderboards.get(circuitId) || [];
    const vehicleClass = (submission.vehicleClass || 'GTE').trim() || 'GTE';
    const classKey = normalizeClassKey(vehicleClass);
    const entryId = `${userId}_${circuitId}_${classKey}`;
    const existingEntryIdx = board.findIndex(
      (e) =>
        e.id === entryId ||
        (e.driverTag.trim().toLowerCase() === account.driverTag.toLowerCase() &&
          normalizeClassKey(e.vehicleClass) === classKey)
    );

    const vehicleName = (() => {
      if (submission.vehicleId.includes('rsr')) return 'Porsche 911 RSR-19 (992)';
      try {
        return VehicleRegistry.getVehicle(submission.vehicleId).name;
      } catch {
        return submission.vehicleId;
      }
    })();

    const newEntry: LeaderboardEntry = {
      rank: 1,
      id: entryId,
      userId,
      driverTag: account.driverTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      circuitId,
      vehicleId: submission.vehicleId,
      vehicleName,
      vehicleClass,
      weather: submission.weather || 'clear',
      inputCategory: submission.inputCategory || 'keyboard',
      lapTimeMs: submission.totalLapTimeMs,
      lapTimeFormatted: formatLapTime(submission.totalLapTimeMs),
      deltaToLeaderMs: 0,
      sectorSplitsMs: submission.sectorSplitsMs,
      sectorLayoutVersion: SECTOR_LAYOUT_VERSION,
      topSpeedKmh: submission.topSpeedKmh,
      averageSpeedKmh: avgSpeedKmh ?? undefined,
      timestamp: Date.now(),
      hasGhostTrajectory: !!(submission.ghostTrajectory && submission.ghostTrajectory.length > 0),
    };

    const previousOverallLeaderTimeMs = board.length > 0 ? board[0].lapTimeMs : Infinity;
    const previousClassLeaderTimeMs = board
      .filter((e) => normalizeClassKey(e.vehicleClass) === classKey)
      .reduce((min, e) => Math.min(min, e.lapTimeMs), Infinity);
    let improvedBoardEntry = false;
    if (existingEntryIdx >= 0) {
      if (submission.totalLapTimeMs < board[existingEntryIdx].lapTimeMs) {
        board[existingEntryIdx] = newEntry;
        improvedBoardEntry = true;
      }
    } else {
      board.push(newEntry);
      improvedBoardEntry = true;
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

    const updatedEntry = board.find(
      (e) =>
        e.id === entryId ||
        (e.driverTag.trim().toLowerCase() === account.driverTag.toLowerCase() &&
          normalizeClassKey(e.vehicleClass) === classKey)
    );
    const leaderboardRank = updatedEntry ? updatedEntry.rank : board.length;
    const classBoard = board.filter((e) => normalizeClassKey(e.vehicleClass) === classKey);
    const classRank = classBoard.findIndex(
      (e) =>
        e.id === entryId ||
        (e.driverTag.trim().toLowerCase() === account.driverTag.toLowerCase() &&
          normalizeClassKey(e.vehicleClass) === classKey)
    ) + 1;
    const classWorldRecord =
      improvedBoardEntry &&
      classRank === 1 &&
      submission.totalLapTimeMs < previousClassLeaderTimeMs;
    const overallWorldRecord =
      improvedBoardEntry &&
      leaderboardRank === 1 &&
      submission.totalLapTimeMs < previousOverallLeaderTimeMs;
    const isWorldRecord = classWorldRecord;

    // If new World Record, persist active WR ghost trajectory
    if (isWorldRecord && submission.ghostTrajectory && submission.ghostTrajectory.length > 0) {
      const wrKey = `${circuitId}_${vehicleClass}_${submission.weather || 'clear'}`;
      this.wrGhosts.set(wrKey, submission.ghostTrajectory);
    }

    const session = submission.sessionToken ? this.getAccountBySession(submission.sessionToken) : null;
    if (session?.success && session.account?.id === userId) {
      if (newPersonalBest) this.addCurrency(userId, 'credits', 250, 'personal_best', entryId);
      if (isWorldRecord) this.addCurrency(userId, 'credits', 500, 'world_record', entryId);
    }
    this.refreshAchievementBadges(userId);
    this.saveToDisk();

    return {
      accepted: true,
      newPersonalBest,
      newWorldRecord: isWorldRecord,
      classWorldRecord,
      overallWorldRecord,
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
    let board = [...(this.leaderboards.get(circuitId) || [])];

    // Filter by canonical vehicle class bucket (e.g. GT3 includes legacy GTE/LMGT3/GTD; Hypercar includes GTP/LMDh/LMH)
    if (filter.vehicleClass && filter.vehicleClass !== 'all') {
      const targetBucket = normalizeLeaderboardClassBucket(filter.vehicleClass);
      board = board.filter((e) => normalizeLeaderboardClassBucket(e.vehicleClass) === targetBucket);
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

    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);

    // Uncluttered ALL view: keep only the fastest #1 record per canonical class bucket
    if (filter.classLeadersOnly && (!filter.vehicleClass || filter.vehicleClass === 'all')) {
      const seenBuckets = new Set<string>();
      board = board.filter((entry) => {
        const bucket = normalizeLeaderboardClassBucket(entry.vehicleClass);
        if (seenBuckets.has(bucket)) return false;
        seenBuckets.add(bucket);
        return true;
      });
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
    const paged = board.slice(offset, offset + limit).map((entry) => this.enrichLeaderboardEntry(entry));

    return { total, entries: paged };
  }

  public isRegisteredNonGuestAccount(driverTag: string): boolean {
    const tagKey = (driverTag || '').trim().toLowerCase();
    const userId = this.tagToUserId.get(tagKey);
    if (!userId) return false;
    const acc = this.users.get(userId);
    return Boolean(acc && !acc.isGuest);
  }

  public issueGuestSessionToken(driverTag: string): string | null {
    const tagKey = driverTag.trim().toLowerCase();
    const userId = this.tagToUserId.get(tagKey);
    if (!userId) return null;
    const account = this.users.get(userId);
    if (!account || !account.isGuest) return null;
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();
    return sessionToken;
  }

  public mergeSharedLeaderboardEntries(circuitId: string, remoteEntries: LeaderboardEntry[]): void {
    if (!Array.isArray(remoteEntries) || remoteEntries.length === 0) return;
    const cid = (circuitId || 'nordschleife').toLowerCase();
    const board = [...(this.leaderboards.get(cid) || [])];

    for (const remote of remoteEntries) {
      if (!remote || !remote.driverTag) continue;
      const tagKey = remote.driverTag.trim().toLowerCase();
      const classKey = normalizeClassKey(remote.vehicleClass);
      const idx = board.findIndex(
        (existing) =>
          existing.id === remote.id ||
          (existing.driverTag.trim().toLowerCase() === tagKey &&
            normalizeClassKey(existing.vehicleClass) === classKey)
      );
      if (idx >= 0) {
        if (remote.lapTimeMs < board[idx].lapTimeMs) {
          board[idx] = { ...remote };
        }
      } else {
        board.push({ ...remote });
      }
    }

    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    if (board.length > 0) {
      const leaderTime = board[0].lapTimeMs;
      board.forEach((entry, index) => {
        entry.rank = index + 1;
        entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
      });
    }
    this.leaderboards.set(cid, board);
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

  public createPairingSession(
    driverTag: string,
    hostIp = 'localhost',
    preferredToken?: string
  ): SessionPairingToken {
    const cleanTag = driverTag.trim().toUpperCase();
    const cleanPreferred = (preferredToken || '').replace(/[\s-]+/g, '').trim();
    const now = Date.now();
    let pairToken = '';
    let preservePaired = false;

    if (/^\d{6}$/.test(cleanPreferred)) {
      const existing = this.pairingTokens.get(cleanPreferred);
      if (!existing || now > existing.expiresAt || existing.driverTag === cleanTag) {
        pairToken = cleanPreferred;
        preservePaired = Boolean(
          existing && now <= existing.expiresAt && existing.driverTag === cleanTag && existing.paired
        );
      }
    }

    if (!pairToken) {
      for (let attempt = 0; attempt < 1000; attempt++) {
        const candidate = Math.floor(100000 + Math.random() * 900000).toString();
        if (!this.pairingTokens.has(candidate)) {
          pairToken = candidate;
          break;
        }
      }
    }
    if (!pairToken) {
      throw new Error('Unable to allocate a unique pairing token.');
    }
    const tokenObj: SessionPairingToken = {
      pairToken,
      driverTag: cleanTag,
      hostIp,
      createdAt: now,
      expiresAt: now + 15 * 60 * 1000, // 15 minutes validity
      paired: preservePaired,
    };

    this.pairingTokens.set(pairToken, tokenObj);
    return tokenObj;
  }

  public upsertPairingSession(tokenObj: SessionPairingToken): void {
    this.pairingTokens.set(tokenObj.pairToken, tokenObj);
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
    known: boolean;
    paired: boolean;
    driverTag?: string;
    expiresAt?: number;
  } {
    const tokenObj = this.pairingTokens.get(pairToken);
    if (!tokenObj) return { known: false, paired: false };
    if (Date.now() > tokenObj.expiresAt) {
      this.pairingTokens.delete(pairToken);
      return { known: false, paired: false };
    }
    return {
      known: true,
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
    isHost = false,
    roomConfig?: SignalRoomConfigPatch
  ): {
    success: boolean;
    inProgress?: boolean;
    message?: string;
    roomCode: string;
    peerId: string;
    isHost: boolean;
    activePeers: string[];
    peerDetails?: Array<{ peerId: string; driverTag: string; isHost: boolean }>;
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
        circuit: 'spa_francorchamps',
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

    // Purge ghost peers inactive for > 65 seconds (loading-safe for Spa/Nordschleife, except the calling peer)
    for (const [id, peer] of room.peers.entries()) {
      if (id !== peerId && now - peer.lastSeen > SIGNAL_STALE_PEER_MS) {
        room.peers.delete(id);
        room.peerInboxes.delete(id);
      }
    }

    // Unlock abandoned empty rooms so a crashed host never permanently locks a room code
    if (room.peers.size === 0) {
      room.sessionStage = 'lobby';
    }

    // Reject joining a session in progress (anti-disruption policy)
    if (room.sessionStage && room.sessionStage !== 'lobby' && room.sessionStage !== 'paddock' && !room.peers.has(peerId)) {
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

    // Preserve host room configuration on room creation or host rejoin
    if (isHost && roomConfig && (room.peers.size === 0 || existingPeer?.isHost)) {
      if (roomConfig.circuit) room.circuit = String(roomConfig.circuit);
      if (typeof roomConfig.lapCount === 'number' && Number.isFinite(roomConfig.lapCount)) {
        room.lapCount = Math.max(1, Math.floor(roomConfig.lapCount));
      }
      if (typeof roomConfig.collisionEnabled === 'boolean') {
        room.collisionEnabled = roomConfig.collisionEnabled;
      }
      if (typeof roomConfig.isPublic === 'boolean') {
        room.isPublic = roomConfig.isPublic;
      }
      if (typeof roomConfig.maxDrivers === 'number' && Number.isFinite(roomConfig.maxDrivers)) {
        room.maxDrivers = Math.max(room.peers.size + (existingPeer ? 0 : 1), Math.max(2, Math.min(16, Math.floor(roomConfig.maxDrivers))));
      }
      if (roomConfig.sessionStage && VALID_SIGNAL_STAGES.has(roomConfig.sessionStage)) {
        room.sessionStage = roomConfig.sessionStage;
      }
    }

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

    const peerDetails = Array.from(room.peers.values())
      .filter((p) => p.peerId !== peerId)
      .map((p) => ({
        peerId: p.peerId,
        driverTag: p.driverTag || p.peerId,
        isHost: p.isHost,
      }));

    return {
      success: true,
      roomCode: code,
      peerId,
      isHost: actualHost,
      activePeers: existingPeers,
      peerDetails,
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
        circuit: 'spa_francorchamps',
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
    const applyRoomConfig = () => {
      if (!config) return;
      if (config.circuit) room.circuit = config.circuit;
      if (typeof config.lapCount === 'number') room.lapCount = config.lapCount;
      if (typeof config.collisionEnabled === 'boolean') room.collisionEnabled = config.collisionEnabled;
      if (typeof config.isPublic === 'boolean') room.isPublic = config.isPublic;
      if (typeof config.maxDrivers === 'number') {
        room.maxDrivers = Math.max(room.peers.size, Math.max(2, Math.min(16, Math.floor(config.maxDrivers))));
      }
    };
    if (type === 'lobby_config_update' && config && canControlSession) {
      applyRoomConfig();
      if (config.sessionStage) room.sessionStage = config.sessionStage;
    } else if (type === 'race_start_qualifying' && canControlSession) {
      applyRoomConfig();
      room.sessionStage = 'qualifying';
    } else if (type === 'race_start_launch' && canControlSession) {
      applyRoomConfig();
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

    const pushToInbox = (inbox: ServerlessSignalMessage[]): void => {
      if (
        type === 'peer_pose_relay' ||
        type === 'race_timing_update' ||
        type === 'race_timing_snapshot' ||
        type === 'ai_field_frame'
      ) {
        const prevIdx = inbox.findIndex((entry) => entry.type === type && entry.from === from);
        if (prevIdx >= 0) {
          inbox[prevIdx] = msg;
          return;
        }
      }
      inbox.push(msg);
      if (inbox.length > 128) inbox.splice(0, inbox.length - 128);
    };

    let count = 0;
    if (to && to !== 'all') {
      let inbox = room.peerInboxes.get(to);
      if (!inbox) {
        inbox = [];
        room.peerInboxes.set(to, inbox);
      }
      pushToInbox(inbox);
      count++;
    } else {
      // Broadcast to all other peers in room
      for (const [peerId, inbox] of room.peerInboxes.entries()) {
        if (peerId !== from) {
          pushToInbox(inbox);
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
    peerDetails?: Array<{ peerId: string; driverTag: string; isHost: boolean }>;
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
        circuit: 'spa_francorchamps',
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

    // Prune stale ghost peers who have not polled within 65000ms (loading-safe for Spa/Nordschleife)
    for (const [pid, p] of room.peers.entries()) {
      if (pid !== peerId && now - p.lastSeen > SIGNAL_STALE_PEER_MS) {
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
    const peerDetails = Array.from(room.peers.values())
      .filter((p) => p.peerId !== peerId)
      .map((p) => ({
        peerId: p.peerId,
        driverTag: p.driverTag || p.peerId,
        isHost: p.isHost,
      }));

    return {
      success: true,
      messages,
      activePeers,
      peerDetails,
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

  // ==========================================
  // ACCOUNT-BOUND CROSS-TRACK CAR SETUP PRESETS
  // ==========================================

  public getUserCarSetups(userId: string, vehicleId?: string): SavedCarSetupPreset[] {
    const list = this.carSetups.get(userId) || [];
    const filtered = vehicleId ? list.filter((item) => item.vehicleId === vehicleId) : list;
    return filtered.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public replaceUserCarSetups(userId: string, presets: SavedCarSetupPreset[]): void {
    const clean = presets
      .filter((p) => p && p.userId === userId && VehicleRegistry.hasVehicle(p.vehicleId))
      .map((p) => ({
        ...p,
        setup: sanitizeCarSetup(p.setup, VehicleRegistry.getVehicle(p.vehicleId)),
      }));
    this.carSetups.set(userId, clean);
  }

  public saveUserCarSetup(
    userId: string,
    vehicleId: string,
    name: string,
    rawSetup: Partial<CarSetup>,
    presetId?: string
  ): {
    success: boolean;
    message?: string;
    preset?: SavedCarSetupPreset;
    presets?: SavedCarSetupPreset[];
  } {
    if (!this.users.has(userId)) {
      return { success: false, message: 'Account not found.' };
    }
    if (!VehicleRegistry.hasVehicle(vehicleId)) {
      return { success: false, message: 'Unknown vehicle profile.' };
    }

    const nameCheck = validateSetupPresetName(name);
    if (!nameCheck.valid || !nameCheck.cleanName) {
      return { success: false, message: nameCheck.reason || 'Invalid setup name.' };
    }

    const profile = VehicleRegistry.getVehicle(vehicleId);
    const sanitizedSetup = sanitizeCarSetup(rawSetup, profile);
    const existing = [...(this.carSetups.get(userId) || [])];
    const now = Date.now();
    const targetNameLower = nameCheck.cleanName.toLowerCase();

    // Update by explicit presetId (only if owned by userId) or case-insensitive matching name for this car
    let existingIdx = presetId ? existing.findIndex((p) => p.id === presetId) : -1;
    if (existingIdx >= 0 && existing[existingIdx].userId !== userId) {
      return { success: false, message: 'Cannot modify another driver preset.' };
    }
    if (existingIdx < 0) {
      existingIdx = existing.findIndex(
        (p) => p.vehicleId === vehicleId && p.name.toLowerCase() === targetNameLower
      );
    }

    let saved: SavedCarSetupPreset;
    if (existingIdx >= 0) {
      saved = {
        ...existing[existingIdx],
        vehicleId,
        name: nameCheck.cleanName,
        setup: sanitizedSetup,
        updatedAt: now,
      };
      existing[existingIdx] = saved;
    } else {
      const carCount = existing.filter((p) => p.vehicleId === vehicleId).length;
      if (carCount >= 25) {
        return { success: false, message: 'Maximum 25 saved setups per car.' };
      }
      if (existing.length >= 100) {
        return { success: false, message: 'Maximum 100 saved setups per account.' };
      }
      saved = {
        id: `stp_${crypto.randomBytes(8).toString('hex')}`,
        userId,
        vehicleId,
        name: nameCheck.cleanName,
        setup: sanitizedSetup,
        createdAt: now,
        updatedAt: now,
      };
      existing.unshift(saved);
    }

    this.carSetups.set(userId, existing);
    this.saveToDisk();
    return {
      success: true,
      preset: saved,
      presets: this.getUserCarSetups(userId),
    };
  }

  public deleteUserCarSetup(
    userId: string,
    presetId: string
  ): { success: boolean; message?: string; presets?: SavedCarSetupPreset[] } {
    if (!presetId) {
      return { success: false, message: 'Missing preset ID.' };
    }
    const existing = this.carSetups.get(userId) || [];
    const idx = existing.findIndex((p) => p.id === presetId);
    if (idx < 0) {
      return { success: false, message: 'Saved setup not found for your account.' };
    }
    if (existing[idx].userId !== userId) {
      return { success: false, message: 'Forbidden: preset belongs to another driver.' };
    }
    const next = existing.filter((p) => p.id !== presetId);
    this.carSetups.set(userId, next);
    this.saveToDisk();
    return {
      success: true,
      presets: this.getUserCarSetups(userId),
    };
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
