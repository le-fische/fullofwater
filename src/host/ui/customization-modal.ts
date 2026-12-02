import type { DriverManager } from '../auth/driver-manager';
import {
  COSMETIC_CATALOG,
  formatWallet,
  getCosmetic,
  isCosmeticActive,
} from '../../common/auth/social-types';
import type {
  CosmeticDefinition,
  CosmeticKind,
  CustomizationLoadout,
  InventoryEntry,
  SocialAccountState,
} from '../../common/auth/social-types';
import './social-ui.css';

export interface CustomizationModalOptions {
  driverManager: DriverManager;
}

type CustomizationFilter = 'all' | CosmeticKind;

interface CustomizationFeedback {
  kind: 'success' | 'error';
  message: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function safeColor(value: unknown, fallback: string): string {
  const color = String(value || '').trim();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return color;
  if (/^(?:rgb|hsl)a?\(\s*[\d\s.,%+-]+\)$/i.test(color)) return color;
  return fallback;
}

function formatDate(value: number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--';
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function sourceLabel(definition: CosmeticDefinition): string {
  if (definition.source === 'achievement') return 'ACHIEVEMENT';
  if (definition.source === 'membership') return 'MEMBER EXCLUSIVE';
  if (definition.source === 'shop') return 'SHOP';
  return 'STARTER';
}

export class CustomizationModal {
  private readonly root: HTMLElement;
  private readonly driverManager: DriverManager;
  private readonly abortController = new AbortController();

  private social: SocialAccountState | null;
  private opened = false;
  private destroyed = false;
  private refreshing = false;
  private refreshError = '';
  private refreshRequestId = 0;
  private activeFilter: CustomizationFilter = 'all';
  private pendingId: string | null = null;
  private feedback: CustomizationFeedback | null = null;
  private previousFocus: HTMLElement | null = null;

  constructor(container: HTMLElement, options: CustomizationModalOptions) {
    this.driverManager = options.driverManager;
    this.social = this.driverManager.getSocialState();

    this.root = document.createElement('div');
    this.root.className = 'social-modal-backdrop customization-backdrop social-ui-scope';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    container.appendChild(this.root);

    this.bindEvents();
    this.render();
  }

  public open(): void {
    if (this.destroyed) return;
    if (!this.opened) {
      this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    this.opened = true;
    this.feedback = null;
    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    this.render();
    this.root.querySelector<HTMLButtonElement>('.customization-close-button')?.focus();
    void this.refresh();
  }

  public close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.refreshRequestId += 1;
    this.refreshing = false;
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');

    const focusTarget = this.previousFocus;
    this.previousFocus = null;
    if (focusTarget?.isConnected) focusTarget.focus();
  }

  public isModalOpen(): boolean {
    return this.opened;
  }

  public toggle(): void {
    if (this.opened) this.close();
    else this.open();
  }

  public async refresh(): Promise<void> {
    if (this.destroyed) return;
    const requestId = ++this.refreshRequestId;
    this.refreshing = true;
    this.refreshError = '';
    if (this.opened && !this.social) this.render();

    try {
      const social = await this.driverManager.refreshSocialState();
      if (requestId !== this.refreshRequestId || this.destroyed) return;
      this.social = social;
      if (!social) {
        this.refreshError = 'Social inventory is unavailable. Start or resume a driver session, then try again.';
      }
    } catch (error) {
      if (requestId !== this.refreshRequestId || this.destroyed) return;
      this.refreshError = error instanceof Error ? error.message : 'Could not refresh your garage.';
    } finally {
      if (requestId === this.refreshRequestId) this.refreshing = false;
      if (this.opened && requestId === this.refreshRequestId) this.render();
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.close();
    this.destroyed = true;
    this.refreshRequestId += 1;
    this.abortController.abort();
    this.root.remove();
  }

  private bindEvents(): void {
    const signal = this.abortController.signal;

    this.root.addEventListener('click', (event) => {
      if (event.target === this.root) {
        this.close();
        return;
      }
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>('button[data-customization-action]');
      if (!button) return;

      const action = button.dataset.customizationAction;
      if (action === 'close') this.close();
      if (action === 'refresh') void this.refresh();
      if (action === 'filter') {
        this.activeFilter = button.dataset.filter === 'banner' || button.dataset.filter === 'icon' || button.dataset.filter === 'badge'
          ? button.dataset.filter
          : 'all';
        this.render();
      }
      if (action === 'equip') void this.equip(button.dataset.cosmeticId || '');
      if (action === 'remove-badge') void this.removeBadge(button.dataset.cosmeticId || '');
    }, { signal });

    this.root.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.code === 'Escape') {
        event.preventDefault();
        this.close();
      }
    }, { signal });

    this.root.addEventListener('keyup', (event) => {
      event.stopPropagation();
    }, { signal });

    this.root.addEventListener('keypress', (event) => {
      event.stopPropagation();
    }, { signal });
  }

