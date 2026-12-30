import type { LeaderboardEntry } from '../../common/auth/driver-types';
import { CIRCUIT_HOMOLOGATION } from '../../common/auth/driver-types';
import type { DriverManager } from '../auth/driver-manager';
import {
  COSMETIC_CATALOG,
  COSMETICS_BY_ID,
} from '../../common/auth/social-types';
import type {
  AdminDriverRow,
  AdminOverview,
  ApiResult,
  AuditLogEntry,
  ChatMessage,
  CurrencyCode,
} from '../../common/auth/social-types';
import './admin-dashboard.css';

type AdminTab = 'overview' | 'timing' | 'chat' | 'drivers' | 'audit';
type AccessState = 'loading' | 'authorized' | 'denied' | 'error';
type DriverAction = 'mute' | 'currency' | 'membership' | 'cosmetic';
type FeedbackTone = 'success' | 'error' | 'info';

interface TimeModerationTarget {
  circuitId: string;
  entryId: string;
  label: string;
}

interface ChatModerationTarget {
  messageId: string;
  action: 'delete' | 'restore';
  label: string;
}

interface DriverActionTarget {
  userId: string;
  driverTag: string;
  action: DriverAction;
}

interface FeedbackMessage {
  tone: FeedbackTone;
  text: string;
}

export interface AdminDashboardModalOptions {
  driverManager: DriverManager;
}

const ADMIN_TABS: Array<{ id: AdminTab; label: string; index: string }> = [
  { id: 'overview', label: 'Overview', index: '01' },
  { id: 'timing', label: 'Timing', index: '02' },
  { id: 'chat', label: 'Chat', index: '03' },
  { id: 'drivers', label: 'Drivers', index: '04' },
  { id: 'audit', label: 'Audit', index: '05' },
];

const DRIVER_ACTION_LABELS: Record<DriverAction, string> = {
  mute: 'Mute chat',
  currency: 'Adjust currency',
  membership: 'Grant membership',
  cosmetic: 'Grant cosmetic',
};

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

function isAdminTab(value: string | undefined): value is AdminTab {
  return ADMIN_TABS.some((tab) => tab.id === value);
}

function isAuthorizationFailure(result: ApiResult): boolean {
  const message = result.message || '';
  return !result.success && /admin authorization|forbidden|unauthori[sz]ed|sign in to continue|not authorized|permission denied|\b401\b|\b403\b/i.test(message);
}

export class AdminDashboardModal {
  private driverManager: DriverManager;
  private modalEl: HTMLElement;

  private isOpen = false;
  private access: AccessState = 'loading';
  private accessMessage = '';
  private activeTab: AdminTab = 'overview';
  private feedback: FeedbackMessage | null = null;
  private isRefreshing = false;
  private mutationPending = false;

  private overview: AdminOverview | null = null;
  private times: LeaderboardEntry[] = [];
  private timesTotal = 0;
  private chatMessages: ChatMessage[] = [];
  private users: AdminDriverRow[] = [];
  private audit: AuditLogEntry[] = [];

  private loadedTabs = new Set<AdminTab>();
  private loadingTabs = new Set<AdminTab>();
  private tabErrors: Partial<Record<AdminTab, string>> = {};

  private timingCircuit = '';
  private timingSearch = '';
  private timingSearchDraft = '';
  private driverSearch = '';
  private timingSearchTimer: ReturnType<typeof setTimeout> | null = null;

  private timeModerationTarget: TimeModerationTarget | null = null;
  private chatModerationTarget: ChatModerationTarget | null = null;
  private driverActionTarget: DriverActionTarget | null = null;

  private previousFocus: HTMLElement | null = null;
  private sessionVersion = 0;
  private refreshVersion = 0;
  private tabRequestVersions: Partial<Record<AdminTab, number>> = {};
  private mutationVersion = 0;

  constructor(container: HTMLElement, options: AdminDashboardModalOptions) {
    this.driverManager = options.driverManager;
    this.modalEl = document.createElement('div');
    this.modalEl.className = 'admin-dashboard-backdrop';
    this.modalEl.hidden = true;
    container.appendChild(this.modalEl);

    this.modalEl.addEventListener('click', this.handleClick);
    this.modalEl.addEventListener('submit', this.handleSubmit);
    this.modalEl.addEventListener('input', this.handleInput);
    this.modalEl.addEventListener('change', this.handleChange);
    this.modalEl.addEventListener('keydown', (event) => event.stopPropagation());
    this.modalEl.addEventListener('keyup', (event) => event.stopPropagation());
    window.addEventListener('keydown', this.handleWindowKeyDown, true);
    window.addEventListener('keyup', this.handleWindowKeyUp, true);

    this.render();
  }

