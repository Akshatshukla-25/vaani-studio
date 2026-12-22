import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion, useScroll, useSpring } from "framer-motion";
import { BauhausMark, Button, StatusStamp } from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";
import { useSmoothScroll } from "../../context/SmoothScrollProvider";
import { useTheme } from "../../context/ThemeContext";
import { api, type HealthResponse } from "../../lib/api";
import { SignInModal } from "../auth";
import {
  AuditionConsole,
  type ConsoleVoiceSelection,
} from "./AuditionConsole";
import { EngineBlueprintSection } from "./EngineBlueprintSection";
import { GovernanceAndTiersSection } from "./GovernanceAndTiersSection";
import { MultilingualMatrixSection } from "./MultilingualMatrixSection";
import { WorkflowSection } from "./WorkflowSection";

const HERO_STATS = [
  { figure: "59", label: "voices" },
  { figure: "9", label: "languages" },
  { figure: "82M", label: "Kokoro model" },
  { figure: "24 kHz", label: "audio" },
] as const;

export function LandingPage() {
  const { status, user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { scrollTo } = useSmoothScroll();
  const { scrollYProgress } = useScroll();
  const progressScaleX = useSpring(scrollYProgress, {
    stiffness: 260,
    damping: 32,
    restDelta: 0.001,
  });

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [consoleLive, setConsoleLive] = useState(false);
  const [consoleSelection, setConsoleSelection] =
    useState<ConsoleVoiceSelection | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .health()
      .then((res) => {
        if (!cancelled) setHealth(res);
      })
      .catch(() => {
        // Silent fallback when API is offline during static preview
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isAuthenticated = status === "authenticated" && Boolean(user);

  const handleSectionAnchor = (
    e: React.MouseEvent<HTMLAnchorElement>,
    selector: string,
  ) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    scrollTo(selector);
  };

  return (
    <div className="vaani-landing-root">
      <header className="vaani-nav-header">
        <motion.div
          className="vaani-scroll-progress"
          style={{ scaleX: progressScaleX }}
          aria-hidden="true"
        />

        <div className="vaani-gutter vaani-nav-header__inner">
          <Link to="/" className="vaani-brand-lockup">
            <BauhausMark variant="acoustic-aperture" size="md" tone="red" />
            <span className="vaani-brand-lockup__text">
              <span className="vaani-brand-lockup__title">VAANI / STUDIO</span>
              <span className="vaani-brand-lockup__sub">
                SPEECH SYNTHESIS &amp; MODEL LAB
              </span>
            </span>
          </Link>

          <nav className="vaani-nav-links" aria-label="Primary sections">
            <a
              href="#studio"
              className="vaani-nav-link"
              onClick={(e) => handleSectionAnchor(e, "#studio")}
            >
              Studio
            </a>
            <a
              href="#voices"
              className="vaani-nav-link"
              onClick={(e) => handleSectionAnchor(e, "#voices")}
            >
              Voices
            </a>
            <a
              href="#engines"
              className="vaani-nav-link"
              onClick={(e) => handleSectionAnchor(e, "#engines")}
            >
              Engines
            </a>
            <a
              href="#governance"
              className="vaani-nav-link"
              onClick={(e) => handleSectionAnchor(e, "#governance")}
            >
              Governance
            </a>
          </nav>

          <div className="vaani-nav-actions">
            <button
              type="button"
              className="vaani-btn vaani-btn--outline vaani-btn--sm vaani-theme-toggle"
              data-testid="theme-toggle"
              aria-pressed={theme === "dark"}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              onClick={toggleTheme}
            >
              <span aria-hidden="true">◐</span>
              <span className="vaani-theme-toggle__label">
                {theme === "dark" ? "Dark" : "Light"}
              </span>
            </button>

            {isAuthenticated ? (
              <Link to="/projects" className="vaani-nav-desktop-only">
                <Button variant="outline" size="sm">
                  MY PROJECTS
                </Button>
              </Link>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="vaani-nav-desktop-only"
                onClick={() => setSignInOpen(true)}
              >
                SIGN IN
              </Button>
            )}

            <Link to="/studio">
              <Button variant="primary-red" size="sm">
                OPEN STUDIO ↗
              </Button>
            </Link>

            <button
              type="button"
              className="vaani-btn vaani-btn--outline vaani-btn--sm vaani-mobile-menu-toggle"
              aria-expanded={mobileMenuOpen}
              aria-label="Toggle navigation menu"
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? "Close" : "Menu"}
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <div className="vaani-mobile-nav-drawer">
            <a
              href="#studio"
              className="vaani-nav-link"
              onClick={(e) => handleSectionAnchor(e, "#studio")}
            >
              Studio
            </a>
            <a
              href="#voices"
              className="vaani-nav-link"
              onClick={(e) => handleSectionAnchor(e, "#voices")}
            >
              Voices
            </a>
            <a
              href="#engines"
              className="vaani-nav-link"
              onClick={(e) => handleSectionAnchor(e, "#engines")}
            >
              Engines
            </a>
            <a
              href="#governance"
              className="vaani-nav-link"
              onClick={(e) => handleSectionAnchor(e, "#governance")}
            >
              Governance
            </a>
            {isAuthenticated ? (
              <Link
                to="/projects"
                className="vaani-nav-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                My Projects
              </Link>
            ) : (
              <Link
                to="/login"
                className="vaani-nav-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                Sign In
              </Link>
            )}
          </div>
        ) : null}
      </header>

      <main>
        <section id="studio" className="vaani-hero-band vaani-gutter">
          <div className="vaani-hero-grid">
            <div>
              <div className="vaani-hero-index-bar">
                <span className="vaani-tag" style={{ marginBottom: 0 }}>
                  SPEECH SYSTEM 01
                </span>
                <StatusStamp
                  status={health?.checks.kokoroLoaded ? "DEPLOYED" : "ENGINE_A"}
                  label={
                    health?.checks.kokoroLoaded
                      ? "24 KHZ RUNTIME ACTIVE"
                      : "BAUHAUS ACOUSTIC LAB"
                  }
                />
              </div>

              <motion.h1
                className="vaani-hero-headline"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
              >
                Words into sound.
              </motion.h1>

              <p className="vaani-hero-subheadline">
                A studio for speech, voices, and language.
              </p>

              <p className="vaani-hero-body">
                Vaani pairs Kokoro-82M multilingual synthesis and Aniflow
                weighted speaker blends with consent-verified Engine B
                fine-tuning—built for narrative studios, editorial rooms, and
                acoustic research.
              </p>

              <div className="vaani-hero-cta-row">
                <Link to="/studio">
                  <Button variant="primary-red" size="lg">
                    GENERATE AUDIO ↗
                  </Button>
                </Link>
                <Link to="/projects">
                  <Button variant="outline" size="lg">
                    MY PROJECTS
                  </Button>
                </Link>
                {!isAuthenticated ? (
                  <Link to="/login">
                    <Button variant="ghost" size="lg">
                      Sign in / Sandbox
                    </Button>
                  </Link>
                ) : null}
              </div>

              {/* Signature Bauhaus 3-Shape Acoustic Artwork (#art from Vaani Studio.html) */}
              <svg
                id="art"
                viewBox="0 0 400 200"
                className={
                  consoleLive ? "vaani-hero-art live" : "vaani-hero-art"
                }
                role="img"
                aria-label="Bauhaus acoustic geometry — Cobalt monolith, Vermilion aperture, Ochre arch"
              >
                <rect width="120" height="200" fill="#3158A6" />
                <circle cx="220" cy="100" r="100" fill="#D13C32" />
                <path
                  d="M320 200V0a80 100 0 0 1 80 100v100z"
                  fill="#E5B82D"
                />
                <g fill="none" stroke="#F4EBD9" strokeWidth="6">
                  <circle className="vaani-hero-art__ring" cx="220" cy="100" r="30" />
                  <circle
                    className="vaani-hero-art__ring"
                    cx="220"
                    cy="100"
                    r="55"
                    style={{ animationDelay: "0.1s" }}
                  />
                  <circle
                    className="vaani-hero-art__ring"
                    cx="220"
                    cy="100"
                    r="80"
                    style={{ animationDelay: "0.2s" }}
                  />
                </g>
              </svg>
            </div>

            <AuditionConsole
              health={health}
              externalSelection={consoleSelection}
              onLiveChange={setConsoleLive}
            />
          </div>
        </section>

        <section
          className="vaani-stats vaani-gutter"
          aria-label="Platform scale specifications"
        >
          {HERO_STATS.map((stat) => (
            <div key={stat.label} className="vaani-stats__cell">
              <strong className="vaani-stats__figure">{stat.figure}</strong>
              <span className="vaani-stats__label">{stat.label}</span>
            </div>
          ))}
        </section>

        <WorkflowSection />

        <MultilingualMatrixSection
          onSelectForConsole={(selection) =>
            setConsoleSelection({ ...selection, nonce: Date.now() })
          }
        />

        <EngineBlueprintSection />

        <GovernanceAndTiersSection />
      </main>

      <footer className="vaani-footer vaani-footer--cobalt vaani-gutter">
        <div className="vaani-footer-monumental">
          <div className="vaani-footer-monumental__lead">
            <h2 className="vaani-footer-display">Form. Function. Sound.</h2>
            <p className="vaani-footer-sub">
              VAANI / STUDIO · Multilingual Speech Synthesis, Multi-Cast
              Production &amp; Engine B Acoustic Lab
            </p>
          </div>

          <div className="vaani-footer-links-cols">
            <div>
              <h3 className="vaani-footer__heading">Architecture</h3>
              <ul className="vaani-footer__list">
                <li>
                  <a
                    href="#studio"
                    className="vaani-footer__link"
                    onClick={(e) => handleSectionAnchor(e, "#studio")}
                  >
                    Speech System 01
                  </a>
                </li>
                <li>
                  <a
                    href="#voices"
                    className="vaani-footer__link"
                    onClick={(e) => handleSectionAnchor(e, "#voices")}
                  >
                    Multilingual Matrix
                  </a>
                </li>
                <li>
                  <a
                    href="#engines"
                    className="vaani-footer__link"
                    onClick={(e) => handleSectionAnchor(e, "#engines")}
                  >
                    Engine A &amp; Engine B
                  </a>
                </li>
                <li>
                  <a
                    href="#governance"
                    className="vaani-footer__link"
                    onClick={(e) => handleSectionAnchor(e, "#governance")}
                  >
                    Security &amp; Governance
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="vaani-footer__heading">Studio Routes</h3>
              <ul className="vaani-footer__list">
                <li>
                  <Link to="/studio" className="vaani-footer__link">
                    Studio Workspace
                  </Link>
                </li>
                <li>
                  <Link to="/projects" className="vaani-footer__link">
                    Projects &amp; Casts
                  </Link>
                </li>
                <li>
                  <Link to="/voices" className="vaani-footer__link">
                    Voice Catalog
                  </Link>
                </li>
                <li>
                  <Link to="/history" className="vaani-footer__link">
                    Generation History
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="vaani-footer__heading">Operator &amp; Access</h3>
              <ul className="vaani-footer__list">
                <li>
                  <Link to="/model-lab" className="vaani-footer__link">
                    Engine B Model Lab
                  </Link>
                </li>
                <li>
                  <Link to="/account" className="vaani-footer__link">
                    Account &amp; Quota
                  </Link>
                </li>
                <li>
                  <Link to="/login" className="vaani-footer__link">
                    Sign In / Sandbox
                  </Link>
                </li>
                <li
                  className="vaani-font-mono"
                  style={{ fontSize: "0.75rem", color: "rgba(255, 255, 255, 0.85)" }}
                >
                  API STATUS:{" "}
                  {health ? health.status.toUpperCase() : "LOCAL / STANDBY"}
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="vaani-footer-colophon">
          <span>VAANI / STUDIO · SWISS-BAUHAUS INSTRUMENT EDITION</span>
          <span>24 KHZ PCM / MP3 / WAV · PRIVATE MINIO STREAMING</span>
        </div>
      </footer>

      <SignInModal
        open={signInOpen}
        onClose={() => setSignInOpen(false)}
        returnTo="/studio"
      />
    </div>
  );
}