  private async equip(cosmeticId: string): Promise<void> {
    const social = this.social;
    if (!social || this.pendingId) return;

    const definition = getCosmetic(cosmeticId);
    const owned = this.activeInventory();
    if (!definition || !isCosmeticActive(owned.get(cosmeticId))) {
      this.feedback = { kind: 'error', message: 'That cosmetic is not owned or is no longer active.' };
      this.render();
      return;
    }

    let patch: Partial<CustomizationLoadout>;
    if (definition.kind === 'banner') {
      patch = { bannerId: cosmeticId };
    } else if (definition.kind === 'icon') {
      patch = { iconId: cosmeticId };
    } else {
      const badgeIds = this.activeBadgeIds();
      if (badgeIds.includes(cosmeticId)) return;
      if (badgeIds.length >= 3) {
        this.feedback = { kind: 'error', message: 'You can equip up to three badges. Remove one before adding another.' };
        this.render();
        return;
      }
      patch = { badgeIds: [...badgeIds, cosmeticId] };
    }

    await this.saveLoadout(patch, cosmeticId, `${definition.name} equipped.`);
  }

  private async removeBadge(cosmeticId: string): Promise<void> {
    const social = this.social;
    if (!social || this.pendingId) return;
    const badgeIds = this.activeBadgeIds();
    if (badgeIds.length <= 1) {
      this.feedback = { kind: 'error', message: 'At least one badge must remain equipped.' };
      this.render();
      return;
    }

    await this.saveLoadout(
      { badgeIds: badgeIds.filter((id) => id !== cosmeticId) },
      cosmeticId,
      `${getCosmetic(cosmeticId)?.name || 'Badge'} removed.`
    );
  }

  private async saveLoadout(
    patch: Partial<CustomizationLoadout>,
    cosmeticId: string,
    successMessage: string
  ): Promise<void> {
    this.refreshRequestId += 1;
    this.refreshing = false;
    this.pendingId = cosmeticId;
    this.feedback = null;
    if (this.opened) this.render();

    try {
      const response = await this.driverManager.updateCustomization(patch);
      const nextSocial = response.success ? response.social ?? this.driverManager.getSocialState() : null;
      if (response.success && nextSocial) this.social = nextSocial;
      this.feedback = response.success
        ? { kind: 'success', message: successMessage }
        : { kind: 'error', message: response.message || 'Could not update your loadout.' };
    } catch (error) {
      this.feedback = {
        kind: 'error',
        message: error instanceof Error ? error.message : 'Could not update your loadout.',
      };
    } finally {
      this.pendingId = null;
      if (this.opened) this.render();
    }
  }

  private activeInventory(): Map<string, InventoryEntry> {
    const entries = new Map<string, InventoryEntry>();
    for (const entry of this.social?.inventory || []) {
      if (isCosmeticActive(entry)) entries.set(entry.cosmeticId, entry);
    }
    return entries;
  }

  private activeBadgeIds(): string[] {
    const owned = this.activeInventory();
    return Array.from(new Set((this.social?.loadout.badgeIds || [])
      .filter((id) => getCosmetic(id)?.kind === 'badge' && isCosmeticActive(owned.get(id)))
      .slice(0, 3)));
  }

  private isEquipped(definition: CosmeticDefinition): boolean {
    if (!this.social) return false;
    if (definition.kind === 'banner') return this.social.loadout.bannerId === definition.id;
    if (definition.kind === 'icon') return this.social.loadout.iconId === definition.id;
    return this.activeBadgeIds().includes(definition.id);
  }

  private render(): void {
    if (this.destroyed) return;
    const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const hadFocus = Boolean(activeElement && this.root.contains(activeElement));
    const focusAction = activeElement?.dataset.customizationAction;
    const focusCosmeticId = activeElement?.dataset.cosmeticId;
    const focusFilter = activeElement?.dataset.filter;

    this.root.innerHTML = `
      <section class="social-modal-window customization-window" role="dialog" aria-modal="true" aria-label="Driver customization">
        <header class="social-modal-header customization-header">
          <div>
            <span class="social-eyebrow">IDENTITY LAB</span>
            <h2 class="social-modal-title">DRIVER CUSTOMIZATION</h2>
          </div>
          <button class="social-icon-button customization-close-button" type="button" data-customization-action="close" aria-label="Close customization">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12"></path>
            </svg>
          </button>
        </header>
        <div class="social-modal-body customization-body">
          ${this.social ? this.renderContent() : this.renderUnavailable()}
        </div>
      </section>
    `;

    if (hadFocus) {
      const buttons = this.root.querySelectorAll<HTMLButtonElement>('button[data-customization-action]');
      let focusTarget: HTMLButtonElement | null = null;
      for (const button of buttons) {
        if (
          button.dataset.customizationAction === focusAction &&
          (!focusCosmeticId || button.dataset.cosmeticId === focusCosmeticId) &&
          (!focusFilter || button.dataset.filter === focusFilter)
        ) {
          focusTarget = button;
          break;
        }
      }
      if (!focusTarget || focusTarget.disabled) {
        focusTarget = this.root.querySelector<HTMLButtonElement>('.customization-close-button');
      }
      focusTarget?.focus();
    }
  }

