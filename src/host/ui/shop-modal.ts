import type { DriverManager } from '../auth/driver-manager';
import {
  ANNUAL_MEMBERSHIP_PRODUCT,
  COSMETIC_CATALOG,
  TOKEN_PACKS,
  formatWallet,
  isCosmeticActive,
} from '../../common/auth/social-types';
import type {
  CosmeticDefinition,
  InventoryEntry,
  SocialAccountState,
} from '../../common/auth/social-types';
import './social-ui.css';

export interface ShopModalOptions {
  driverManager: DriverManager;
}

type ShopTab = 'cosmetics' | 'tokens' | 'membership';

interface ShopFeedback {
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

export class ShopModal {
  private readonly root: HTMLElement;
  private readonly driverManager: DriverManager;
  private readonly abortController = new AbortController();

  private social: SocialAccountState | null;
  private opened = false;
  private destroyed = false;
  private refreshing = false;
  private refreshError = '';
  private refreshRequestId = 0;
  private activeTab: ShopTab = 'cosmetics';
  private pendingKey: string | null = null;
  private feedback: ShopFeedback | null = null;
  private previousFocus: HTMLElement | null = null;

  constructor(container: HTMLElement, options: ShopModalOptions) {
    this.driverManager = options.driverManager;
    this.social = this.driverManager.getSocialState();

    this.root = document.createElement('div');
    this.root.className = 'social-modal-backdrop shop-backdrop social-ui-scope';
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
    this.social = this.driverManager.getSocialState();
    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    this.render();
    this.root.querySelector<HTMLButtonElement>('.shop-close-button')?.focus();
    void this.refresh();
  }

  public close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.refreshRequestId += 1;
    this.refreshing = false;
    this.root.hidden = true;

    const focusTarget = this.previousFocus;
    this.previousFocus = null;
    if (focusTarget?.isConnected) focusTarget.focus();
    this.root.setAttribute('aria-hidden', 'true');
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
    this.social = this.driverManager.getSocialState();
    if (this.opened && !this.social) this.render();

