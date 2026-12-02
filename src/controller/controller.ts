import {
  ControllerPacketEncoder,
  TelemetryPacketDecoder,
  ControllerButtons,
  isLocalWebSocketHost,
} from '../common/protocol';
import { DeviceOrientationManager } from './sensors/orientation';
import { TouchZones } from './ui/touch-zones';
import { DashDisplay } from './ui/dash-display';

const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

class MobileControllerApp {
  private orientationMgr = new DeviceOrientationManager();
  private touchZones!: TouchZones;
  private dashDisplay!: DashDisplay;
  private encoder = new ControllerPacketEncoder();
  private decoder = new TelemetryPacketDecoder();

  private ws: WebSocket | null = null;
  private rtcPc: RTCPeerConnection | null = null;
  private rtcDc: RTCDataChannel | null = null;
  private rtcPollTimer: ReturnType<typeof setInterval> | null = null;
  private offerResendTimer: ReturnType<typeof setInterval> | null = null;
  private rtcReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private activeWebRtcToken: string | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private seenRemoteIce = new Set<string>();
  private pairingPhase: string = 'INIT';
  private lastSignalError = '';
  private hasRemoteAnswer = false;
  private isPollingRtcSignals = false;
  private manualPinEditMode = false;
  private onPairStatusChange: (() => void) | null = null;

  private seq = 0;
  private isConnected = false;
  private sendInterval: number | null = null;
  private engineStartFrames = 0;

  // Latency tracking
  private pingTimes = new Map<number, number>();
  private currentRttMs = 0;

  // Telemetry cache
  private currentRpmRatio = 0;
  private currentGear = 0;
  private currentSpeedKmh = 0;
  private currentShiftLight = false;
  private currentAbs = false;
  private currentTc = false;

  constructor() {
    const container = document.getElementById('app-container');
    if (!container) throw new Error('Missing #app-container');

    this.dashDisplay = new DashDisplay(container);
    this.touchZones = new TouchZones(container);

    this.setupButtons();
    this.setupGate();
    this.setupVisibilityListener();
    this.connectTransports(false);

    // Start 60 Hz transmission loop immediately so baseline packets flow to host as soon as connected
    this.startTransmissionLoop();
    // Start orientation manager immediately (auto-starts on Android and non-permission browsers)
    this.orientationMgr.start();
  }

  private getPairingContext(): { pairToken: string; driverTag: string } {
    const urlParams = new URLSearchParams(window.location.search);
    const urlToken = (urlParams.get('pairToken') || '').replace(/[\s-]+/g, '').trim();
    const urlTag = urlParams.get('driverTag')?.trim() || '';

    const storedToken =
      typeof localStorage !== 'undefined'
        ? (localStorage.getItem('fullofwater_pair_token') || '').replace(/[\s-]+/g, '').trim()
        : '';
    const storedTag =
      typeof localStorage !== 'undefined' ? localStorage.getItem('fullofwater_driver_tag') || '' : '';

    const pairToken = urlToken || storedToken;
    const isDifferentUrlPin = Boolean(urlToken && storedToken && urlToken !== storedToken);
    if (isDifferentUrlPin && !urlTag && typeof localStorage !== 'undefined') {
      localStorage.removeItem('fullofwater_driver_tag');
    }
    const driverTag = urlTag || (isDifferentUrlPin ? '' : storedTag);

    if (urlToken && typeof localStorage !== 'undefined') {
      localStorage.setItem('fullofwater_pair_token', urlToken);
    }
    if (urlTag && typeof localStorage !== 'undefined') {
      localStorage.setItem('fullofwater_driver_tag', urlTag);
    }

    return { pairToken, driverTag };
  }

