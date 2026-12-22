import type { ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { BauhausMark, Button, Panel, StatusStamp } from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";

function AuthResolutionScreen() {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "var(--vaani-paper)",
        padding: "1.5rem",
      }}
    >
      <Panel
        surface="surface"
        border="ink"
        topBarTone="ink"
        indexTag="SESSION CHECK"
        padding="lg"
        style={{ maxWidth: "26rem", width: "100%" }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
          }}
        >
          <BauhausMark variant="acoustic-aperture" size="md" tone="red" />
          <div>
            <p
              className="vaani-font-display"
              style={{ margin: 0, fontWeight: 700, fontSize: "1rem" }}
            >
              Verifying Vaani session...
            </p>
            <p
              className="vaani-font-mono"
              style={{
                margin: "0.25rem 0 0",
                fontSize: "0.75rem",
                color: "var(--vaani-ink-muted)",
              }}
            >
              GET /api/me
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === "loading") {
    return <AuthResolutionScreen />;
  }

  if (status !== "authenticated") {
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return (
      <Navigate
        to={`/login?returnTo=${encodeURIComponent(returnTo)}`}
        replace
      />
    );
  }

  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, status } = useAuth();

  if (status === "loading") {
    return <AuthResolutionScreen />;
  }

  if (!user || user.role !== "ADMIN") {
    return (
      <div style={{ maxWidth: "44rem", margin: "2rem auto" }}>
        <Panel
          surface="surface"
          border="ink"
          topBarTone="red"
          indexTag="HTTP 403"
          padding="lg"
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <BauhausMark variant="triangle" size="md" tone="red" />
              <StatusStamp status="FAILED" label="403 FORBIDDEN" />
              {user ? <StatusStamp status={user.role} /> : null}
            </div>

            <h1
              className="vaani-font-display"
              style={{
                margin: 0,
                fontSize: "1.625rem",
                fontWeight: 700,
                letterSpacing: "-0.02em",
              }}
            >
              ML Operator Admin role required for Model Lab.
            </h1>

            <p
              style={{
                margin: 0,
                fontSize: "0.9375rem",
                lineHeight: 1.55,
                color: "var(--vaani-ink-muted)",
              }}
            >
              Dataset consent governance, Engine B training runs, evaluation
              approval, and production model deployment under{" "}
              <code className="vaani-font-mono">/api/admin/*</code> are
              restricted to accounts with the <code className="vaani-font-mono">ADMIN</code>{" "}
              role. Your active session ({user?.email ?? "unknown"}) carries{" "}
              <code className="vaani-font-mono">{user?.role ?? "USER"}</code>.
            </p>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.625rem" }}>
              <Link to="/studio">
                <Button variant="primary-ink" size="md">
                  Return to Studio
                </Button>
              </Link>
              <Link to="/account">
                <Button variant="outline" size="md">
                  Account &amp; Quota
                </Button>
              </Link>
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  return <>{children}</>;
}
