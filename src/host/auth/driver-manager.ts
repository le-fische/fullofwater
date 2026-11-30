import {
  UserAccount,
  DriverProfile,
  DriverStats,
  PersonalRecord,
  LapSubmissionPayload,
  LapSubmissionResult,
  GhostKeyframePayload,
  RegisterPayload,
  LoginPayload,
  ClaimGuestPayload,
  AuthResponse,
  LeaderboardFilter,
  LeaderboardEntry,
  InputCategory,
} from '../../common/auth/driver-types';

const STORAGE_KEY_TOKEN = 'fullofwater_driver_token';
const STORAGE_KEY_GUEST_TAG = 'fullofwater_guest_tag';
const STORAGE_KEY_CACHED_ACCOUNT = 'fullofwater_cached_account';
export const COOKIE_NAME_SESSION = 'fullofwater_session';
export const COOKIE_NAME_IDENTITY = 'fullofwater_last_identity';

export function getClientCookie(name: string): string | null {
  if (typeof document === 'undefined' || typeof document.cookie !== 'string') return null;
  const match = document.cookie.match(
    new RegExp('(?:^|; )' + name.replace(/([\.$?*|{}\(\)\[\]\\\/\+^])/g, '\\$1') + '=([^;]*)')
  );
  return match ? decodeURIComponent(match[1]) : null;
}

export function setClientCookie(name: string, value: string, days: number = 30): void {
  if (typeof document === 'undefined') return;
  const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toUTCString();
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax${secure}`;
  } catch {
    // ignore in environments without cookie support
  }
}

export function clearClientCookie(name: string): void {
  if (typeof document === 'undefined') return;
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
  try {
    document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax${secure}`;
  } catch {
    // ignore in environments without cookie support
  }
}

export class DriverManager {
  private currentAccount: UserAccount | null = null;
  private currentProfile: DriverProfile | null = null;
  private currentStats: DriverStats | null = null;
  private currentRecords: PersonalRecord[] = [];
  private sessionToken: string | null = null;

  // Active Pairing Session
  private activePairToken: string | null = null;
  private pairingSessionPromise: Promise<string | null> | null = null;
  private isPhonePairingVerified = false;
  private pairingPollTimer: ReturnType<typeof setInterval> | null = null;

  // Live session telemetry accumulation
  private sessionDistanceMeters = 0;
  private sessionFlightTimeSeconds = 0;
  private sessionMaxSpeedKmh = 0;
  private lastFlushTime = 0;

  // Event callbacks
  public onAuthChange?: (account: UserAccount | null, stats: DriverStats | null) => void;
  public onPairingStatusChange?: (isPaired: boolean, pairToken: string) => void;
  public onPairTokenCreated?: (pairToken: string) => void;

  constructor() {
    this.initSession();
  }