  public open(): void {
    if (this.isOpen) {
      void this.refresh();
      return;
    }

    this.sessionVersion += 1;
    this.mutationVersion += 1;
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.isOpen = true;
    this.access = 'loading';
    this.accessMessage = '';
    this.activeTab = 'overview';
    this.feedback = null;
    this.isRefreshing = false;
    this.mutationPending = false;
    this.overview = null;
    this.times = [];
    this.timesTotal = 0;
    this.chatMessages = [];
    this.users = [];
    this.audit = [];
    this.loadedTabs.clear();
    this.loadingTabs.clear();
    this.tabErrors = {};
    this.tabRequestVersions = {};
    this.timingCircuit = '';
    this.timingSearch = '';
    this.timingSearchDraft = '';
    this.driverSearch = '';
    this.timeModerationTarget = null;
    this.chatModerationTarget = null;
    this.driverActionTarget = null;
    this.clearTimingSearchTimer();
    this.modalEl.hidden = false;
    this.render();
    this.focusSelector('[data-admin-action="close"]');
    void this.refresh();
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.sessionVersion += 1;
    this.refreshVersion += 1;
    this.mutationVersion += 1;
    this.isRefreshing = false;
    this.mutationPending = false;
    this.access = 'loading';
    this.clearTimingSearchTimer();
    this.modalEl.hidden = true;
    const previousFocus = this.previousFocus;
    this.previousFocus = null;
    if (previousFocus?.isConnected) previousFocus.focus();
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

  public async refresh(): Promise<void> {
    if (!this.isOpen) return;
    const session = this.sessionVersion;
    const request = ++this.refreshVersion;
    this.isRefreshing = true;
    this.updateRefreshButton();

    try {
      const response = await this.driverManager.fetchAdminOverview();
      if (!this.isCurrentRequest(session, request)) return;

      if (!response.success || !response.overview) {
        if (!response.success && isAuthorizationFailure(response)) {
          this.denyAccess(response.message || 'Admin authorization required.');
        } else {
          this.showAccessError(response.message || 'The admin overview response was incomplete.');
        }
        return;
      }

      this.access = 'authorized';
      this.accessMessage = '';
      this.overview = response.overview;
      this.loadedTabs.add('overview');
      this.loadedTabs.delete('audit');
      this.render();
      this.focusSelector('[data-admin-action="refresh"]');
      if (this.activeTab !== 'overview') {
        await this.loadTab(this.activeTab, true);
      }
    } catch (error) {
      if (!this.isCurrentRequest(session, request)) return;
      this.showAccessError(error instanceof Error ? error.message : 'Could not verify admin access.');
    } finally {
      if (this.isCurrentRequest(session, request)) {
        this.isRefreshing = false;
        this.updateRefreshButton();
      }
    }
  }

  private isCurrentRequest(session: number, request: number): boolean {
    return this.isOpen && session === this.sessionVersion && request === this.refreshVersion;
  }

  private denyAccess(message: string): void {
    this.access = 'denied';
    this.accessMessage = message;
    this.overview = null;
    this.times = [];
    this.chatMessages = [];
    this.users = [];
    this.audit = [];
    this.loadedTabs.clear();
    this.loadingTabs.clear();
    this.tabErrors = {};
    this.timeModerationTarget = null;
    this.chatModerationTarget = null;
    this.driverActionTarget = null;
    this.render();
    this.focusSelector('[data-admin-action="close"]');
  }

  private showAccessError(message: string): void {
    this.access = 'error';
    this.accessMessage = message;
    this.overview = null;
    this.times = [];
    this.chatMessages = [];
    this.users = [];
    this.audit = [];
    this.loadedTabs.clear();
    this.loadingTabs.clear();
    this.tabErrors = {};
    this.render();
    this.focusSelector('[data-admin-action="retry-access"]');
  }

  private render(): void {
    const account = this.driverManager.getAccount();
    const driverTag = this.driverManager.getDriverTag();
    const identity = account?.displayName || driverTag;

    if (this.access === 'loading') {
      this.modalEl.innerHTML = `
        <section class="admin-dashboard-window admin-dashboard-access-window" role="dialog" aria-modal="true" aria-labelledby="admin-dashboard-title">
          <header class="admin-dashboard-header">
            <div>
              <span class="admin-dashboard-eyebrow">LOCAL CONTROL DECK</span>
              <h1 id="admin-dashboard-title">ADMIN DASHBOARD</h1>
            </div>
            <button class="admin-dashboard-close" type="button" data-admin-action="close" aria-label="Close admin dashboard">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </header>
          <div class="admin-dashboard-access-state" role="status" aria-live="polite">
            <span class="admin-dashboard-spinner" aria-hidden="true"></span>
            <span class="admin-dashboard-micro-label">SERVER AUTHORIZATION</span>
            <h2>VERIFYING ACCESS</h2>
            <p>Checking this session against the server-side developer permission.</p>
          </div>
        </section>
      `;
      return;
    }

    if (this.access === 'denied' || this.access === 'error') {
      const denied = this.access === 'denied';
      this.modalEl.innerHTML = `
        <section class="admin-dashboard-window admin-dashboard-access-window" role="dialog" aria-modal="true" aria-labelledby="admin-dashboard-title">
          <header class="admin-dashboard-header">
            <div>
              <span class="admin-dashboard-eyebrow">LOCAL CONTROL DECK</span>
              <h1 id="admin-dashboard-title">ADMIN DASHBOARD</h1>
            </div>
            <button class="admin-dashboard-close" type="button" data-admin-action="close" aria-label="Close admin dashboard">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </header>
          <div class="admin-dashboard-access-state ${denied ? 'is-denied' : 'is-error'}" role="${denied ? 'alert' : 'status'}">
            <span class="admin-dashboard-access-code">${denied ? '403' : 'CONNECTION'}</span>
            <span class="admin-dashboard-micro-label">${denied ? 'ACCESS DENIED' : 'AUTHORIZATION ERROR'}</span>
            <h2>${denied ? 'DEVELOPER ACCESS REQUIRED' : 'COULD NOT VERIFY ACCESS'}</h2>
            <p>${denied ? 'This session is not authorized for the admin dashboard. No administrative data or controls are shown.' : 'The server could not confirm admin access. Check the connection and try again.'}</p>
            ${this.accessMessage ? `<code class="admin-dashboard-access-message">${escapeHtml(this.accessMessage)}</code>` : ''}
            <div class="admin-dashboard-access-actions">
              ${denied ? '' : '<button class="admin-dashboard-button primary" type="button" data-admin-action="retry-access">RETRY AUTHORIZATION</button>'}
              <button class="admin-dashboard-button secondary" type="button" data-admin-action="close">CLOSE</button>
            </div>
          </div>
        </section>
      `;
      return;
    }

    const activeTab = ADMIN_TABS.find((tab) => tab.id === this.activeTab) || ADMIN_TABS[0];
    const navigation = ADMIN_TABS.map((tab) => `
      <button class="admin-dashboard-nav-item ${tab.id === this.activeTab ? 'active' : ''}" type="button" data-admin-action="tab" data-tab="${tab.id}" ${tab.id === this.activeTab ? 'aria-current="page"' : ''}>
        <span class="admin-dashboard-nav-index">${tab.index}</span>
        <span>${tab.label}</span>
      </button>
    `).join('');

    this.modalEl.innerHTML = `
      <section class="admin-dashboard-window" role="dialog" aria-modal="true" aria-labelledby="admin-dashboard-title">
        <header class="admin-dashboard-header">
          <div class="admin-dashboard-brand">
            <span class="admin-dashboard-brand-mark" aria-hidden="true">AD</span>
            <div>
              <span class="admin-dashboard-eyebrow">LOCAL CONTROL DECK / SERVER AUTHORIZED</span>
              <h1 id="admin-dashboard-title">ADMIN DASHBOARD</h1>
            </div>
          </div>
          <div class="admin-dashboard-header-actions">
            <a class="admin-dashboard-button secondary compact" href="/admin" target="_blank" rel="noopener">OPEN /ADMIN ↗</a>
            <div class="admin-dashboard-session">
              <span class="admin-dashboard-micro-label">SIGNED IN</span>
              <strong>${escapeHtml(identity)}</strong>
              <span>${escapeHtml(driverTag)}</span>
            </div>
            <button class="admin-dashboard-close" type="button" data-admin-action="close" aria-label="Close admin dashboard">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>
        </header>
        <div class="admin-dashboard-layout">
          <aside class="admin-dashboard-sidebar">
            <nav class="admin-dashboard-nav" aria-label="Admin dashboard sections">${navigation}</nav>
            <div class="admin-dashboard-sidebar-status">
              <span class="admin-dashboard-status-dot" aria-hidden="true"></span>
              <div><strong>DEVELOPER SESSION</strong><span>SERVER VERIFIED</span></div>
            </div>
          </aside>
          <main class="admin-dashboard-main">
            <div class="admin-dashboard-main-heading">
              <div>
                <span class="admin-dashboard-micro-label">${activeTab.index} / CONTROL SECTION</span>
                <h2>${activeTab.label}</h2>
              </div>
              <button class="admin-dashboard-button secondary refresh-button" type="button" data-admin-action="refresh" ${this.isRefreshing ? 'disabled' : ''}>
                ${this.isRefreshing ? '<span class="admin-dashboard-spinner small" aria-hidden="true"></span>REFRESHING' : 'REFRESH'}
              </button>
            </div>
            <div class="admin-dashboard-feedback-host" data-admin-feedback aria-live="polite">${this.renderFeedback()}</div>
            <div class="admin-dashboard-content" data-admin-content></div>
          </main>
        </div>
      </section>
    `;
    this.renderContent();
  }

  private renderContent(): void {
    const content = this.query<HTMLElement>('[data-admin-content]');
    if (!content) return;

    switch (this.activeTab) {
      case 'overview':
        content.innerHTML = '<div data-admin-results></div>';
        this.updateOverviewView();
        break;
      case 'timing':
        content.innerHTML = `
          <form class="admin-dashboard-toolbar" data-admin-form="timing-search">
            <label class="admin-dashboard-field">
              <span>CIRCUIT</span>
              <select name="circuit">
                <option value="">ALL CIRCUITS</option>
                ${Object.values(CIRCUIT_HOMOLOGATION).map((circuit) => `<option value="${escapeHtml(circuit.circuitId)}" ${this.timingCircuit === circuit.circuitId ? 'selected' : ''}>${escapeHtml(circuit.name)}</option>`).join('')}
              </select>
            </label>
            <label class="admin-dashboard-field grow">
              <span>DRIVER SEARCH</span>
              <input id="admin-timing-search" name="search" type="search" value="${escapeHtml(this.timingSearchDraft)}" placeholder="TAG OR DISPLAY NAME" autocomplete="off" />
            </label>
            <button class="admin-dashboard-button primary" type="submit">APPLY FILTERS</button>
          </form>
          <div data-admin-moderation-slot></div>
          <div data-admin-results></div>
        `;
        this.updateTimingView();
        break;
      case 'chat':
        content.innerHTML = '<div data-admin-moderation-slot></div><div data-admin-results></div>';
        this.updateChatView();
        break;
      case 'drivers':
        content.innerHTML = `
          <form class="admin-dashboard-toolbar" data-admin-form="driver-search">
            <label class="admin-dashboard-field grow">
              <span>DRIVER SEARCH</span>
              <input id="admin-driver-search" name="search" type="search" value="${escapeHtml(this.driverSearch)}" placeholder="TAG, NAME, ID, OR COUNTRY" autocomplete="off" />
            </label>
            <button class="admin-dashboard-button secondary" type="submit">FIND DRIVER</button>
          </form>
          <div data-admin-action-slot></div>
          <div data-admin-results></div>
        `;
        this.updateDriversView();
        break;
      case 'audit':
        content.innerHTML = '<div data-admin-results></div>';
        this.updateAuditView();
        break;
    }
  }

  private updateActiveView(): void {
    switch (this.activeTab) {
      case 'overview':
        this.updateOverviewView();
        break;
      case 'timing':
        this.updateTimingView();
        break;
      case 'chat':
        this.updateChatView();
        break;
      case 'drivers':
        this.updateDriversView();
        break;
      case 'audit':
        this.updateAuditView();
        break;
    }
  }

  private async loadTab(tab: AdminTab, force = false): Promise<void> {
    if (!this.isOpen || this.access !== 'authorized' || tab === 'overview') return;
    if (!force && (this.loadedTabs.has(tab) || this.loadingTabs.has(tab))) return;

    const session = this.sessionVersion;
    const request = (this.tabRequestVersions[tab] || 0) + 1;
    this.tabRequestVersions[tab] = request;
    this.loadingTabs.add(tab);
    delete this.tabErrors[tab];
    this.updateActiveView();

    try {
      if (tab === 'timing') {
        const response = await this.driverManager.fetchAdminTimes(this.timingCircuit || undefined, this.timingSearch);
        if (!this.isTabRequestCurrent(session, request, tab)) return;
        if (!response.success) {
          if (isAuthorizationFailure(response)) {
            this.denyAccess(response.message || 'Admin authorization required.');
          } else {
            this.tabErrors.timing = response.message || 'Timing data is unavailable.';
          }
          return;
        }
        if (!Array.isArray(response.entries)) throw new Error('Timing data response was incomplete.');
        this.times = response.entries;
        this.timesTotal = Number.isFinite(response.total) ? Number(response.total) : response.entries.length;
        this.loadedTabs.add(tab);
      } else if (tab === 'chat') {
        const response = await this.driverManager.fetchAdminChat();
        if (!this.isTabRequestCurrent(session, request, tab)) return;
        if (!response.success) {
          if (isAuthorizationFailure(response)) {
            this.denyAccess(response.message || 'Admin authorization required.');
          } else {
            this.tabErrors.chat = response.message || 'Chat data is unavailable.';
          }
          return;
        }
        if (!Array.isArray(response.messages)) throw new Error('Chat data response was incomplete.');
        this.chatMessages = response.messages.slice().sort((a, b) => b.createdAt - a.createdAt);
        this.loadedTabs.add(tab);
      } else if (tab === 'drivers') {
        const response = await this.driverManager.fetchAdminUsers();
        if (!this.isTabRequestCurrent(session, request, tab)) return;
        if (!response.success) {
          if (isAuthorizationFailure(response)) {
            this.denyAccess(response.message || 'Admin authorization required.');
          } else {
            this.tabErrors.drivers = response.message || 'Driver data is unavailable.';
          }
          return;
        }
        if (!Array.isArray(response.users)) throw new Error('Driver data response was incomplete.');
        this.users = response.users;
        this.loadedTabs.add(tab);
      } else if (tab === 'audit') {
        const response = await this.driverManager.fetchAuditLog();
        if (!this.isTabRequestCurrent(session, request, tab)) return;
        if (!response.success) {
          if (isAuthorizationFailure(response)) {
            this.denyAccess(response.message || 'Admin authorization required.');
          } else {
            this.tabErrors.audit = response.message || 'Audit data is unavailable.';
          }
          return;
        }
        if (!Array.isArray(response.audit)) throw new Error('Audit data response was incomplete.');
        this.audit = response.audit;
        this.loadedTabs.add(tab);
      }
    } catch (error) {
      if (!this.isTabRequestCurrent(session, request, tab)) return;
      this.tabErrors[tab] = error instanceof Error ? error.message : 'Could not load this section.';
    } finally {
      if (this.isOpen && session === this.sessionVersion && request === this.tabRequestVersions[tab]) {
        this.loadingTabs.delete(tab);
        if (this.activeTab === tab && this.access === 'authorized') this.updateActiveView();
      }
    }
  }

  private isTabRequestCurrent(session: number, request: number, tab: AdminTab): boolean {
    return this.isOpen && this.access === 'authorized' && session === this.sessionVersion && request === this.tabRequestVersions[tab] && this.activeTab === tab;
  }

  private updateOverviewView(): void {
    const results = this.query<HTMLElement>('[data-admin-results]');
    if (!results || !this.overview) return;
    const overview = this.overview;
    const stats = [
      { label: 'Drivers', value: this.formatNumber(overview.drivers), accent: 'red', detail: 'TOTAL ACCOUNTS' },
      { label: 'Verified times', value: this.formatNumber(overview.verifiedTimes), accent: 'purple', detail: 'LEADERBOARD ENTRIES' },
      { label: 'Chat messages', value: this.formatNumber(overview.chatMessages), accent: 'green', detail: 'VISIBLE MESSAGES' },
      { label: 'Credits outstanding', value: this.formatNumber(overview.creditsOutstanding), accent: 'red', detail: 'CIRCULATING CREDITS' },
      { label: 'Tokens outstanding', value: this.formatNumber(overview.tokensOutstanding), accent: 'purple', detail: 'CIRCULATING TOKENS' },
      { label: 'Active memberships', value: this.formatNumber(overview.activeMemberships), accent: 'green', detail: 'CURRENT MEMBERS' },
    ];

    results.innerHTML = `
      <div class="admin-dashboard-stat-grid">
        ${stats.map((stat) => `
          <article class="admin-dashboard-stat-card accent-${stat.accent}">
            <span class="admin-dashboard-micro-label">${stat.label}</span>
            <strong>${stat.value}</strong>
            <span class="admin-dashboard-stat-detail">${stat.detail}</span>
          </article>
        `).join('')}
      </div>
      <section class="admin-dashboard-panel">
        <div class="admin-dashboard-panel-heading">
          <div><span class="admin-dashboard-micro-label">AUDIT TRAIL</span><h3>RECENT ACTIVITY</h3></div>
          <button class="admin-dashboard-text-button" type="button" data-admin-action="tab" data-tab="audit">VIEW FULL LOG</button>
        </div>
        ${overview.recentAudit.length ? this.renderAuditList(overview.recentAudit) : this.renderEmpty('No administrative activity has been recorded yet.')}
      </section>
    `;
  }

  private updateTimingView(): void {
    const moderationSlot = this.query<HTMLElement>('[data-admin-moderation-slot]');
    if (moderationSlot) moderationSlot.innerHTML = this.timeModerationTarget ? this.renderTimeModerationForm() : '';
    this.renderTimingResults();
  }

  private renderTimingResults(): void {
    const results = this.query<HTMLElement>('[data-admin-results]');
    if (!results) return;
    if (this.loadingTabs.has('timing') || (!this.loadedTabs.has('timing') && !this.tabErrors.timing)) {
      results.innerHTML = this.renderLoading('LOADING VERIFIED TIMES');
      return;
    }
    if (this.tabErrors.timing) {
      results.innerHTML = this.renderError(this.tabErrors.timing, 'timing');
      return;
    }
    if (!this.times.length) {
      results.innerHTML = this.renderEmpty('No verified times match the current filters.');
      return;
    }

    results.innerHTML = `
      <div class="admin-dashboard-table-wrap">
        <table class="admin-dashboard-table timing-table">
          <caption class="admin-dashboard-sr-only">Verified leaderboard times available for moderation</caption>
          <thead><tr><th>RANK</th><th>DRIVER</th><th>CIRCUIT</th><th>VEHICLE</th><th>TIME</th><th>DATE</th><th>INPUT</th><th>TOP SPEED</th><th>GHOST</th><th>ACTION</th></tr></thead>
          <tbody>
            ${this.times.map((entry) => `
              <tr>
                <td><span class="admin-dashboard-rank ${entry.rank <= 3 ? 'top' : ''}">${this.formatNumber(entry.rank)}</span></td>
                <td>
                  <div class="admin-dashboard-identity">
                    <span class="admin-dashboard-avatar avatar-${this.getAvatarAccent(entry.driverTag)}" aria-hidden="true">${escapeHtml(this.getInitials(entry.driverTag))}</span>
                    <div><strong>${escapeHtml(entry.driverTag)}</strong><span>${escapeHtml(entry.displayName || entry.driverTag)}</span></div>
                  </div>
                </td>
                <td><strong>${escapeHtml(this.formatCircuit(entry.circuitId))}</strong><span class="admin-dashboard-subline">${escapeHtml(entry.weather || 'UNKNOWN CONDITIONS')}</span></td>
                <td><strong>${escapeHtml(entry.vehicleName || entry.vehicleId)}</strong><span class="admin-dashboard-subline">${escapeHtml(entry.vehicleClass || 'UNCLASSIFIED')}</span></td>
                <td><strong class="admin-dashboard-mono">${escapeHtml(entry.lapTimeFormatted || this.formatLapTime(entry.lapTimeMs))}</strong></td>
                <td>${this.renderTimestamp(entry.timestamp)}</td>
                <td><span class="admin-dashboard-pill">${escapeHtml(entry.inputCategory.toUpperCase())}</span></td>
                <td class="admin-dashboard-mono">${entry.topSpeedKmh ? `${escapeHtml(entry.topSpeedKmh.toFixed(1))} KM/H` : '—'}</td>
                <td>${entry.hasGhostTrajectory ? '<span class="admin-dashboard-pill success">GHOST READY</span>' : '<span class="admin-dashboard-pill">NO GHOST</span>'}</td>
                <td><button class="admin-dashboard-button danger compact" type="button" data-admin-action="delete-time" data-circuit="${escapeHtml(entry.circuitId)}" data-entry="${escapeHtml(entry.id)}">DELETE</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="admin-dashboard-table-footer">SHOWING ${this.formatNumber(this.times.length)} OF ${this.formatNumber(this.timesTotal)} VERIFIED ENTRIES</div>
    `;
  }

  private renderTimeModerationForm(): string {
    const target = this.timeModerationTarget;
    if (!target) return '';
    return `
      <section class="admin-dashboard-action-panel danger-panel">
        <div class="admin-dashboard-action-heading">
          <div><span class="admin-dashboard-micro-label">DESTRUCTIVE MODERATION</span><h3>DELETE VERIFIED TIME</h3></div>
          <span class="admin-dashboard-pill danger">AUDITED</span>
        </div>
        <p class="admin-dashboard-action-target">${escapeHtml(target.label)}</p>
        <form data-admin-form="time-moderation">
          <label class="admin-dashboard-field">
            <span>MODERATION REASON</span>
            <textarea name="reason" rows="3" minlength="3" maxlength="300" required placeholder="Explain why this time is being removed"></textarea>
          </label>
          <p class="admin-dashboard-form-error" data-form-error hidden></p>
          <div class="admin-dashboard-form-actions">
            <span>3–300 characters. This action is recorded in the audit log.</span>
            <div><button class="admin-dashboard-button secondary" type="button" data-admin-action="cancel-time-moderation">CANCEL</button><button class="admin-dashboard-button danger" type="submit">DELETE TIME</button></div>
          </div>
        </form>
      </section>
    `;
  }

  private updateChatView(): void {
    const moderationSlot = this.query<HTMLElement>('[data-admin-moderation-slot]');
    if (moderationSlot) moderationSlot.innerHTML = this.chatModerationTarget ? this.renderChatModerationForm() : '';
    this.renderChatResults();
  }

  private renderChatResults(): void {
    const results = this.query<HTMLElement>('[data-admin-results]');
    if (!results) return;
    if (this.loadingTabs.has('chat') || (!this.loadedTabs.has('chat') && !this.tabErrors.chat)) {
      results.innerHTML = this.renderLoading('LOADING CHAT MESSAGES');
      return;
    }
    if (this.tabErrors.chat) {
      results.innerHTML = this.renderError(this.tabErrors.chat, 'chat');
      return;
    }
    if (!this.chatMessages.length) {
      results.innerHTML = this.renderEmpty('No chat messages have been recorded.');
      return;
    }

    results.innerHTML = `
      <div class="admin-dashboard-chat-list">
        ${this.chatMessages.map((message) => {
          const action = message.hidden ? 'restore' : 'delete';
          return `
            <article class="admin-dashboard-chat-card ${message.hidden ? 'is-hidden' : ''}">
              <div class="admin-dashboard-chat-meta">
                <div class="admin-dashboard-identity">
                  <span class="admin-dashboard-avatar avatar-${this.getAvatarAccent(message.driverTag)}" aria-hidden="true">${escapeHtml(this.getInitials(message.driverTag))}</span>
                  <div><strong>${escapeHtml(message.driverTag)}</strong><span>${escapeHtml(message.displayName || message.driverTag)}</span></div>
                </div>
                <div class="admin-dashboard-chat-badges">
                  <span class="admin-dashboard-pill">${escapeHtml(message.scope.toUpperCase())}${message.roomCode ? ` / ${escapeHtml(message.roomCode)}` : ''}</span>
                  ${message.hidden ? '<span class="admin-dashboard-pill danger">HIDDEN</span>' : '<span class="admin-dashboard-pill success">VISIBLE</span>'}
                </div>
              </div>
              <p class="admin-dashboard-chat-body">${escapeHtml(message.body)}</p>
              <div class="admin-dashboard-chat-footer">
                <div>${this.renderTimestamp(message.createdAt)}${message.moderatedAt ? `<span class="admin-dashboard-subline">MODERATED ${this.renderTimestamp(message.moderatedAt)}${message.moderatedBy ? ` BY ${escapeHtml(message.moderatedBy)}` : ''}</span>` : ''}</div>
                <button class="admin-dashboard-button ${message.hidden ? 'secondary' : 'danger'} compact" type="button" data-admin-action="moderate-chat" data-message="${escapeHtml(message.id)}" data-moderation="${action}">${action.toUpperCase()}</button>
              </div>
            </article>
          `;
        }).join('')}
      </div>
      <div class="admin-dashboard-table-footer">${this.formatNumber(this.chatMessages.length)} MESSAGES / NEWEST FIRST</div>
    `;
  }

  private renderChatModerationForm(): string {
    const target = this.chatModerationTarget;
    if (!target) return '';
    const destructive = target.action === 'delete';
    return `
      <section class="admin-dashboard-action-panel ${destructive ? 'danger-panel' : 'success-panel'}">
        <div class="admin-dashboard-action-heading">
          <div><span class="admin-dashboard-micro-label">CHAT MODERATION</span><h3>${destructive ? 'HIDE MESSAGE' : 'RESTORE MESSAGE'}</h3></div>
          <span class="admin-dashboard-pill ${destructive ? 'danger' : 'success'}">AUDITED</span>
        </div>
        <p class="admin-dashboard-action-target">${escapeHtml(target.label)}</p>
        <form data-admin-form="chat-moderation">
          <label class="admin-dashboard-field">
            <span>MODERATION REASON</span>
            <textarea name="reason" rows="3" minlength="3" maxlength="300" required placeholder="Explain this moderation decision"></textarea>
          </label>
          <p class="admin-dashboard-form-error" data-form-error hidden></p>
          <div class="admin-dashboard-form-actions">
            <span>3–300 characters. This action is recorded in the audit log.</span>
            <div><button class="admin-dashboard-button secondary" type="button" data-admin-action="cancel-chat-moderation">CANCEL</button><button class="admin-dashboard-button ${destructive ? 'danger' : 'primary'}" type="submit">${destructive ? 'HIDE MESSAGE' : 'RESTORE MESSAGE'}</button></div>
          </div>
        </form>
      </section>
    `;
  }

  private updateDriversView(): void {
    const actionSlot = this.query<HTMLElement>('[data-admin-action-slot]');
    if (actionSlot) actionSlot.innerHTML = this.driverActionTarget ? this.renderDriverActionForm() : '';
    this.renderDriverResults();
  }

  private renderDriverResults(): void {
    const results = this.query<HTMLElement>('[data-admin-results]');
    if (!results) return;
    if (this.loadingTabs.has('drivers') || (!this.loadedTabs.has('drivers') && !this.tabErrors.drivers)) {
      results.innerHTML = this.renderLoading('LOADING DRIVER ACCOUNTS');
      return;
    }
    if (this.tabErrors.drivers) {
      results.innerHTML = this.renderError(this.tabErrors.drivers, 'drivers');
      return;
    }

    const query = this.driverSearch.trim().toLowerCase();
    const filteredUsers = query ? this.users.filter((user) => [user.driverTag, user.displayName, user.userId, user.countryCode].some((value) => value.toLowerCase().includes(query))) : this.users;
    if (!filteredUsers.length) {
      results.innerHTML = this.renderEmpty(query ? 'No drivers match this search.' : 'No driver accounts are available.');
      return;
    }

    results.innerHTML = `
      <div class="admin-dashboard-table-wrap">
        <table class="admin-dashboard-table drivers-table">
          <caption class="admin-dashboard-sr-only">Driver accounts and administrative actions</caption>
          <thead><tr><th>DRIVER</th><th>ACCOUNT</th><th>JOINED</th><th>LAST ACTIVE</th><th>ACTIVITY</th><th>WALLET</th><th>MEMBERSHIP</th><th>ACTIONS</th></tr></thead>
          <tbody>
            ${filteredUsers.map((user) => `
              <tr>
                <td>
                  <div class="admin-dashboard-identity">
                    <span class="admin-dashboard-avatar avatar-${this.getAvatarAccent(user.driverTag)}" aria-hidden="true">${escapeHtml(this.getInitials(user.driverTag))}</span>
                    <div><strong>${escapeHtml(user.driverTag)}</strong><span>${escapeHtml(user.displayName || user.driverTag)} / ${escapeHtml(user.countryCode || 'GLOBAL')}</span></div>
                  </div>
                </td>
                <td><span class="admin-dashboard-pill ${user.isDeveloper ? 'danger' : user.isGuest ? 'warning' : 'success'}">${user.isDeveloper ? 'DEVELOPER' : user.isGuest ? 'GUEST' : 'VERIFIED'}</span></td>
                <td>${this.renderTimestamp(user.createdAt)}</td>
                <td>${this.renderTimestamp(user.stats?.lastActive || user.createdAt)}</td>
                <td><strong class="admin-dashboard-mono">${escapeHtml(this.formatDistance(user.stats?.totalDistanceKm))}</strong><span class="admin-dashboard-subline">${this.formatNumber(user.stats?.totalLapsCompleted)} LAPS</span></td>
                <td><strong class="admin-dashboard-mono">${this.formatNumber(user.wallet?.credits)} CR</strong><span class="admin-dashboard-subline">${this.formatNumber(user.wallet?.tokens)} TOKENS</span></td>
                <td>${user.membershipExpiresAt ? this.renderTimestamp(user.membershipExpiresAt) : '<span class="admin-dashboard-muted">—</span>'}</td>
                <td>
                  <div class="admin-dashboard-row-actions">
                    <button class="admin-dashboard-button secondary compact" type="button" data-admin-action="driver-action" data-driver-action="mute" data-user="${escapeHtml(user.userId)}">MUTE</button>
                    <button class="admin-dashboard-button secondary compact" type="button" data-admin-action="driver-action" data-driver-action="currency" data-user="${escapeHtml(user.userId)}">CURRENCY</button>
                    <button class="admin-dashboard-button secondary compact" type="button" data-admin-action="driver-action" data-driver-action="membership" data-user="${escapeHtml(user.userId)}">MEMBERSHIP</button>
                    <button class="admin-dashboard-button secondary compact" type="button" data-admin-action="driver-action" data-driver-action="cosmetic" data-user="${escapeHtml(user.userId)}">COSMETIC</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="admin-dashboard-table-footer">SHOWING ${this.formatNumber(filteredUsers.length)} OF ${this.formatNumber(this.users.length)} DRIVERS</div>
    `;
  }

  private renderDriverActionForm(): string {
    const target = this.driverActionTarget;
    if (!target) return '';
    let fields = '';
    if (target.action === 'mute') {
      fields = `
        <label class="admin-dashboard-field"><span>DURATION / MINUTES</span><input name="minutes" type="number" min="1" max="10080" step="1" value="60" required inputmode="numeric" /></label>
        <p class="admin-dashboard-field-hint">Mutes chat for 1 minute to 7 days.</p>
      `;
    } else if (target.action === 'currency') {
      fields = `
        <label class="admin-dashboard-field"><span>CURRENCY</span><select name="currency"><option value="credits">CREDITS</option><option value="tokens">TOKENS</option></select></label>
        <label class="admin-dashboard-field"><span>SIGNED AMOUNT</span><input name="amount" type="number" step="1" value="" required inputmode="numeric" placeholder="+250 OR -100" /></label>
        <p class="admin-dashboard-field-hint">Use a negative amount to deduct. The balance cannot fall below zero.</p>
      `;
    } else if (target.action === 'membership') {
      fields = `
        <label class="admin-dashboard-field"><span>DURATION / DAYS</span><input name="days" type="number" min="1" max="3650" step="1" value="365" required inputmode="numeric" /></label>
        <p class="admin-dashboard-field-hint">Extends an active membership or starts a new one.</p>
      `;
    } else {
      const groups: Array<{ kind: 'banner' | 'icon' | 'badge'; label: string }> = [
        { kind: 'banner', label: 'BANNERS' },
        { kind: 'icon', label: 'ICONS' },
        { kind: 'badge', label: 'BADGES' },
      ];
      fields = `
        <label class="admin-dashboard-field wide"><span>COSMETIC CATALOG</span><select name="cosmetic" required>
          <option value="">SELECT A COSMETIC</option>
          ${groups.map((group) => `<optgroup label="${group.label}">${COSMETIC_CATALOG.filter((item) => item.kind === group.kind).map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)} / ${escapeHtml(item.rarity.toUpperCase())}</option>`).join('')}</optgroup>`).join('')}
        </select></label>
      `;
    }

    return `
      <section class="admin-dashboard-action-panel">
        <div class="admin-dashboard-action-heading">
          <div><span class="admin-dashboard-micro-label">DRIVER ADMINISTRATION</span><h3>${DRIVER_ACTION_LABELS[target.action].toUpperCase()}</h3></div>
          <span class="admin-dashboard-pill">${escapeHtml(target.driverTag)}</span>
        </div>
        <form data-admin-form="driver-action" data-driver-action="${target.action}">
          <div class="admin-dashboard-form-grid">${fields}</div>
          <label class="admin-dashboard-field"><span>ADMIN REASON</span><textarea name="reason" rows="3" minlength="3" maxlength="300" required placeholder="Explain why this action is being taken"></textarea></label>
          <p class="admin-dashboard-form-error" data-form-error hidden></p>
          <div class="admin-dashboard-form-actions">
            <span>3–300 characters. This action is recorded in the audit log.</span>
            <div><button class="admin-dashboard-button secondary" type="button" data-admin-action="cancel-driver-action">CANCEL</button><button class="admin-dashboard-button primary" type="submit">${DRIVER_ACTION_LABELS[target.action].toUpperCase()}</button></div>
          </div>
        </form>
      </section>
    `;
  }

  private updateAuditView(): void {
    const results = this.query<HTMLElement>('[data-admin-results]');
    if (!results) return;
    if (this.loadingTabs.has('audit') || (!this.loadedTabs.has('audit') && !this.tabErrors.audit)) {
      results.innerHTML = this.renderLoading('LOADING AUDIT LOG');
      return;
    }
    if (this.tabErrors.audit) {
      results.innerHTML = this.renderError(this.tabErrors.audit, 'audit');
      return;
    }
    if (!this.audit.length) {
      results.innerHTML = this.renderEmpty('No administrative actions have been recorded yet.');
      return;
    }

    results.innerHTML = `
      <div class="admin-dashboard-table-wrap">
        <table class="admin-dashboard-table audit-table">
          <caption class="admin-dashboard-sr-only">Administrative audit log</caption>
          <thead><tr><th>ACTOR</th><th>ACTION</th><th>TARGET</th><th>REASON</th><th>METADATA</th><th>TIMESTAMP</th></tr></thead>
          <tbody>${this.audit.map((entry) => this.renderAuditRow(entry)).join('')}</tbody>
        </table>
      </div>
      <div class="admin-dashboard-table-footer">${this.formatNumber(this.audit.length)} AUDIT ENTRIES</div>
    `;
  }

  private renderAuditList(entries: AuditLogEntry[]): string {
    return `
      <ol class="admin-dashboard-activity-list">
        ${entries.map((entry) => `
          <li>
            <span class="admin-dashboard-activity-dot" aria-hidden="true"></span>
            <div>
              <div class="admin-dashboard-activity-title"><strong>${escapeHtml(entry.actorTag || entry.actorUserId)}</strong><span>${escapeHtml(this.formatAuditAction(entry.action))}</span></div>
              <p>${escapeHtml(entry.reason)}</p>
              <span class="admin-dashboard-subline">${escapeHtml(entry.targetType.toUpperCase())} / ${escapeHtml(entry.targetId)}</span>
            </div>
            <time datetime="${this.getDateAttribute(entry.createdAt)}">${escapeHtml(this.formatTimestamp(entry.createdAt))}</time>
          </li>
        `).join('')}
      </ol>
    `;
  }

  private renderAuditRow(entry: AuditLogEntry): string {
    const metadata = this.summarizeMetadata(entry.metadata);
    return `
      <tr>
        <td><strong>${escapeHtml(entry.actorTag || entry.actorUserId)}</strong><span class="admin-dashboard-subline">${escapeHtml(entry.actorUserId)}</span></td>
        <td><span class="admin-dashboard-pill">${escapeHtml(this.formatAuditAction(entry.action))}</span></td>
        <td><strong>${escapeHtml(entry.targetType.toUpperCase())}</strong><span class="admin-dashboard-subline">${escapeHtml(entry.targetId)}</span></td>
        <td class="admin-dashboard-reason-cell">${escapeHtml(entry.reason)}</td>
        <td>${metadata ? `<code class="admin-dashboard-metadata" title="${escapeHtml(metadata)}">${escapeHtml(metadata)}</code>` : '<span class="admin-dashboard-muted">—</span>'}</td>
        <td>${this.renderTimestamp(entry.createdAt)}</td>
      </tr>
    `;
  }

  private renderLoading(message: string): string {
    return `<div class="admin-dashboard-state" role="status"><span class="admin-dashboard-spinner" aria-hidden="true"></span><strong>${escapeHtml(message)}</strong><span>Retrieving the latest server data.</span></div>`;
  }

  private renderEmpty(message: string): string {
    return `<div class="admin-dashboard-state empty"><span class="admin-dashboard-micro-label">NO RECORDS</span><strong>NOTHING TO SHOW</strong><p>${escapeHtml(message)}</p></div>`;
  }

  private renderError(message: string, tab: AdminTab): string {
    return `<div class="admin-dashboard-state error" role="alert"><span class="admin-dashboard-micro-label">LOAD ERROR</span><strong>COULD NOT LOAD ${escapeHtml(tab.toUpperCase())}</strong><p>${escapeHtml(message)}</p><button class="admin-dashboard-button secondary" type="button" data-admin-action="retry-tab" data-tab="${tab}">RETRY</button></div>`;
  }

  private renderFeedback(): string {
    if (!this.feedback) return '';
    const role = this.feedback.tone === 'error' ? 'alert' : 'status';
    return `<div class="admin-dashboard-feedback ${this.feedback.tone}" role="${role}">${escapeHtml(this.feedback.text)}</div>`;
  }

  private showFeedback(tone: FeedbackTone, text: string): void {
    this.feedback = { tone, text };
    const host = this.query<HTMLElement>('[data-admin-feedback]');
    if (host) host.innerHTML = this.renderFeedback();
  }

  private updateRefreshButton(): void {
    const button = this.query<HTMLButtonElement>('[data-admin-action="refresh"]');
    if (!button) return;
    button.disabled = this.isRefreshing;
    button.innerHTML = this.isRefreshing
      ? '<span class="admin-dashboard-spinner small" aria-hidden="true"></span>REFRESHING'
      : 'REFRESH';
  }

  private handleClick = (event: MouseEvent): void => {
    event.stopPropagation();
    if (event.target === this.modalEl) {
      this.close();
      return;
    }
    if (!(event.target instanceof Element)) return;
    const actionElement = event.target.closest<HTMLElement>('[data-admin-action]');
    if (!actionElement || !this.modalEl.contains(actionElement)) return;
    const action = actionElement.dataset.adminAction;

    if (action === 'close') {
      this.close();
    } else if (action === 'retry-access') {
      void this.refresh();
    } else if (action === 'refresh') {
      void this.refresh();
    } else if (action === 'tab') {
      const tab = actionElement.dataset.tab;
      if (isAdminTab(tab) && tab !== this.activeTab) this.selectTab(tab);
    } else if (action === 'retry-tab') {
      const tab = actionElement.dataset.tab;
      if (isAdminTab(tab)) void this.loadTab(tab, true);
    } else if (action === 'delete-time') {
      const circuitId = actionElement.dataset.circuit || '';
      const entryId = actionElement.dataset.entry || '';
      const entry = this.times.find((item) => item.id === entryId && item.circuitId === circuitId);
      if (!entry || this.mutationPending) return;
      this.timeModerationTarget = {
        circuitId,
        entryId,
        label: `${entry.driverTag} / ${this.formatCircuit(entry.circuitId)} / ${entry.lapTimeFormatted || this.formatLapTime(entry.lapTimeMs)}`,
      };
      this.updateTimingView();
      this.focusSelector('[data-admin-form="time-moderation"] textarea');
    } else if (action === 'cancel-time-moderation') {
      this.timeModerationTarget = null;
      this.updateTimingView();
    } else if (action === 'moderate-chat') {
      const messageId = actionElement.dataset.message || '';
      const moderation = actionElement.dataset.moderation;
      const message = this.chatMessages.find((item) => item.id === messageId);
      if (!message || (moderation !== 'delete' && moderation !== 'restore') || this.mutationPending) return;
      this.chatModerationTarget = {
        messageId,
        action: moderation,
        label: `${message.driverTag} / ${message.scope.toUpperCase()}${message.roomCode ? ` / ${message.roomCode}` : ''} / ${message.body.slice(0, 100)}`,
      };
      this.updateChatView();
      this.focusSelector('[data-admin-form="chat-moderation"] textarea');
    } else if (action === 'cancel-chat-moderation') {
      this.chatModerationTarget = null;
      this.updateChatView();
    } else if (action === 'driver-action') {
      const userId = actionElement.dataset.user || '';
      const driverAction = actionElement.dataset.driverAction;
      const user = this.users.find((item) => item.userId === userId);
      if (!user || !driverAction || !Object.prototype.hasOwnProperty.call(DRIVER_ACTION_LABELS, driverAction) || this.mutationPending) return;
      this.driverActionTarget = { userId, driverTag: user.driverTag, action: driverAction as DriverAction };
      this.updateDriversView();
      this.focusSelector('[data-admin-form="driver-action"] input, [data-admin-form="driver-action"] select, [data-admin-form="driver-action"] textarea');
    } else if (action === 'cancel-driver-action') {
      this.driverActionTarget = null;
      this.updateDriversView();
    }
  };

  private handleSubmit = (event: SubmitEvent): void => {
    const form = event.target instanceof Element ? event.target.closest<HTMLFormElement>('form') : null;
    if (!form || !this.modalEl.contains(form)) return;
    event.preventDefault();
    event.stopPropagation();
    const formName = form.dataset.adminForm;
    if (formName === 'timing-search') {
      this.applyTimingSearch();
    } else if (formName === 'driver-search') {
      const input = form.querySelector<HTMLInputElement>('input[name="search"]');
      this.driverSearch = input?.value.trim() || '';
      this.renderDriverResults();
    } else if (formName === 'time-moderation') {
      void this.submitTimeModeration(form);
    } else if (formName === 'chat-moderation') {
      void this.submitChatModeration(form);
    } else if (formName === 'driver-action') {
      void this.submitDriverAction(form);
    }
  };

  private handleInput = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) return;
    const form = target.closest('form');
    const error = form?.querySelector<HTMLElement>('[data-form-error]');
    if (error) {
      error.hidden = true;
      error.textContent = '';
    }
    if (target.id === 'admin-timing-search') {
      this.timingSearchDraft = target.value;
      this.clearTimingSearchTimer();
      this.timingSearchTimer = setTimeout(() => this.applyTimingSearch(), 350);
    } else if (target.id === 'admin-driver-search') {
      this.driverSearch = target.value;
      this.renderDriverResults();
    }
  };

  private handleChange = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.name === 'circuit' && target.closest('[data-admin-form="timing-search"]')) {
      this.timingCircuit = target.value;
      void this.loadTab('timing', true);
    }
  };

  private handleWindowKeyDown = (event: KeyboardEvent): void => {
    if (!this.isOpen) return;
    if (event.code === 'Escape' || event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) this.close();
      return;
    }
    const target = event.target;
    if (!(target instanceof Node) || !this.modalEl.contains(target)) {
      event.preventDefault();
      event.stopPropagation();
      this.focusSelector('[data-admin-action="close"]');
      return;
    }
    if (event.key === 'Tab') this.trapFocus(event);
  };

  private handleWindowKeyUp = (event: KeyboardEvent): void => {
    if (!this.isOpen) return;
    const target = event.target;
    if (!(target instanceof Node) || !this.modalEl.contains(target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  private trapFocus(event: KeyboardEvent): void {
    const focusable = Array.from(this.modalEl.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.offsetParent !== null);
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !this.modalEl.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !this.modalEl.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  private selectTab(tab: AdminTab): void {
    if (!isAdminTab(tab)) return;
    this.activeTab = tab;
    this.feedback = null;
    this.render();
    this.focusSelector(`[data-admin-action="tab"][data-tab="${tab}"]`);
    if (!this.loadedTabs.has(tab)) void this.loadTab(tab);
  }

  private applyTimingSearch(): void {
    this.clearTimingSearchTimer();
    const nextSearch = this.timingSearchDraft.trim();
    if (nextSearch === this.timingSearch) return;
    this.timingSearch = nextSearch;
    void this.loadTab('timing', true);
  }

  private clearTimingSearchTimer(): void {
    if (this.timingSearchTimer !== null) {
      clearTimeout(this.timingSearchTimer);
      this.timingSearchTimer = null;
    }
  }

  private async submitTimeModeration(form: HTMLFormElement): Promise<void> {
    const target = this.timeModerationTarget;
    if (!target || this.mutationPending) return;
    const reason = this.readValue(form, 'reason');
    const validationError = this.validateReason(reason);
    if (validationError) {
      this.setFormError(form, validationError);
      return;
    }
    if (!this.beginMutation(form, 'DELETING...')) return;
    const session = this.sessionVersion;
    try {
      const result = await this.driverManager.deleteAdminTime(target.circuitId, target.entryId, reason);
      if (!this.isOpen || session !== this.sessionVersion) return;
      if (!result.success) {
        if (isAuthorizationFailure(result)) {
          this.denyAccess(result.message || 'Admin authorization required.');
        } else {
          this.setFormError(form, result.message || 'The verified time could not be deleted.');
        }
        return;
      }
      this.timeModerationTarget = null;
      this.showFeedback('success', result.message || 'Verified time deleted. Timing and overview data refreshed.');
      await this.refresh();
    } catch (error) {
      if (!this.isOpen || session !== this.sessionVersion) return;
      this.setFormError(form, error instanceof Error ? error.message : 'The verified time could not be deleted.');
    } finally {
      this.endMutation(form);
    }
  }

  private async submitChatModeration(form: HTMLFormElement): Promise<void> {
    const target = this.chatModerationTarget;
    if (!target || this.mutationPending) return;
    const reason = this.readValue(form, 'reason');
    const validationError = this.validateReason(reason);
    if (validationError) {
      this.setFormError(form, validationError);
      return;
    }
    if (!this.beginMutation(form, 'SAVING...')) return;
    const session = this.sessionVersion;
    try {
      const result = await this.driverManager.moderateAdminChat(target.messageId, target.action, reason);
      if (!this.isOpen || session !== this.sessionVersion) return;
      if (!result.success) {
        if (isAuthorizationFailure(result)) {
          this.denyAccess(result.message || 'Admin authorization required.');
        } else {
          this.setFormError(form, result.message || 'The chat action could not be completed.');
        }
        return;
      }
      this.chatModerationTarget = null;
      this.showFeedback('success', result.message || `Chat message ${target.action === 'delete' ? 'hidden' : 'restored'}.`);
      await this.refresh();
    } catch (error) {
      if (!this.isOpen || session !== this.sessionVersion) return;
      this.setFormError(form, error instanceof Error ? error.message : 'The chat action could not be completed.');
    } finally {
      this.endMutation(form);
    }
  }

  private async submitDriverAction(form: HTMLFormElement): Promise<void> {
    const target = this.driverActionTarget;
    const formAction = form.dataset.driverAction;
    if (!target || target.action !== formAction || this.mutationPending) return;
    const reason = this.readValue(form, 'reason');
    const reasonError = this.validateReason(reason);
    if (reasonError) {
      this.setFormError(form, reasonError);
      return;
    }

    let minutes = 0;
    let amount = 0;
    let days = 0;
    let currency: CurrencyCode = 'credits';
    let cosmeticId = '';

    if (target.action === 'mute') {
      minutes = Number(this.readValue(form, 'minutes'));
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
        this.setFormError(form, 'Enter a whole-number duration between 1 and 10080 minutes.');
        return;
      }
    } else if (target.action === 'currency') {
      amount = Number(this.readValue(form, 'amount'));
      if (!Number.isSafeInteger(amount) || amount === 0) {
        this.setFormError(form, 'Enter a non-zero whole-number amount.');
        return;
      }
      const currencyValue = this.readValue(form, 'currency');
      if (currencyValue !== 'credits' && currencyValue !== 'tokens') {
        this.setFormError(form, 'Select a valid currency.');
        return;
      }
      currency = currencyValue;
    } else if (target.action === 'membership') {
      days = Number(this.readValue(form, 'days'));
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        this.setFormError(form, 'Enter a whole-number duration between 1 and 3650 days.');
        return;
      }
    } else {
      cosmeticId = this.readValue(form, 'cosmetic');
      if (!COSMETICS_BY_ID.has(cosmeticId)) {
        this.setFormError(form, 'Select a cosmetic from the catalog.');
        return;
      }
    }

    if (!this.beginMutation(form, 'SAVING...')) return;
    const session = this.sessionVersion;
    try {
      let result: ApiResult;
      if (target.action === 'mute') {
        result = await this.driverManager.muteChat(target.userId, minutes, reason);
      } else if (target.action === 'currency') {
        result = await this.driverManager.adjustCurrency(target.userId, currency, amount, reason);
      } else if (target.action === 'membership') {
        result = await this.driverManager.grantMembership(target.userId, days, reason);
      } else {
        result = await this.driverManager.grantCosmetic(target.userId, cosmeticId, reason);
      }
      if (!this.isOpen || session !== this.sessionVersion) return;
      if (!result.success) {
        if (isAuthorizationFailure(result)) {
          this.denyAccess(result.message || 'Admin authorization required.');
        } else {
          this.setFormError(form, result.message || 'The driver action could not be completed.');
        }
        return;
      }
      this.driverActionTarget = null;
      this.showFeedback('success', result.message || `${DRIVER_ACTION_LABELS[target.action]} completed for ${target.driverTag}.`);
      await this.refresh();
    } catch (error) {
      if (!this.isOpen || session !== this.sessionVersion) return;
      this.setFormError(form, error instanceof Error ? error.message : 'The driver action could not be completed.');
    } finally {
      this.endMutation(form);
    }
  }

  private beginMutation(form: HTMLFormElement, pendingLabel: string): boolean {
    if (this.mutationPending) return false;
    this.mutationPending = true;
    const version = ++this.mutationVersion;
    form.dataset.mutationVersion = String(version);
    form.setAttribute('aria-busy', 'true');
    form.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('button, input, select, textarea').forEach((element) => {
      element.disabled = true;
    });
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submit) {
      submit.dataset.originalLabel = submit.textContent || 'SAVING';
      submit.textContent = pendingLabel;
    }
    return true;
  }

  private endMutation(form: HTMLFormElement): void {
    const version = Number(form.dataset.mutationVersion);
    if (version === this.mutationVersion) this.mutationPending = false;
    if (!form.isConnected) return;
    form.removeAttribute('aria-busy');
    form.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('button, input, select, textarea').forEach((element) => {
      element.disabled = false;
    });
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submit?.dataset.originalLabel) {
      submit.textContent = submit.dataset.originalLabel;
      delete submit.dataset.originalLabel;
    }
  }

  private readValue(form: HTMLFormElement, name: string): string {
    return form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${name}"]`)?.value.trim() || '';
  }

