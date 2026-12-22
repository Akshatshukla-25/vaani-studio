import { useState } from "react";
import { Badge, Button, Panel, StatusStamp, ToastBanner } from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";
import { sanitizeReturnTo } from "../../lib/api";

export interface SignInPanelProps {
  returnTo?: string;
  onAuthenticated?: (destination: string) => void;
}

const SANDBOX_PERSONAS: Record<
  string,
  { label: string; role: string; quotaNote: string }
> = {
  "creator@vaani.studio": {
    label: "Creator — creator@vaani.studio",
    role: "USER",
    quotaNote: "CREATOR · 250,000 chars/mo",
  },
  "admin@vaani.studio": {
    label: "ML Operator Admin — admin@vaani.studio",
    role: "ADMIN",
    quotaNote: "ENTERPRISE · 2,000,000 chars/mo · Model Lab",
  },
};

export function SignInPanel({
  returnTo = "/studio",
  onAuthenticated,
}: SignInPanelProps) {
  const {
    providers,
    providersLoading,
    devLogin,
    startOAuth,
    error,
    clearError,
  } = useAuth();
  const [pendingAccount, setPendingAccount] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const safeDestination = sanitizeReturnTo(returnTo);
  const googleReady = Boolean(providers?.google);
  const githubReady = Boolean(providers?.github);
  const sandboxAccounts = providers?.devSandboxAccounts?.length
    ? providers.devSandboxAccounts
    : ["creator@vaani.studio", "admin@vaani.studio"];

  const handleSandboxSignIn = async (email: string) => {
    setLocalError(null);
    clearError();
    setPendingAccount(email);
    try {
      await devLogin(email);
      onAuthenticated?.(safeDestination);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : "Unable to complete sandbox sign-in. Ensure API and PostgreSQL are running.",
      );
    } finally {
      setPendingAccount(null);
    }
  };

  const activeError = localError ?? error;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {activeError ? (
        <ToastBanner
          tone="error"
          title="Authentication Error"
          message={activeError}
          onDismiss={() => {
            setLocalError(null);
            clearError();
          }}
        />
      ) : null}

      <Panel
        surface="surface"
        border="ink"
        topBarTone="blue"
        indexTag="OAUTH 2.0 + PKCE"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <div>
            <h3
              className="vaani-font-display"
              style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
            >
              Enterprise Identity Providers
            </h3>
            <p
              style={{
                margin: "0.25rem 0 0",
                fontSize: "0.8125rem",
                color: "var(--vaani-ink-muted)",
                lineHeight: 1.45,
              }}
            >
              Authorization Code + S256 PKCE with server-side SHA-256 session
              cookies. Cross-provider auto-linking is disabled by policy.
            </p>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.625rem",
              marginTop: "0.25rem",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
                flexWrap: "wrap",
              }}
            >
              <Button
                variant="outline"
                size="md"
                fullWidth
                disabled={providersLoading || !googleReady || pendingAccount !== null}
                onClick={() => startOAuth("google", safeDestination)}
                rightIcon={
                  <Badge tone={googleReady ? "green" : "neutral"} variant="tinted">
                    {providersLoading
                      ? "CHECKING"
                      : googleReady
                        ? "CONFIGURED"
                        : "NOT CONFIGURED"}
                  </Badge>
                }
              >
                Continue with Google
              </Button>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
                flexWrap: "wrap",
              }}
            >
              <Button
                variant="outline"
                size="md"
                fullWidth
                disabled={providersLoading || !githubReady || pendingAccount !== null}
                onClick={() => startOAuth("github", safeDestination)}
                rightIcon={
                  <Badge tone={githubReady ? "green" : "neutral"} variant="tinted">
                    {providersLoading
                      ? "CHECKING"
                      : githubReady
                        ? "CONFIGURED"
                        : "NOT CONFIGURED"}
                  </Badge>
                }
              >
                Continue with GitHub
              </Button>
            </div>
          </div>

          {!providersLoading && !googleReady && !githubReady ? (
            <p
              className="vaani-font-mono"
              style={{
                margin: 0,
                fontSize: "0.6875rem",
                color: "var(--vaani-ink-muted)",
              }}
            >
              OAuth buttons stay gated until GOOGLE_CLIENT_ID / GITHUB_CLIENT_ID
              and secrets are configured in .env.
            </p>
          ) : null}
        </div>
      </Panel>

      {providers?.devSandboxEnabled ? (
        <Panel
          surface="paper"
          border="ink"
          topBarTone="yellow"
          indexTag="DEV SANDBOX"
          padding="md"
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            <div>
              <h3
                className="vaani-font-display"
                style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
              >
                Local Studio Sandbox
              </h3>
              <p
                style={{
                  margin: "0.25rem 0 0",
                  fontSize: "0.8125rem",
                  color: "var(--vaani-ink-muted)",
                  lineHeight: 1.45,
                }}
              >
                Active in non-production environments with{" "}
                <code className="vaani-font-mono">DEV_AUTH_BYPASS=true</code>.
                Issues a real HttpOnly session cookie for seeded accounts.
              </p>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}>
              {sandboxAccounts.map((email) => {
                const persona = SANDBOX_PERSONAS[email] ?? {
                  label: email,
                  role: email.startsWith("admin") ? "ADMIN" : "USER",
                  quotaNote: "Seeded Sandbox Account",
                };
                const isBusy = pendingAccount === email;
                const isAdmin = persona.role === "ADMIN";

                return (
                  <div
                    key={email}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.375rem",
                      padding: "0.75rem",
                      border: "1px solid var(--vaani-ink)",
                      borderRadius: "var(--vaani-radius-xs)",
                      backgroundColor: "var(--vaani-surface)",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <StatusStamp status={persona.role} />
                      <span
                        className="vaani-font-mono"
                        style={{
                          fontSize: "0.6875rem",
                          color: "var(--vaani-ink-muted)",
                        }}
                      >
                        {persona.quotaNote}
                      </span>
                    </div>
                    <Button
                      variant={isAdmin ? "primary-ink" : "primary-red"}
                      size="md"
                      fullWidth
                      loading={isBusy}
                      loadingLabel="Issuing session..."
                      disabled={pendingAccount !== null && !isBusy}
                      onClick={() => void handleSandboxSignIn(email)}
                    >
                      {persona.label}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
