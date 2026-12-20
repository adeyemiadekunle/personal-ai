#!/usr/bin/env bash
set -euo pipefail

PORT="${1:-3000}"

echo "Exposing http://127.0.0.1:${PORT} strictly inside your private Tailscale tailnet..."
echo "Do NOT use 'tailscale funnel', which exposes the service to the public internet."
tailscale serve "${PORT}"
tailscale serve status