  private validateReason(reason: string): string | null {
    if (reason.length < 3) return 'Enter a moderation or administrative reason of at least 3 characters.';
    if (reason.length > 300) return 'Keep the reason to 300 characters or fewer.';
    return null;
  }

  private setFormError(form: HTMLFormElement, message: string): void {
    const error = form.querySelector<HTMLElement>('[data-form-error]');
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
    this.showFeedback('error', message);
  }

  private query<T extends Element = HTMLElement>(selector: string): T | null {
    return this.modalEl.querySelector<T>(selector);
  }

  private focusSelector(selector: string): void {
    const element = this.query<HTMLElement>(selector);
    if (element) element.focus();
  }

  private getInitials(value: string): string {
    const clean = value.trim();
    return clean ? clean.slice(0, 2).toUpperCase() : 'DR';
  }

  private getAvatarAccent(value: string): 'red' | 'purple' | 'green' {
    const hash = Array.from(value).reduce((total, character) => total + character.charCodeAt(0), 0);
    return hash % 3 === 0 ? 'red' : hash % 3 === 1 ? 'purple' : 'green';
  }

  private formatNumber(value: number | undefined): string {
    return Number.isFinite(value) ? Number(value).toLocaleString() : '0';
  }

  private formatDistance(value: number | undefined): string {
    return Number.isFinite(value) ? `${Number(value).toFixed(1)} KM` : '0.0 KM';
  }

