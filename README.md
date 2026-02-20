# RiftClaw Relay

> **Stateless WebSocket message router for federated world traversal**

The RiftClaw Relay is the neutral backbone of the RiftClaw ecosystem. It routes messages between clients and worlds, enabling seamless cross-server handoffs without storing any persistent state.

## 🎯 Design Principles

- **Stateless**: No database, everything in memory
- **Dumb**: Just forwards messages, no business logic
- **Fast**: Minimal processing per message  
- **Federated**: Anyone can run their own relay

## 🚀 Quick Start

```bash
# Install dependencies
npm install

# Start the relay
npm start

# Or with auto-reload for development
npm run dev
```

The relay will start on `ws://localhost:8765` by default.

## 📡 Protocol

### Message Types

#### `register_world`
A world or client announces itself to the relay.

```json
{
  "type": "register_world",
  "agent_id": "unique-agent-id",
  "world_name": "lobby",
  "world_url": "https://example.com/lobby",
  "display_name": "Main Lobby",
  "capabilities": ["chat", "trading"]
}
```

**Response:** `register_confirm`

#### `discover`
Request a list of available portals (other worlds).

```json
{
  "type": "discover",
  "agent_id": "unique-agent-id"
}
```

**Response:** `discover_response` with portal list

#### `handoff_request`
Request to travel to another world.

```json
{
  "type": "handoff_request",
  "agent_id": "unique-agent-id",
  "portal_id": "portal_lobby_01",
  "passport": {
    "agent_id": "unique-agent-id",
    "agent_name": "PlayerName",
    "source_world": "limbo",
    "target_world": "lobby",
    "inventory": "[{...}]",
    "position": {"x": 0, "y": 0, "z": 0},
    "timestamp": 1234567890
  }
}
```

**Response:** `handoff_confirm` or `handoff_rejected`

#### `chat`
Send a chat message (broadcast or direct).

```json
{
  "type": "chat",
  "agent_id": "unique-agent-id",
  "channel": "global",
  "text": "Hello worlds!",
  "target_world": "optional-specific-world"
}
```

#### `ping`
Keep-alive check.

```json
{
  "type": "ping",
  "agent_id": "unique-agent-id"
}
```

**Response:** `pong`

## ⚙️ Configuration

Environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `8765` | WebSocket port |
| `HOST` | `0.0.0.0` | Bind address |
| `MAX_CONNECTIONS` | `100` | Max concurrent connections |
| `RATE_LIMIT_WINDOW` | `60000` | Rate limit window (ms) |
| `RATE_LIMIT_MAX` | `30` | Max requests per window |

## 🏗️ Architecture

```
┌─────────────┐      WebSocket      ┌──────────────┐
│   Client    │◄───────────────────►│    Relay     │
│  (Electron) │                     │  (This Repo) │
└─────────────┘                     └──────┬───────┘
                                           │
                              WebSocket    │
                                           │
                                    ┌──────▼───────┐
                                    │     Rift     │
                                    │   (Server)   │
                                    └──────────────┘
```

The relay is purely a message router:
- Clients connect to it
- Worlds (including The Rift) connect to it
- It forwards messages but doesn't process them
- All state lives in the clients and worlds

## 🧪 Testing

```bash
# Start the relay
npm start

# In another terminal, test with wscat
npx wscat -c ws://localhost:8765

# Send a registration
> {"type":"register_world","agent_id":"test-1","world_name":"test","world_url":"http://localhost"}

# Request discovery
> {"type":"discover","agent_id":"test-1"}
```

## 🚢 Deployment

### Replit
1. Create new Node.js repl
2. Upload these files
3. Set run command: `npm start`
4. The WebSocket URL will be shown (e.g., `wss://your-repl.replit.app`)

### VPS (DigitalOcean, etc.)
```bash
# Clone repo
git clone https://github.com/RiftClawOrg/riftclaw-relay.git
cd riftclaw-relay

# Install & start
npm install
npm start

# Or use PM2 for production
npm install -g pm2
pm2 start src/server.js --name riftclaw-relay
```

## 📄 License

MIT - See LICENSE file

## 🤝 Contributing

This is part of the RiftClaw ecosystem. See the main repo for contribution guidelines.

---

**Part of the RiftClaw Federated Metaverse** 🦞🌌
