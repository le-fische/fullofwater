import { defineConfig, Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage } from 'http';
import { Socket } from 'net';
import os from 'os';
import { handleApiRequest } from './src/server/api-dispatcher';
import { globalDriverDatabase } from './src/server/db/driver-database';

function getLocalIpAddress(): string {
  const interfaces = os.networkInterfaces();

  // 1. Prioritize hotspot subnet (iOS Personal Hotspot 172.20.10.x, Android 192.168.43.x)
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        if (net.address.startsWith('172.20.10.') || net.address.startsWith('192.168.43.')) {
          return net.address;
        }
      }
    }
  }

  // 2. Physical Wi-Fi / Ethernet adapters (en0, en1, ...)
  for (const name of Object.keys(interfaces)) {
    if (name.startsWith('en')) {
      for (const net of interfaces[name] || []) {
        if (net.family === 'IPv4' && !net.internal) {
          return net.address;
        }
      }
    }
  }

  // 3. Fallback to any non-internal IPv4
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return 'localhost';
}

function webSocketBridgePlugin(): Plugin {
  return {
    name: 'websocket-bridge-plugin',
    configureServer(server) {
      if (!server.httpServer) return;

      // Gracefully handle plain HTTP requests by redirecting them to HTTPS instead of dropping the connection
      const redirectPlainHttp = (_err: any, socket: any) => {
        const raw = socket?._parent || socket;
        if (raw && !raw.destroyed && raw.writable) {
          const ip = getLocalIpAddress();
          const targetUrl = `https://${ip}:5173/`;
          raw.end(
            'HTTP/1.1 302 Found\r\n' +
            `Location: ${targetUrl}\r\n` +
            'Content-Type: text/html\r\n' +
            'Connection: close\r\n\r\n' +
            `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=${targetUrl}"></head>` +
            '<body style="background:#07080b;color:#38bdf8;font-family:sans-serif;padding:40px;text-align:center;">' +
            '<h2>🏎️ Redirecting to Secure Mobile Connection...</h2>' +
            `<p><a href="${targetUrl}" style="color:#38bdf8;">Click here to open mobile controller: ${targetUrl}</a></p>` +
            '</body></html>'
          );
        }
      };

      server.httpServer.on('tlsClientError', redirectPlainHttp);
      server.httpServer.on('clientError', redirectPlainHttp);

      // Phase I: Driver Accounts, Database, Stats, Hotlap Leaderboard & Session Pairing API Dispatcher
      server.middlewares.use(async (req, res, next) => {
        if (req.url && req.url.startsWith('/api/')) {
          try {
            const handled = await handleApiRequest(req, res);
            if (handled) return;
          } catch (err) {
            console.error('[API Dispatcher Error]', err);
            res.statusCode = 500;
            res.end(JSON.stringify({ success: false, message: 'Internal Server Error' }));
            return;
          }
        }
        next();
      });

      // Serve network info dynamically for Host HUD and QR code (updates when switching Wi-Fi/Hotspot)
      server.middlewares.use('/api/network-info', (_req, res) => {
        const ip = getLocalIpAddress();
        const hostname = os.hostname();
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({
          ip,
          hostname,
          port: 5173,
          controllerUrl: `https://${ip}:5173/controller.html`,
          mdnsUrl: `https://${hostname}:5173/controller.html`,
        }));
      });

      // Phase 4: Allocate a unique 4-digit private lobby code [1000, 9999]
      server.middlewares.use('/api/create-room', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        let code = '';
        for (let i = 0; i < 1000; i++) {
          const candidate = String(Math.floor(1000 + Math.random() * 9000));
          if (!peerRooms.has(candidate)) {
            code = candidate;
            break;
          }
        }
        if (!code) code = String(Math.floor(1000 + Math.random() * 9000));
        res.end(JSON.stringify({ roomCode: code }));
      });

      const wss = new WebSocketServer({ noServer: true });
      // Strict 1:1 pairing: one host and one controller per token.
      const hostsByToken = new Map<string, WebSocket>();
      const controllersByToken = new Map<string, WebSocket>();
      // WebRTC P2P Signaling rooms: roomId -> Map<peerId, WebSocket>
      const peerRooms = new Map<string, Map<string, WebSocket>>();
      const roomStages = new Map<string, string>();

      server.httpServer.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
        const url = new URL(req.url || '', `http://${req.headers.host}`);
        if (url.pathname === '/ws') {
          wss.handleUpgrade(req, socket, head, (ws) => {
            wss.emit('connection', ws, req);
          });
        }
      });

      wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
        const url = new URL(req.url || '', `http://${req.headers.host}`);
        const role = url.searchParams.get('role');

        const rejectPairing = (reason: string, message: string) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pair_rejected', reason, message }));
          }
          setTimeout(() => {
            try { ws.close(); } catch {}
          }, 50);
        };

        if (role === 'host' || role === 'controller') {
          const pairToken = (url.searchParams.get('pairToken') || '').trim();
          const driverTag = url.searchParams.get('driverTag') || undefined;
          if (!pairToken || pairToken === 'default') {
            rejectPairing('missing_token', 'A pairing code is required.');
            return;
          }

          const verification = globalDriverDatabase.verifyPairingSession(pairToken, driverTag);
          if (!verification.success) {
            rejectPairing('invalid_pairing', verification.message || 'Invalid pairing code.');
            return;
          }

          if (role === 'host') {
            if (hostsByToken.has(pairToken)) {
              rejectPairing('host_in_use', 'This pairing code already has a host.');
              return;
            }
            hostsByToken.set(pairToken, ws);
            console.log(`[WebSocket Bridge] Host connected for token "${pairToken}"`);

            const controller = controllersByToken.get(pairToken);
            if (controller && controller.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'controller_connected' }));
            }

            ws.on('message', (data: Buffer | ArrayBuffer, isBinary: boolean) => {
              const target = controllersByToken.get(pairToken);
              if (target && target.readyState === WebSocket.OPEN) {
                target.send(data, { binary: isBinary });
              }
            });

            ws.on('close', () => {
              if (hostsByToken.get(pairToken) === ws) {
                hostsByToken.delete(pairToken);
                const target = controllersByToken.get(pairToken);
                if (target && target.readyState === WebSocket.OPEN) {
                  target.send(JSON.stringify({ type: 'controller_disconnected' }));
                }
              }
              console.log(`[WebSocket Bridge] Host disconnected for token "${pairToken}"`);
            });
          } else {
            if (controllersByToken.has(pairToken)) {
              rejectPairing('controller_in_use', 'This pairing code already has a controller.');
              return;
            }
            controllersByToken.set(pairToken, ws);
            console.log(`[WebSocket Bridge] Controller connected for token "${pairToken}"`);

            const host = hostsByToken.get(pairToken);
            if (host && host.readyState === WebSocket.OPEN) {
              host.send(JSON.stringify({ type: 'controller_connected' }));
            }

            ws.on('message', (data: Buffer | ArrayBuffer, isBinary: boolean) => {
              const target = hostsByToken.get(pairToken);
              if (target && target.readyState === WebSocket.OPEN) {
                target.send(data, { binary: isBinary });
              }
            });

            ws.on('close', () => {
              if (controllersByToken.get(pairToken) === ws) {
                controllersByToken.delete(pairToken);
                const target = hostsByToken.get(pairToken);
                if (target && target.readyState === WebSocket.OPEN) {
                  target.send(JSON.stringify({ type: 'controller_disconnected' }));
                }
              }
              console.log(`[WebSocket Bridge] Controller disconnected for token "${pairToken}"`);
            });
          }
        } else if (role === 'peer') {
          const roomId = (url.searchParams.get('room') || 'NORDSCHLEIFE-1').toUpperCase();
          const peerId = url.searchParams.get('peerId') || `peer-${Math.random().toString(36).slice(2, 8)}`;

          // Check if room session is in progress (lock joining mid-race)
          const currentStage = roomStages.get(roomId) || 'lobby';
          if (currentStage !== 'lobby') {
            ws.send(
              JSON.stringify({
                type: 'join_rejected',
                reason: 'in_progress',
                sessionStage: currentStage,
                message: `Session is currently in progress (${currentStage.toUpperCase()}). Please wait for the host to restart.`,
              })
            );
            setTimeout(() => {
              try { ws.close(); } catch {}
            }, 500);
            return;
          }

          let roomMap = peerRooms.get(roomId);
          if (!roomMap) {
            roomMap = new Map<string, WebSocket>();
            peerRooms.set(roomId, roomMap);
          }

          // Send existing peer IDs in this room to the newly joined peer
          const existingPeers = Array.from(roomMap.keys()).filter((id) => id !== peerId);
          ws.send(
            JSON.stringify({
              type: 'webrtc_room_peers',
              roomId,
              peerId,
              peers: existingPeers,
            })
          );

          // Notify existing peers that a new peer joined
          for (const [otherId, otherWs] of roomMap.entries()) {
            if (otherId !== peerId && otherWs.readyState === WebSocket.OPEN) {
              otherWs.send(
                JSON.stringify({
                  type: 'webrtc_peer_joined',
                  roomId,
                  peerId,
                })
              );
            }
          }

          roomMap.set(peerId, ws);

          ws.on('message', (data: Buffer | ArrayBuffer) => {
            try {
              const msg = JSON.parse(data.toString());

              // Handle 4-digit room creation request
              if (msg.type === 'create_private_room') {
                let code = '';
                for (let i = 0; i < 1000; i++) {
                  const candidate = String(Math.floor(1000 + Math.random() * 9000));
                  if (!peerRooms.has(candidate)) {
                    code = candidate;
                    break;
                  }
                }
                if (!code) code = String(Math.floor(1000 + Math.random() * 9000));
                roomStages.set(code, 'lobby');
                ws.send(JSON.stringify({ type: 'room_created', roomCode: code }));
                return;
              }

              // Update session stage
              if (msg.type === 'race_start_qualifying') {
                roomStages.set(roomId, 'qualifying');
              } else if (msg.type === 'race_start_launch') {
                roomStages.set(roomId, 'race');
              } else if (msg.type === 'lobby_stage_reset') {
                roomStages.set(roomId, 'lobby');
              }

              const targetPeerId = msg.to as string | undefined;
              const activeRoom = peerRooms.get(roomId);
              if (!activeRoom) return;

              if (targetPeerId) {
                const targetWs = activeRoom.get(targetPeerId);
                if (targetWs && targetWs.readyState === WebSocket.OPEN) {
                  targetWs.send(JSON.stringify({ ...msg, from: peerId, roomId }));
                }
              } else {
                for (const [otherId, otherWs] of activeRoom.entries()) {
                  if (otherId !== peerId && otherWs.readyState === WebSocket.OPEN) {
                    otherWs.send(JSON.stringify({ ...msg, from: peerId, roomId }));
                  }
                }
              }
            } catch (_e) {
              // Ignore malformed signaling JSON
            }
          });

          ws.on('close', () => {
            const activeRoom = peerRooms.get(roomId);
            if (!activeRoom) return;
            activeRoom.delete(peerId);
            for (const [, otherWs] of activeRoom.entries()) {
              if (otherWs.readyState === WebSocket.OPEN) {
                otherWs.send(
                  JSON.stringify({
                    type: 'webrtc_peer_left',
                    roomId,
                    peerId,
                  })
                );
              }
            }
            if (activeRoom.size === 0) {
              peerRooms.delete(roomId);
              roomStages.delete(roomId);
            }
          });
        }
      });

      const currentIp = getLocalIpAddress();
      console.log('\n======================================================');
      console.log('🏎️  FULL OF WATER READY');
      console.log(`🖥️  Host Screen:       https://${currentIp}:5173/`);
      console.log(`📱 iPhone Controller: https://${currentIp}:5173/controller.html`);
      console.log('======================================================\n');
    },
  };
}

export default defineConfig({
  plugins: [
    basicSsl(),
    webSocketBridgePlugin(),
  ],
  worker: {
    format: 'es',
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  build: {
    rollupOptions: {
      input: {
        main: './index.html',
        controller: './controller.html',
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/')) return 'vendor-three';
          if (id.includes('node_modules/@dimforge/rapier3d-compat/')) return 'vendor-rapier';
          return undefined;
        },
      },
    },
  },
});
