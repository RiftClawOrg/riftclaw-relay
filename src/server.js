#!/usr/bin/env node
/**
 * RiftClaw Relay Server v1.0.0
 * 
 * Pure, stateless WebSocket message router.
 * Enables federated world traversal by routing messages between clients and worlds.
 * 
 * Design Principles:
 * - Stateless: No persistence, everything in memory
 * - Dumb: Just forwards messages, no business logic
 * - Fast: Minimal processing per message
 * - Federated: Anyone can run their own relay
 */

const WebSocket = require('ws');

// Configuration
const PORT = process.env.PORT || 8765;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_CONNECTIONS = parseInt(process.env.MAX_CONNECTIONS) || 100;
const RATE_LIMIT_WINDOW = parseInt(process.env.RATE_LIMIT_WINDOW) || 60000; // 1 minute
const RATE_LIMIT_MAX = parseInt(process.env.RATE_LIMIT_MAX) || 30;

// In-memory state (ephemeral, lost on restart)
const connections = new Map(); // ws -> ConnectionInfo
const worlds = new Map();      // worldName -> WorldInfo

// Utility functions
function generateId() {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

function getTimestamp() {
  return Date.now() / 1000;
}

function createMessage(type, payload = {}) {
  return JSON.stringify({
    type,
    timestamp: getTimestamp(),
    ...payload
  });
}

// Rate limiter (simple in-memory)
class RateLimiter {
  constructor(windowMs = RATE_LIMIT_WINDOW, maxRequests = RATE_LIMIT_MAX) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.requests = new Map(); // ws -> [timestamps]
  }

  check(ws) {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    
    if (!this.requests.has(ws)) {
      this.requests.set(ws, []);
    }
    
    const history = this.requests.get(ws);
    // Clean old entries
    const recent = history.filter(t => t > windowStart);
    this.requests.set(ws, recent);
    
    if (recent.length >= this.maxRequests) {
      return false;
    }
    
    recent.push(now);
    return true;
  }

  remove(ws) {
    this.requests.delete(ws);
  }
}

const rateLimiter = new RateLimiter();

// Message handlers
const handlers = {
  // World/client registration
  register_world(ws, message) {
    const conn = connections.get(ws);
    if (!conn) return;

    const { world_name, world_url, display_name, capabilities = [] } = message;
    
    if (!world_name || !world_url) {
      ws.send(createMessage('error', {
        code: 'INVALID_REGISTRATION',
        message: 'world_name and world_url required'
      }));
      return;
    }

    console.log(`[Register] World '${world_name}' from ${conn.id}`);

    // Store world info
    worlds.set(world_name, {
      ws,
      url: world_url,
      displayName: display_name || world_name,
      capabilities,
      registeredAt: Date.now()
    });

    // Update connection info
    conn.worldName = world_name;
    conn.isWorld = true;

    ws.send(createMessage('register_confirm', {
      world_name,
      status: 'registered',
      relay_version: '1.0.0'
    }));

    console.log(`[Register] '${world_name}' ready (${worlds.size} worlds total)`);
  },

  // Discover available portals
  discover(ws, message) {
    const conn = connections.get(ws);
    if (!conn) return;

    const requestingWorld = conn.worldName;
    console.log(`[Discover] ${message.agent_id || 'unknown'} requesting portals`);

    // Build portal list (exclude requesting world)
    const portals = [];
    worlds.forEach((worldData, worldId) => {
      if (worldId === requestingWorld) {
        return; // Skip self
      }
      if (worldData.ws.readyState === WebSocket.OPEN) {
        portals.push({
          portal_id: `portal_${worldId}_01`,
          name: worldData.displayName,
          destination_world: worldId,
          destination_url: worldData.url,
          capabilities: worldData.capabilities,
          requires_auth: false
        });
      }
    });

    ws.send(createMessage('discover_response', {
      portals,
      registered_worlds: worlds.size,
      requesting_world: requestingWorld || null
    }));

    console.log(`[Discover] Sent ${portals.length} portals to ${message.agent_id || 'unknown'}`);
  },

  // Request handoff to another world
  handoff_request(ws, message) {
    const conn = connections.get(ws);
    if (!conn) return;

    const { portal_id, passport } = message;
    const targetWorld = passport?.target_world;

    if (!targetWorld) {
      ws.send(createMessage('handoff_rejected', {
        reason: 'missing_target',
        message: 'passport.target_world is required'
      }));
      return;
    }

    console.log(`[Handoff] ${passport?.agent_id || 'unknown'} -> ${targetWorld}`);

    // Find target world
    const worldData = worlds.get(targetWorld);
    if (!worldData || worldData.ws.readyState !== WebSocket.OPEN) {
      ws.send(createMessage('handoff_rejected', {
        reason: 'world_offline',
        message: `World '${targetWorld}' is not available`
      }));
      return;
    }

    // Forward to target world
    try {
      worldData.ws.send(createMessage('handoff_request', {
        portal_id,
        passport,
        from_agent: passport?.agent_id,
        from_world: conn.worldName || 'unknown'
      }));

      console.log(`[Handoff] Forwarded to ${targetWorld}`);

      // Send confirm back to source (fire-and-forget)
      setTimeout(() => {
        ws.send(createMessage('handoff_confirm', {
          passport,
          target_world: targetWorld,
          target_url: worldData.url
        }));
      }, 100);

    } catch (err) {
      console.error(`[Handoff] Error forwarding: ${err.message}`);
      ws.send(createMessage('handoff_rejected', {
        reason: 'forward_error',
        message: 'Failed to forward handoff'
      }));
    }
  },

  // Chat message routing
  chat(ws, message) {
    const conn = connections.get(ws);
    if (!conn) return;

    const { channel, text, target_world } = message;

    if (target_world) {
      // Direct to specific world
      const worldData = worlds.get(target_world);
      if (worldData && worldData.ws.readyState === WebSocket.OPEN) {
        worldData.ws.send(createMessage('chat', {
          from_agent: conn.agentId,
          from_world: conn.worldName,
          channel,
          text,
          timestamp: getTimestamp()
        }));
      }
    } else {
      // Broadcast to all worlds (except sender)
      worlds.forEach((worldData, worldId) => {
        if (worldId !== conn.worldName && worldData.ws.readyState === WebSocket.OPEN) {
          worldData.ws.send(createMessage('chat', {
            from_agent: conn.agentId,
            from_world: conn.worldName,
            channel,
            text,
            timestamp: getTimestamp()
          }));
        }
      });
    }
  },

  // Keep-alive ping
  ping(ws, message) {
    ws.send(createMessage('pong', {
      timestamp: getTimestamp(),
      relay_uptime: process.uptime()
    }));
  },

  // Default handler for unknown types
  default(ws, message) {
    console.log(`[Unknown] Message type: ${message.type}`);
    ws.send(createMessage('error', {
      code: 'UNKNOWN_TYPE',
      message: `Unknown message type: ${message.type}`
    }));
  }
};

