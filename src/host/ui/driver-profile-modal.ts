import { DriverManager } from '../auth/driver-manager';
import { COUNTRIES, formatCountryBadge } from '../../common/auth/countries';
import { isDeveloperTag } from '../../common/auth/driver-types';
import { getCosmetic } from '../../common/auth/social-types';
import {
  convertDistanceKm,
  convertSpeed,
  distanceUnitLabel,
  formatSpeed,
  getUnitSystem,
  onUnitSystemChange,
  preferredUnitsToSystem,
  setUnitSystem,
  speedUnitLabel,
} from '../../common/units';

export interface DriverProfileModalOptions {
  driverManager: DriverManager;
  onOpenCustomization?: () => void;
  onOpenShop?: () => void;
  onOpenAdmin?: () => void;
}

export class DriverProfileModal {
  private container: HTMLElement;
  private modalEl: HTMLElement;
  private driverManager: DriverManager;
  private options: DriverProfileModalOptions;
  private isOpen = false;
  private activeTab: 'stats' | 'claim' | 'login' = 'stats';

  constructor(container: HTMLElement, options: DriverProfileModalOptions) {
    this.container = container;
    this.driverManager = options.driverManager;
    this.options = options;

    this.modalEl = document.createElement('div');
    this.modalEl.className = 'driver-modal-backdrop';
    this.modalEl.style.display = 'none';
    this.container.appendChild(this.modalEl);

    onUnitSystemChange(() => {
      if (this.isOpen) this.render();
    });

    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) {
        this.close();
      }
    });

    // Contain all keyboard events so typing never triggers game hotkeys or menu exit
    this.modalEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
          target.blur();
        } else {
          this.close();
        }
      }
    });
    this.modalEl.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    this.render();
  }

  public open(tab?: 'stats' | 'claim' | 'login'): void {
    if (tab) {
      this.activeTab = tab;
    } else {
      this.activeTab = this.driverManager.isGuest() ? 'claim' : 'stats';
    }
    this.isOpen = true;
    this.modalEl.style.display = 'flex';
    this.render();
    void this.driverManager.refreshSocialState().then(() => {
      if (this.isOpen) this.render();
    });
  }

  public close(): void {
    this.isOpen = false;
    this.modalEl.style.display = 'none';
  }

  public isModalOpen(): boolean {
    return this.isOpen;
  }

  public toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  private render(): void {
    const isGuest = this.driverManager.isGuest();
    const account = this.driverManager.getAccount();
    const stats = this.driverManager.getStats();
    const records = this.driverManager.getPersonalRecords();
    const driverTag = this.driverManager.getDriverTag();
    const isDev = account?.isDeveloper || isDeveloperTag(driverTag);
    const social = this.driverManager.getSocialState();
    const icon = getCosmetic(social?.loadout.iconId);
    const equippedBadges = (social?.loadout.badgeIds || []).map((id) => getCosmetic(id)).filter(Boolean);

    this.modalEl.innerHTML = `
      <div class="driver-modal-window">
        <header class="driver-modal-header">
          <div class="driver-header-id-row">
            <span class="driver-avatar-circle" style="background-color: ${account?.avatarColor || (isDev ? '#f59e0b' : '#dc2626')};">
              ${icon?.glyph || driverTag.substring(0, 2).toUpperCase()}
            </span>
            <div class="driver-id-meta">
              <div class="driver-tag-row">
                <h2 class="driver-name-title">${account?.displayName || driverTag}</h2>
                <span class="driver-tag-badge">${driverTag}</span>
                ${isDev ? '<span class="dev-badge">DEV</span>' : ''}
                <span class="driver-country-tag">${formatCountryBadge(account?.countryCode || 'GLOBAL')}</span>
                <span class="driver-equipped-badges">
                  ${equippedBadges.map((badge) => `<span class="driver-equipped-badge" title="${badge!.name}">${badge!.glyph}</span>`).join('')}
                </span>
                ${
                  isGuest
                    ? '<span class="guest-pill">GUEST</span>'
                    : '<span class="verified-pill">PRO</span><span class="cookie-pill" style="background: rgba(16, 185, 129, 0.14); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.3); font-size: 10px; padding: 2px 6px; border-radius: 4px; font-weight: 700;">30-DAY COOKIE</span>'
                }
              </div>
              <p class="driver-sub-meta">DRIVER PASSPORT &bull; ${speedUnitLabel(true)}</p>
            </div>
          </div>
          <button class="driver-modal-close" id="driver-close-btn" type="button" aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </header>

        <div class="driver-account-actions">
          <button class="driver-account-action-btn" id="profile-customize-btn" type="button">CUSTOMIZE ACCOUNT</button>
          <button class="driver-account-action-btn" id="profile-shop-btn" type="button">GARAGE SHOP</button>
          ${isDev ? '<button class="driver-account-action-btn is-admin" id="profile-admin-btn" type="button">ADMIN DASHBOARD</button>' : ''}
        </div>

        <div class="driver-tabs">
          <button class="driver-tab-btn ${this.activeTab === 'stats' ? 'active' : ''}" id="tab-btn-stats" type="button">STATS</button>
          ${
            isGuest
              ? `<button class="driver-tab-btn ${this.activeTab === 'claim' ? 'active' : ''}" id="tab-btn-claim" type="button">CREATE ACCOUNT</button>`
              : ''
          }
          <button class="driver-tab-btn ${this.activeTab === 'login' ? 'active' : ''}" id="tab-btn-login" type="button">${isGuest ? 'SIGN IN' : 'SESSION'}</button>
        </div>

        <div class="driver-tab-body">
          ${this.renderTabContent(isGuest, stats, records)}
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private renderTabContent(isGuest: boolean, stats: any, records: any[]): string {
    const account = this.driverManager.getAccount();

    if (this.activeTab === 'stats') {
      const distanceDisp = stats ? convertDistanceKm(stats.totalDistanceKm).toFixed(1) : '0.0';
      const laps = stats ? stats.totalLapsCompleted : 0;
      const cleanRatio = stats ? stats.cleanLapRatio : 100;
      const topSpeed = stats ? convertSpeed(stats.maxTopSpeedKmh).toFixed(1) : '0.0';
      const flightTime = stats ? stats.totalFlightTimeSeconds.toFixed(1) : '0.0';
      const favCar = stats ? stats.favoriteVehicle : 'Porsche 911 RSR-19 (992)';
      const favLivery = stats ? stats.favoriteLivery : 'Rexy Green #80';

      return `
        <div class="driver-stats-grid">
          <div class="stat-box">
            <span class="stat-label">DISTANCE</span>
            <span class="stat-val stat-val-cyan">${distanceDisp} <small>${distanceUnitLabel(true)}</small></span>
          </div>
          <div class="stat-box">
            <span class="stat-label">LAPS</span>
            <span class="stat-val">${laps}</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">CLEAN RATIO</span>
            <span class="stat-val stat-val-green">${cleanRatio}%</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">TOP SPEED</span>
            <span class="stat-val stat-val-gold">${topSpeed} <small>${speedUnitLabel(true)}</small></span>
          </div>
          <div class="stat-box">
            <span class="stat-label">AIRBORNE</span>
            <span class="stat-val">${flightTime} <small>S</small></span>
          </div>
          <div class="stat-box">
            <span class="stat-label">LIVERY</span>
            <span class="stat-val stat-val-sm">${favLivery}</span>
          </div>
        </div>

        <div class="driver-car-highlight">
          <span class="stat-label">PRIMARY CAR</span>
          <div class="fav-car-title">${favCar}</div>
        </div>

        <div class="records-header-row">
          <span class="records-section-title">PERSONAL BESTS</span>
        </div>
        ${
          records && records.length > 0
            ? `
          <table class="personal-records-table">
            <thead>
              <tr>
                <th>CIRCUIT</th>
                <th>BEST TIME</th>
                <th>TOP SPEED</th>
                <th>WEATHER</th>
              </tr>
            </thead>
            <tbody>
              ${records
                .map(
                  (r) => `
                <tr>
                  <td><strong>${r.circuitId.toUpperCase()}</strong></td>
                  <td class="record-time">${(r.bestLapTimeMs / 1000).toFixed(3)}s</td>
                  <td>${r.topSpeedKmh ? formatSpeed(r.topSpeedKmh, 1) : '--'}</td>
                  <td><span class="cond-pill">${r.weather || 'DRY'}</span></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        `
            : `<div class="records-empty">Complete a clean lap to record your first personal best.</div>`
        }

        ${
          isGuest
            ? `
          <div class="claim-prompt-banner">
            <div class="claim-banner-text">
              Set a driver tag or create an account to save laps to leaderboards and keep your stats.
            </div>
            <button class="claim-action-btn" id="claim-license-cta-btn" type="button">CREATE ACCOUNT</button>
          </div>
        `
            : ''
        }
      `;
    }

    if (this.activeTab === 'claim') {
      const guestTag = this.driverManager.getDriverTag();
      const defaultTag = guestTag.startsWith('GUEST_') ? guestTag.replace('GUEST_', 'RACER_') : guestTag;
      const currentCountry = account?.countryCode || 'GLOBAL';

      return `
        <div class="driver-form-wrap">
          <form id="claim-license-form" class="driver-auth-form">
            <div class="form-row-grid">
              <div class="form-row">
                <label>CALLSIGN / TAG</label>
                <input type="text" id="claim-tag" value="${defaultTag}" required minlength="2" maxlength="16" autocomplete="off" />
              </div>
              <div class="form-row">
                <label>DISPLAY NAME</label>
                <input type="text" id="claim-name" placeholder="Driver Name" value="${guestTag}" required />
              </div>
            </div>

            <div class="form-row">
              <label>EMAIL</label>
              <div class="input-with-button-row">
                <input type="email" id="claim-email" placeholder="driver@motorsport.com" autocomplete="email" />
                <button type="button" id="btn-send-claim-otp" class="otp-send-btn">SEND CODE</button>
              </div>
              <small id="claim-otp-hint" class="otp-hint-text">Used to remember your account across devices.</small>
            </div>

            <div class="form-row">
              <label>PASSWORD</label>
              <input type="password" id="claim-password" placeholder="Choose a password" autocomplete="new-password" />
            </div>

            <details style="margin: 4px 0 8px 0;">
              <summary style="font-size: 11px; color: #94a3b8; cursor: pointer; letter-spacing: 0.6px;">MORE OPTIONS (REGION / UNITS / EMAIL CODE)</summary>
              <div style="margin-top: 10px; display: flex; flex-direction: column; gap: 10px;">
                <div class="form-row-grid">
                  <div class="form-row">
                    <label>REGION</label>
                    <select id="claim-country">
                      ${COUNTRIES.map(
                        (c) => `<option value="${c.code}" ${c.code === currentCountry ? 'selected' : ''}>${c.name} (${c.code})</option>`
                      ).join('')}
                    </select>
                  </div>
                  <div class="form-row">
                    <label>UNITS</label>
                    <select id="claim-units">
                      <option value="km/h" ${getUnitSystem() === 'metric' ? 'selected' : ''}>KM/H</option>
                      <option value="mph" ${getUnitSystem() === 'imperial' ? 'selected' : ''}>MPH</option>
                    </select>
                  </div>
                </div>
                <div class="form-row">
                  <label>EMAIL VERIFICATION CODE (OPTIONAL)</label>
                  <input type="text" id="claim-otp" placeholder="6-digit code" maxlength="6" autocomplete="one-time-code" />
                </div>
              </div>
            </details>

            <div id="claim-error-msg" class="auth-error-msg" style="display: none;"></div>

            <div style="display: flex; gap: 8px; margin-top: 6px;">
              <button type="submit" class="submit-auth-btn" style="flex: 2;">CREATE ACCOUNT (30-DAY REMEMBER)</button>
              <button type="button" id="btn-quick-rename" class="submit-auth-btn" style="flex: 1; background: #27272a; color: #e4e4e7;">
                SET TAG ONLY
              </button>
            </div>

            <div style="text-align: center; margin-top: 10px; font-size: 12px; color: #94a3b8;">
              Already have an account? <a href="#" id="link-goto-login" style="color: #f8fafc; text-decoration: underline;">Sign in</a>
            </div>
          </form>
        </div>
      `;
    }

    const remembered = this.driverManager.getRememberedIdentity();
    return `
      <div class="driver-form-wrap">
        ${
          !isGuest
            ? `
          <div class="logged-in-box">
            <p>Signed in as <strong>${this.driverManager.getDriverTag()}</strong> ${account?.isDeveloper ? '<span class="dev-badge">DEV</span>' : ''}</p>
            <p style="color: #94a3b8; font-size: 11px; margin-top: 4px;">${account?.email || 'Verified Session'}</p>
            <div style="margin: 10px 0; padding: 8px 12px; background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.25); border-radius: 6px; font-size: 12px; color: #34d399;">
              30-day session cookie active. Returning visits auto-sign in on this browser.
            </div>
            <button class="logout-btn" id="driver-logout-btn" type="button">SIGN OUT</button>
          </div>
        `
            : `
          <form id="driver-login-form" class="driver-auth-form">
            <div class="form-row">
              <label>EMAIL OR CALLSIGN</label>
              <div class="input-with-button-row">
                <input type="text" id="login-tag" value="${remembered}" placeholder="driver@email.com or tag" required autocomplete="username" />
                <button type="button" id="btn-send-login-otp" class="otp-send-btn">EMAIL CODE</button>
              </div>
              <small id="login-otp-hint" class="otp-hint-text">Stay signed in for 30 days via browser cookie.</small>
            </div>
            <div class="form-row">
              <label>PASSWORD</label>
              <input type="password" id="login-password" placeholder="Password" autocomplete="current-password" />
            </div>
            <div class="form-row">
              <label>ONE-TIME CODE (OPTIONAL)</label>
              <input type="text" id="login-otp" placeholder="6-digit code" maxlength="6" />
            </div>
            <div id="login-error-msg" class="auth-error-msg" style="display: none;"></div>
            <button type="submit" class="submit-auth-btn">SIGN IN</button>
            <div style="text-align: center; margin-top: 10px; font-size: 12px; color: #94a3b8;">
              New driver? <a href="#" id="link-goto-claim" style="color: #f8fafc; text-decoration: underline;">Create account</a>
            </div>
          </form>
        `
        }
      </div>
    `;
  }

  private bindEvents(): void {
    const closeBtn = this.modalEl.querySelector('#driver-close-btn');
    closeBtn?.addEventListener('click', () => this.close());

    this.modalEl.querySelector('#profile-customize-btn')?.addEventListener('click', () => {
      this.close();
      this.options.onOpenCustomization?.();
    });
    this.modalEl.querySelector('#profile-shop-btn')?.addEventListener('click', () => {
      this.close();
      this.options.onOpenShop?.();
    });
    this.modalEl.querySelector('#profile-admin-btn')?.addEventListener('click', () => {
      this.close();
      this.options.onOpenAdmin?.();
    });

    const tabStats = this.modalEl.querySelector('#tab-btn-stats');
    tabStats?.addEventListener('click', () => {
      this.activeTab = 'stats';
      this.render();
    });

    const tabClaim = this.modalEl.querySelector('#tab-btn-claim');
    tabClaim?.addEventListener('click', () => {
      this.activeTab = 'claim';
      this.render();
    });

    const tabLogin = this.modalEl.querySelector('#tab-btn-login');
    tabLogin?.addEventListener('click', () => {
      this.activeTab = 'login';
      this.render();
    });

    const ctaBtn = this.modalEl.querySelector('#claim-license-cta-btn');
    ctaBtn?.addEventListener('click', () => {
      this.activeTab = 'claim';
      this.render();
    });

    const logoutBtn = this.modalEl.querySelector('#driver-logout-btn');
    logoutBtn?.addEventListener('click', () => {
      this.driverManager.logout();
      this.activeTab = 'stats';
      this.render();
    });

    const sendClaimOtpBtn = this.modalEl.querySelector('#btn-send-claim-otp') as HTMLButtonElement | null;
    sendClaimOtpBtn?.addEventListener('click', async () => {
      const emailInput = this.modalEl.querySelector('#claim-email') as HTMLInputElement;
      const hintEl = this.modalEl.querySelector('#claim-otp-hint') as HTMLElement;
      const email = emailInput?.value.trim();
      if (!email || !email.includes('@')) {
        if (hintEl) {
          hintEl.textContent = 'Enter a valid email address first.';
          hintEl.style.color = '#f87171';
        }
        return;
      }
      sendClaimOtpBtn.textContent = 'SENDING...';
      sendClaimOtpBtn.disabled = true;
      try {
        const res = await this.driverManager.sendVerificationCode(email);
        if (res.success) {
          if (hintEl) {
            hintEl.textContent = res.message || 'Verification code sent.';
            hintEl.style.color = '#38bdf8';
          }
          sendClaimOtpBtn.textContent = 'RESEND';
        } else {
          if (hintEl) {
            hintEl.textContent = res.message || 'Failed to send code.';
            hintEl.style.color = '#f87171';
          }
          sendClaimOtpBtn.textContent = 'RETRY';
        }
      } catch {
        if (hintEl) hintEl.textContent = 'Network error.';
      } finally {
        sendClaimOtpBtn.disabled = false;
      }
    });

    const sendLoginOtpBtn = this.modalEl.querySelector('#btn-send-login-otp') as HTMLButtonElement | null;
    sendLoginOtpBtn?.addEventListener('click', async () => {
      const tagInput = this.modalEl.querySelector('#login-tag') as HTMLInputElement;
      const hintEl = this.modalEl.querySelector('#login-otp-hint') as HTMLElement;
      const target = tagInput?.value.trim();
      if (!target || !target.includes('@')) {
        if (hintEl) {
          hintEl.textContent = 'Enter your registered email address above.';
          hintEl.style.color = '#f87171';
        }
        return;
      }
      sendLoginOtpBtn.textContent = 'SENDING...';
      sendLoginOtpBtn.disabled = true;
      try {
        const res = await this.driverManager.sendVerificationCode(target);
        if (res.success) {
          if (hintEl) {
            hintEl.textContent = res.message || 'Code sent.';
            hintEl.style.color = '#38bdf8';
          }
          sendLoginOtpBtn.textContent = 'RESEND';
        } else {
          if (hintEl) {
            hintEl.textContent = res.message || 'Failed to send code.';
            hintEl.style.color = '#f87171';
          }
          sendLoginOtpBtn.textContent = 'RETRY';
        }
      } catch {
        if (hintEl) hintEl.textContent = 'Network error.';
      } finally {
        sendLoginOtpBtn.disabled = false;
      }
    });

    const quickRenameBtn = this.modalEl.querySelector('#btn-quick-rename') as HTMLButtonElement | null;
    quickRenameBtn?.addEventListener('click', () => {
      const newTag = (this.modalEl.querySelector('#claim-tag') as HTMLInputElement).value.trim();
      const displayName = (this.modalEl.querySelector('#claim-name') as HTMLInputElement).value.trim();
      const countryCode = (this.modalEl.querySelector('#claim-country') as HTMLSelectElement)?.value || 'GLOBAL';
      const errEl = this.modalEl.querySelector('#claim-error-msg') as HTMLElement;

      if (!newTag || newTag.length < 2) {
        if (errEl) {
          errEl.textContent = 'Driver tag must be at least 2 characters.';
          errEl.style.display = 'block';
        }
        return;
      }

      this.driverManager.updateGuestIdentity(newTag, displayName || newTag, countryCode);
      this.activeTab = 'stats';
      this.render();
    });

    const claimForm = this.modalEl.querySelector('#claim-license-form') as HTMLFormElement | null;
    claimForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const newTag = (this.modalEl.querySelector('#claim-tag') as HTMLInputElement).value.trim();
      const displayName = (this.modalEl.querySelector('#claim-name') as HTMLInputElement).value.trim();
      const email = (this.modalEl.querySelector('#claim-email') as HTMLInputElement)?.value.trim() || '';
      const password = (this.modalEl.querySelector('#claim-password') as HTMLInputElement)?.value;
      const otpCode = (this.modalEl.querySelector('#claim-otp') as HTMLInputElement)?.value.trim();
      const countryCode = (this.modalEl.querySelector('#claim-country') as HTMLSelectElement)?.value || 'GLOBAL';
      const preferredUnits = (this.modalEl.querySelector('#claim-units') as HTMLSelectElement)?.value as any;
      if (preferredUnits === 'km/h' || preferredUnits === 'mph') {
        setUnitSystem(preferredUnitsToSystem(preferredUnits));
      }

      const errEl = this.modalEl.querySelector('#claim-error-msg') as HTMLElement;
      if (errEl) errEl.style.display = 'none';

      if (!newTag || newTag.length < 2) {
        if (errEl) {
          errEl.textContent = 'Driver tag must be at least 2 characters.';
          errEl.style.display = 'block';
        }
        return;
      }

      if (!email) {
        this.driverManager.updateGuestIdentity(newTag, displayName || newTag, countryCode);
        this.activeTab = 'stats';
        this.render();
        return;
      }

      const res = await this.driverManager.claimGuestLicense({
        guestTag: this.driverManager.getDriverTag(),
        newDriverTag: newTag,
        displayName: displayName || newTag,
        email,
        password: password || undefined,
        verificationCode: otpCode || undefined,
        countryCode,
        preferredUnits,
      });

      if (res.success) {
        this.activeTab = 'stats';
        this.render();
      } else {
        if (errEl) {
          errEl.textContent = res.message || 'Error creating account.';
          errEl.style.display = 'block';
        }
      }
    });

    const loginForm = this.modalEl.querySelector('#driver-login-form') as HTMLFormElement | null;
    loginForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const tagOrEmail = (this.modalEl.querySelector('#login-tag') as HTMLInputElement).value.trim();
      const password = (this.modalEl.querySelector('#login-password') as HTMLInputElement).value;
      const otpCode = (this.modalEl.querySelector('#login-otp') as HTMLInputElement)?.value.trim();

      const errEl = this.modalEl.querySelector('#login-error-msg') as HTMLElement;
      if (errEl) errEl.style.display = 'none';

      const res = await this.driverManager.login({
        driverTagOrEmail: tagOrEmail,
        password: password || undefined,
        verificationCode: otpCode || undefined,
      });

      if (res.success) {
        this.activeTab = 'stats';
        this.render();
      } else {
        if (errEl) {
          errEl.textContent = res.message || 'Invalid credentials.';
          errEl.style.display = 'block';
        }
      }
    });

    const gotoLogin = this.modalEl.querySelector('#link-goto-login');
    gotoLogin?.addEventListener('click', (e) => {
      e.preventDefault();
      this.activeTab = 'login';
      this.render();
    });

    const gotoClaim = this.modalEl.querySelector('#link-goto-claim');
    gotoClaim?.addEventListener('click', (e) => {
      e.preventDefault();
      this.activeTab = 'claim';
      this.render();
    });
  }
}