  private renderUnavailable(): string {
    return `
      <div class="social-state-card${this.refreshError ? ' is-error' : ''}">
        <span class="social-state-kicker">GARAGE LINK</span>
        <h3>${this.refreshError ? 'CUSTOMIZATION UNAVAILABLE' : this.refreshing ? 'SYNCING YOUR GARAGE' : 'GARAGE STANDBY'}</h3>
        <p>${escapeHtml(this.refreshError || 'Loading your wallet, inventory, and equipped cosmetics...')}</p>
        <button class="social-button social-button-secondary" type="button" data-customization-action="refresh">REFRESH GARAGE</button>
      </div>
    `;
  }

  private renderContent(): string {
    const social = this.social!;
    const owned = this.activeInventory();
    const banner = getCosmetic(social.loadout.bannerId) || COSMETIC_CATALOG[0];
    const icon = getCosmetic(social.loadout.iconId) || COSMETIC_CATALOG.find((item) => item.kind === 'icon')!;
    const account = this.driverManager.getAccount();
    const driverTag = escapeHtml(this.driverManager.getDriverTag());
    const displayName = escapeHtml(account?.displayName || this.driverManager.getDriverTag());
    const avatarColor = escapeHtml(safeColor(account?.avatarColor, '#27272a'));
    const badgeIds = this.activeBadgeIds();
    const badges = badgeIds.map((id) => {
      const definition = getCosmetic(id);
      if (!definition) return '';
      return `
        <button class="customization-equipped-badge" type="button" data-customization-action="remove-badge" data-cosmetic-id="${escapeHtml(definition.id)}" title="${badgeIds.length <= 1 ? 'At least one badge must remain equipped' : `Remove ${escapeHtml(definition.name)}`}" ${badgeIds.length <= 1 ? 'disabled' : ''}>
          <span style="color: ${escapeHtml(safeColor(definition.accent, '#f8fafc'))};">${escapeHtml(definition.glyph)}</span>
          <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"></path></svg>
        </button>
      `;
    }).join('');

    const membershipActive = Boolean(social.membership && social.membership.expiresAt > Date.now());
    const membershipExpiry = social.membership ? formatDate(social.membership.expiresAt) : '--';
    const items = COSMETIC_CATALOG.filter((item) => this.activeFilter === 'all' || item.kind === this.activeFilter);
    const cards = items.map((item) => this.renderCosmeticCard(item, owned.get(item.id))).join('');

    return `
      <div class="customization-overview">
        <article class="customization-banner-preview" style="background: ${escapeHtml(banner.background)}; --customization-accent: ${escapeHtml(safeColor(banner.accent, '#f8fafc'))};">
          <div class="customization-preview-topline">
            <span class="social-micro-label">ACCOUNT BANNER PREVIEW</span>
            <span class="customization-preview-status">LIVE LOADOUT</span>
          </div>
          <div class="customization-identity">
            <span class="customization-avatar" style="background-color: ${avatarColor};">
              <span class="customization-icon" style="background: ${escapeHtml(icon.background)}; color: ${escapeHtml(safeColor(icon.accent, '#f8fafc'))};">${escapeHtml(icon.glyph)}</span>
            </span>
            <div class="customization-identity-copy">
              <span class="customization-driver-tag">${driverTag}</span>
              <h3>${displayName}</h3>
              <div class="customization-equipped-badges">${badges || '<span class="customization-no-badges">NO BADGES EQUIPPED</span>'}</div>
            </div>
          </div>
          <div class="customization-banner-name">${escapeHtml(banner.name)}</div>
        </article>

        <aside class="customization-status-card">
          <div class="customization-status-heading">
            <span class="social-micro-label">GARAGE STATUS</span>
            <span class="social-status-dot${membershipActive ? ' is-active' : ''}"></span>
          </div>
          <div class="customization-wallet-grid">
            <div class="customization-wallet-item">
              <span>CREDITS</span>
              <strong>${formatWallet(social.wallet.credits)}</strong>
            </div>
            <div class="customization-wallet-item">
              <span>TOKENS</span>
              <strong>${formatWallet(social.wallet.tokens)}</strong>
            </div>
          </div>
          <div class="customization-membership${membershipActive ? ' is-active' : ''}">
            <div>
              <span class="social-micro-label">ANNUAL MEMBERSHIP</span>
              <strong>${membershipActive ? 'ACTIVE' : social.membership ? 'EXPIRED' : 'NOT ACTIVE'}</strong>
            </div>
            <span class="customization-membership-expiry">${social.membership ? `${membershipActive ? 'EXPIRES' : 'EXPIRED'} ${escapeHtml(membershipExpiry)}` : 'VISIT THE SHOP'}</span>
          </div>
          <div class="customization-owned-summary">
            <span>${owned.size} OWNED ITEMS</span>
            <span>${badgeIds.length}/3 BADGES</span>
          </div>
        </aside>
      </div>

      ${this.feedback ? `<div class="social-feedback is-${this.feedback.kind}" role="${this.feedback.kind === 'error' ? 'alert' : 'status'}">${escapeHtml(this.feedback.message)}</div>` : ''}
      ${this.refreshError ? `<div class="social-feedback is-error" role="alert">${escapeHtml(this.refreshError)}</div>` : ''}

      <section class="customization-collection">
        <div class="customization-collection-header">
          <div>
            <span class="social-eyebrow">COSMETIC INVENTORY</span>
            <h3>BUILD YOUR PADDOCK IDENTITY</h3>
          </div>
          <div class="customization-filters" role="tablist" aria-label="Cosmetic types">
            ${this.renderFilter('all', 'ALL')}
            ${this.renderFilter('banner', 'BANNERS')}
            ${this.renderFilter('icon', 'ICONS')}
            ${this.renderFilter('badge', 'BADGES')}
          </div>
        </div>
        <div class="customization-grid">${cards}</div>
        <p class="social-footnote">Only owned, active cosmetics can be equipped. Achievement and member items unlock through play or an active membership.</p>
      </section>
    `;
  }

