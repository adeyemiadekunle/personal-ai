# Personal AI Bot — Design Architecture & Starter Project (v2)

A standalone, local-first, always-on personal AI agent powered by **`libfx`**, accessible from your phone, Mac, and Windows PC over a private **Tailscale** network.

This v2 architecture separates **authentication from authorization**, introduces **prompt-injection taint tracking**, adds a **thin orchestrator**, replaces flat JSON files with **transactional SQLite (WAL mode)** for memory and approvals, enables **Web Push notifications**, and enforces a **4-tier execution hierarchy** with sandboxed shell execution.

---

## 1. High-Level Principles

1. **Separate the brain from the screens.** One always-on host daemon runs on your PC or Mac. Your phone, Mac, and Windows desktop are thin remote-control clients connected over Tailscale.
2. **Independent repository & identity.** Keep this project in its own repository, runtime, configuration, and security boundary—separate from any other coding or studio products.
3. **API-first, computer use last.** Always follow the 4-tier execution hierarchy:
   1. Official application API
   2. MCP integration
   3. Browser automation (e.g., Playwright / Chrome DevTools MCP / `agent-browser`)
   4. Desktop Computer Use (fallback for GUI-only apps)
4. **Separate AuthN from AuthZ + Taint Tracking.** WebAuthn proves *you* approved an action; a dedicated **`PolicyEngine`** decides whether the action is *authorized* given the target resource, argument hash, and whether the current turn is **tainted** by untrusted external data.
5. **Keep orchestration thin around `libfx`.** Rely on `libfx` for turn execution, streaming, tool management, and durable sessions (`handOffOnSigterm`), while keeping custom code focused on workflows, memory injection, scheduling, and security gates.

---

## 2. Target System Architecture (v2)

```text
+-------------------------------------------------------------------+
|  Personal AI Clients (Phone / Mac / Windows PC)                   |
|  - Responsive Web App / PWA (Chat, Briefings, Notifications,      |
|    Approval Cards, Memory Settings, Global Kill Switch)           |
|  - Hardware Biometrics via WebAuthn (Face ID / Touch ID / Hello)  |
+-------------------------------+-----------------------------------+
                                | HTTPS (Private Tailnet Only)
                                | tailscale serve -> 127.0.0.1:8787
+-------------------------------v-----------------------------------+
|  Host Daemon (Node.js 22 LTS+ / 24+ on Always-On PC or Mac)       |
|                                                                   |
|  +-----------------------+    +--------------------------------+  |
|  | HTTP / SSE API Server |    | Security & Notifications       |  |
|  | (node:http or         |<-->| - AuthN: WebAuthn + TOTP       |  |
|  |  Express 5.2.x)       |    | - AuthZ: PolicyEngine (Taint)  |  |
|  | - /api/chat (stream)  |    | - Transactional Approval Queue |  |
|  | - /api/approvals/*    |    | - Web Push (VAPID / RFC 8030)  |  |
|  | - /api/abort          |    +---------------+----------------+  |
|  +-----------+-----------+                    |                   |
|              |                                |                   |
|  +-----------v--------------------------------v----------------+  |
|  | Thin Agent Orchestrator (src/orchestrator/)                 |  |
|  | - Daily Workflows (Morning Briefing, PR Review, Drafts)     |  |
|  | - Memory Injection (Working / Episodic / Semantic FTS5)     |  |
|  | - Background Job Scheduler & Notification Triggers          |  |
|  +-----------+-------------------------------------------------+  |
|              |                                                    |
|  +-----------v-------------------------------------------------+  |
|  | libfx Runtime Adapter (src/agent/fxAdapter.ts)              |  |
|  | - createFxAgent() + durable sessions (handOffOnSigterm)     |  |
|  | - Tool Guard Wrapper (idempotent: false for side effects)   |  |
|  +-----------+-------------------------------------------------+  |
|              |                                                    |
|  +-----------v-------------------------------------------------+  |
|  | MCP Registry & Sandboxed Executors                          |  |
|  | 1. Official APIs / 2. MCP (GitHub, Gmail, Drive, Docs)      |  |
|  | 3. Browser Automation (Playwright / Chrome DevTools MCP)    |  |
|  | 4. Desktop Computer Use (Cua / Open Computer Use / Peekaboo)|  |
|  | *  Shell Execution: Isolated Docker container / sandbox VM  |  |
|  +-------------------------------------------------------------+  |
+-------------------------------+-----------------------------------+
                                |
+-------------------------------v-----------------------------------+
|  SQLite Database (WAL Mode) — ./data/agent.db                     |
|  - pending_approvals & audit_log (transactional)                  |
|  - passkeys, sessions, push_subscriptions, totp_secrets           |
|  - memory_episodic & memory_semantic (with FTS5 full-text index)  |
+-------------------------------------------------------------------+
```

