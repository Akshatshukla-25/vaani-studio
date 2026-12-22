import { useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BauhausMark, Button, SpecTable, StatusStamp } from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";
import { sanitizeReturnTo } from "../../lib/api";
import { SignInPanel } from "./SignInPanel";

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { status } = useAuth();
  const returnTo = sanitizeReturnTo(searchParams.get("returnTo"));

  useEffect(() => {
    if (status === "authenticated") {
      navigate(returnTo, { replace: true });
    }
  }, [status, navigate, returnTo]);

  return (
    <div className="vaani-auth-page">
      <header className="vaani-nav-header">
        <div className="vaani-container vaani-nav-header__inner">
          <Link to="/" className="vaani-brand-lockup">
            <BauhausMark variant="acoustic-aperture" size="md" tone="red" />
            <span className="vaani-brand-lockup__text">
              <span className="vaani-brand-lockup__title">VAANI / STUDIO</span>
              <span className="vaani-brand-lockup__sub">
                SPEECH &amp; ACOUSTIC RESEARCH
              </span>
            </span>
          </Link>

          <Link to="/">
            <Button variant="outline" size="sm">
              ← Back to Showcase
            </Button>
          </Link>
        </div>
      </header>

      <main className="vaani-auth-main">
        <div className="vaani-container">
          <div className="vaani-auth-grid">
            <section
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: "1.5rem",
                padding: "1.75rem",
                border: "1px solid var(--vaani-ink)",
                borderRadius: "var(--vaani-radius-sm)",
                backgroundColor: "var(--vaani-surface)",
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    marginBottom: "1rem",
                  }}
                >
                  <BauhausMark variant="grid-cross" size="sm" tone="blue" />
                  <StatusStamp status="OWASP OAUTH 2.0" />
                  <StatusStamp status="SHA-256 SESSION" />
                </div>

                <h1
                  className="vaani-font-display"
                  style={{
                    margin: 0,
                    fontSize: "clamp(2rem, 3.4vw, 2.875rem)",
                    fontWeight: 700,
                    lineHeight: 1.02,
                    letterSpacing: "-0.03em",
                  }}
                >
                  Studio access, verified by design.
                </h1>

                <p
                  style={{
                    margin: "1rem 0 0",
                    fontSize: "0.9375rem",
                    lineHeight: 1.6,
                    color: "var(--vaani-ink-muted)",
                    maxWidth: "48ch",
                  }}
                >
                  Authenticate via Google or GitHub OAuth 2.0 with S256 PKCE, or
                  use the seeded local sandbox personas during development to
                  explore Creator Projects and Admin Model Lab governance.
                </p>
              </div>

              <SpecTable
                title="Session Security Contract"
                indexTag="AUTH-SPEC"
                dense
                rows={[
                  {
                    key: "cookie",
                    label: "Session Transport",
                    value: "HttpOnly · SameSite=Lax · SHA-256 hashed server token",
                  },
                  {
                    key: "pkce",
                    label: "OAuth Flow",
                    value: "Authorization Code + PKCE S256 + HMAC state cookie",
                  },
                  {
                    key: "linking",
                    label: "Account Isolation",
                    value: "Verified email required · No cross-provider auto-link",
                  },
                  {
                    key: "redirect",
                    label: "Post-Login Target",
                    value: returnTo,
                  },
                ]}
              />
            </section>

            <section aria-label="Sign-in options">
              <SignInPanel
                returnTo={returnTo}
                onAuthenticated={(destination) => {
                  navigate(destination, { replace: true });
                }}
              />
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
