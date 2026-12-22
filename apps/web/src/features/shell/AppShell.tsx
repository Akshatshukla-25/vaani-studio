import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  BauhausMark,
  Button,
  CloseIcon,
  CompactAudioTransport,
  IconButton,
  StatusStamp,
  useAudioTransport,
  type BauhausMarkVariant,
} from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { api, type HealthResponse } from "../../lib/api";

interface NavItem {
  to: string;
  label: string;
  mark: BauhausMarkVariant;
  adminOnly?: boolean;
}

const NAV_ITEMS: readonly NavItem[] = [
  { to: "/studio", label: "Studio", mark: "acoustic-aperture" },
  { to: "/projects", label: "Projects", mark: "quarter-circle" },
  { to: "/voices", label: "Voices", mark: "circle" },
  { to: "/history", label: "History", mark: "solid-bar" },
  { to: "/model-lab", label: "Model Lab", mark: "triangle", adminOnly: true },
  { to: "/account", label: "Account", mark: "grid-cross" },
];

const ROUTE_TITLES: Record<string, string> = {
  "/studio": "SPEECH STUDIO",
  "/projects": "PROJECT WORKSPACES",
  "/voices": "VOICE CATALOG",
  "/history": "GENERATION HISTORY",
  "/model-lab": "ENGINE B MODEL LAB",
  "/account": "ACCOUNT & LEDGER",
};

function resolveRouteLabel(pathname: string): string {
  for (const [prefix, label] of Object.entries(ROUTE_TITLES)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return label;
    }
  }
  return "VAANI STUDIO";
}

function formatCompactNumber(value: number): string {
  return value.toLocaleString("en-US");
}

