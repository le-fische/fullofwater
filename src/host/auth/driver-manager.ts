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
import { CarSetup } from '../../common/types';
import {
  SavedCarSetupPreset,
  sanitizeCarSetup,
  validateSetupPresetName,
} from '../../common/car-setup';
import { VehicleRegistry } from '../../common/vehicle-registry';
import {
  AdminChatResponse,
  AdminOverviewResponse,
  AdminTimesResponse,
  AdminUsersResponse,
  ApiResult,
  AuditLogEntry,
  ChatHistoryResponse,
  ChatSendResponse,
  CheckoutResponse,
  CurrencyCode,
  CustomizationLoadout,
  PurchaseResponse,
  SocialAccountState,
  SocialStateResponse,
} from '../../common/auth/social-types';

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
  private currentSocial: SocialAccountState | null = null;
  private sessionToken: string | null = null;

  // Active Pairing Session
  private activePairToken: string | null = null;
  private activePairExpiresAt = 0;
  private activePairDriverTag: string | null = null;
  private activePairServerConfirmed = false;
  private activePairHostIp = 'localhost';
  private pairingSessionPromise: Promise<string | null> | null = null;
  private initSessionPromise: Promise<void>;
  private isPhonePairingVerified = false;
  private pairingPollTimer: ReturnType<typeof setInterval> | null = null;

  // Live session telemetry accumulation
  private sessionDistanceMeters = 0;
  private sessionFlightTimeSeconds = 0;
  private sessionMaxSpeedKmh = 0;
  private lastFlushTime = 0;

  // Event callbacks
  public onAuthChange?: (account: UserAccount | null, stats: DriverStats | null) => void;
  public onSocialChange?: (social: SocialAccountState | null) => void;
  public onPairingStatusChange?: (isPaired: boolean, pairToken: string) => void;
  public onPairTokenCreated?: (pairToken: string) => void;

  constructor() {
    this.initSessionPromise = this.initSession();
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
          void this.refreshSocialState();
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
            void this.refreshSocialState();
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
          void this.refreshSocialState();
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

  public getSocialState(): SocialAccountState | null {
    return this.currentSocial;
  }

  private async authenticatedRequest<T>(pathname: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body) headers.set('Content-Type', 'application/json');
    if (this.sessionToken) headers.set('Authorization', `Bearer ${this.sessionToken}`);
    const res = await fetch(pathname, {
      ...init,
      headers,
      credentials: 'same-origin',
    });
    return await res.json();
  }

  private applySocialState(social: SocialAccountState | null | undefined): void {
    this.currentSocial = social || null;
    this.onSocialChange?.(this.currentSocial);
  }

  public async refreshSocialState(): Promise<SocialAccountState | null> {
    const account = this.currentAccount;
    if (!account || !this.sessionToken) {
      this.applySocialState(null);
      return null;
    }
    try {
      const data = await this.authenticatedRequest<SocialStateResponse>('/api/social/state');
      if (this.currentAccount?.id !== account.id) return this.currentSocial;
      this.applySocialState(data.social);
      return this.currentSocial;
    } catch {
      return this.currentSocial;
    }
  }

  public async updateCustomization(loadout: Partial<CustomizationLoadout>): Promise<SocialStateResponse> {
    try {
      const data = await this.authenticatedRequest<SocialStateResponse>('/api/social/customization', {
        method: 'POST',
        body: JSON.stringify(loadout),
      });
      if (data.success) this.applySocialState(data.social);
      return data;
    } catch (err: any) {
      return { success: false, message: err.message || 'Could not update customization.' };
    }
  }

  public async purchaseCosmetic(cosmeticId: string): Promise<PurchaseResponse> {
    try {
      const data = await this.authenticatedRequest<PurchaseResponse>('/api/shop/purchase', {
        method: 'POST',
        body: JSON.stringify({ cosmeticId }),
      });
      if (data.success) this.applySocialState(data.social);
      return data;
    } catch (err: any) {
      return { success: false, message: err.message || 'Purchase could not be completed.' };
    }
  }

  public async checkoutProduct(productId: string): Promise<CheckoutResponse> {
    try {
      const data = await this.authenticatedRequest<CheckoutResponse>('/api/shop/checkout', {
        method: 'POST',
        body: JSON.stringify({ productId, paymentMethod: 'test' }),
      });
      if (data.success) this.applySocialState(data.social);
      return data;
    } catch (err: any) {
      return { success: false, message: err.message || 'Test checkout could not be completed.' };
    }
  }

  public async fetchChatHistory(scope: 'global' | 'room', roomCode?: string, limit = 50): Promise<ChatHistoryResponse> {
    const params = new URLSearchParams({ scope, limit: String(limit) });
    if (roomCode) params.set('room', roomCode);
    try {
      return await this.authenticatedRequest<ChatHistoryResponse>(`/api/chat/history?${params.toString()}`);
    } catch (err: any) {
      return { success: false, message: err.message || 'Chat history is unavailable.' };
    }
  }

  public async sendChatMessage(scope: 'global' | 'room', roomCode: string | undefined, body: string): Promise<ChatSendResponse> {
    try {
      return await this.authenticatedRequest<ChatSendResponse>('/api/chat/send', {
        method: 'POST',
        body: JSON.stringify({ scope, roomCode, body }),
      });
    } catch (err: any) {
      return { success: false, message: err.message || 'Message could not be sent.' };
    }
  }

  public async fetchAdminOverview(): Promise<AdminOverviewResponse> {
    try {
      return await this.authenticatedRequest<AdminOverviewResponse>('/api/admin/overview');
    } catch (err: any) {
      return { success: false, message: err.message || 'Admin overview is unavailable.' };
    }
  }

  public async fetchAdminUsers(): Promise<AdminUsersResponse> {
    try {
      return await this.authenticatedRequest<AdminUsersResponse>('/api/admin/users');
    } catch (err: any) {
      return { success: false, message: err.message || 'Driver list is unavailable.' };
    }
  }

  public async fetchAdminTimes(circuitId?: string, search = ''): Promise<AdminTimesResponse> {
    const params = new URLSearchParams();
    if (circuitId) params.set('circuit', circuitId);
    if (search) params.set('search', search);
    try {
      return await this.authenticatedRequest<AdminTimesResponse>(`/api/admin/times?${params.toString()}`);
    } catch (err: any) {
      return { success: false, message: err.message || 'Timing moderation is unavailable.' };
    }
  }

  public async deleteAdminTime(circuitId: string, entryId: string, reason: string): Promise<ApiResult> {
    try {
      return await this.authenticatedRequest<ApiResult>('/api/admin/times/delete', {
        method: 'POST',
        body: JSON.stringify({ circuitId, entryId, reason }),
      });
    } catch (err: any) {
      return { success: false, message: err.message || 'Timed entry could not be deleted.' };
    }
  }

  public async fetchAdminChat(): Promise<AdminChatResponse> {
    try {
      return await this.authenticatedRequest<AdminChatResponse>('/api/admin/chat');
    } catch (err: any) {
      return { success: false, message: err.message || 'Chat moderation is unavailable.' };
    }
  }

  public async moderateAdminChat(messageId: string, action: 'delete' | 'restore', reason: string): Promise<ApiResult> {
    try {
      return await this.authenticatedRequest<ApiResult>('/api/admin/chat/moderate', {
        method: 'POST',
        body: JSON.stringify({ messageId, action, reason }),
      });
    } catch (err: any) {
      return { success: false, message: err.message || 'Moderation action could not be completed.' };
    }
  }

  public async muteChat(userId: string, minutes: number, reason: string): Promise<ApiResult> {
    try {
      return await this.authenticatedRequest<ApiResult>('/api/admin/users/mute', {
        method: 'POST',
        body: JSON.stringify({ userId, minutes, reason }),
      });
    } catch (err: any) {
      return { success: false, message: err.message || 'Chat mute could not be applied.' };
    }
  }

  public async adjustCurrency(userId: string, currency: CurrencyCode, amount: number, reason: string): Promise<ApiResult> {
    try {
      return await this.authenticatedRequest<ApiResult>('/api/admin/economy/adjust', {
        method: 'POST',
        body: JSON.stringify({ userId, currency, amount, reason }),
      });
    } catch (err: any) {
      return { success: false, message: err.message || 'Currency adjustment could not be completed.' };
    }
  }

  public async grantMembership(userId: string, days: number, reason: string): Promise<ApiResult> {
    try {
      return await this.authenticatedRequest<ApiResult>('/api/admin/membership/grant', {
        method: 'POST',
        body: JSON.stringify({ userId, days, reason }),
      });
    } catch (err: any) {
      return { success: false, message: err.message || 'Membership could not be granted.' };
    }
  }

  public async grantCosmetic(userId: string, cosmeticId: string, reason: string): Promise<ApiResult> {
    try {
      return await this.authenticatedRequest<ApiResult>('/api/admin/cosmetics/grant', {
        method: 'POST',
        body: JSON.stringify({ userId, cosmeticId, reason }),
      });
    } catch (err: any) {
      return { success: false, message: err.message || 'Cosmetic could not be granted.' };
    }
  }

  public async fetchAuditLog(): Promise<{ success: boolean; message?: string; audit?: AuditLogEntry[] }> {
    try {
      return await this.authenticatedRequest('/api/admin/audit');
    } catch (err: any) {
      return { success: false, message: err.message || 'Audit log is unavailable.' };
    }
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
    const currentTag = this.getDriverTag().trim().toUpperCase();
    if (this.activePairToken && this.activePairDriverTag && this.activePairDriverTag !== currentTag) {
      this.activePairServerConfirmed = false;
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
        void this.refreshSocialState();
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
        void this.refreshSocialState();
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
        void this.refreshSocialState();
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
    this.applySocialState(null);
    this.initSession();
  }

  // ==========================================
  // AUTOMATED PHONE CONTROLLER PAIRING
  // ==========================================

  public async startPairingSession(hostIp: string, forceNew: boolean = false): Promise<string | null> {
    if (hostIp) {
      this.activePairHostIp = hostIp;
    }
    const tag = this.getDriverTag().trim().toUpperCase();
    if (
      !forceNew &&
      this.activePairToken &&
      this.activePairServerConfirmed &&
      Date.now() < this.activePairExpiresAt - 60_000 &&
      this.activePairDriverTag === tag
    ) {
      return this.activePairToken;
    }
    if (!forceNew && this.pairingSessionPromise) {
      return this.pairingSessionPromise;
    }

    const preferredToken = !forceNew && this.activePairToken ? this.activePairToken : undefined;
    this.pairingSessionPromise = (async () => {
      this.stopPairingPoll();

      // Wait briefly for initial session/cookie hydration so the server records the real driverTag.
      let initTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          this.initSessionPromise,
          new Promise<void>((resolve) => {
            initTimer = setTimeout(resolve, 250);
          }),
        ]);
      } finally {
        if (initTimer !== null) clearTimeout(initTimer);
      }

      const resolvedTag = this.getDriverTag().trim().toUpperCase();
      try {
        const res = await fetch('/api/pair/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            driverTag: resolvedTag,
            hostIp: this.activePairHostIp,
            ...(preferredToken ? { preferredToken } : {}),
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.success && data.pairing) {
            this.activePairToken = data.pairing.pairToken;
            this.activePairExpiresAt = data.pairing.expiresAt || Date.now() + 15 * 60 * 1000;
            this.activePairDriverTag = resolvedTag;
            this.activePairServerConfirmed = true;
            this.isPhonePairingVerified = Boolean(data.pairing.paired);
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

      if (forceNew || !this.activePairToken) {
        this.activePairToken = Math.floor(100000 + Math.random() * 900000).toString();
      }
      this.activePairExpiresAt = Date.now() + 15 * 60 * 1000;
      this.activePairDriverTag = resolvedTag;
      this.activePairServerConfirmed = false;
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

  private async ensureServerPairingAlive(): Promise<void> {
    if (!this.activePairToken) return;
    const tag = this.getDriverTag().trim().toUpperCase();
    try {
      const res = await fetch('/api/pair/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driverTag: tag,
          hostIp: this.activePairHostIp,
          preferredToken: this.activePairToken,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.pairing) {
          const prevToken = this.activePairToken;
          this.activePairToken = data.pairing.pairToken;
          this.activePairExpiresAt = data.pairing.expiresAt || Date.now() + 15 * 60 * 1000;
          this.activePairDriverTag = tag;
          this.activePairServerConfirmed = true;
          if (this.activePairToken !== prevToken && this.onPairTokenCreated && this.activePairToken) {
            this.onPairTokenCreated(this.activePairToken);
          }
        }
      }
    } catch {
      // Retry on next poll
    }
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
          } else if (
            data.known === false ||
            !this.activePairServerConfirmed ||
            Date.now() >= this.activePairExpiresAt - 120_000
          ) {
            await this.ensureServerPairingAlive();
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
        headers: {
          'Content-Type': 'application/json',
          ...(this.sessionToken ? { Authorization: `Bearer ${this.sessionToken}` } : {}),
        },
        credentials: 'same-origin',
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
          if (data.social) this.applySocialState(data.social);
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

    const activeSessionToken = !this.isGuest() && this.sessionToken ? this.sessionToken : undefined;
    const payload: LapSubmissionPayload = {
      driverTag: this.getDriverTag(),
      sessionToken: activeSessionToken,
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
        headers: {
          'Content-Type': 'application/json',
          ...(activeSessionToken ? { Authorization: `Bearer ${activeSessionToken}` } : {}),
        },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const data: LapSubmissionResult = await res.json();
      if (data.social) this.applySocialState(data.social);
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

  private getLocalSetupsStorageKey(): string {
    const acc = this.currentAccount;
    const scope = acc && !acc.isGuest ? acc.id : 'guest';
    return `fullofwater_setups_${scope}`;
  }

  private readLocalCarSetups(): SavedCarSetupPreset[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(this.getLocalSetupsStorageKey());
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as SavedCarSetupPreset[]) : [];
    } catch {
      return [];
    }
  }

  private writeLocalCarSetups(list: SavedCarSetupPreset[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.getLocalSetupsStorageKey(), JSON.stringify(list));
    } catch {
      // Ignore quota errors
    }
  }

  public async getSavedCarSetups(vehicleId?: string): Promise<SavedCarSetupPreset[]> {
    const token = this.getSessionToken();
    const isAccount = Boolean(token && this.currentAccount && !this.currentAccount.isGuest);

    if (isAccount) {
      try {
        const query = vehicleId ? `?vehicleId=${encodeURIComponent(vehicleId)}` : '';
        const res = await fetch(`/api/setups${query}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          credentials: 'same-origin',
        });
        if (res.ok) {
          const data = await res.json();
          if (data.success && Array.isArray(data.presets)) {
            if (!vehicleId) {
              this.writeLocalCarSetups(data.presets);
            }
            return data.presets;
          }
        }
      } catch {
        // Fallback to local cache when offline
      }
    }

    const local = this.readLocalCarSetups();
    return vehicleId ? local.filter((p) => p.vehicleId === vehicleId) : local;
  }

  public async saveCarSetup(
    vehicleId: string,
    name: string,
    setup: Partial<CarSetup>,
    presetId?: string
  ): Promise<{ success: boolean; message?: string; preset?: SavedCarSetupPreset; presets?: SavedCarSetupPreset[] }> {
    const nameCheck = validateSetupPresetName(name);
    if (!nameCheck.valid || !nameCheck.cleanName) {
      return { success: false, message: nameCheck.reason || 'Invalid setup name.' };
    }

    const token = this.getSessionToken();
    const isAccount = Boolean(token && this.currentAccount && !this.currentAccount.isGuest);

    if (isAccount) {
      try {
        const res = await fetch('/api/setups', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          credentials: 'same-origin',
          body: JSON.stringify({ vehicleId, name: nameCheck.cleanName, setup, presetId }),
        });
        const data = await res.json();
        if (data.success && Array.isArray(data.presets)) {
          this.writeLocalCarSetups(data.presets);
        }
        return data;
      } catch (err: any) {
        return { success: false, message: err?.message || 'Unable to save setup to account.' };
      }
    }

    // Guest / offline fallback with same censorship and profile sanitization
    const profile = VehicleRegistry.getVehicle(vehicleId);
    const sanitized = sanitizeCarSetup(setup, profile);
    const all = this.readLocalCarSetups();
    const now = Date.now();
    const cleanLower = nameCheck.cleanName.toLowerCase();
    let idx = presetId ? all.findIndex((p) => p.id === presetId) : -1;
    if (idx < 0) {
      idx = all.findIndex((p) => p.vehicleId === vehicleId && p.name.toLowerCase() === cleanLower);
    }

    let saved: SavedCarSetupPreset;
    if (idx >= 0) {
      saved = {
        ...all[idx],
        vehicleId,
        name: nameCheck.cleanName,
        setup: sanitized,
        updatedAt: now,
      };
      all[idx] = saved;
    } else {
      saved = {
        id: `local_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        userId: this.currentAccount?.id || 'guest',
        vehicleId,
        name: nameCheck.cleanName,
        setup: sanitized,
        createdAt: now,
        updatedAt: now,
      };
      all.unshift(saved);
    }

    this.writeLocalCarSetups(all);
    return {
      success: true,
      preset: saved,
      presets: all.filter((p) => p.vehicleId === vehicleId),
    };
  }

  public async deleteCarSetup(
    presetId: string,
    vehicleId?: string
  ): Promise<{ success: boolean; message?: string; presets?: SavedCarSetupPreset[] }> {
    const token = this.getSessionToken();
    const isAccount = Boolean(token && this.currentAccount && !this.currentAccount.isGuest);

    if (isAccount) {
      try {
        const res = await fetch('/api/setups/delete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          credentials: 'same-origin',
          body: JSON.stringify({ presetId, vehicleId }),
        });
        const data = await res.json();
        if (data.success && Array.isArray(data.presets)) {
          if (!vehicleId) this.writeLocalCarSetups(data.presets);
        }
        return data;
      } catch (err: any) {
        return { success: false, message: err?.message || 'Unable to delete setup from account.' };
      }
    }

    const next = this.readLocalCarSetups().filter((p) => p.id !== presetId);
    this.writeLocalCarSetups(next);
    return {
      success: true,
      presets: vehicleId ? next.filter((p) => p.vehicleId === vehicleId) : next,
    };
  }
}
