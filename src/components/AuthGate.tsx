import React, { useState } from "react";
import { Fingerprint, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { apiFetch, setSessionToken } from "../lib/api";
import { isWebAuthnSupported, runPasskeyAssertion } from "../lib/webauthnClient";
import type { AuthStatus } from "../shared/types";
import { Button, Card, CardContent, Input, Label, Separator } from "./ui";

interface AuthGateProps {
  status: AuthStatus;
  onAuthenticated: (deviceLabel: string) => void;
}

export function AuthGate({ status, onAuthenticated }: AuthGateProps) {
  const [deviceLabel, setDeviceLabel] = useState("My Device");
  const [passcode, setPasscode] = useState("");
  const [confirmPasscode, setConfirmPasscode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isFirstRunClaim = !status.claimed && !status.hasEnvPasscode;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isFirstRunClaim && passcode !== confirmPasscode) {
      setError("Passcodes do not match.");
      return;
    }

    setLoading(true);
    try {
      if (isFirstRunClaim) {
        const res = await apiFetch<{ ok: boolean; token: string; deviceLabel: string }>(
          "/api/auth/claim",
          {
            method: "POST",
            body: JSON.stringify({ passcode, deviceLabel })
          }
        );
        setSessionToken(res.token);
        onAuthenticated(res.deviceLabel);
      } else {
        const res = await apiFetch<{ ok: boolean; token: string; deviceLabel: string }>(
          "/api/auth/login/passcode",
          {
            method: "POST",
            body: JSON.stringify({ passcode, deviceLabel })
          }
        );
        setSessionToken(res.token);
        onAuthenticated(res.deviceLabel);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setLoading(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      const opt = await apiFetch<{ handle: string; options: unknown }>(
        "/api/auth/login/webauthn/options",
        { method: "POST" }
      );
      const assertion = await runPasskeyAssertion(opt.options);
      const ver = await apiFetch<{ ok: boolean; token: string; deviceLabel: string }>(
        "/api/auth/login/webauthn/verify",
        {
          method: "POST",
          body: JSON.stringify({ handle: opt.handle, response: assertion })
        }
      );
      setSessionToken(ver.token);
      onAuthenticated(ver.deviceLabel);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Passkey sign-in unavailable. Use your passcode instead."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center p-6 bg-background">
      <Card className="w-full max-w-sm rounded-2xl shadow-sm">
        <CardContent className="p-7">
          <div className="flex flex-col items-center text-center mb-6">
            <div className="w-11 h-11 rounded-xl bg-primary text-primary-foreground flex items-center justify-center mb-3">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-bold tracking-tight text-foreground">
              Personal AI
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {isFirstRunClaim
                ? "Create a passcode to get started."
                : "Enter your passcode to unlock."}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {isFirstRunClaim && (
              <div className="space-y-1.5">
                <Label htmlFor="device-label">Device name</Label>
                <Input
                  id="device-label"
                  type="text"
                  value={deviceLabel}
                  onValueChange={(val) => setDeviceLabel(val)}
                  placeholder="e.g. MacBook Pro"
                  className="h-10"
                  required
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="owner-passcode">Passcode</Label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  id="owner-passcode"
                  type="password"
                  value={passcode}
                  onValueChange={(val) => setPasscode(val)}
                  placeholder={isFirstRunClaim ? "At least 6 characters" : "Enter passcode"}
                  minLength={6}
                  className="h-10 pl-10"
                  required
                  autoFocus
                />
              </div>
            </div>

            {isFirstRunClaim && (
              <div className="space-y-1.5">
                <Label htmlFor="confirm-passcode">Confirm passcode</Label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    id="confirm-passcode"
                    type="password"
                    value={confirmPasscode}
                    onValueChange={(val) => setConfirmPasscode(val)}
                    placeholder="Re-enter passcode"
                    minLength={6}
                    className="h-10 pl-10"
                    required
                  />
                </div>
              </div>
            )}

            {error && (
              <p className="text-xs text-destructive" role="alert">
                {error}
              </p>
            )}

            <Button type="submit" disabled={loading} size="lg" className="w-full">
              {loading ? "Signing in…" : isFirstRunClaim ? "Continue" : "Unlock"}
            </Button>
          </form>

          {!isFirstRunClaim && status.passkeysCount > 0 && isWebAuthnSupported() && (
            <div className="mt-4 space-y-4">
              <Separator />
              <Button
                variant="outline"
                size="lg"
                onClick={() => void handlePasskeyLogin()}
                disabled={loading}
                className="w-full"
              >
                <Fingerprint className="w-4 h-4" />
                Use Passkey
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