---

## 3. Updated Starter Project Structure (v2)

```text
personal-ai-bot/
├── package.json
├── tsconfig.json
├── .env.example
├── scripts/
│   └── tailscale-serve.sh          # Exposes localhost strictly inside tailnet
├── config/
│   ├── risk-policy.json            # Default risk tiers, rules, & taint escalations
│   └── mcp-servers.example.json    # GitHub, Google Workspace, Browser, Computer Use
├── skills/                         # Reusable, portable instructions
│   ├── gmail-draft-first/SKILL.md  # Always draft first; treat email body as untrusted
│   ├── github-safe-ops/SKILL.md    # Branch/PR first; no force-push or deletes
│   └── computer-use-safety/SKILL.md# Hand back immediately on login/2FA/password prompts
├── data/                           # Git-ignored local state (0700 / 0600)
│   └── agent.db                    # SQLite (WAL): approvals, audit, memory, auth
├── src/
│   ├── index.ts                    # Boots daemon, DB, orchestrator, HTTP/SSE server
│   ├── config/env.ts               # Validates RP_ID, ORIGIN, VAPID keys, SECRET_KEY_HEX
│   ├── db/
│   │   ├── sqlite.ts               # WAL-mode connection (node:sqlite or better-sqlite3)
│   │   └── migrations.sql          # Tables: approvals, audit, memory, FTS5, push_subs
│   ├── orchestrator/               # Thin layer above libfx
│   │   ├── workflows.ts            # Morning briefing, PR readiness, draft-first email
│   │   ├── memory.ts               # Working / Episodic / Semantic (FTS5) retrieval
│   │   └── scheduler.ts            # Periodic checks & completion triggers
│   ├── notifications/
│   │   └── webPush.ts              # VAPID Web Push sender (RFC 8030; visible alerts only)
│   ├── agent/
│   │   └── fxAdapter.ts            # Isolates libfx createFxAgent() & handOffOnSigterm
│   ├── mcp/
│   │   └── registry.ts             # Loads MCP servers & injects host-only secrets
│   ├── tools/
│   │   ├── guardWrapper.ts         # Enforces PolicyEngine, taint flags, & AbortSignal
│   │   └── shellSandbox.ts         # Runs shell.* inside isolated container/workspace
│   ├── security/
│   │   ├── policyEngine.ts         # Dedicated AuthZ evaluator (resource + taint + hash)
│   │   ├── approvalQueue.ts        # Transactional SQLite pending approvals (TTL + burn)
│   │   ├── webauthn.ts             # @simplewebauthn/server (action-bound SHA-256)
│   │   ├── totpFallback.ts         # Rate-limited RFC 6238 TOTP (AES-256-GCM at rest)
│   │   └── enrollment.ts           # Single-use CLI URL for pairing first device
│   └── server/
│       ├── httpServer.ts           # API routes (node:http or Express 5.2.x) + static PWA
│       └── sse.ts                  # Live streaming for active PWA sessions
└── web/                            # Mobile-first PWA (upgrade to React + Vite later)
    ├── index.html
    ├── manifest.webmanifest
    ├── sw.js                       # Handles visible Web Push notifications; no /api cache
    ├── app.js
    └── styles.css
```

---

## 4. Security: AuthN vs AuthZ & Taint Tracking

### Separating Authentication from Authorization
* **Authentication (`webauthn.ts`, `totpFallback.ts`):** Proves *you* physically approved the prompt on an enrolled device.
* **Authorization (`policyEngine.ts`):** Independently checks **before** execution:
  1. Target resource scope (e.g., allowed GitHub repo, allowed workspace directory).
  2. Risk tier (0 = read-only, 1 = reversible write, 2 = serious/irreversible).
  3. **Argument integrity** (SHA-256 hash of canonicalized args matches what was displayed).
  4. **Turn taint status** (`tainted: boolean`).