  private setupVisibilityListener(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        const rtcOpen = this.rtcDc?.readyState === 'open';
        const wsOpen = this.ws?.readyState === WebSocket.OPEN;
        if (!rtcOpen || !wsOpen) {
          this.connectTransports(false);
        }
      }
    });
  }

  private setupButtons(): void {
    const bindActionButton = (id: string, action: () => void) => {
      const btn = document.getElementById(id);
      if (!btn) return;

      let lastTrigger = 0;
      const trigger = (e: Event) => {
        const now = performance.now();
        if (now - lastTrigger < 220) return; // Debounce
        lastTrigger = now;

        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('active');
        setTimeout(() => btn.classList.remove('active'), 180);
        action();
      };

      btn.addEventListener('pointerdown', trigger);
      btn.addEventListener('touchstart', trigger, { passive: false });
      btn.addEventListener('click', trigger);
    };

    bindActionButton('btn-cam', () => {
      this.touchZones.triggerCamera();
    });

    bindActionButton('btn-center', () => {
      this.orientationMgr.resetHorizon();
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(25);
      }
    });

    bindActionButton('btn-reset', () => {
      this.touchZones.triggerReset();
    });
  }

  private setupGate(): void {
    const gate = document.getElementById('gate-overlay');
    const btnStart = document.getElementById('btn-start-drive');
    const statusEl = document.getElementById('controller-pair-status');
    const pinContainer = document.getElementById('controller-pin-container');
    const changePinBtn = document.getElementById('controller-pin-change');
    const inputRow = document.getElementById('controller-pin-input-row');
    const pinInput = document.getElementById('controller-pin-input') as HTMLInputElement | null;
    const btnSubmitPin = document.getElementById('controller-pin-submit');

    // Prevent interactions in the PIN entry area from triggering the engine start button
    pinContainer?.addEventListener('pointerdown', (e) => e.stopPropagation());
    pinContainer?.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: false });
    pinContainer?.addEventListener('touchend', (e) => e.stopPropagation(), { passive: false });
    pinContainer?.addEventListener('click', (e) => e.stopPropagation());

    const updatePairUI = () => {
      const { pairToken, driverTag } = this.getPairingContext();
      const rtcOpen = this.rtcDc?.readyState === 'open';
      const wsOpen = this.ws?.readyState === WebSocket.OPEN;

      if (this.manualPinEditMode || !pairToken) {
        if (statusEl) {
          statusEl.textContent = pairToken
            ? 'ENTER 6-DIGIT HOST PIN TO RE-LINK:'
            : '⚠️ NO PIN DETECTED • ENTER PIN FROM DESKTOP SCREEN:';
          statusEl.className = 'controller-pair-status unpaired';
        }
        if (inputRow) inputRow.style.display = 'flex';
        if (changePinBtn) changePinBtn.style.display = 'none';
      } else if (rtcOpen || wsOpen) {
        const mode = rtcOpen ? 'WEBRTC' : 'LAN';
        if (statusEl) {
          statusEl.textContent = `CONNECTED (${mode}) • PIN ${pairToken} • ${driverTag || 'RACER'}`;
          statusEl.className = 'controller-pair-status connected';
        }
        if (inputRow) inputRow.style.display = 'none';
        if (changePinBtn) changePinBtn.style.display = 'inline-block';
      } else {
        if (statusEl) {
          let detail = `PAIRING PIN ${pairToken} • SENDING OFFER...`;
          let cls = 'controller-pair-status';
          if (this.pairingPhase === 'ERR') {
            detail = `PIN ${pairToken} • ${this.lastSignalError || 'SIGNALING ERROR'}`;
            cls = 'controller-pair-status unpaired';
          } else if (this.pairingPhase === 'ICE') {
            detail = `PAIRING PIN ${pairToken} • CONNECTING P2P (ICE)...`;
          } else if (this.pairingPhase === 'HOST') {
            detail = `PAIRING PIN ${pairToken} • WAITING FOR DESKTOP...`;
          }
          statusEl.textContent = detail;
          statusEl.className = cls;
        }
        const showPinInput = this.pairingPhase === 'ERR';
        if (inputRow) inputRow.style.display = showPinInput ? 'flex' : 'none';
        if (changePinBtn) changePinBtn.style.display = showPinInput ? 'none' : 'inline-block';
      }
    };

    this.onPairStatusChange = updatePairUI;
    updatePairUI();

    let started = false;
    const dashConnStatus = document.getElementById('dash-conn-status');
    dashConnStatus?.addEventListener('click', (e) => {
      const rtcOpen = this.rtcDc?.readyState === 'open';
      const wsOpen = this.ws?.readyState === WebSocket.OPEN;
      if (rtcOpen || wsOpen) return;
      e.preventDefault();
      e.stopPropagation();
      started = false;
      this.manualPinEditMode = true;
      updatePairUI();
      if (gate) {
        gate.classList.remove('fade-out');
        gate.style.display = 'flex';
      }
      if (pinInput) {
        pinInput.value = '';
        pinInput.focus();
      }
    });

    changePinBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.manualPinEditMode = true;
      updatePairUI();
      if (pinInput) {
        pinInput.value = '';
        pinInput.focus();
      }
    });

    const handlePinSubmit = (e?: Event) => {
      e?.preventDefault();
      e?.stopPropagation();
      const enteredPin = (pinInput?.value || '').replace(/[\s-]+/g, '').trim().toUpperCase();
      if (enteredPin && enteredPin.length >= 4) {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('fullofwater_pair_token', enteredPin);
          localStorage.removeItem('fullofwater_driver_tag');
        }
        const updatedUrl = new URL(window.location.href);
        updatedUrl.searchParams.set('pairToken', enteredPin);
        updatedUrl.searchParams.delete('driverTag');
        window.history.replaceState({}, '', updatedUrl.toString());
        this.manualPinEditMode = false;
        this.activeWebRtcToken = null;
        this.connectTransports(true);
        updatePairUI();
      }
    };

    btnSubmitPin?.addEventListener('click', handlePinSubmit);
    btnSubmitPin?.addEventListener('touchend', (e) => {
      e.stopPropagation();
      handlePinSubmit(e);
    }, { passive: false });
    pinInput?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Enter') handlePinSubmit(e);
    });

    const handleStart = async (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.id === 'controller-pin-input' ||
          target.id === 'controller-pin-submit' ||
          target.id === 'controller-pin-change' ||
          target.closest('#controller-pin-container'))
      ) {
        return;
      }
      if (started) return;
      started = true;
      e.preventDefault();

      // 1. Immediately request motion sensor permission in the user gesture tick (iOS Safari requirement)
      try {
        await this.orientationMgr.requestPermission();
      } catch (err) {
        console.warn('Motion permission request error:', err);
      }
      this.orientationMgr.start();
      // Lock the detected gravity axis while keeping absolute level as zero.
      this.orientationMgr.resetHorizon();

      // Tactile button depression feedback
      btnStart?.classList.add('is-pressed');
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate([40, 30, 90]);
      }

      // Local starter crank & ignition audio on mobile phone
      playMobileStarterAudio();

      // 2. Request Wake Lock if available
      try {
        if ('wakeLock' in navigator) {
          await navigator.wakeLock.request('screen');
        }
      } catch (err) {
        console.warn('Wake Lock request failed:', err);
      }

      // 3. Try to go fullscreen and hint landscape lock (ignored smoothly on iOS Safari)
      try {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch (_err) {}
      try {
        const orientAny = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> };
        if (typeof orientAny?.lock === 'function') {
          await orientAny.lock('landscape');
        }
      } catch (_err) {}

      // Arm 20 frames of START_ENGINE button packet to notify Host once connected
      this.engineStartFrames = 20;

      // Smooth cinematic fade-out of start gate
      if (gate) {
        gate.classList.add('fade-out');
        setTimeout(() => {
          gate.style.display = 'none';
        }, 420);
      }

      // Ensure transport channels are live without tearing down an active WebRTC handshake
      this.connectTransports(false);
      this.startTransmissionLoop();
    };

    // Use click and touchend on both the start button and full gate overlay
    btnStart?.addEventListener('click', handleStart);
    btnStart?.addEventListener('touchend', handleStart, { passive: false });
    gate?.addEventListener('click', handleStart);
    gate?.addEventListener('touchend', handleStart, { passive: false });
  }

  private connectTransports(forceRestart: boolean): void {
    const { pairToken, driverTag } = this.getPairingContext();
    this.connectLocalWebSocket(pairToken, driverTag, forceRestart);
    if (pairToken) {
      void this.ensureWebRTCPairing(pairToken, driverTag, forceRestart);
    }
  }

  private connectLocalWebSocket(pairToken: string, driverTag: string, forceRestart: boolean): void {
    const host = window.location.hostname || window.location.host || '';
    if (!isLocalWebSocketHost(host)) {
      // Production HTTPS / Vercel: serverless runtime has no `/ws`; WebRTC DataChannel handles pairing.
      return;
    }

    if (forceRestart && this.ws) {
      try { this.ws.close(); } catch (_e) {}
      this.ws = null;
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let wsUrl = `${protocol}//${window.location.host}/ws?role=controller`;
    if (pairToken) wsUrl += `&pairToken=${encodeURIComponent(pairToken)}`;
    if (driverTag) wsUrl += `&driverTag=${encodeURIComponent(driverTag)}`;

    console.log(`Connecting local LAN WebSocket to ${wsUrl}...`);
    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        if (this.ws !== ws) return;
        console.log('Controller WebSocket connected');
        this.isConnected = true;
        this.onPairStatusChange?.();
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        if (!this.rtcDc || this.rtcDc.readyState !== 'open') {
          this.isConnected = false;
        }
        this.ws = null;
        this.onPairStatusChange?.();
        if (!this.wsReconnectTimer && isLocalWebSocketHost(host)) {
          this.wsReconnectTimer = setTimeout(() => {
            this.wsReconnectTimer = null;
            const latest = this.getPairingContext();
            this.connectLocalWebSocket(latest.pairToken, latest.driverTag, false);
          }, 1500);
        }
      };

      ws.onerror = () => {
        // Local WS error; WebRTC provides fallback when available.
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        if (event.data instanceof ArrayBuffer) {
          this.handleIncomingTelemetry(event.data);
        } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
          void event.data.arrayBuffer().then((buf) => this.handleIncomingTelemetry(buf)).catch(() => {});
        }
      };
    } catch (_e) {
      // Ignore WebSocket instantiation error
    }
  }

  private handleIncomingTelemetry(buffer: ArrayBuffer): void {
    const tel = this.decoder.decode(buffer);
    this.currentRpmRatio = tel.rpmRatio;
    this.currentGear = tel.gear;
    this.currentSpeedKmh = tel.speedKmh;
    this.currentShiftLight = tel.shiftLight;
    this.currentAbs = tel.abs;
    this.currentTc = tel.tc;

    // Calculate RTT from pingSeq
    const sentTime = this.pingTimes.get(tel.pingSeq);
    if (sentTime !== undefined) {
      this.currentRttMs = performance.now() - sentTime;
      this.pingTimes.delete(tel.pingSeq);
    }
  }

  private clearWebRtcTimers(): void {
    if (this.rtcPollTimer) {
      clearInterval(this.rtcPollTimer);
      this.rtcPollTimer = null;
    }
    if (this.offerResendTimer) {
      clearInterval(this.offerResendTimer);
      this.offerResendTimer = null;
    }
    if (this.rtcReconnectTimer) {
      clearTimeout(this.rtcReconnectTimer);
      this.rtcReconnectTimer = null;
    }
  }

  private async ensureWebRTCPairing(
    pairToken: string,
    driverTag: string,
    forceRestart: boolean
  ): Promise<void> {
    if (!pairToken || typeof RTCPeerConnection === 'undefined') return;

    // Never tear down an already healthy or actively handshaking WebRTC connection for the same PIN
    if (
      !forceRestart &&
      this.activeWebRtcToken === pairToken &&
      this.rtcPc &&
      this.rtcPc.connectionState !== 'failed' &&
      this.rtcPc.connectionState !== 'closed' &&
      this.rtcPc.iceConnectionState !== 'failed' &&
      this.rtcPc.iceConnectionState !== 'closed'
    ) {
      return;
    }

    this.clearWebRtcTimers();
    this.pendingIceCandidates = [];
    this.seenRemoteIce.clear();
    this.pairingPhase = 'OFFER';
    this.lastSignalError = '';
    this.hasRemoteAnswer = false;
    this.isPollingRtcSignals = false;
    this.activeWebRtcToken = pairToken;
    this.onPairStatusChange?.();

    if (this.rtcDc) {
      try { this.rtcDc.close(); } catch (_err) {}
      this.rtcDc = null;
    }
    if (this.rtcPc) {
      try { this.rtcPc.close(); } catch (_err) {}
      this.rtcPc = null;
    }

    // Require a verified, unexpired pairing session before creating an offer.
    try {
      const verifyRes = await fetch('/api/pair/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairToken, driverTag: driverTag || undefined }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok || !verifyData?.success) {
        this.activeWebRtcToken = null;
        this.pairingPhase = 'ERR';
        this.lastSignalError = verifyData?.message || `API ERR ${verifyRes.status}`;
        this.onPairStatusChange?.();
        return;
      }
    } catch (_err) {
      this.activeWebRtcToken = null;
      this.pairingPhase = 'ERR';
      this.lastSignalError = 'NETWORK ERR';
      this.onPairStatusChange?.();
      return;
    }

    try {
      const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
      this.rtcPc = pc;

      const dc = pc.createDataChannel('controller-input', {
        ordered: false,
        maxRetransmits: 0,
      });
      this.rtcDc = dc;
      dc.binaryType = 'arraybuffer';

      const scheduleReconnect = () => {
        if (this.rtcReconnectTimer || this.activeWebRtcToken !== pairToken) return;
        this.rtcReconnectTimer = setTimeout(() => {
          this.rtcReconnectTimer = null;
          const latest = this.getPairingContext();
          if (latest.pairToken === pairToken && this.rtcDc?.readyState !== 'open') {
            void this.ensureWebRTCPairing(latest.pairToken, latest.driverTag, true);
          }
        }, 2500);
      };

      dc.onopen = () => {
        if (this.rtcDc !== dc) return;
        console.log('[Controller] Direct Phone-to-Desktop WebRTC DataChannel open!');
        this.isConnected = true;
        this.hasRemoteAnswer = true;
        this.pairingPhase = 'RTC';
        this.lastSignalError = '';
        if (this.offerResendTimer) {
          clearInterval(this.offerResendTimer);
          this.offerResendTimer = null;
        }
        this.onPairStatusChange?.();
      };

      dc.onclose = () => {
        if (this.rtcDc !== dc) return;
        console.warn('[Controller] WebRTC DataChannel closed');
        this.rtcDc = null;
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.isConnected = false;
        }
        this.onPairStatusChange?.();
        scheduleReconnect();
      };

      dc.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          this.handleIncomingTelemetry(event.data);
        } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
          void event.data.arrayBuffer().then((buf) => this.handleIncomingTelemetry(buf)).catch(() => {});
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && this.rtcPc === pc) {
          void this.sendPairSignal(
            pairToken,
            'ice',
            ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate
          );
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (this.rtcPc !== pc) return;
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.isConnected = false;
          }
          this.onPairStatusChange?.();
          scheduleReconnect();
        }
      };

      pc.onconnectionstatechange = () => {
        if (this.rtcPc !== pc) return;
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.isConnected = false;
          }
          this.onPairStatusChange?.();
          scheduleReconnect();
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const offerSent = await this.sendPairSignal(pairToken, 'offer', pc.localDescription);
      if (offerSent && !this.hasRemoteAnswer && this.rtcDc?.readyState !== 'open') {
        this.pairingPhase = 'HOST';
        this.onPairStatusChange?.();
      }

      // Resend current SDP (which accumulates gathered ICE candidates) until host answers or DC opens
      let resendAttempts = 0;
      this.offerResendTimer = setInterval(() => {
        if (
          this.rtcPc !== pc ||
          this.hasRemoteAnswer ||
          this.rtcDc?.readyState === 'open' ||
          resendAttempts >= 12
        ) {
          if (this.offerResendTimer) {
            clearInterval(this.offerResendTimer);
            this.offerResendTimer = null;
          }
          return;
        }
        resendAttempts++;
        if (pc.localDescription) {
          void this.sendPairSignal(pairToken, 'offer', pc.localDescription);
        }
      }, 2500);

      // Poll serverless pair signal endpoint every 850ms for host answer & ICE
      this.rtcPollTimer = setInterval(async () => {
        if (this.rtcPc !== pc || this.rtcDc?.readyState === 'open' || this.isPollingRtcSignals) {
          return;
        }
        this.isPollingRtcSignals = true;
        try {
          const res = await fetch(
            `/api/pair/signal/poll?token=${encodeURIComponent(pairToken)}&role=controller&_t=${Date.now()}`,
            { cache: 'no-store' }
          );
          if (!res.ok) {
            this.pairingPhase = 'ERR';
            this.lastSignalError = `API ERR ${res.status}`;
            this.onPairStatusChange?.();
            return;
          }
          const data = await res.json();
          if (!data || !data.success || !Array.isArray(data.messages) || this.rtcPc !== pc) return;

          for (const msg of data.messages) {
            if (msg.type === 'answer' && msg.payload) {
              if (pc.signalingState === 'have-local-offer') {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
                this.hasRemoteAnswer = true;
                this.pairingPhase = 'ICE';
                this.lastSignalError = '';
                this.onPairStatusChange?.();
                while (this.pendingIceCandidates.length > 0) {
                  const queued = this.pendingIceCandidates.shift()!;
                  try {
                    await pc.addIceCandidate(new RTCIceCandidate(queued));
                  } catch {}
                }
              }
            } else if (msg.type === 'ice' && msg.payload) {
              const iceId =
                typeof msg.payload.candidate === 'string' && msg.payload.candidate.length > 0
                  ? msg.payload.candidate
                  : JSON.stringify(msg.payload);
              if (this.seenRemoteIce.has(iceId)) continue;
              this.seenRemoteIce.add(iceId);

              if (pc.remoteDescription) {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(msg.payload));
                } catch {}
              } else {
                this.pendingIceCandidates.push(msg.payload);
              }
            }
          }
        } catch (_err) {
          // Transient poll failure; next tick retries cleanly
        } finally {
          this.isPollingRtcSignals = false;
        }
      }, 850);
    } catch (err) {
      console.warn('[Controller WebRTC] Init error:', err);
    }
  }

  private async sendPairSignal(pairToken: string, type: string, payload: any): Promise<boolean> {
    if (typeof fetch === 'undefined') return false;
    try {
      const res = await fetch('/api/pair/signal/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairToken,
          from: 'controller',
          type,
          payload,
        }),
      });
      if (!res.ok) {
        this.pairingPhase = 'ERR';
        this.lastSignalError = `API ERR ${res.status}`;
        this.onPairStatusChange?.();
        return false;
      }
      return true;
    } catch (_err) {
      this.pairingPhase = 'ERR';
      this.lastSignalError = 'NETWORK ERR';
      this.onPairStatusChange?.();
      return false;
    }
  }

  private startTransmissionLoop(): void {
    if (this.sendInterval) clearInterval(this.sendInterval);

    // 60 Hz transmission loop (16.6 ms)
    this.sendInterval = window.setInterval(() => {
      this.tick();
    }, 1000 / 60);
  }

  private tick(): void {
    const gyroSteer = this.orientationMgr.getSteer();
    const touch = this.touchZones.getState();
    const buttonActions = this.touchZones.consumeButtons();

    // Touch steering takes priority when user touches or drags across center column;
    // otherwise fallback smoothly to gyro orientation steering.
    const steer = touch.hasTouchSteer ? touch.steer : gyroSteer;

    let buttonsBitfield = ControllerButtons.NONE;
    if (buttonActions.reset) buttonsBitfield |= ControllerButtons.RESET;
    if (buttonActions.camera) buttonsBitfield |= ControllerButtons.CYCLE_CAMERA;
    if (touch.rearView) buttonsBitfield |= ControllerButtons.REAR_VIEW;
    if (this.engineStartFrames > 0) {
      buttonsBitfield |= ControllerButtons.START_ENGINE;
      this.engineStartFrames--;
    }

    const currentSeq = this.seq++ & 0xffff;
    const pingToken = currentSeq & 0xff;
    this.pingTimes.set(pingToken, performance.now());

    // Clean up older ping tokens
    if (this.pingTimes.size > 120) {
      const oldestKey = this.pingTimes.keys().next().value;
      if (oldestKey !== undefined) this.pingTimes.delete(oldestKey);
    }

    const packet = this.encoder.encode(
      currentSeq,
      steer,
      touch.throttle,
      touch.brake,
      buttonsBitfield
    );

    // Direct WebRTC DataChannel transmission (<5ms UDP stream)
    const rtcOpen = this.rtcDc?.readyState === 'open';
    const wsOpen = this.ws?.readyState === WebSocket.OPEN;

    if (rtcOpen && this.rtcDc) {
      try { this.rtcDc.send(packet); } catch (_err) {}
    }

    // WebSocket fallback transmission
    if (wsOpen && this.ws) {
      try { this.ws.send(packet); } catch (_err) {}
    }

    // Update Controller AMOLED Display
    const orientationData = this.orientationMgr.getTelemetry();
    const activeSteerAngleDeg = touch.hasTouchSteer
      ? touch.steer * this.orientationMgr.maxTiltAngleDeg
      : orientationData.angleDeg;

    this.dashDisplay.update({
      rpmRatio: this.currentRpmRatio,
      gear: this.currentGear,
      speedKmh: this.currentSpeedKmh,
      shiftLight: this.currentShiftLight,
      abs: this.currentAbs,
      tc: this.currentTc,
      rttMs: this.currentRttMs,
      steerAngleDeg: activeSteerAngleDeg,
      connected: rtcOpen || wsOpen || this.isConnected,
      linkLabel: rtcOpen ? 'RTC' : wsOpen ? 'LAN' : 'WAIT',
      waitLabel: this.pairingPhase === 'INIT' ? 'WAIT' : this.pairingPhase,
    });
  }
}