    try {
      const social = await this.driverManager.refreshSocialState();
      if (requestId !== this.refreshRequestId || this.destroyed) return;
      this.social = social;
      if (!social) {
        this.refreshError = 'The paddock shop is unavailable. Start or resume a driver session, then try again.';
      }
    } catch (error) {
      if (requestId !== this.refreshRequestId || this.destroyed) return;
      this.refreshError = error instanceof Error ? error.message : 'Could not refresh the shop.';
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
      const button = event.target.closest<HTMLButtonElement>('button[data-shop-action]');
      if (!button) return;

      const action = button.dataset.shopAction;
      if (action === 'close') this.close();
      if (action === 'refresh') void this.refresh();
      if (action === 'tab') {
        const tab = button.dataset.tab;
        this.activeTab = tab === 'tokens' || tab === 'membership' ? tab : 'cosmetics';
        this.render();
      }
      if (action === 'purchase') void this.purchase(button.dataset.cosmeticId || '');
      if (action === 'checkout') void this.checkout(button.dataset.productId || '');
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

  private async purchase(cosmeticId: string): Promise<void> {
    const social = this.social;
    if (!social || this.pendingKey) return;
    const definition = COSMETIC_CATALOG.find((item) => item.id === cosmeticId);
    if (!definition || definition.source !== 'shop' || !definition.price) {
      this.feedback = { kind: 'error', message: 'That item is not available in the shop.' };
      this.render();
      return;
    }

    const owned = this.activeInventory().has(cosmeticId);
    if (owned) {
      this.feedback = { kind: 'error', message: 'You already own this cosmetic.' };
      this.render();
      return;
    }

    const balance = social.wallet[definition.price.currency];
    if (balance < definition.price.amount) {
      this.feedback = {
        kind: 'error',
        message: `Insufficient ${definition.price.currency}. You need ${formatWallet(definition.price.amount - balance)} more.`,
      };
      this.render();
      return;
    }

    this.refreshRequestId += 1;
    this.refreshing = false;
    this.pendingKey = `cosmetic:${cosmeticId}`;
    this.feedback = null;
    this.render();

    let purchased = false;
    try {
      const response = await this.driverManager.purchaseCosmetic(cosmeticId);
      if (response.success) {
        purchased = true;
        this.social = response.social ?? this.driverManager.getSocialState();
        this.feedback = {
          kind: 'success',
          message: `${response.purchased?.name || definition.name} purchased. Equip it from Driver Customization.`,
        };
      } else {
        this.feedback = { kind: 'error', message: response.message || 'Purchase could not be completed.' };
      }
    } catch (error) {
      this.feedback = {
        kind: 'error',
        message: error instanceof Error ? error.message : 'Purchase could not be completed.',
      };
    } finally {
      this.pendingKey = null;
      if (this.opened) this.render();
    }

    if (purchased) await this.refresh();
  }

  private async checkout(productId: string): Promise<void> {
    if (!this.social || this.pendingKey) return;
    const tokenPack = TOKEN_PACKS.find((pack) => pack.id === productId);
    const isMembership = productId === ANNUAL_MEMBERSHIP_PRODUCT.id;
    if (!tokenPack && !isMembership) {
      this.feedback = { kind: 'error', message: 'That test checkout product is not available.' };
      this.render();
      return;
    }

    this.refreshRequestId += 1;
    this.refreshing = false;
    this.pendingKey = `checkout:${productId}`;
    this.feedback = null;
    this.render();

    let checkedOut = false;
    try {
      const response = await this.driverManager.checkoutProduct(productId);
      if (response.success) {
        checkedOut = true;
        this.social = response.social ?? this.driverManager.getSocialState();
        if (tokenPack) {
          this.feedback = {
            kind: 'success',
            message: `Local test checkout complete: ${formatWallet(response.receipt?.tokensAdded ?? tokenPack.tokens)} tokens added.`,
          };
        } else {
          this.feedback = {
            kind: 'success',
            message: `Local test membership active${response.receipt?.membershipExpiresAt ? ` through ${formatDate(response.receipt.membershipExpiresAt)}` : ''}.`,
          };
        }
      } else {
        this.feedback = { kind: 'error', message: response.message || 'Test checkout could not be completed.' };
      }
    } catch (error) {
      this.feedback = {
        kind: 'error',
        message: error instanceof Error ? error.message : 'Test checkout could not be completed.',
      };
    } finally {
      this.pendingKey = null;
      if (this.opened) this.render();
    }

    if (checkedOut) await this.refresh();
  }

  private activeInventory(): Map<string, InventoryEntry> {
    const entries = new Map<string, InventoryEntry>();
    for (const entry of this.social?.inventory || []) {
      if (isCosmeticActive(entry)) entries.set(entry.cosmeticId, entry);
    }
    return entries;
  }

  private render(): void {
    if (this.destroyed) return;
    const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const hadFocus = Boolean(activeElement && this.root.contains(activeElement));
    const focusAction = activeElement?.dataset.shopAction;
    const focusTab = activeElement?.dataset.tab;
    const focusCosmeticId = activeElement?.dataset.cosmeticId;
    const focusProductId = activeElement?.dataset.productId;

    this.root.innerHTML = `
      <section class="social-modal-window shop-window" role="dialog" aria-modal="true" aria-label="Social shop">
        <header class="social-modal-header shop-header">
          <div>
            <span class="social-eyebrow">PADDOCK ECONOMY</span>
            <h2 class="social-modal-title">SOCIAL SHOP</h2>
          </div>
          <button class="social-icon-button shop-close-button" type="button" data-shop-action="close" aria-label="Close shop">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12"></path>
            </svg>
          </button>
        </header>
        <div class="social-modal-body shop-body">
          ${this.social ? this.renderContent() : this.renderUnavailable()}
        </div>
      </section>
    `;

    if (hadFocus) {
      const buttons = this.root.querySelectorAll<HTMLButtonElement>('button[data-shop-action]');
      let focusTarget: HTMLButtonElement | null = null;
      for (const button of buttons) {
        if (
          button.dataset.shopAction === focusAction &&
          (!focusTab || button.dataset.tab === focusTab) &&
          (!focusCosmeticId || button.dataset.cosmeticId === focusCosmeticId) &&
          (!focusProductId || button.dataset.productId === focusProductId)
        ) {
          focusTarget = button;
          break;
        }
      }
      if (!focusTarget || focusTarget.disabled) {
        focusTarget = this.root.querySelector<HTMLButtonElement>('.shop-close-button');
      }
      focusTarget?.focus();
    }
  }

  private renderUnavailable(): string {
    return `
      <div class="social-state-card${this.refreshError ? ' is-error' : ''}">
        <span class="social-state-kicker">SHOP LINK</span>
        <h3>${this.refreshError ? 'SHOP UNAVAILABLE' : this.refreshing ? 'OPENING THE SHOP' : 'SHOP STANDBY'}</h3>
        <p>${escapeHtml(this.refreshError || 'Loading your wallet and local test catalog...')}</p>
        <button class="social-button social-button-secondary" type="button" data-shop-action="refresh">REFRESH SHOP</button>
      </div>
    `;
  }

  private renderContent(): string {
    const social = this.social!;
    const driverTag = escapeHtml(this.driverManager.getDriverTag());
    const feedback = this.feedback
      ? `<div class="social-feedback is-${this.feedback.kind}" role="${this.feedback.kind === 'error' ? 'alert' : 'status'}">${escapeHtml(this.feedback.message)}</div>`
      : '';
    const refreshError = this.refreshError
      ? `<div class="social-feedback is-error" role="alert">${escapeHtml(this.refreshError)}</div>`
      : '';

    return `
      <section class="shop-wallet-header">
        <div class="shop-driver-summary">
          <span class="shop-wallet-kicker">DRIVER WALLET</span>
          <strong>${driverTag}</strong>
          <span class="shop-local-pill">LOCAL ECONOMY</span>
        </div>
        <div class="shop-wallet-balances">
          <div class="shop-wallet-balance is-credits">
            <span class="shop-currency-icon">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M15 8.5c-.6-.7-1.6-1-3-1-1.7 0-3 .8-3 2s1.3 1.8 3 2.2 3 1 3 2.3-1.3 2.2-3 2.2c-1.5 0-2.7-.4-3.4-1.2"></path><path d="M12 5v14"></path></svg>
            </span>
            <span><small>CREDITS</small><strong>${formatWallet(social.wallet.credits)}</strong></span>
          </div>
          <div class="shop-wallet-balance is-tokens">
            <span class="shop-currency-icon">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7Z"></path><path d="m3 7 9 5 9-5M12 12v10"></path></svg>
            </span>
            <span><small>TOKENS</small><strong>${formatWallet(social.wallet.tokens)}</strong></span>
          </div>
        </div>
      </section>

      <div class="shop-tabs" role="tablist" aria-label="Shop sections">
        ${this.renderTab('cosmetics', 'COSMETICS')}
        ${this.renderTab('tokens', 'TOKENS')}
        ${this.renderTab('membership', 'MEMBERSHIP')}
      </div>

      ${feedback}
      ${refreshError}
      ${this.renderActiveTab()}
    `;
  }

  private renderTab(tab: ShopTab, label: string): string {
    const active = this.activeTab === tab;
    return `<button class="social-tab${active ? ' is-active' : ''}" type="button" role="tab" aria-selected="${active}" data-shop-action="tab" data-tab="${tab}">${label}</button>`;
  }

  private renderActiveTab(): string {
    if (this.activeTab === 'tokens') return this.renderTokens();
    if (this.activeTab === 'membership') return this.renderMembership();

    const owned = this.activeInventory();
    const items = COSMETIC_CATALOG.filter((item) => item.source === 'shop' && item.price);
    const cards = items.map((item) => this.renderCosmeticCard(item, owned.get(item.id))).join('');
    return `
      <section class="shop-section">
        <div class="shop-section-heading">
          <div>
            <span class="social-eyebrow">GARAGE COSMETICS</span>
            <h3>UPGRADE YOUR PADDOCK IDENTITY</h3>
          </div>
          <p>Earn credits through driving. Purchased cosmetics can be equipped in Driver Customization.</p>
        </div>
        <div class="shop-cosmetic-grid">${cards}</div>
      </section>
    `;
  }

  private renderCosmeticCard(definition: CosmeticDefinition, entry: InventoryEntry | undefined): string {
    const price = definition.price!;
    const owned = isCosmeticActive(entry);
    const balance = this.social!.wallet[price.currency];
    const affordable = balance >= price.amount;
    const pending = this.pendingKey !== null;
    const currencyLabel = price.currency === 'credits' ? 'CR' : 'TOKENS';
    const shortfall = Math.max(0, price.amount - balance);
    let buttonLabel = `BUY &bull; ${formatWallet(price.amount)} ${currencyLabel}`;
    let disabled = false;

    if (owned) {
      buttonLabel = 'OWNED';
      disabled = true;
    } else if (!affordable) {
      buttonLabel = `INSUFFICIENT ${price.currency.toUpperCase()}`;
      disabled = true;
    } else if (pending) {
      buttonLabel = this.pendingKey === `cosmetic:${definition.id}` ? 'PURCHASING...' : 'PLEASE WAIT';
      disabled = true;
    }

    return `
      <article class="shop-cosmetic-card rarity-${escapeHtml(definition.rarity)}${owned ? ' is-owned' : ''}${!affordable && !owned ? ' is-unaffordable' : ''}" style="--cosmetic-accent: ${escapeHtml(safeColor(definition.accent, '#f8fafc'))}; --cosmetic-background: ${escapeHtml(definition.background)};">
        <div class="shop-cosmetic-art">
          <span class="shop-cosmetic-glyph">${escapeHtml(definition.glyph)}</span>
          <span class="cosmetic-rarity">${escapeHtml(definition.rarity)}</span>
          ${owned ? '<span class="shop-owned-mark">OWNED</span>' : ''}
        </div>
        <div class="shop-cosmetic-body">
          <div class="shop-cosmetic-title-row">
            <h4>${escapeHtml(definition.name)}</h4>
            <span class="cosmetic-kind">${escapeHtml(definition.kind)}</span>
          </div>
          <p>${escapeHtml(definition.description)}</p>
          <div class="shop-price-row">
            <span>${formatWallet(price.amount)} ${currencyLabel}</span>
            ${!owned && !affordable ? `<small>SHORT BY ${formatWallet(shortfall)}</small>` : '<small>IN-GAME CURRENCY</small>'}
          </div>
          <button class="social-button${owned ? ' social-button-secondary' : ' social-button-primary'} shop-purchase-button" type="button" data-shop-action="purchase" data-cosmetic-id="${escapeHtml(definition.id)}" ${disabled ? 'disabled' : ''}>${buttonLabel}</button>
        </div>
      </article>
    `;
  }

  private renderTokens(): string {
    const cards = TOKEN_PACKS.map((pack) => {
      const pending = this.pendingKey !== null;
      const isPending = this.pendingKey === `checkout:${pack.id}`;
      return `
        <article class="shop-token-card">
          <span class="shop-token-art">
            <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7Z"></path><path d="m3 7 9 5 9-5M12 12v10"></path></svg>
          </span>
          <span class="social-micro-label">TOKEN PACK</span>
          <h4>${escapeHtml(pack.name)}</h4>
          <strong class="shop-token-amount">${formatWallet(pack.tokens)} <small>TOKENS</small></strong>
          <span class="shop-test-price">${escapeHtml(pack.testPriceLabel)}</span>
          <button class="social-button social-button-primary" type="button" data-shop-action="checkout" data-product-id="${escapeHtml(pack.id)}" ${pending ? 'disabled' : ''}>${isPending ? 'PROCESSING...' : 'LOCAL TEST CHECKOUT'}</button>
        </article>
      `;
    }).join('');

    return `
      <section class="shop-section">
        ${this.renderTestModeBanner()}
        <div class="shop-section-heading">
          <div>
            <span class="social-eyebrow">TOKEN VAULT</span>
            <h3>LOCAL TEST TOKEN PACKS</h3>
          </div>
          <p>Checkout is simulated for development. No card details are requested and no real payment is collected.</p>
        </div>
        <div class="shop-token-grid">${cards}</div>
      </section>
    `;
  }

  private renderMembership(): string {
    const membership = this.social!.membership;
    const active = Boolean(membership && membership.expiresAt > Date.now());
    const pending = this.pendingKey !== null;
    const isPending = this.pendingKey === `checkout:${ANNUAL_MEMBERSHIP_PRODUCT.id}`;

    return `
      <section class="shop-section">
        ${this.renderTestModeBanner()}
        <div class="shop-membership-panel${active ? ' is-active' : ''}">
          <div class="shop-membership-copy">
            <span class="social-eyebrow">ANNUAL MEMBERSHIP</span>
            <h3>${active ? 'YOUR MEMBERSHIP IS ACTIVE' : 'STEP INTO THE WORKS GARAGE'}</h3>
            <p>${active && membership ? `Member benefits are active through ${escapeHtml(formatDate(membership.expiresAt))}.` : 'Activate the annual membership to unlock member cosmetics while your membership remains active.'}</p>
            <ul class="shop-benefit-list">
              <li>Member Gold account banner</li>
              <li>Annual member badge while active</li>
              <li>${ANNUAL_MEMBERSHIP_PRODUCT.durationDays}-day local test term</li>
            </ul>
          </div>
          <div class="shop-membership-action">
            <span class="shop-membership-status">${active ? 'ACTIVE' : 'STANDBY'}</span>
            <strong>${escapeHtml(ANNUAL_MEMBERSHIP_PRODUCT.testPriceLabel)}</strong>
            <small>SIMULATED PRICE</small>
            <button class="social-button social-button-primary" type="button" data-shop-action="checkout" data-product-id="${escapeHtml(ANNUAL_MEMBERSHIP_PRODUCT.id)}" ${pending ? 'disabled' : ''}>${isPending ? 'PROCESSING...' : active ? 'EXTEND 365 DAYS · TEST CHECKOUT' : 'ACTIVATE MEMBERSHIP · TEST CHECKOUT'}</button>
            <span class="shop-test-disclaimer">LOCAL TEST CHECKOUT ONLY. NO REAL PAYMENT IS COLLECTED.</span>
          </div>
        </div>
      </section>
    `;
  }

  private renderTestModeBanner(): string {
    return `
      <div class="shop-test-banner">
        <span class="shop-test-icon">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6v4h4v14H5V7h4Z"></path><path d="M9 12h6M9 16h4"></path></svg>
        </span>
        <div>
          <strong>LOCAL TEST CHECKOUT ONLY</strong>
          <p>This flow grants local test products without charging a real payment method.</p>
        </div>
        <span class="shop-test-mode-pill">TEST MODE</span>
      </div>
    `;
  }
}