  private async initSession(): Promise<void> {
    if (typeof localStorage === 'undefined') return;

    // Check persistent cookie first, then localStorage
    const cookieToken = getClientCookie(COOKIE_NAME_SESSION);
    const localToken = localStorage.getItem(STORAGE_KEY_TOKEN);
    const savedToken = cookieToken || localToken;

    // Always try /api/auth/profile first (sends HttpOnly/browser session cookie via credentials: 'same-origin')
    try {
      const profileUrl = savedToken
        ? `/api/auth/profile?token=${encodeURIComponent(savedToken)}`
        : '/api/auth/profile';
      const res = await fetch(profileUrl, {
        credentials: 'same-origin',
      });
      if (res.ok) {
        const data: AuthResponse = await res.json();
        if (data.success && data.account) {
          this.currentAccount = data.account;
          this.currentProfile = data.profile || null;
          this.currentStats = data.stats || null;
          this.currentRecords = data.personalRecords || [];
          this.sessionToken = data.sessionToken || savedToken || null;
          if (this.sessionToken) {
            setClientCookie(COOKIE_NAME_SESSION, this.sessionToken, 30);
            localStorage.setItem(STORAGE_KEY_TOKEN, this.sessionToken);
          }
          if (!data.account.isGuest) {
            setClientCookie(COOKIE_NAME_IDENTITY, data.account.email || data.account.driverTag, 30);
          }
          localStorage.setItem(STORAGE_KEY_CACHED_ACCOUNT, JSON.stringify(data.account));
          this.notifyAuthChange();
          return;
        }
      }
    } catch (err) {
      console.warn('[DriverManager] Network error verifying session token:', err);
    }

    if (savedToken) {
      // If server is offline or temporarily restarted, check cached authenticated account
      const cachedAccountRaw = localStorage.getItem(STORAGE_KEY_CACHED_ACCOUNT);
      if (cachedAccountRaw) {
        try {
          const cached = JSON.parse(cachedAccountRaw);
          if (cached && cached.driverTag && !cached.isGuest) {
            this.currentAccount = cached;
            this.currentProfile = {
              userId: cached.id,
              driverTag: cached.driverTag,
              displayName: cached.displayName || cached.driverTag,
              countryCode: cached.countryCode || 'GLOBAL',
              avatarColor: cached.avatarColor || '#38bdf8',
              preferredUnits: cached.preferredUnits || 'km/h',
              isDeveloper: cached.isDeveloper,
              joinedDate: cached.createdAt || Date.now(),
            };
            this.sessionToken = savedToken;
            this.notifyAuthChange();
            return;
          }
        } catch {
          // ignore cache parse error
        }
      }
    }

    // Initialize or restore guest identity ONLY when no valid user account exists
    let guestTag = localStorage.getItem(STORAGE_KEY_GUEST_TAG);
    if (!guestTag) {
      guestTag = `GUEST_${Math.floor(1000 + Math.random() * 9000)}`;
      localStorage.setItem(STORAGE_KEY_GUEST_TAG, guestTag);
    }

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          driverTag: guestTag,
          email: `${guestTag.toLowerCase()}@guest.local`,
          displayName: guestTag,
          isGuest: true,
        }),
      });
      if (res.ok) {
        const data: AuthResponse = await res.json();
        if (data.success && data.account) {
          this.currentAccount = data.account;
          this.currentProfile = data.profile || null;
          this.currentStats = data.stats || null;
          this.sessionToken = data.sessionToken || null;
          if (this.sessionToken) {
            localStorage.setItem(STORAGE_KEY_TOKEN, this.sessionToken);
            setClientCookie(COOKIE_NAME_SESSION, this.sessionToken, 30);
          }
          this.notifyAuthChange();
          return;
        }
      }
    } catch {
      // Fallback in-memory guest
    }

    // Offline in-memory fallback
    this.currentAccount = {
      id: `usr_${guestTag}`,
      driverTag: guestTag,
      email: `${guestTag.toLowerCase()}@guest.local`,
      displayName: guestTag,
      countryCode: 'DE',
      avatarColor: '#38bdf8',
      preferredUnits: 'km/h',
      isGuest: true,
      createdAt: Date.now(),
    };
    this.currentProfile = {
      userId: this.currentAccount.id,
      driverTag: guestTag,
      displayName: guestTag,
      countryCode: 'DE',
      avatarColor: '#38bdf8',
      preferredUnits: 'km/h',
      joinedDate: Date.now(),
    };
    this.currentStats = {
      userId: this.currentAccount.id,
      driverTag: guestTag,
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
    };
    this.notifyAuthChange();
  }

  public getAccount(): UserAccount | null {
    return this.currentAccount;
  }

  public getProfile(): DriverProfile | null {
    return this.currentProfile;
  }

  public getStats(): DriverStats | null {
    return this.currentStats;
  }

  public getPersonalRecords(): PersonalRecord[] {
    return this.currentRecords;
  }

  public isGuest(): boolean {
    return !this.currentAccount || this.currentAccount.isGuest;
  }

  public getDriverTag(): string {
    return this.currentAccount?.driverTag || (typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY_GUEST_TAG) : null) || 'GUEST';
  }

  public getDisplayName(): string {
    return this.currentAccount?.displayName || this.currentProfile?.displayName || this.getDriverTag();
  }

  public getSessionToken(): string | null {
    return this.sessionToken;
  }

  public getRememberedIdentity(): string {
    return getClientCookie(COOKIE_NAME_IDENTITY) || '';
  }

  /**
   * Instantly updates guest identity (callsign/tag, display name, country) without requiring email.
   */
  public updateGuestIdentity(tag: string, displayName?: string, countryCode?: string): void {
    const cleanTag = tag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
    if (!cleanTag || cleanTag.length < 2) return;

    if (!this.currentAccount) {
      this.currentAccount = {
        id: `usr_${cleanTag}`,
        driverTag: cleanTag,
        email: `${cleanTag.toLowerCase()}@guest.local`,
        displayName: displayName?.trim() || cleanTag,
        countryCode: countryCode ? countryCode.toUpperCase() : 'GLOBAL',
        avatarColor: '#38bdf8',
        preferredUnits: 'km/h',
        isGuest: true,
        createdAt: Date.now(),
      };
      this.currentProfile = {
        userId: this.currentAccount.id,
        driverTag: cleanTag,
        displayName: displayName?.trim() || cleanTag,
        countryCode: this.currentAccount.countryCode,
        avatarColor: '#38bdf8',
        preferredUnits: 'km/h',
        joinedDate: Date.now(),
      };
      this.currentStats = {
        userId: this.currentAccount.id,
        driverTag: cleanTag,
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
      };
    } else {
      this.currentAccount.driverTag = cleanTag;
      if (displayName) this.currentAccount.displayName = displayName.trim();
      if (countryCode) this.currentAccount.countryCode = countryCode.toUpperCase();

      if (this.currentProfile) {
        this.currentProfile.driverTag = cleanTag;
        if (displayName) this.currentProfile.displayName = displayName.trim();
        if (countryCode) this.currentProfile.countryCode = countryCode.toUpperCase();
      }
      if (this.currentStats) {
        this.currentStats.driverTag = cleanTag;
      }
    }

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_GUEST_TAG, cleanTag);
    }
    this.notifyAuthChange();
  }

  private notifyAuthChange(): void {
    if (this.onAuthChange) {
      this.onAuthChange(this.currentAccount, this.currentStats);
    }
  }

  // ==========================================
  // AUTHENTICATION API METHODS
  // ==========================================

  public async register(payload: RegisterPayload): Promise<AuthResponse> {
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const data: AuthResponse = await res.json();
      if (data.success && data.account) {
        this.currentAccount = data.account;
        this.currentProfile = data.profile || null;
        this.currentStats = data.stats || null;
        this.currentRecords = data.personalRecords || [];
        this.sessionToken = data.sessionToken || null;
        if (this.sessionToken) {
          setClientCookie(COOKIE_NAME_SESSION, this.sessionToken, 30);
          setClientCookie(COOKIE_NAME_IDENTITY, data.account.email || data.account.driverTag, 30);
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY_TOKEN, this.sessionToken);
            localStorage.setItem(STORAGE_KEY_CACHED_ACCOUNT, JSON.stringify(data.account));
          }
        }
        this.notifyAuthChange();
      }
      return data;
    } catch (err: any) {
      return { success: false, message: err.message || 'Network error during registration.' };
    }
  }

  public async login(payload: LoginPayload): Promise<AuthResponse> {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const data: AuthResponse = await res.json();
      if (data.success && data.account) {
        this.currentAccount = data.account;
        this.currentProfile = data.profile || null;
        this.currentStats = data.stats || null;
        this.currentRecords = data.personalRecords || [];
        this.sessionToken = data.sessionToken || null;
        if (this.sessionToken) {
          setClientCookie(COOKIE_NAME_SESSION, this.sessionToken, 30);
          setClientCookie(COOKIE_NAME_IDENTITY, data.account.email || data.account.driverTag, 30);
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY_TOKEN, this.sessionToken);
            localStorage.setItem(STORAGE_KEY_CACHED_ACCOUNT, JSON.stringify(data.account));
          }
        }
        this.notifyAuthChange();
      }
      return data;
    } catch (err: any) {
      return { success: false, message: err.message || 'Network error during login.' };
    }
  }

  public async claimGuestLicense(payload: ClaimGuestPayload): Promise<AuthResponse> {
    try {
      const res = await fetch('/api/auth/claim-guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const data: AuthResponse = await res.json();
      if (data.success && data.account) {
        this.currentAccount = data.account;
        this.currentProfile = data.profile || null;
        this.currentStats = data.stats || null;
        this.currentRecords = data.personalRecords || [];
        this.sessionToken = data.sessionToken || null;
        if (this.sessionToken) {
          setClientCookie(COOKIE_NAME_SESSION, this.sessionToken, 30);
          setClientCookie(COOKIE_NAME_IDENTITY, data.account.email || data.account.driverTag, 30);
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY_TOKEN, this.sessionToken);
            localStorage.setItem(STORAGE_KEY_CACHED_ACCOUNT, JSON.stringify(data.account));
          }
        }
        this.notifyAuthChange();
      }
      return data;
    } catch (err: any) {
      return { success: false, message: err.message || 'Network error claiming guest account.' };
    }
  }

  public async sendVerificationCode(email: string): Promise<{ success: boolean; message: string; code?: string }> {
    try {
      const res = await fetch('/api/auth/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email }),
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, message: err.message || 'Failed to send verification code.' };
    }
  }

  public async verifyEmailCode(email: string, code: string): Promise<{ success: boolean; message: string }> {
    try {
      const res = await fetch('/api/auth/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email, code }),
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, message: err.message || 'Failed to verify code.' };
    }
  }

  public async logout(): Promise<void> {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
      });
    } catch {
      // offline logout
    }
    clearClientCookie(COOKIE_NAME_SESSION);
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY_TOKEN);
      localStorage.removeItem(STORAGE_KEY_CACHED_ACCOUNT);
    }
    this.sessionToken = null;
    this.currentAccount = null;
    this.currentProfile = null;
    this.currentStats = null;
    this.currentRecords = [];
    this.initSession();
  }

  // ==========================================
  // AUTOMATED PHONE CONTROLLER PAIRING
  // ==========================================

  public async startPairingSession(hostIp: string, forceNew: boolean = false): Promise<string | null> {
    if (!forceNew && this.activePairToken) {
      return this.activePairToken;
    }
    if (!forceNew && this.pairingSessionPromise) {
      return this.pairingSessionPromise;
    }

    this.pairingSessionPromise = (async () => {
      this.stopPairingPoll();
      const tag = this.getDriverTag();

      try {
        const res = await fetch('/api/pair/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ driverTag: tag, hostIp }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.success && data.pairing) {
            this.activePairToken = data.pairing.pairToken;
            this.isPhonePairingVerified = false;
            this.startPairingPoll();
            if (this.onPairTokenCreated && this.activePairToken) {
              this.onPairTokenCreated(this.activePairToken);
            }
            return this.activePairToken;
          }
        }
      } catch {
        // Fallback local 6-digit PIN
      }

      this.activePairToken = Math.floor(100000 + Math.random() * 900000).toString();
      this.isPhonePairingVerified = false;
      this.startPairingPoll();
      if (this.onPairTokenCreated && this.activePairToken) {
        this.onPairTokenCreated(this.activePairToken);
      }
      return this.activePairToken;
    })().finally(() => {
      this.pairingSessionPromise = null;
    });

    return this.pairingSessionPromise;
  }

  public getActivePairToken(): string | null {
    return this.activePairToken;
  }

  public isPhonePaired(): boolean {
    return this.isPhonePairingVerified;
  }

  private startPairingPoll(): void {
    if (this.pairingPollTimer !== null) return;
    this.pairingPollTimer = setInterval(async () => {
      if (!this.activePairToken || this.isPhonePairingVerified) return;
      try {
        const res = await fetch(`/api/pair/status?token=${encodeURIComponent(this.activePairToken)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.paired && !this.isPhonePairingVerified) {
            this.isPhonePairingVerified = true;
            if (this.onPairingStatusChange) {
              this.onPairingStatusChange(true, this.activePairToken!);
            }
          }
        }
      } catch {
        // Silently retry
      }
    }, 3000);
  }

  public stopPairingPoll(): void {
    if (this.pairingPollTimer !== null) {
      clearInterval(this.pairingPollTimer);
      this.pairingPollTimer = null;
    }
  }

  // ==========================================
  // TELEMETRY & ACTIVITY STATS TRACKING
  // ==========================================

  public accumulateSessionStep(
    distanceDeltaM: number,
    speedKmh: number,
    isAirborne: boolean,
    stepDtSeconds: number
  ): void {
    if (distanceDeltaM > 0) {
      this.sessionDistanceMeters += distanceDeltaM;
    }
    if (isAirborne && stepDtSeconds > 0) {
      this.sessionFlightTimeSeconds += stepDtSeconds;
    }
    if (speedKmh > this.sessionMaxSpeedKmh) {
      this.sessionMaxSpeedKmh = speedKmh;
    }

    const now = performance.now();
    // Flush telemetry stats to API every 15 seconds or on significant milestone
    if (now - this.lastFlushTime > 15000 && this.sessionDistanceMeters > 50) {
      this.flushTelemetryStats(false, false, 'porsche_911_rsr_19_992', 'Rexy Green #80');
    }
  }

  public async flushTelemetryStats(
    lapCompleted: boolean,
    isCleanLap: boolean,
    vehicleId: string,
    liveryName: string
  ): Promise<void> {
    const deltaKm = Math.round((this.sessionDistanceMeters / 1000) * 100) / 100;
    const flightTime = Math.round(this.sessionFlightTimeSeconds * 10) / 10;
    const speed = this.sessionMaxSpeedKmh;

    this.sessionDistanceMeters = 0;
    this.sessionFlightTimeSeconds = 0;
    this.lastFlushTime = performance.now();

    if (deltaKm <= 0 && !lapCompleted) return;

    try {
      const res = await fetch('/api/stats/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driverTag: this.getDriverTag(),
          deltaKm,
          lapCompleted,
          isCleanLap,
          vehicleId,
          liveryName,
          flightTimeDeltaSeconds: flightTime,
          currentSpeedKmh: speed,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.stats) {
          this.currentStats = data.stats;
          this.notifyAuthChange();
        }
      }
    } catch {
      // Local stat accumulation fallback
      if (this.currentStats) {
        this.currentStats.totalDistanceKm += deltaKm;
        if (lapCompleted) {
          this.currentStats.totalLapsCompleted += 1;
          if (isCleanLap) this.currentStats.cleanLapsCompleted += 1;
          this.currentStats.cleanLapRatio = Math.round(
            (this.currentStats.cleanLapsCompleted / this.currentStats.totalLapsCompleted) * 100
          );
        }
        this.currentStats.maxTopSpeedKmh = Math.max(this.currentStats.maxTopSpeedKmh, speed);
        this.notifyAuthChange();
      }
    }
  }

  // ==========================================
  // SERVERLESS LAP SUBMISSION & LEADERBOARD
  // ==========================================

  public async submitLap(
    circuitId: string,
    vehicleId: string,
    vehicleClass: string,
    weather: string,
    inputCategory: InputCategory,
    totalLapTimeMs: number,
    sectorSplitsMs: number[],
    topSpeedKmh: number,
    isLapValid: boolean,
    ghostTrajectory?: GhostKeyframePayload[]
  ): Promise<LapSubmissionResult> {
    // Flush pending session stats with lap completed flag
    await this.flushTelemetryStats(true, isLapValid, vehicleId, 'Rexy Green #80');

    const payload: LapSubmissionPayload = {
      driverTag: this.getDriverTag(),
      sessionToken: this.sessionToken || undefined,
      circuitId,
      vehicleId,
      vehicleClass,
      weather,
      inputCategory,
      totalLapTimeMs,
      sectorSplitsMs,
      topSpeedKmh,
      isLapValid,
      ghostTrajectory,
    };

    try {
      const res = await fetch('/api/laps/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data: LapSubmissionResult = await res.json();
      return data;
    } catch (err: any) {
      return {
        accepted: false,
        reason: err.message || 'Network submission error.',
        newPersonalBest: false,
        newWorldRecord: false,
      };
    }
  }

  public async fetchLeaderboard(filter: LeaderboardFilter): Promise<{
    total: number;
    entries: LeaderboardEntry[];
  }> {
    const params = new URLSearchParams();
    if (filter.circuitId) params.set('circuit', filter.circuitId);
    if (filter.vehicleClass) params.set('class', filter.vehicleClass);
    if (filter.weather) params.set('weather', filter.weather);
    if (filter.inputCategory) params.set('input', filter.inputCategory);
    if (filter.limit) params.set('limit', filter.limit.toString());
    if (filter.offset) params.set('offset', filter.offset.toString());

    try {
      const res = await fetch(`/api/leaderboard?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        return { total: data.total, entries: data.entries };
      }
    } catch {
      // Fallback empty
    }
    return { total: 0, entries: [] };
  }

  public async fetchWorldRecordGhost(
    circuitId: string,
    vehicleClass = 'GTE',
    weather = 'clear'
  ): Promise<{
    hasGhost: boolean;
    lapTimeMs: number;
    driverTag: string;
    keyframes: GhostKeyframePayload[];
  } | null> {
    try {
      const res = await fetch(
        `/api/ghost/wr?circuit=${encodeURIComponent(circuitId)}&class=${encodeURIComponent(
          vehicleClass
        )}&weather=${encodeURIComponent(weather)}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.ghost) {
          return data.ghost;
        }
      }
    } catch {
      // Network error
    }
    return null;
  }
}