/**
 * Synthesizes an authentic starter motor and ignition sound locally on the phone.
 */
function playMobileStarterAudio(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const t0 = ctx.currentTime + 0.02;

    // 1. Starter motor whine
    const starterOsc = ctx.createOscillator();
    const starterGain = ctx.createGain();
    starterOsc.type = 'sawtooth';
    starterOsc.frequency.setValueAtTime(115, t0);
    starterOsc.frequency.exponentialRampToValueAtTime(175, t0 + 0.45);
    starterGain.gain.setValueAtTime(0.18, t0);
    starterGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.50);
    starterOsc.connect(starterGain);
    starterGain.connect(ctx.destination);
    starterOsc.start(t0);
    starterOsc.stop(t0 + 0.52);

    // 2. Ignition cough & flare
    const engineOsc = ctx.createOscillator();
    const engineGain = ctx.createGain();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.setValueAtTime(75, t0 + 0.48);
    engineOsc.frequency.exponentialRampToValueAtTime(175, t0 + 0.70); // 3,500 RPM flare
    engineOsc.frequency.exponentialRampToValueAtTime(100, t0 + 1.50); // 2,000 RPM idle
    engineGain.gain.setValueAtTime(0.001, t0 + 0.48);
    engineGain.gain.linearRampToValueAtTime(0.25, t0 + 0.65);
    engineGain.gain.exponentialRampToValueAtTime(0.08, t0 + 1.50);
    engineGain.gain.exponentialRampToValueAtTime(0.001, t0 + 2.20);
    engineOsc.connect(engineGain);
    engineGain.connect(ctx.destination);
    engineOsc.start(t0 + 0.48);
    engineOsc.stop(t0 + 2.25);
  } catch (err) {
    console.warn('Mobile starter audio unavailable:', err);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new MobileControllerApp();
});
