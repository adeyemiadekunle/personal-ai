# Skill: Computer Use Safety & Handback

## Purpose
Use Desktop Computer Use strictly as Layer 4 fallback after APIs, MCP, and Browser Automation.

## Rules
1. Never enter passwords, passcodes, 2FA verification codes, recovery keys, or payment card numbers.
2. When `guardWrapper.ts` detects any sensitive pattern (`password`, `2fa`, `1password`, `keychain`, `bank`, `checkout`, `cvv`, etc.), immediately pause and hand control back to the user.
3. Every mutating desktop action (`computer.click`, `computer.type_text`, `computer.keypress`) requires `idempotent: false` and a fresh Tier 2 action-bound WebAuthn biometric assertion or rate-limited TOTP code.
