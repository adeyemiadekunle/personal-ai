# Personal AI Bot v2

A local-first personal AI agent host daemon and remote-control PWA with AuthN/AuthZ separation, prompt-injection taint tracking, transactional SQLite WAL storage, FTS5 semantic memory, OpenShell sandboxed execution, and action-bound WebAuthn/TOTP step-up approvals.

## Architecture Overview

- **Frontend (PWA)**: React 19, Vite 8, Tailwind CSS v4, TypeScript, with service worker (`public/sw.js`) and web manifest (`public/manifest.webmanifest`).
- **Host Daemon**: Express server (`server.ts`) exposing REST endpoints and real-time Server-Sent Events (`src/server/sse.ts`), plus Web Push notifications (`src/server/notifications/webPush.ts`).
- **Agent Harness**: Powered by `libfx` (`src/server/agent/fxAdapter.ts`) with durable multi-session conversations, mid-turn steering, image/PDF attachments, and selectable Gemini models (`gemini-helium` default, `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen`, `gemini-3.5-flash-lite`).
- **Database**: SQLite in WAL mode (`src/server/db/sqlite.ts`, `src/server/db/migrations.sql`) storing credentials/passkeys, encrypted TOTP secrets, sessions, pending approvals, audit logs, episodic memory, FTS5-indexed semantic memory, chat sessions/messages, workflows, scheduled jobs, live MCP server definitions, and tool tier overrides.

## Security Model

1. **Fail-Closed Policy Engine** (`src/server/security/policyEngine.ts`, `config/risk-policy.json`):
   - Unknown tools default to **Tier 2** (step-up approval required) and `idempotent: false`.
   - **Tier 0**: Read-only tools (e.g., `github.list_*`, `gmail.search_*`, `workspace.read_*`).
   - **Tier 1**: Reversible/draft writes (e.g., `gmail.create_draft`, `github.create_branch`, `workspace.write_*`).
   - **Tier 2**: High-risk actions (e.g., `shell.*`, `gmail.send_*`, `github.merge_*`, `*.delete_*`, computer input).
2. **Prompt-Injection Taint Tracking**:
   - Reading untrusted sources (e.g., GitHub issues/PRs, email messages, browser pages, screenshots) marks the turn as tainted.
   - Tainted turns automatically **block** `shell.*` and `*.delete_*` tools and **escalate** Tier 1 writes to Tier 2.
3. **Action-Bound Step-Up Approvals** (`src/server/security/approvalQueue.ts`):
   - High-risk tool invocations are bound to a SHA-256 hash of their canonicalized arguments and approved via WebAuthn passkeys (`@simplewebauthn/server`) or a rate-limited TOTP fallback.
4. **Sandboxed Shell Execution** (`src/server/tools/shellSandbox.ts`, `config/openshell-policy.yaml`):
   - Uses `@ai-openshell/sdk` with Landlock LSM filesystem confinement, non-root `sandbox` execution, default-deny outbound networking, and strict argv allowlisting (`pwd`, `ls`, `cat`, `git status`, `git diff --stat`).
   - When `OPENSHELL_GATEWAY` is unset, it falls back to a path-confined workspace reader without spawning a host shell.
5. **Resource Allowlists & Host-Only Secrets**:
   - GitHub operations are restricted to `ALLOWED_GITHUB_REPOS`, and workspace/filesystem tools are confined to `ALLOWED_WORKSPACE_DIR`.
   - Integration credentials (`GEMINI_API_KEY`, `GITHUB_MCP_TOKEN`) remain host-side and are never sent to the browser or sandbox.

## Getting Started

### 1. Install dependencies

```bash
bun install
# or: npm install
```

### 2. Configure environment

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

Key environment variables:

| Variable | Description | Default |
| --- | --- | --- |
| `GEMINI_API_KEY` | Gemini API key used server-side by the agent harness | — |
| `HOST` | Bind address (use `127.0.0.1` for local-only + Tailscale) | `0.0.0.0` (`.env.example`: `127.0.0.1`) |
| `PORT` | HTTP server port | `3000` |
| `WEBAUTHN_RP_ID` | Bare hostname (no scheme or port) for passkeys | derived from origin / `localhost` |
| `WEBAUTHN_ORIGIN` | Allowed origin for WebAuthn verification | `http://localhost:3000` |
| `DATA_DIR` | Directory for the SQLite WAL database (`agent.db`) | `./data` |
| `OWNER_PASSCODE` | Optional fixed passcode (omit to enable first-run claim form) | — |
| `SECRET_KEY_HEX` | 32-byte hex key (`openssl rand -hex 32`) for AES-256-GCM TOTP encryption | ephemeral fallback |
| `ALLOWED_GITHUB_REPOS` | Comma-separated GitHub repo allowlist | `owner/personal-ai-bot,owner/fx-workspace` |
| `ALLOWED_WORKSPACE_DIR` | Confined local workspace directory | `./workspace` |
| `FX_MODEL` | Default `libfx` Gemini model | `gemini-helium` |
| `FX_DURABILITY` | Session persistence mode (`local` or `memory`) | `local` |
| `OPENSHELL_GATEWAY` | Optional OpenShell gateway URL for kernel-isolated shell execution | unset (local fallback) |
| `GITHUB_MCP_TOKEN` | Host-only GitHub token for the GitHub connector/MCP | — |

### 3. Run in development

```bash
bun run dev
# or: npm run dev
```

### 4. Build and type-check

```bash
bun run lint   # tsc --noEmit
bun run build  # vite build
```

### 5. Private remote access via Tailscale (optional)

Bind the daemon to `127.0.0.1` and expose it strictly within your Tailscale tailnet (do not use `tailscale funnel`):

```bash
./scripts/tailscale-serve.sh 3000
```

## Project Structure

```text
├── config/
│   ├── mcp-servers.example.json   # Example external MCP server definitions
│   ├── openshell-policy.yaml      # Landlock + default-deny egress sandbox policy
│   └── risk-policy.json           # Fail-closed tool risk tiers & taint escalation rules
├── public/                        # PWA manifest, service worker, static assets
├── scripts/
│   └── tailscale-serve.sh         # Helper to expose localhost over Tailscale Serve
├── skills/                        # Agent safety & workflow skill definitions
│   ├── computer-use-safety/SKILL.md
│   ├── github-safe-ops/SKILL.md
│   └── gmail-draft-first/SKILL.md
├── src/
│   ├── components/                # React UI views (Today, Agent Console, Approvals, Memory, etc.)
│   ├── lib/                       # Client API, WebAuthn helper, Google Workspace utilities
│   ├── server/
│   │   ├── agent/                 # libfx harness adapter & Gemini media helpers
│   │   ├── config/                # Typed environment configuration loader
│   │   ├── connectors/            # GitHub and Google Workspace connectors
│   │   ├── db/                    # SQLite WAL setup & schema migrations
│   │   ├── mcp/                   # Live MCP client & tool registry
│   │   ├── notifications/         # Web Push (VAPID) notifications
│   │   ├── orchestrator/          # Memory manager, scheduler, workflows
│   │   ├── security/              # PolicyEngine, ApprovalQueue, WebAuthn, TOTP fallback
│   │   ├── tools/                 # Guard wrapper, OpenShell shell sandbox, workspace files
│   │   ├── sse.ts                 # Server-Sent Events broadcaster
│   │   └── starterExport.ts       # ZIP starter export generator
│   └── shared/types.ts            # Shared TypeScript contracts
└── server.ts                      # Express daemon entry point
```

## Connectors, MCP, and Skills

- **Built-in Connectors**: GitHub (`src/server/connectors/github.ts`) and Google Workspace (`src/server/connectors/googleWorkspace.ts` for Gmail, Calendar, Drive, and Docs).
- **Live MCP Servers**: Register external MCP endpoints at runtime from the UI (`McpTiersView`) or reference `config/mcp-servers.example.json`.
- **Safety Skills**: `skills/` contains guidance for draft-first Gmail workflows, safe GitHub operations, and sensitive-screen protection during computer use.

## License

Private project (see `package.json`).