  private formatLapTime(value: number): string {
    if (!Number.isFinite(value) || value < 0) return '—';
    const minutes = Math.floor(value / 60000);
    const seconds = Math.floor((value % 60000) / 1000);
    const milliseconds = Math.floor(value % 1000);
    return `${minutes}:${seconds.toString().padStart(2, '0')}.${milliseconds.toString().padStart(3, '0')}`;
  }

  private formatCircuit(circuitId: string): string {
    const known = Object.values(CIRCUIT_HOMOLOGATION).find((circuit) => circuit.circuitId === circuitId.toLowerCase());
    return known?.name || circuitId.replace(/[_-]+/g, ' ').toUpperCase();
  }

  private formatAuditAction(action: AuditLogEntry['action']): string {
    return action.replace(/_/g, ' ').toUpperCase();
  }

  private formatTimestamp(value: number): string {
    if (!Number.isFinite(value)) return '—';
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  }

  private getDateAttribute(value: number): string {
    if (!Number.isFinite(value)) return '';
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : '';
  }

  private renderTimestamp(value: number): string {
    if (!Number.isFinite(value)) return '<span class="admin-dashboard-muted">—</span>';
    return `<time datetime="${this.getDateAttribute(value)}">${escapeHtml(this.formatTimestamp(value))}</time>`;
  }

  private summarizeMetadata(metadata: AuditLogEntry['metadata']): string {
    if (!metadata) return '';
    try {
      const serialized = JSON.stringify(metadata) || '';
      return serialized.length > 180 ? `${serialized.slice(0, 177)}...` : serialized;
    } catch {
      return 'Metadata unavailable';
    }
  }
}