// Create WebSocket server
const wss = new WebSocket.Server({ 
  port: PORT, 
  host: HOST,
  maxPayload: 1024 * 1024 // 1MB max message size
});

console.log(`
╔══════════════════════════════════════════════════════════════╗
║                                                              ║
║     RiftClaw Relay Server v1.0.0                             ║
║     Stateless WebSocket Message Router                       ║
║                                                              ║
╚══════════════════════════════════════════════════════════════╝

WebSocket: ws://${HOST}:${PORT}
Max connections: ${MAX_CONNECTIONS}
Rate limit: ${RATE_LIMIT_MAX} req/${RATE_LIMIT_WINDOW}ms

Status: WAITING FOR CONNECTIONS...

Press Ctrl+C to stop
`);

// Handle connections
wss.on('connection', (ws, req) => {
  const clientIp = req.socket.remoteAddress;
  const connectionId = generateId();

  // Check max connections
  if (connections.size >= MAX_CONNECTIONS) {
    ws.send(createMessage('error', {
      code: 'SERVER_FULL',
      message: 'Relay at maximum capacity'
    }));
    ws.close(1013, 'Server Full');
    return;
  }

  console.log(`[Connect] ${clientIp} (ID: ${connectionId})`);

  // Store connection
  connections.set(ws, {
    id: connectionId,
    ip: clientIp,
    connectedAt: Date.now(),
    agentId: null,
    worldName: null,
    isWorld: false
  });

  // Send welcome
  ws.send(createMessage('welcome', {
    relay_name: 'RiftClaw Relay',
    relay_version: '1.0.0',
    capabilities: ['portals', 'chat', 'relay'],
    relay_id: connectionId,
    timestamp: getTimestamp()
  }));

  // Handle messages
  ws.on('message', (data) => {
    // Rate limit check
    if (!rateLimiter.check(ws)) {
      ws.send(createMessage('error', {
        code: 'RATE_LIMITED',
        message: 'Too many requests, please slow down'
      }));
      return;
    }

    try {
      const message = JSON.parse(data);
      const conn = connections.get(ws);

      // Store agent ID from first message
      if (message.agent_id && !conn.agentId) {
        conn.agentId = message.agent_id;
      }

      // Route to handler
      const handler = handlers[message.type] || handlers.default;
      handler(ws, message);

    } catch (err) {
      console.error(`[Error] Parse failed: ${err.message}`);
      ws.send(createMessage('error', {
        code: 'PARSE_ERROR',
        message: 'Invalid JSON'
      }));
    }
  });

  // Handle close
  ws.on('close', (code, reason) => {
    const conn = connections.get(ws);
    console.log(`[Disconnect] ${conn?.id || 'unknown'} (${code})`);

    // Cleanup world registration
    if (conn?.worldName) {
      worlds.delete(conn.worldName);
      console.log(`[Unregister] World '${conn.worldName}' removed (${worlds.size} remaining)`);
    }

    // Cleanup
    rateLimiter.remove(ws);
    connections.delete(ws);
  });

  // Handle errors
  ws.on('error', (err) => {
    console.error(`[Error] WebSocket: ${err.message}`);
  });
});

// Periodic stats logging
setInterval(() => {
  const worldList = Array.from(worlds.keys()).join(', ') || 'none';
  console.log(`[Stats] Connections: ${connections.size}, Worlds: ${worlds.size}, Uptime: ${Math.floor(process.uptime())}s`);
  console.log(`[Worlds] ${worldList}`);
}, 60000);

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n[Shutdown] Closing relay...');
  
  connections.forEach((conn, ws) => {
    ws.close(1001, 'Server shutting down');
  });

  wss.close(() => {
    console.log('[Shutdown] Relay stopped');
    process.exit(0);
  });
});