  private renderFilter(filter: CustomizationFilter, label: string): string {
    const active = this.activeFilter === filter;
    return `<button class="social-tab${active ? ' is-active' : ''}" type="button" role="tab" aria-selected="${active}" data-customization-action="filter" data-filter="${filter}">${label}</button>`;
  }

  private renderCosmeticCard(definition: CosmeticDefinition, entry: InventoryEntry | undefined): string {
    const owned = isCosmeticActive(entry);
    const equipped = this.isEquipped(definition);
    const badgeLimit = definition.kind === 'badge' && this.activeBadgeIds().length >= 3 && !equipped;
    const pending = this.pendingId !== null;
    let buttonLabel = 'EQUIP';
    let disabled = false;

    if (!owned) {
      buttonLabel = sourceLabel(definition);
      disabled = true;
    } else if (equipped) {
      buttonLabel = 'EQUIPPED';
      disabled = true;
    } else if (badgeLimit) {
      buttonLabel = '3 BADGE LIMIT';
      disabled = true;
    } else if (pending) {
      buttonLabel = this.pendingId === definition.id ? 'SAVING...' : 'PLEASE WAIT';
      disabled = true;
    }

    const expiry = owned && entry?.expiresAt ? `<span>EXPIRES ${escapeHtml(formatDate(entry.expiresAt))}</span>` : '';

    return `
      <article class="cosmetic-card rarity-${escapeHtml(definition.rarity)}${equipped ? ' is-equipped' : ''}${!owned ? ' is-locked' : ''}" style="--cosmetic-accent: ${escapeHtml(safeColor(definition.accent, '#f8fafc'))}; --cosmetic-background: ${escapeHtml(definition.background)};">
        <div class="cosmetic-card-art">
          <span class="cosmetic-glyph">${escapeHtml(definition.glyph)}</span>
          <span class="cosmetic-rarity">${escapeHtml(definition.rarity)}</span>
          ${equipped ? '<span class="cosmetic-equipped-mark">EQUIPPED</span>' : ''}
        </div>
        <div class="cosmetic-card-body">
          <div class="cosmetic-card-title-row">
            <h4>${escapeHtml(definition.name)}</h4>
            <span class="cosmetic-kind">${escapeHtml(definition.kind)}</span>
          </div>
          <p>${escapeHtml(definition.description)}</p>
          <div class="cosmetic-card-meta">
            <span>${owned ? 'OWNED' : sourceLabel(definition)}</span>
            ${expiry}
          </div>
          <button class="social-button${owned && !equipped ? ' social-button-primary' : ' social-button-secondary'} cosmetic-equip-button" type="button" data-customization-action="equip" data-cosmetic-id="${escapeHtml(definition.id)}" ${disabled ? 'disabled' : ''}>${buttonLabel}</button>
        </div>
      </article>
    `;
  }
}