export function AppShell() {
  const { user, subscription, usage, authMode, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const transport = useAudioTransport();

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let cancelled = false;

    async function fetchHealth() {
      try {
        const res = await api.health();
        if (!cancelled) {
          setHealth(res);
          setHealthError(false);
        }
      } catch {
        if (!cancelled) {
          setHealthError(true);
        }
      }
    }

    void fetchHealth();
    const timer = window.setInterval(fetchHealth, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      navigate("/", { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  const remainingChars = usage?.remainingChars ?? 0;
  const monthlyQuota = usage?.monthlyCharQuota ?? subscription?.monthlyCharQuota ?? 0;
  const quotaLow = monthlyQuota > 0 && remainingChars / monthlyQuota < 0.15;

  const engineDotClass = healthError
    ? "vaani-health-dot--down"
    : health?.status === "ok" && health.checks.kokoroLoaded
      ? "vaani-health-dot--ok"
      : "vaani-health-dot--degraded";

  const engineHealthLabel = healthError
    ? "API UNREACHABLE"
    : health?.checks.kokoroLoaded
      ? "ENGINES READY"
      : health
        ? `API ${health.status.toUpperCase()}`
        : "CHECKING";

  const renderRailLinks = () => (
    <nav aria-label="Studio workspace navigation" className="vaani-shell__rail-nav">
      {NAV_ITEMS.map((item) => {
        const restrictedForUser = item.adminOnly && user?.role !== "ADMIN";
        return (
          <NavLink
            key={item.to}
            to={item.to}
            className="vaani-rail-link"
          >
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.5625rem",
              }}
            >
              <BauhausMark
                variant={item.mark}
                size="sm"
                tone={item.adminOnly ? "blue" : "red"}
              />
              <span>{item.label}</span>
            </span>
            {item.adminOnly ? (
              <StatusStamp
                status={restrictedForUser ? "LOCKED" : "ADMIN"}
                label="ADMIN"
              />
            ) : null}
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="vaani-shell">
      <aside className="vaani-shell__rail" aria-label="Studio sidebar">
        <div>
          <Link to="/" className="vaani-brand-lockup">
            <BauhausMark variant="acoustic-aperture" size="md" tone="red" />
            <span className="vaani-brand-lockup__text">
              <span className="vaani-brand-lockup__title">VAANI / STUDIO</span>
              <span className="vaani-brand-lockup__sub">
                {subscription?.plan ?? "FREE"} WORKSPACE
              </span>
            </span>
          </Link>

          {renderRailLinks()}
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.625rem",
            paddingTop: "1rem",
            borderTop: "1px solid var(--vaani-rule-strong)",
          }}
        >
          <div
            style={{
              padding: "0.625rem 0.75rem",
              border: "1px solid var(--vaani-ink)",
              borderRadius: "var(--vaani-radius-xs)",
              backgroundColor: "var(--vaani-paper)",
              display: "flex",
              flexDirection: "column",
              gap: "0.25rem",
            }}
          >
            <span
              className="vaani-font-mono"
              style={{
                fontSize: "0.625rem",
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "var(--vaani-ink-muted)",
              }}
            >
              Active Identity
            </span>
            <span
              style={{
                fontSize: "0.8125rem",
                fontWeight: 600,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {user?.name || user?.email}
            </span>
            <span
              className="vaani-font-mono"
              style={{
                fontSize: "0.6875rem",
                color: "var(--vaani-ink-muted)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {authMode === "dev_bypass" ? "SANDBOX SESSION" : "OAUTH SESSION"}
            </span>
          </div>

          <Link to="/" style={{ textDecoration: "none" }}>
            <Button variant="outline" size="sm" fullWidth>
              ← Public Showcase
            </Button>
          </Link>
        </div>
      </aside>

      <div className="vaani-shell__workspace">
        <header className="vaani-shell__topbar">
          <div className="vaani-shell__topbar-group">
            <button
              type="button"
              className="vaani-btn vaani-btn--outline vaani-btn--sm vaani-mobile-menu-toggle"
              aria-expanded={mobileMenuOpen}
              aria-label="Toggle studio navigation"
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? "Close" : "Menu"}
            </button>

            <span
              className="vaani-font-mono"
              style={{
                fontSize: "0.75rem",
                fontWeight: 700,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
              }}
            >
              {resolveRouteLabel(location.pathname)}
            </span>
          </div>

          <div className="vaani-shell__topbar-group">
            <div
              className="vaani-quota-pill"
              data-testid="quota-badge"
              title="Remaining monthly synthesis characters"
            >
              <span
                style={{
                  color: quotaLow ? "var(--vaani-red)" : "var(--vaani-ink-muted)",
                  fontWeight: 600,
                }}
              >
                QUOTA
              </span>
              <strong>{formatCompactNumber(remainingChars)}</strong>
              <span style={{ color: "var(--vaani-ink-muted)" }}>
                / {formatCompactNumber(monthlyQuota)} chars
              </span>
            </div>

            <div
              className="vaani-health-pill"
              data-testid="engine-health-badge"
              title={
                health
                  ? `Inference: ${health.checks.inference} | Kokoro loaded: ${String(health.checks.kokoroLoaded)}`
                  : "API health status"
              }
            >
              <span className={`vaani-health-dot ${engineDotClass}`} aria-hidden="true" />
              <span>{engineHealthLabel}</span>
            </div>

            {user ? <StatusStamp status={user.role} /> : null}
            {subscription ? <StatusStamp status={subscription.plan} /> : null}

            <button
              type="button"
              className="vaani-btn vaani-btn--outline vaani-btn--sm vaani-theme-toggle"
              data-testid="shell-theme-toggle"
              aria-pressed={theme === "dark"}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              onClick={toggleTheme}
            >
              <span aria-hidden="true">◐</span>
              <span className="vaani-theme-toggle__label">
                {theme === "dark" ? "Dark" : "Light"}
              </span>
            </button>

            <Button
              variant="outline"
              size="sm"
              loading={loggingOut}
              onClick={() => void handleLogout()}
            >
              Log out
            </Button>
          </div>
        </header>

        {mobileMenuOpen ? (
          <div
            className="vaani-mobile-nav-drawer"
            role="dialog"
            aria-label="Mobile studio menu"
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span
                className="vaani-font-mono"
                style={{ fontSize: "0.75rem", fontWeight: 700 }}
              >
                NAVIGATION
              </span>
              <IconButton
                aria-label="Close navigation menu"
                size="sm"
                variant="ghost"
                icon={<CloseIcon size={14} />}
                onClick={() => setMobileMenuOpen(false)}
              />
            </div>
            {renderRailLinks()}
          </div>
        ) : null}

        <main className="vaani-shell__content">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>

        <CompactAudioTransport
          track={transport.track}
          isPlaying={transport.isPlaying}
          currentTimeSec={transport.currentTimeSec}
          durationSec={transport.durationSec}
          speed={transport.speed}
          position="sticky"
          onTogglePlay={() => transport.togglePlay()}
          onSeek={(sec) => transport.seek(sec)}
          onSpeedChange={(next) => transport.setSpeed(next)}
          onClose={() => transport.stop()}
        />
      </div>
    </div>
  );
}
