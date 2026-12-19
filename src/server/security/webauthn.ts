import crypto from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON
} from "@simplewebauthn/server";
import type { PasskeyRecord, PendingApproval } from "../../shared/types.ts";
import type { AgentDatabase } from "../db/sqlite.ts";
import { buildActionChallengeBytes } from "./approvalQueue.ts";

interface ChallengeEntry {
  expectedChallenge: string;
  label?: string;
  expiresAt: number;
}

export class WebAuthnManager {
  private readonly regChallenges = new Map<string, ChallengeEntry>();
  private readonly loginChallenges = new Map<string, ChallengeEntry>();
  private readonly rpID: string;
  private readonly rpName: string;
  private readonly origin: string;
  private readonly db: AgentDatabase;

  constructor(rpID: string, rpName: string, origin: string, db: AgentDatabase) {
    this.rpID = rpID;
    this.rpName = rpName;
    this.origin = origin;
    this.db = db;
  }

  private resolveEffectiveOrigin(requestOrigin?: string): { rpID: string; origin: string } {
    if (requestOrigin) {
      try {
        const parsed = new URL(requestOrigin);
        if (parsed.protocol === "https:" || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
          return { rpID: parsed.hostname, origin: parsed.origin };
        }
      } catch {
        // fallback to configured origin
      }
    }
    return { rpID: this.rpID, origin: this.origin };
  }

  async createRegistrationOptions(deviceLabel: string, requestOrigin?: string) {
    const existing = this.db.listPasskeys();
    const { rpID } = this.resolveEffectiveOrigin(requestOrigin);
    const userID = crypto.createHash("sha256").update("personal-ai-bot-owner").digest();
    const userIdBytes = new Uint8Array(new ArrayBuffer(userID.byteLength));
    userIdBytes.set(userID);

    const options = await generateRegistrationOptions({
      rpName: this.rpName,
      rpID,
      userName: "owner",
      userDisplayName: "Personal Bot Owner",
      userID: userIdBytes,
      attestationType: "none",
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required"
      },
      excludeCredentials: existing.map((pk) => ({
        id: pk.id,
        transports: pk.transports as AuthenticatorTransport[] | undefined
      }))
    });

    const handle = crypto.randomUUID();
    this.regChallenges.set(handle, {
      expectedChallenge: options.challenge,
      label: deviceLabel,
      expiresAt: Date.now() + 120_000
    });

    return { handle, options };
  }

  async verifyRegistration(
    handle: string,
    response: RegistrationResponseJSON,
    requestOrigin?: string
  ): Promise<PasskeyRecord> {
    const entry = this.regChallenges.get(handle);
    this.regChallenges.delete(handle);
    if (!entry || Date.now() > entry.expiresAt) {
      throw new Error("Registration challenge missing or expired.");
    }

    const { rpID, origin } = this.resolveEffectiveOrigin(requestOrigin);
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: entry.expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true
    });

    if (!verification.verified || !verification.registrationInfo) {
      throw new Error("Passkey registration verification failed.");
    }

    const { credential } = verification.registrationInfo;
    const record: PasskeyRecord = {
      id: credential.id,
      label: entry.label || "Registered Device",
      publicKeyBase64: Buffer.from(credential.publicKey).toString("base64url"),
      counter: credential.counter,
      transports: credential.transports,
      createdAt: Date.now()
    };
    this.db.savePasskey(record);
    return record;
  }

  async createLoginOptions(requestOrigin?: string) {
    const passkeys = this.db.listPasskeys();
    if (passkeys.length === 0) {
      throw new Error("No passkeys enrolled yet.");
    }
    const { rpID } = this.resolveEffectiveOrigin(requestOrigin);

    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      allowCredentials: passkeys.map((pk) => ({
        id: pk.id,
        transports: pk.transports as AuthenticatorTransport[] | undefined
      }))
    });

    const handle = crypto.randomUUID();
    this.loginChallenges.set(handle, {
      expectedChallenge: options.challenge,
      expiresAt: Date.now() + 120_000
    });
    return { handle, options };
  }

  async verifyLogin(
    handle: string,
    response: AuthenticationResponseJSON,
    requestOrigin?: string
  ): Promise<PasskeyRecord> {
    const entry = this.loginChallenges.get(handle);
    this.loginChallenges.delete(handle);
    if (!entry || Date.now() > entry.expiresAt) {
      throw new Error("Login challenge missing or expired.");
    }

    const passkey = this.db.getPasskey(response.id);
    if (!passkey) {
      throw new Error("Unknown passkey credential.");
    }

    const { rpID, origin } = this.resolveEffectiveOrigin(requestOrigin);
    const keyBuf = Buffer.from(passkey.publicKeyBase64, "base64url");
    const pubKeyBytes = new Uint8Array(new ArrayBuffer(keyBuf.byteLength));
    pubKeyBytes.set(keyBuf);

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: entry.expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.id,
        publicKey: pubKeyBytes,
        counter: passkey.counter,
        transports: passkey.transports as AuthenticatorTransport[] | undefined
      }
    });

    if (verification.verified) {
      this.db.updatePasskeyCounter(passkey.id, verification.authenticationInfo.newCounter);
      return passkey;
    }
    throw new Error("Passkey login verification failed.");
  }

  async createStepUpOptions(pending: PendingApproval, requestOrigin?: string) {
    const passkeys = this.db.listPasskeys();
    if (passkeys.length === 0) {
      throw new Error("No passkeys enrolled for step-up authentication.");
    }
    const { rpID } = this.resolveEffectiveOrigin(requestOrigin);

    return generateAuthenticationOptions({
      rpID,
      challenge: buildActionChallengeBytes(pending),
      userVerification: "required",
      allowCredentials: passkeys.map((pk) => ({
        id: pk.id,
        transports: pk.transports as AuthenticatorTransport[] | undefined
      }))
    });
  }

  async verifyStepUp(
    pending: PendingApproval,
    response: AuthenticationResponseJSON,
    requestOrigin?: string
  ): Promise<boolean> {
    if (Date.now() > pending.expiresAt) return false;
    const passkey = this.db.getPasskey(response.id);
    if (!passkey) return false;

    const { rpID, origin } = this.resolveEffectiveOrigin(requestOrigin);
    const expectedChallenge = Buffer.from(buildActionChallengeBytes(pending)).toString("base64url");
    const keyBuf = Buffer.from(passkey.publicKeyBase64, "base64url");
    const pubKeyBytes = new Uint8Array(new ArrayBuffer(keyBuf.byteLength));
    pubKeyBytes.set(keyBuf);

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.id,
        publicKey: pubKeyBytes,
        counter: passkey.counter,
        transports: passkey.transports as AuthenticatorTransport[] | undefined
      }
    });

    if (verification.verified) {
      this.db.updatePasskeyCounter(passkey.id, verification.authenticationInfo.newCounter);
      return true;
    }
    return false;
  }
}
