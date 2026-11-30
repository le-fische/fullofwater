import {
  ControllerPacketDecoder,
  TelemetryPacketEncoder,
  ControllerButtons,
  BridgeControlMessage,
  isLocalWebSocketHost,
} from '../../common/protocol';
import { ControllerInput } from '../../common/types';

export interface HostNetworkCallbacks {
  onControllerStatusChange?: (connected: boolean) => void;
  onControllerInput?: (input: ControllerInput) => void;
  onButtonPress?: (button: ControllerButtons) => void;
}

const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export class HostNetworkBridge {
  private ws: WebSocket | null = null;
  private decoder = new ControllerPacketDecoder();
  private encoder = new TelemetryPacketEncoder();
  private isConnected = false;
  private isControllerActive = false;
  private callbacks: HostNetworkCallbacks;

  // Emergency Phase II-A: Direct Phone-to-Desktop WebRTC Pairing
  private pairToken: string | null = null;
  private rtcPc: RTCPeerConnection | null = null;
  private rtcDc: RTCDataChannel | null = null;
  private pairPollTimer: ReturnType<typeof setInterval> | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private lastHandledOfferSdp: string | null = null;
  private seenRemoteIce = new Set<string>();
  private isPollingSignals = false;
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private lastInput: ControllerInput = {
    seq: 0,
    steer: 0,
    throttle: 0,
    brake: 0,
    buttons: 0,
    timestamp: performance.now(),
  };

  private lastPingSeq = 0;
  private prevButtons = ControllerButtons.NONE;

  constructor(callbacks: HostNetworkCallbacks = {}) {
    this.callbacks = callbacks;
    this.connect();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (!this.isConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.connect();
          }
        }
      });
    }
  }

  private canUseLocalWebSocket(): boolean {
    if (typeof WebSocket === 'undefined') return false;
    if (typeof window === 'undefined' || !window.location) return false;
    const host = window.location.hostname || window.location.host || '';
    return isLocalWebSocketHost(host);
  }

  private connect(): void {
    if (!this.canUseLocalWebSocket()) {
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let wsUrl = `${protocol}//${window.location.host}/ws?role=host`;
    if (this.pairToken) {
      wsUrl += `&pairToken=${encodeURIComponent(this.pairToken)}`;
    }

    console.log(`Host connecting to ${wsUrl}...`);
    this.ws = new WebSocket(wsUrl);
    this.ws.binaryType = 'arraybuffer';

    this.ws.onopen = () => {
      console.log('Host connected to WebSocket bridge');
      this.isConnected = true;
    };

    this.ws.onclose = () => {
      this.isConnected = false;
      this.ws = null;
      // Preserve active phone link if WebRTC DataChannel is open
      if (!this.rtcDc || this.rtcDc.readyState !== 'open') {
        this.setControllerActive(false);
      }
      if (!this.wsReconnectTimer && this.canUseLocalWebSocket()) {
        this.wsReconnectTimer = setTimeout(() => {
          this.wsReconnectTimer = null;
          this.connect();
        }, 1500);
      }
    };

    this.ws.onerror = () => {
      // Ignored; WebRTC handles serverless Vercel transport cleanly
    };

    this.ws.onmessage = (event) => {
      if (typeof event.data === 'string') {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'controller_connected') {
            this.setControllerActive(true);
          } else if (msg.type === 'controller_disconnected') {
            if (!this.rtcDc || this.rtcDc.readyState !== 'open') {
              this.setControllerActive(false);
            }
          }
        } catch {
          // ignore
        }
        return;
      }

      if (event.data instanceof ArrayBuffer) {
        this.processIncomingControllerBuffer(event.data);
      } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
        void event.data.arrayBuffer().then((buf) => this.processIncomingControllerBuffer(buf)).catch(() => {});
      }
    };
  }

  private processIncomingControllerBuffer(buffer: ArrayBuffer): void {
    this.setControllerActive(true);
    const data = this.decoder.decode(buffer);
    this.lastPingSeq = data.seq & 0xff;

    const input: ControllerInput = {
      seq: data.seq,
      steer: data.steer,
      throttle: data.throttle,
      brake: data.brake,
      buttons: data.buttons,
      timestamp: performance.now(),
    };

    this.lastInput = input;

    if (this.callbacks.onControllerInput) {
      this.callbacks.onControllerInput(input);
    }

    // Rising-edge button detection (triggers once on initial press)
    const justPressed = data.buttons & ~this.prevButtons;
    this.prevButtons = data.buttons;

    if (justPressed !== ControllerButtons.NONE && this.callbacks.onButtonPress) {
      this.callbacks.onButtonPress(justPressed);
    }
  }

  // ==========================================
  // DIRECT PHONE-TO-DESKTOP WEBRTC PAIRING
  // ==========================================

  public listenForPairingWebRTC(pairToken: string): void {
    if (!pairToken) return;
    const cleanToken = pairToken.trim();
    if (!cleanToken) return;

    // Idempotent: never tear down an active listener or DataChannel for the same pairing PIN
    if (this.pairToken === cleanToken && this.pairPollTimer !== null) {
      return;
    }

    const tokenChanged = this.pairToken !== cleanToken;
    this.pairToken = cleanToken;

    // On local LAN, reconnect WS so the bridge isolates by pairToken
    if (tokenChanged && this.canUseLocalWebSocket() && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.close(); } catch {}
      this.ws = null;
      this.connect();
    }

    if (tokenChanged) {
      this.pendingIceCandidates = [];
      this.lastHandledOfferSdp = null;
      this.seenRemoteIce.clear();
      if (this.rtcDc) {
        try { this.rtcDc.close(); } catch {}
        this.rtcDc = null;
      }
      if (this.rtcPc) {
        try { this.rtcPc.close(); } catch {}
        this.rtcPc = null;
      }
    }

    if (this.pairPollTimer !== null) {
      clearInterval(this.pairPollTimer);
      this.pairPollTimer = null;
    }

    if (typeof RTCPeerConnection === 'undefined') return;

    // Poll serverless pair signal broker every 750ms while waiting for controller offers/ICE
    this.pairPollTimer = setInterval(() => {
      void this.pollPairSignals();
    }, 750);
    void this.pollPairSignals();
  }

  private createHostPeerConnection(): RTCPeerConnection {
    if (this.rtcDc) {
      try { this.rtcDc.close(); } catch {}
      this.rtcDc = null;
    }
    if (this.rtcPc) {
      try { this.rtcPc.close(); } catch {}
      this.rtcPc = null;
    }

    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });

    pc.ondatachannel = (ev) => {
      this.bindRtcDataChannel(ev.channel);
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.pairToken) {
        void this.sendPairSignal('ice', ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate);
      }
    };

    pc.onicegatheringstatechange = () => {
      if (
        pc.iceGatheringState === 'complete' &&
        pc.localDescription &&
        this.pairToken &&
        (!this.rtcDc || this.rtcDc.readyState !== 'open')
      ) {
        void this.sendPairSignal('answer', pc.localDescription);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.lastHandledOfferSdp = null;
        this.seenRemoteIce.clear();
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.setControllerActive(false);
        }
      }
    };

    return pc;
  }

  private bindRtcDataChannel(dc: RTCDataChannel): void {
    this.rtcDc = dc;
    dc.binaryType = 'arraybuffer';

    dc.onopen = () => {
      console.log('[Host] Phone paired over WebRTC DataChannel!');
      this.setControllerActive(true);
    };

    dc.onclose = () => {
      console.warn('[Host] WebRTC DataChannel closed');
      if (this.rtcDc === dc) {
        this.rtcDc = null;
        this.lastHandledOfferSdp = null;
        this.seenRemoteIce.clear();
      }
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        this.setControllerActive(false);
      }
    };

    dc.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        this.processIncomingControllerBuffer(event.data);
      } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
        void event.data.arrayBuffer().then((buf) => this.processIncomingControllerBuffer(buf)).catch(() => {});
      }
    };
  }

  private async flushPendingIceCandidates(pc: RTCPeerConnection): Promise<void> {
    if (!pc.remoteDescription || this.pendingIceCandidates.length === 0) return;
    const queued = this.pendingIceCandidates.splice(0, this.pendingIceCandidates.length);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale ICE from a prior offer
      }
    }
  }

  private async sendPairSignal(type: string, payload: any): Promise<void> {
    if (!this.pairToken || typeof fetch === 'undefined') return;
    try {
      await fetch('/api/pair/signal/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairToken: this.pairToken,
          from: 'host',
          type,
          payload,
        }),
      });
    } catch {}
  }

  private async pollPairSignals(): Promise<void> {
    if (!this.pairToken || typeof fetch === 'undefined') return;
    if (this.isPollingSignals) return;
    // Pause polling while the live DataChannel is open; resumes immediately if phone reloads
    if (this.rtcDc && this.rtcDc.readyState === 'open') return;

    this.isPollingSignals = true;
    try {
      const res = await fetch(
        `/api/pair/signal/poll?token=${encodeURIComponent(this.pairToken)}&role=host&_t=${Date.now()}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.success || !Array.isArray(data.messages)) return;

      for (const msg of data.messages) {
        if (msg.type === 'offer' && msg.payload) {
          const offerSdp = typeof msg.payload.sdp === 'string' ? msg.payload.sdp : '';
          if (
            offerSdp &&
            offerSdp === this.lastHandledOfferSdp &&
            this.rtcPc &&
            this.rtcPc.connectionState !== 'failed' &&
            this.rtcPc.connectionState !== 'closed'
          ) {
            continue;
          }
          this.lastHandledOfferSdp = offerSdp || null;
          this.pendingIceCandidates = [];
          this.seenRemoteIce.clear();
          const pc = this.createHostPeerConnection();
          this.rtcPc = pc;
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
          await this.flushPendingIceCandidates(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await this.sendPairSignal('answer', pc.localDescription);
        } else if (msg.type === 'ice' && msg.payload) {
          const iceId =
            typeof msg.payload.candidate === 'string' && msg.payload.candidate.length > 0
              ? msg.payload.candidate
              : JSON.stringify(msg.payload);
          if (this.seenRemoteIce.has(iceId)) continue;
          this.seenRemoteIce.add(iceId);

          if (this.rtcPc && this.rtcPc.remoteDescription) {
            try {
              await this.rtcPc.addIceCandidate(new RTCIceCandidate(msg.payload));
            } catch {
              // Ignore mismatched candidate from superseded offer
            }
          } else {
            this.pendingIceCandidates.push(msg.payload);
          }
        }
      }
    } catch {
      // Ignore transient network errors during poll
    } finally {
      this.isPollingSignals = false;
    }
  }

  private setControllerActive(active: boolean): void {
    if (this.isControllerActive !== active) {
      this.isControllerActive = active;
      if (this.callbacks.onControllerStatusChange) {
        this.callbacks.onControllerStatusChange(active);
      }
    }
  }

  sendTelemetry(
    rpmRatio: number,
    gear: number,
    speedKmh: number,
    shiftLight: boolean,
    abs: boolean,
    tc: boolean
  ): void {
    if (!this.isControllerActive) return;
    const buffer = this.encoder.encode(
      rpmRatio,
      gear,
      speedKmh,
      shiftLight,
      abs,
      tc,
      this.lastPingSeq
    );

    // Send over WebRTC DataChannel if open
    if (this.rtcDc && this.rtcDc.readyState === 'open') {
      try { this.rtcDc.send(buffer); } catch {}
    }

    // Send over WebSocket bridge if open
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(buffer); } catch {}
    }
  }

  /**
   * Sends a JSON control message to the mobile Controller.
   */
  public sendControlMessage(msg: BridgeControlMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
    if (this.rtcDc && this.rtcDc.readyState === 'open') {
      try { this.rtcDc.send(JSON.stringify(msg)); } catch {}
    }
  }

  getLatestInput(): ControllerInput {
    // If packet stream has stalled for >1500ms, fall back to neutral inputs to prevent runaway vehicle
    if (this.lastInput.seq > 0 && performance.now() - this.lastInput.timestamp > 1500) {
      return {
        seq: this.lastInput.seq,
        steer: 0,
        throttle: 0,
        brake: 0,
        buttons: 0,
        timestamp: performance.now(),
      };
    }
    return this.lastInput;
  }

  isBridgeConnected(): boolean {
    return this.isConnected;
  }

  isPhoneConnected(): boolean {
    return this.isControllerActive;
  }
}
