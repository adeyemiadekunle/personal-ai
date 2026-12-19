function b64urlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function bytesToB64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) {
    bin += String.fromCharCode(b);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator.credentials !== "undefined"
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runPasskeyRegistration(options: any) {
  if (!isWebAuthnSupported()) {
    throw new Error("WebAuthn is not supported in this browser context.");
  }
  const publicKey = {
    ...options,
    challenge: b64urlToBytes(options.challenge),
    user: {
      ...options.user,
      id: b64urlToBytes(options.user.id)
    },
    excludeCredentials: (options.excludeCredentials ?? []).map((c: { id: string }) => ({
      ...c,
      id: b64urlToBytes(c.id)
    }))
  };

  const cred = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Passkey registration was cancelled.");
  const resp = cred.response as AuthenticatorAttestationResponse;

  return {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bytesToB64url(resp.clientDataJSON),
      attestationObject: bytesToB64url(resp.attestationObject),
      transports: typeof resp.getTransports === "function" ? resp.getTransports() : undefined
    },
    clientExtensionResults: cred.getClientExtensionResults()
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runPasskeyAssertion(options: any) {
  if (!isWebAuthnSupported()) {
    throw new Error("WebAuthn is not supported in this browser context.");
  }
  const publicKey = {
    ...options,
    challenge: b64urlToBytes(options.challenge),
    allowCredentials: (options.allowCredentials ?? []).map((c: { id: string }) => ({
      ...c,
      id: b64urlToBytes(c.id)
    }))
  };

  const cred = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Biometric verification was cancelled.");
  const resp = cred.response as AuthenticatorAssertionResponse;

  return {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bytesToB64url(resp.clientDataJSON),
      authenticatorData: bytesToB64url(resp.authenticatorData),
      signature: bytesToB64url(resp.signature),
      userHandle: resp.userHandle ? bytesToB64url(resp.userHandle) : null
    },
    clientExtensionResults: cred.getClientExtensionResults()
  };
}