### Prompt-Injection Taint Tracking
For a single-user personal bot, the biggest risk is **data taint**: a turn reads an untrusted email, GitHub issue, or webpage containing hidden instructions.
* Once any tool marked `untrustedSource: true` runs during a turn (e.g., `gmail.get_message`, `github.get_issue`, `browser.*`), `guardWrapper.ts` marks the turn `tainted = true`.
* While `tainted = true`, `PolicyEngine` automatically applies stricter rules:
  * **Tier 1 writes escalate to Tier 2** (requiring fresh action-bound Face ID / Touch ID / Windows Hello or TOTP).
  * **Outbound/destructive tools** (`shell.*`, `computer.type_text` into sensitive contexts) can be blocked outright or forced to hand back control.
* A human approving a single action **does not** clear taint for the rest of the turn.

### Action-Bound Step-Up Challenge (Tier 2)
```text
challenge = SHA-256(actionId || tool || canonicalArgs || nonce || expiresAt)
```
Stored transactionally in SQLite (`pending_approvals`) and deleted unconditionally inside a `finally` block after verification (success or failure) to prevent replay or parameter tampering.

---

## 5. Three-Tier Memory System (SQLite + FTS5)

Start with **SQLite in WAL mode** before adding any external vector database:

| Memory Type | Purpose | Storage |
|---|---|---|
| **Working** | Current conversation turn, active tool calls, `tainted` flag | In-memory + `libfx` durable session |
| **Episodic** | Past interactions, completed workflows, briefings, audit history | SQLite `memory_episodic` + `audit_log` |
| **Semantic** | Long-term preferences, rules, and recurring instructions | SQLite `memory_semantic` + FTS5 index |

*Example semantic preference:* `"Whenever I receive an important email about a project, summarize it and notify me."` — injected into context by `src/orchestrator/memory.ts`, while still subject to `PolicyEngine` permissions.

---

## 6. Notifications (Web Push + SSE)

* **SSE (`/api/events`)** streams live tokens, tool transcripts, and approval cards while the PWA is open.
* **Web Push (`src/notifications/webPush.ts`, VAPID / RFC 8030)** alerts your phone, Mac, and PC even when the app is closed—for approvals waiting, morning briefings ready, PRs needing attention, or failed automated tasks.
* **iOS Safari requirement:** Every incoming push event in `sw.js` **must** immediately display a visible notification; Safari revokes push permissions after silent/invisible pushes. Your host sends pushes outbound to Apple/browser push services, and you only need Tailscale active when tapping the notification to open the `.ts.net` UI.

---

## 7. Technology Stack Summary

| Component | Recommended Choice |
|---|---|
| **Runtime** | Node.js 22 LTS+ (or Node.js 24+ for stable built-in `node:sqlite`) |
| **Language** | TypeScript (strict mode) |
| **Agent Harness** | `libfx` (isolated behind `src/agent/fxAdapter.ts`) |
| **Database** | SQLite in WAL mode (`node:sqlite` on Node 24+ or `better-sqlite3` on Node 22) |
| **HTTP Server** | `node:http` (starter) or **Express 5.2.x** (avoid Express 4 maintenance/EOL) |
| **Real-Time & Alerts** | Server-Sent Events (SSE) + Web Push (VAPID) |
| **Authentication** | WebAuthn passkeys (`@simplewebauthn/server` v14.1.0+) + AES-256-GCM TOTP fallback |
| **Network** | Tailscale (`tailscale serve` HTTPS + MagicDNS; never `tailscale funnel`) |
| **Shell Isolation** | Dedicated Docker container with mounted workspace directory only |
| **Frontend** | Zero-build vanilla PWA for milestone 1 → **React + Vite** as dashboards grow |

---

## 8. Phased Build Order (Value First)

1. **Foundation & Boundaries:** Set up SQLite (WAL mode) with transactional `pending_approvals` and `audit_log`, implement `PolicyEngine` with `tainted` turn tracking, add `handOffOnSigterm` to `fxAdapter.ts`, and sandbox `shell.*` inside a container.
2. **Daily-Driver Workflows + Push:** Ship the three core workflows (**Morning Briefing**, **PR Readiness Check**, and **Phone Draft-First Email Reply**) connected to **Web Push** notifications.
3. **Memory, Computer Use & UI Upgrade:** Enable SQLite FTS5 semantic preferences, attach Playwright/Desktop Computer Use strictly as fallback behind your approval gate, and migrate `web/` to React + Vite when needed.