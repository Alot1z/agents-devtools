# Docker, Kiri and headless deployment

`agents-devtools` ships a standalone HTTP server for machines without Electron.
The image is standard Docker Engine API, so the same image and compose file run
on Kiri, Docker Desktop, Colima, Podman's Docker-compatible API and a remote
Docker host.

## Why Kiri is the recommended runtime

[Kiri](https://runkiri.com) is a small container engine for macOS, Windows and
Linux that speaks the Docker Engine API. It bundles `docker`, Compose and
buildx, supports bind mounts, healthchecks, `depends_on: service_healthy` and
Compose projects, and does not require Docker Desktop.

Kiri is a runtime, **not a harness**. It does not add a session source to the
app; it only runs the container. The app still reads the same local stores and
still labels every source honestly.

## Kiri quick start

```bash
# macOS
brew install --cask libracoder/kiri/kiri

# Linux (systemd)
curl -fsSL https://runkiri.com/install.sh | bash

# Windows: download Kiri from https://runkiri.com/download

docker context use kiri
docker compose up --build
```

Open <http://localhost:3456>. Compose, the Dockerfile, bind mounts and the
healthcheck need no Kiri-specific changes. If you already use another Docker
engine, skip `docker context use kiri` and run the same compose command.

To confirm which engine serves the current context:

```bash
docker context show
docker version
```

## What compose mounts

Every mount is read-only. Docker creates an empty host directory when a path
does not exist. Remove mounts you do not use, or set the matching `*_DIR`
variable in a `.env` file next to `docker-compose.yml`.

| Source | Container root | Kind |
|---|---|---|
| `CLAUDE_DIR` (default `~/.claude`) | `/data/.claude` | Claude Code reader |
| `CODEX_DIR` (default `~/.codex`) | `/data/.codex` | Codex CLI reader |
| `CHAT_ON_STEROIDS_DIR` | `/data/chat-on-steroids` | Chat On Steroids reader |
| `CURSOR_DIR` | `/data/cursor` | Detection probe |
| `CLINE_DIR` | `/data/cline` | Detection probe |
| `ROO_DIR` | `/data/roo` | Detection probe |
| `GOOSE_DIR` | `/data/goose` | Detection probe |
| `COPILOT_DIR` | `/data/copilot` | Detection probe |
| `QWEN_DIR` | `/data/qwen` | Detection probe |
| `KIMI_DIR` | `/data/kimi` | Detection probe |
| `OPENHANDS_DIR` | `/data/openhands` | Detection probe |
| `ANTIGRAVITY_DIR` | `/data/antigravity` | Detection probe |
| `WINDSURF_DIR` | `/data/windsurf` | Detection probe |

The compose defaults for the three readers match the desktop app's standard
locations. The Chat On Steroids reader accepts `CHAT_ON_STEROIDS_HOME`; the
retired home variable is used only as a one-time migration source, so an
existing desktop store is copied forward without being deleted.

## Environment

| Variable | Default in image | Meaning |
|---|---|---|
| `CLAUDE_ROOT` | `/data/.claude` | Claude data directory |
| `CODEX_HOME` | `/data/.codex` | Codex rollout root |
| `CHAT_ON_STEROIDS_HOME` | `/data/chat-on-steroids` | Chat On Steroids desktop store |
| `HOST` | `0.0.0.0` | Bind address inside the container |
| `PORT` | `3456` | Listen port inside the container |
| `CORS_ORIGIN` | `*` | Standalone CORS policy |

The standalone server has no telemetry, auto-updater or outbound calls of its
own. Use `network_mode: none` (compose) or `--network none` (docker run) when
you want to make that structural.

## Health and logs

The image declares:

```text
GET /api/version  -> current app version
```

The healthcheck polls that route every 30 seconds. Inspect it with:

```bash
docker compose ps
docker inspect --format '{{json .State.Health}}' "$(docker compose ps -q agents-devtools)"
docker compose logs -f agents-devtools
```

If the container is healthy but Settings shows no projects, check that the host
path in the corresponding `*_DIR` variable exists and contains the expected
store. Detection-only rows can be present with zero projects by design; they
prove a root exists, not that a reader can parse it.

## Security posture

- The image runs as the non-root `node` user.
- `no-new-privileges` is set and all Linux capabilities are dropped in compose.
- Harness mounts are read-only.
- Session data never leaves the machine; the only optional network feature is
  the Electron updater, which is absent from the standalone server.
- Do not publish port `3456` to an untrusted network. The server is a local
  inspection tool, not a multi-tenant service, and it has no authentication.

## Building without Compose

```bash
docker build -t agents-devtools .
docker run --rm -p 3456:3456 \
  -v "$HOME/.claude:/data/.claude:ro" \
  -v "$HOME/.codex:/data/.codex:ro" \
  -v "$CHAT_ON_STEROIDS_DIR:/data/chat-on-steroids:ro" \
  -e CHAT_ON_STEROIDS_HOME=/data/chat-on-steroids \
  agents-devtools
```

`CHAT_ON_STEROIDS_DIR` should be the path shown by Settings → Harnesses for the
Chat On Steroids row on the host. The compose defaults already cover the
standard desktop locations.

## Scope and current limits

- The image contains only the standalone server and renderer; it does not run
  Electron, an SSH client or a desktop file picker.
- SSH contexts are unavailable in standalone mode; only the container's
  mounted local roots are read.
- Detection probes for Cursor, Cline, Roo Code, Goose, Copilot CLI, Qwen Code,
  Kimi Code, OpenHands, Antigravity, Windsurf, Gemini CLI, Continue, OpenCode
  and DeepSeek Harness are shallow root checks. They do not make those formats
  readable and do not create projects.
- Docker Desktop, Colima and Kiri were not all exercised on this machine. The
  compose file and Dockerfile are standard Engine API/compose definitions; the
  repository's CI and local checks cover the app, not every third-party runtime.
