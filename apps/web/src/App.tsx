import { Link, Route, Routes } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { AudioTransportProvider, BauhausMark, Button, Panel } from "@vaani/ui";
import { AuthProvider } from "./context/AuthContext";
import { SmoothScrollProvider } from "./context/SmoothScrollProvider";
import { ThemeProvider } from "./context/ThemeContext";
import { AccountPage } from "./features/account";
import { LoginPage, RequireAdmin, RequireAuth } from "./features/auth";
import { HistoryPage } from "./features/history";
import { LandingPage } from "./features/landing";
import { ModelLabPage } from "./features/model-lab";
import { AppShell } from "./features/shell";
import { StudioPage } from "./features/studio";
import { VoicesPage } from "./features/voices";

function NotFoundPage() {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1.5rem",
        backgroundColor: "var(--vaani-paper)",
      }}
    >
      <Panel
        surface="surface"
        border="ink"
        topBarTone="red"
        indexTag="HTTP 404"
        padding="lg"
        style={{ maxWidth: "32rem", width: "100%" }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <BauhausMark variant="triangle" size="md" tone="red" />
          <h1
            className="vaani-font-display"
            style={{ margin: 0, fontSize: "1.75rem", fontWeight: 700 }}
          >
            Route not found.
          </h1>
          <p style={{ margin: 0, color: "var(--vaani-ink-muted)" }}>
            The requested Vaani Studio surface does not exist. Return to the
            flagship showcase or open your studio workspace.
          </p>
          <div style={{ display: "flex", gap: "0.625rem", flexWrap: "wrap" }}>
            <Link to="/">
              <Button variant="outline">Showcase Home</Button>
            </Link>
            <Link to="/studio">
              <Button variant="primary-red">Open Studio ↗</Button>
            </Link>
          </div>
        </div>
      </Panel>
    </div>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />

      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/studio/*" element={<StudioPage />} />
        <Route path="/projects/*" element={<StudioPage />} />
        <Route path="/voices" element={<VoicesPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route
          path="/model-lab"
          element={
            <RequireAdmin>
              <ModelLabPage />
            </RequireAdmin>
          }
        />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <SmoothScrollProvider>
          <AuthProvider>
            <AudioTransportProvider>
              <AppRoutes />
            </AudioTransportProvider>
          </AuthProvider>
        </SmoothScrollProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}

export default App;
