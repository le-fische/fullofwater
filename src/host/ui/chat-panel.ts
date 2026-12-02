import type { DriverManager } from '../auth/driver-manager';
import type { ChatMessage } from '../../common/auth/social-types';
import './social-ui.css';

export interface ChatPanelOptions {
  driverManager: DriverManager;
  getRoomCode?: () => string;
  isRoomAvailable?: () => boolean;
  initiallyOpen?: boolean;
  onUnreadChange?: (count: number) => void;
}

const CHAT_POLL_INTERVAL_MS = 4000;
const CHAT_MESSAGE_LIMIT = 300;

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

function formatMessageTime(createdAt: number): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function messageDateTime(createdAt: number): string {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

export class ChatPanel {
  private readonly root: HTMLElement;
  private readonly driverManager: DriverManager;
  private readonly getRoomCode?: () => string;
  private readonly isRoomAvailable?: () => boolean;
  private readonly onUnreadChange?: (count: number) => void;
  private readonly listEl: HTMLElement;
  private readonly feedbackEl: HTMLElement;
  private readonly inputEl: HTMLTextAreaElement;
  private readonly sendButton: HTMLButtonElement;
  private readonly charCountEl: HTMLElement;
  private readonly unreadEl: HTMLElement;
  private readonly abortController = new AbortController();

  private opened = false;
  private destroyed = false;
  private messages: ChatMessage[] = [];
  private seenMessageIds = new Set<string>();
  private hasLoadedHistory = false;
  private unreadCount = 0;
  private loading = false;
  private sending = false;
  private mutedUntil = 0;
  private muteTimer: number | null = null;
  private historyError = '';
  private sendError = '';
  private pollTimer: number | null = null;
  private historyRequestId = 0;
  private historyRoomCode: string | null = null;
  private previousFocus: HTMLElement | null = null;

  constructor(container: HTMLElement, options: ChatPanelOptions) {
    this.driverManager = options.driverManager;
    this.getRoomCode = options.getRoomCode;
    this.isRoomAvailable = options.isRoomAvailable;
    this.onUnreadChange = options.onUnreadChange;

    this.root = document.createElement('div');
    this.root.className = 'chat-panel-backdrop social-ui-scope';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.root.innerHTML = `
      <aside class="chat-panel-drawer" role="dialog" aria-modal="true" aria-label="Paddock chat">
        <header class="chat-panel-header">
          <div class="chat-heading">
            <span class="social-eyebrow">DRIVER COMMS</span>
            <div class="chat-title-row">
              <h2 class="chat-title">PADDOCK CHAT</h2>
              <span class="chat-unread-badge" hidden>0</span>
            </div>
          </div>
          <button class="social-icon-button chat-close-button" type="button" data-chat-action="close" aria-label="Close chat">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12"></path>
            </svg>
          </button>
        </header>

        <div class="chat-room-hint"></div>
        <div class="chat-message-list" role="log" aria-live="polite" aria-relevant="additions" aria-busy="false"></div>
        <div class="chat-feedback" role="alert" hidden></div>

        <form class="chat-composer">
          <label class="social-micro-label" for="chat-message-input">TRANSMISSION</label>
          <div class="chat-composer-box">
            <textarea class="chat-input" id="chat-message-input" rows="2" maxlength="300" placeholder="Message the paddock..." autocomplete="off"></textarea>
            <span class="chat-char-count">0/300</span>
          </div>
          <div class="chat-composer-footer">
            <span class="chat-key-hint">ENTER TO SEND &bull; SHIFT + ENTER FOR NEW LINE</span>
            <button class="social-button social-button-primary chat-send-button" type="submit">
              <span>SEND</span>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m22 2-7 20-4-9-9-4Z"></path>
                <path d="M22 2 11 13"></path>
              </svg>
            </button>
          </div>
        </form>
      </aside>
    `;

    this.listEl = this.root.querySelector<HTMLElement>('.chat-message-list')!;
    this.feedbackEl = this.root.querySelector<HTMLElement>('.chat-feedback')!;
    this.inputEl = this.root.querySelector<HTMLTextAreaElement>('.chat-input')!;
    this.sendButton = this.root.querySelector<HTMLButtonElement>('.chat-send-button')!;
    this.charCountEl = this.root.querySelector<HTMLElement>('.chat-char-count')!;
    this.unreadEl = this.root.querySelector<HTMLElement>('.chat-unread-badge')!;

    container.appendChild(this.root);
    this.bindEvents();
    this.renderState(true);

    if (options.initiallyOpen) {
      this.open();
    }
  }

  public open(): void {
    if (this.destroyed || !this.currentRoomCode()) return;
    if (!this.opened) {
      this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }

    this.opened = true;
    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    this.markAllRead();
    this.renderState(true);
    this.startPolling();
    void this.loadHistory(true);

    window.requestAnimationFrame(() => {
      if (this.opened && !this.inputEl.disabled) this.inputEl.focus();
    });
  }

  public close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.historyRequestId += 1;
    this.stopPolling();
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');

    const focusTarget = this.previousFocus;
    this.previousFocus = null;
    if (focusTarget?.isConnected) focusTarget.focus();
  }

  public toggle(): void {
    if (this.opened) {
      this.close();
    } else {
      this.open();
    }
  }

  public syncRoomAvailability(): void {
    if (this.destroyed || this.currentRoomCode()) return;
    this.close();
    this.historyRequestId += 1;
    this.messages = [];
    this.seenMessageIds.clear();
    this.hasLoadedHistory = false;
    this.historyRoomCode = null;
    this.historyError = '';
    this.sendError = '';
    this.loading = false;
    this.sending = false;
    this.markAllRead();
    this.renderState(true);
  }

  public isOpen(): boolean {
    return this.opened;
  }

  public isModalOpen(): boolean {
    return this.opened;
  }

  public getUnreadCount(): number {
    return this.unreadCount;
  }

  public markAllRead(): void {
    this.setUnreadCount(0);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.close();
    this.destroyed = true;
    this.stopPolling();
    this.stopMuteTimer();
    this.abortController.abort();
    this.root.remove();
    this.setUnreadCount(0);
  }

  private bindEvents(): void {
    const signal = this.abortController.signal;

    this.root.addEventListener('click', (event) => {
      if (event.target === this.root) {
        this.close();
        return;
      }
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>('button[data-chat-action]');
      if (!button) return;

      const action = button.dataset.chatAction;
      if (action === 'close') this.close();
      if (action === 'retry') void this.loadHistory(true);
    }, { signal });

    this.root.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.send();
    }, { signal });

    this.inputEl.addEventListener('input', () => {
      this.sendError = '';
      this.updateComposer();
      this.renderFeedback();
    }, { signal });

    this.inputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void this.send();
      }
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

    this.root.addEventListener('focusin', () => {
      if (this.opened) this.markAllRead();
    }, { signal });

    this.root.querySelector('.chat-panel-drawer')?.addEventListener('pointerenter', () => {
      if (this.opened) this.markAllRead();
    }, { signal });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.opened) this.markAllRead();
    }, { signal });

    window.addEventListener('focus', () => {
      if (this.opened) this.markAllRead();
    }, { signal });
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = window.setInterval(() => {
      if (this.opened) void this.loadHistory(false);
    }, CHAT_POLL_INTERVAL_MS);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private stopMuteTimer(): void {
    if (this.muteTimer !== null) {
      window.clearTimeout(this.muteTimer);
      this.muteTimer = null;
    }
  }

  private isMuted(): boolean {
    if (this.mutedUntil > Date.now()) return true;
    this.mutedUntil = 0;
    return false;
  }

  private setMutedUntil(value: number | undefined): void {
    this.stopMuteTimer();
    this.mutedUntil = Number.isFinite(value) ? Math.max(0, Math.trunc(value!)) : 0;
    if (this.mutedUntil <= Date.now()) {
      this.mutedUntil = 0;
      return;
    }

    const delay = Math.min(this.mutedUntil - Date.now(), 2_147_483_647);
    this.muteTimer = window.setTimeout(() => {
      this.muteTimer = null;
      this.mutedUntil = 0;
      this.sendError = '';
      if (this.opened) this.renderState(true);
    }, delay);
  }

  private currentRoomCode(): string {
    try {
      if (this.isRoomAvailable && !this.isRoomAvailable()) return '';
      return String(this.getRoomCode?.() || '').trim().toUpperCase().slice(0, 16);
    } catch {
      return '';
    }
  }

  private async loadHistory(showLoading: boolean): Promise<void> {
    if (!this.opened || this.destroyed) return;
    const roomCode = this.currentRoomCode();
    const requestId = ++this.historyRequestId;

    if (roomCode && this.historyRoomCode !== roomCode) {
      this.messages = [];
      this.seenMessageIds.clear();
      this.hasLoadedHistory = false;
      this.historyRoomCode = roomCode;
      this.loading = true;
      this.renderState(true);
    }

    if (!roomCode) {
      this.loading = false;
      this.messages = [];
      this.hasLoadedHistory = false;
      this.historyRoomCode = null;
      this.historyError = '';
      this.renderState(true);
      return;
    }

    if (showLoading) {
      this.loading = true;
      this.historyError = '';
      this.renderState(true);
    }

    try {
      const response = await this.driverManager.fetchChatHistory('room', roomCode, 50);
      if (
        requestId !== this.historyRequestId ||
        !this.opened ||
        this.destroyed ||
        roomCode !== this.currentRoomCode()
      ) {
        return;
      }

      this.loading = false;
      if (!response.success) {
        this.historyError = response.message || 'Chat history is unavailable.';
        this.renderState();
        return;
      }

      const nextMessages = response.messages || [];
      this.captureUnreadMessages(nextMessages);
      this.messages = nextMessages;
      this.hasLoadedHistory = true;
      this.historyError = '';
      this.renderState();
    } catch (error) {
      if (requestId !== this.historyRequestId || !this.opened) return;
      this.loading = false;
      this.historyError = error instanceof Error ? error.message : 'Chat history is unavailable.';
      this.renderState();
    }
  }

  private async send(): Promise<void> {
    if (!this.opened || this.sending || this.isMuted()) return;
    const body = this.inputEl.value.trim();
    if (!body) return;

    const roomCode = this.currentRoomCode();
    if (!roomCode) {
      this.sendError = 'Join or create a paddock before sending a room message.';
      this.renderFeedback();
      return;
    }

    this.sending = true;
    this.sendError = '';
    this.renderState();

    let sent = false;
    try {
      const response = await this.driverManager.sendChatMessage('room', roomCode, body);
      if (!this.opened || this.destroyed) return;
      const sameChannel = roomCode === this.currentRoomCode();

      if (!response.success) {
        if (sameChannel) {
          this.sendError = response.message || 'Message could not be sent.';
          if (response.mutedUntil) this.setMutedUntil(response.mutedUntil);
        }
        return;
      }

      sent = true;
      if (sameChannel) {
        if (response.chatMessage && !this.messages.some((message) => message.id === response.chatMessage!.id)) {
          this.messages = [...this.messages, response.chatMessage];
        }
        this.inputEl.value = '';
      }
    } catch (error) {
      this.sendError = error instanceof Error ? error.message : 'Message could not be sent.';
    } finally {
      this.sending = false;
      if (this.opened) this.renderState(true);
    }

    if (sent && this.opened) await this.loadHistory(false);
  }

  private captureUnreadMessages(nextMessages: ChatMessage[]): void {
    const ownUserId = this.driverManager.getAccount()?.id;
    const shouldCount = this.hasLoadedHistory && this.opened && (document.hidden || !this.isDrawerActive());
    let added = 0;

    for (const message of nextMessages) {
      if (!this.seenMessageIds.has(message.id) && message.userId !== ownUserId && shouldCount) {
        added += 1;
      }
      this.seenMessageIds.add(message.id);
    }

    if (added > 0) this.setUnreadCount(this.unreadCount + added);
  }

  private isDrawerActive(): boolean {
    return this.root.contains(document.activeElement) || this.root.matches(':hover');
  }

  private setUnreadCount(count: number): void {
    const next = Math.max(0, Math.trunc(count));
    if (next === this.unreadCount) return;
    this.unreadCount = next;
    this.unreadEl.textContent = next > 99 ? '99+' : String(next);
    this.unreadEl.hidden = next === 0;
    this.onUnreadChange?.(next);
  }

  private renderScope(): void {
    const hint = this.root.querySelector<HTMLElement>('.chat-room-hint')!;
    const roomCode = this.currentRoomCode();
    hint.classList.toggle('is-warning', !roomCode);
    hint.innerHTML = roomCode
      ? `<span class="chat-hint-dot"></span>ROOM ${escapeHtml(roomCode)} &bull; PADDOCK-ONLY FREQUENCY`
      : '<span class="chat-hint-dot"></span>NO ACTIVE ROOM &bull; JOIN OR CREATE A PADDOCK FIRST';
  }

  private renderState(forceScroll = false): void {
    this.renderScope();
    const list = this.listEl;
    const stickToBottom = forceScroll || list.scrollHeight - list.scrollTop - list.clientHeight < 72;
    list.setAttribute('aria-busy', String(this.loading));
    list.innerHTML = this.renderMessagesMarkup();
    if (stickToBottom) list.scrollTop = list.scrollHeight;
    this.renderFeedback();
    this.updateComposer();
  }

  private renderMessagesMarkup(): string {
    if (!this.currentRoomCode()) {
      return `
        <div class="chat-state chat-state-action">
          <span class="chat-state-icon">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 21v-7a8 8 0 0 1 16 0v7"></path><path d="M2 21h20"></path><path d="M9 21v-5h6v5"></path>
            </svg>
          </span>
          <strong>NO PADDOCK FREQUENCY</strong>
          <p>Join or create a multiplayer paddock to use session chat.</p>
        </div>
      `;
    }

    if (this.loading && this.messages.length === 0) {
      return `
        <div class="chat-state">
          <span class="chat-loading-bar"><span></span></span>
          <strong>CONNECTING TO FREQUENCY</strong>
          <p>Retrieving the latest transmissions...</p>
        </div>
      `;
    }

    if (this.historyError && this.messages.length === 0) {
      return `
        <div class="chat-state chat-state-error">
          <span class="chat-state-icon">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 9v4"></path><path d="M12 17h.01"></path><path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"></path>
            </svg>
          </span>
          <strong>FREQUENCY UNAVAILABLE</strong>
          <p>${escapeHtml(this.historyError)}</p>
          <button class="social-button social-button-secondary" type="button" data-chat-action="retry">RETRY</button>
        </div>
      `;
    }

    if (this.messages.length === 0) {
      return `
        <div class="chat-state">
          <span class="chat-state-icon">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z"></path><path d="M8 9h8M8 13h5"></path>
            </svg>
          </span>
          <strong>QUIET ON THE FREQUENCY</strong>
          <p>No transmissions yet. Start the conversation.</p>
        </div>
      `;
    }

    const ownUserId = this.driverManager.getAccount()?.id;
    const rows = this.messages.map((message) => this.renderMessage(message, message.userId === ownUserId)).join('');
    const mutedNotice = this.isMuted()
      ? '<div class="chat-inline-note is-muted">CHAT MUTED &bull; YOU CAN READ TRANSMISSIONS, BUT SENDING IS DISABLED.</div>'
      : '';
    const errorNotice = this.historyError
      ? `<div class="chat-inline-note is-error">${escapeHtml(this.historyError)} <button type="button" data-chat-action="retry">RETRY</button></div>`
      : '';

    return `${mutedNotice}${errorNotice}${rows}`;
  }

  private renderMessage(message: ChatMessage, isOwn: boolean): string {
    const avatarColor = safeColor(message.avatarColor, '#27272a');
    const iconAccent = safeColor(message.iconAccent, '#f8fafc');
    const iconGlyph = escapeHtml(message.iconGlyph || message.driverTag.slice(0, 2).toUpperCase());
    const displayName = escapeHtml(message.displayName || message.driverTag);
    const driverTag = escapeHtml(message.driverTag);
    const body = escapeHtml(message.body);
    const dateTime = escapeHtml(messageDateTime(message.createdAt));
    const time = escapeHtml(formatMessageTime(message.createdAt));
    const badges = (message.badgeGlyphs || []).slice(0, 3).map((glyph) =>
      `<span class="chat-message-badge">${escapeHtml(glyph)}</span>`
    ).join('');

    return `
      <article class="chat-message${isOwn ? ' is-own' : ''}">
        <span class="chat-message-avatar" style="background-color: ${escapeHtml(avatarColor)}; color: ${escapeHtml(iconAccent)};" aria-hidden="true">${iconGlyph}</span>
        <div class="chat-message-content">
          <div class="chat-message-meta">
            <span class="chat-message-name">${displayName}</span>
            <span class="chat-message-tag">${driverTag}</span>
            ${isOwn ? '<span class="chat-message-you">YOU</span>' : ''}
            ${badges}
            <time class="chat-message-time" datetime="${dateTime}" title="${escapeHtml(new Date(message.createdAt).toLocaleString())}">${time}</time>
          </div>
          <p class="chat-message-body">${body}</p>
        </div>
      </article>
    `;
  }

  private renderFeedback(): void {
    const muted = this.isMuted();
    const mutedMessage = muted
      ? `Chat is muted until ${new Date(this.mutedUntil).toLocaleTimeString()}. Sending will unlock automatically.`
      : '';
    const message = this.sendError || mutedMessage || this.historyError;
    this.feedbackEl.hidden = !message;
    this.feedbackEl.textContent = message;
    this.feedbackEl.classList.toggle('is-error', Boolean(message));
    this.feedbackEl.classList.toggle('is-muted', muted && !this.sendError);
  }

  private updateComposer(): void {
    const muted = this.isMuted();
    const roomUnavailable = !this.currentRoomCode();
    this.inputEl.disabled = this.sending || muted || roomUnavailable;
    this.inputEl.placeholder = muted
      ? 'Chat is muted for this account...'
      : roomUnavailable
        ? 'Join a paddock to use room chat...'
        : 'Message the paddock...';
    this.sendButton.disabled = this.sending || muted || roomUnavailable || this.inputEl.value.trim().length === 0;
    this.charCountEl.textContent = `${this.inputEl.value.length}/${CHAT_MESSAGE_LIMIT}`;
  }
}
