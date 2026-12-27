import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  MetricBlock,
  ModalDrawer,
  Panel,
  SectionHeader,
  SpecTable,
  StatusStamp,
  ToastBanner,
} from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";
import {
  api,
  type ExtendedUsageSummaryResponse,
  type UsageLedgerKind,
} from "../../lib/api";
import "./account.css";

const LEDGER_KINDS: readonly ("ALL" | UsageLedgerKind)[] = [
  "ALL",
  "RESERVE",
  "SETTLE",
  "REFUND",
  "GRANT",
];

function kindTone(kind: UsageLedgerKind): "yellow" | "blue" | "green" | "ink" {
  switch (kind) {
    case "GRANT":
      return "green";
    case "SETTLE":
      return "ink";
    case "RESERVE":
      return "yellow";
    case "REFUND":
      return "blue";
  }
}

export function AccountPage() {
  const { user, subscription, usage, authMode, providers, refreshSession, logout } =
    useAuth();
  const navigate = useNavigate();

  const [nameInput, setNameInput] = useState(user?.name ?? "");
  const [imageUrlInput, setImageUrlInput] = useState(user?.imageUrl ?? "");
  const [savingProfile, setSavingProfile] = useState(false);

  const [usageSummary, setUsageSummary] =
    useState<ExtendedUsageSummaryResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [ledgerFilter, setLedgerFilter] = useState<"ALL" | UsageLedgerKind>("ALL");

  const [exporting, setExporting] = useState(false);
  const [exportStats, setExportStats] = useState<{
    exportedAt: string;
    projects: number;
    generations: number;
    ledgerEntries: number;
  } | null>(null);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmationText, setDeleteConfirmationText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [banner, setBanner] = useState<{
    tone: "success" | "error" | "info" | "warning";
    title: string;
    message?: string;
  } | null>(null);

  useEffect(() => {
    setNameInput(user?.name ?? "");
    setImageUrlInput(user?.imageUrl ?? "");
  }, [user?.name, user?.imageUrl]);

  const loadUsage = useCallback(async () => {
    setUsageLoading(true);
    try {
      const summary = await api.getUsage();
      setUsageSummary(summary);
    } catch (err) {
      setBanner({
        tone: "warning",
        title: "Could not load usage ledger",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setUsageLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  const handleSaveProfile = async () => {
    const trimmedName = nameInput.trim();
    const trimmedImage = imageUrlInput.trim();
    if (!trimmedName) {
      setBanner({
        tone: "error",
        title: "Display name required",
      });
      return;
    }

    setSavingProfile(true);
    setBanner(null);
    try {
      await api.updateMe({
        name: trimmedName,
        imageUrl: trimmedImage ? trimmedImage : null,
      });
      await refreshSession();
      setBanner({
        tone: "success",
        title: "Account profile updated",
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Profile update failed",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleExportJson = async () => {
    setExporting(true);
    setBanner(null);
    try {
      const payload = await api.exportAccount();
      setExportStats({
        exportedAt: payload.exportedAt,
        projects: payload.projects.length,
        generations: payload.generations.length,
        ledgerEntries: payload.usageLedger.length,
      });

      if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        const blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `vaani-account-export-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
      }

      setBanner({
        tone: "success",
        title: "Account JSON export generated",
        message: `Exported ${payload.projects.length} projects, ${payload.generations.length} generations, and ${payload.usageLedger.length} ledger rows.`,
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Account export failed",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmationText.trim().toUpperCase() !== "DELETE") return;
    setDeletingAccount(true);
    setBanner(null);
    try {
      await api.deleteAccount();
      setDeleteModalOpen(false);
      await logout();
      navigate("/", { replace: true });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Account deletion failed",
        message: err instanceof Error ? err.message : undefined,
      });
      setDeletingAccount(false);
    }
  };

  const balance = usageSummary?.balance ?? usage;
  const activeSub = usageSummary?.subscription ?? subscription;
  const entries = usageSummary?.entries ?? [];

  const filteredEntries = useMemo(() => {
    if (ledgerFilter === "ALL") return entries;
    return entries.filter((entry) => entry.kind === ledgerFilter);
  }, [entries, ledgerFilter]);

  const granted = balance?.grantedChars ?? balance?.monthlyCharQuota ?? 1;
  const usedChars = balance?.usedChars ?? 0;
  const reservedChars = balance?.reservedChars ?? 0;
  const remainingChars = balance?.remainingChars ?? 0;
  const totalBase = Math.max(1, granted);
  const usedPct = Math.min(100, (usedChars / totalBase) * 100);
  const reservedPct = Math.min(100 - usedPct, (reservedChars / totalBase) * 100);
  const computeMs = usageSummary?.computeMs ?? 0;

  return (
    <div className="vaani-account-root">
      <SectionHeader
        as="h1"
        index="ACCOUNT / LEDGER"
        title="Profile, Quota & Audit Ledger"
        subtitle="Inspect monthly character balance, usage ledger entries, OAuth status, JSON data export, and account erasure."
        mark="grid-cross"
        markTone="ink"
        actions={
          <>
            {user ? <StatusStamp status={user.role} /> : null}
            {activeSub ? <StatusStamp status={activeSub.plan} /> : null}
            <StatusStamp status="VERIFIED" />
          </>
        }
      />

      {banner ? (
        <ToastBanner
          tone={banner.tone}
          title={banner.title}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      {/* Subscription & Quota Meter */}
      <Panel
        surface="surface"
        border="ink"
        topBarTone="blue"
        indexTag="QUOTA TELEMETRY"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
            }}
          >
            <div>
              <h2
                className="vaani-font-display"
                style={{ margin: 0, fontSize: "1.125rem", fontWeight: 700 }}
              >
                Subscription &amp; Character Quota
              </h2>
              <p
                style={{
                  margin: "0.25rem 0 0",
                  fontSize: "0.8125rem",
                  color: "var(--vaani-ink-muted)",
                }}
              >
                Transactional FOR UPDATE reservations and settlements recorded on every render.
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.375rem", alignItems: "center" }}>
              {activeSub ? <StatusStamp status={activeSub.plan} /> : null}
              {activeSub ? (
                <Badge tone="green" variant="tinted">
                  {activeSub.status}
                </Badge>
              ) : null}
            </div>
          </div>

          <div className="vaani-account-metrics">
            <MetricBlock
              label="Remaining Balance"
              value={remainingChars.toLocaleString("en-US")}
              unit="chars"
              topBarTone="green"
              note={`of ${granted.toLocaleString("en-US")} granted`}
            />
            <MetricBlock
              label="Settled Used"
              value={usedChars.toLocaleString("en-US")}
              unit="chars"
              topBarTone="red"
              note={`${usedPct.toFixed(1)}% utilized`}
            />
            <MetricBlock
              label="Reserved In-Flight"
              value={reservedChars.toLocaleString("en-US")}
              unit="chars"
              topBarTone="yellow"
              note="Active queue holds"
            />
            <MetricBlock
              label="Total Compute"
              value={(computeMs / 1000).toFixed(2)}
              unit="sec"
              topBarTone="blue"
              note={`${computeMs.toLocaleString("en-US")} ms`}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            <div
              className="vaani-quota-meter-bar"
              role="img"
              aria-label={`Quota usage: ${usedChars} used, ${reservedChars} reserved, ${remainingChars} remaining`}
            >
              <motion.div
                initial={false}
                animate={{ width: `${usedPct}%` }}
                transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                style={{
                  backgroundColor: "var(--vaani-red)",
                }}
              />
              <motion.div
                initial={false}
                animate={{ width: `${reservedPct}%` }}
                transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                style={{
                  backgroundColor: "var(--vaani-yellow)",
                }}
              />
            </div>

            <div className="vaani-quota-meter-legend">
              <span className="vaani-quota-legend-item">
                <span
                  className="vaani-quota-swatch"
                  style={{ backgroundColor: "var(--vaani-red)" }}
                  aria-hidden="true"
                />
                Used ({usedChars.toLocaleString("en-US")})
              </span>
              <span className="vaani-quota-legend-item">
                <span
                  className="vaani-quota-swatch"
                  style={{ backgroundColor: "var(--vaani-yellow)" }}
                  aria-hidden="true"
                />
                Reserved ({reservedChars.toLocaleString("en-US")})
              </span>
              <span className="vaani-quota-legend-item">
                <span
                  className="vaani-quota-swatch"
                  style={{ backgroundColor: "var(--vaani-paper)" }}
                  aria-hidden="true"
                />
                Remaining ({remainingChars.toLocaleString("en-US")})
              </span>
            </div>
          </div>
        </div>
      </Panel>

      <div className="vaani-account-grid">
        {/* Profile Editor */}
        <Panel
          surface="surface"
          border="ink"
          topBarTone="ink"
          indexTag="IDENTITY"
          padding="md"
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
            <h2
              className="vaani-font-display"
              style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
            >
              User Profile
            </h2>

            <SpecTable
              dense
              rows={[
                {
                  key: "email",
                  label: "Email",
                  value: user?.email ?? "unknown",
                  copyValue: user?.email,
                },
                {
                  key: "role",
                  label: "Role",
                  value: user?.role ?? "USER",
                },
                {
                  key: "created",
                  label: "Member Since",
                  value: user?.createdAt
                    ? new Date(user.createdAt).toLocaleDateString()
                    : "--",
                },
              ]}
            />

            <Input
              label="Display Name"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
            />

            <Input
              label="Avatar Image URL (Optional)"
              placeholder="https://..."
              value={imageUrlInput}
              onChange={(e) => setImageUrlInput(e.target.value)}
            />

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Button
                variant="primary-ink"
                size="md"
                loading={savingProfile}
                loadingLabel="Saving..."
                onClick={() => void handleSaveProfile()}
              >
                Save Profile
              </Button>
            </div>
          </div>
        </Panel>

        {/* Connected OAuth Providers & Privacy Controls */}
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <Panel
            surface="surface"
            border="ink"
            topBarTone="yellow"
            indexTag="OAUTH 2.0 + PKCE"
            padding="md"
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                  flexWrap: "wrap",
                }}
              >
                <h2
                  className="vaani-font-display"
                  style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
                >
                  Connected OAuth Providers
                </h2>
                <Badge tone="ink" variant="outline">
                  {authMode === "dev_bypass" ? "SANDBOX SESSION" : "OAUTH SESSION"}
                </Badge>
              </div>

              <div className="vaani-oauth-row">
                <div>
                  <strong className="vaani-font-display">Google Identity</strong>
                  <p
                    className="vaani-font-mono"
                    style={{ margin: "0.1875rem 0 0", fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
                  >
                    OIDC + S256 PKCE · Nonce verification
                  </p>
                </div>
                <Badge tone={providers?.google ? "green" : "neutral"} variant="tinted">
                  {providers?.google ? "CONFIGURED" : "UNCONFIGURED"}
                </Badge>
              </div>

              <div className="vaani-oauth-row">
                <div>
                  <strong className="vaani-font-display">GitHub Identity</strong>
                  <p
                    className="vaani-font-mono"
                    style={{ margin: "0.1875rem 0 0", fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
                  >
                    OAuth 2.0 + S256 PKCE · Verified email scope
                  </p>
                </div>
                <Badge tone={providers?.github ? "green" : "neutral"} variant="tinted">
                  {providers?.github ? "CONFIGURED" : "UNCONFIGURED"}
                </Badge>
              </div>

              <p
                style={{
                  margin: 0,
                  fontSize: "0.75rem",
                  lineHeight: 1.45,
                  color: "var(--vaani-ink-muted)",
                }}
              >
                OWASP Policy: Cross-provider automatic email linking is disabled, and third-party provider tokens are scrubbed before browser session issuance.
              </p>
            </div>
          </Panel>

          <Panel
            surface="surface"
            border="ink"
            topBarTone="red"
            indexTag="PRIVACY & DATA"
            padding="md"
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
              <div>
                <h2
                  className="vaani-font-display"
                  style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
                >
                  Data Export &amp; Account Erasure
                </h2>
                <p
                  style={{
                    margin: "0.25rem 0 0",
                    fontSize: "0.8125rem",
                    color: "var(--vaani-ink-muted)",
                    lineHeight: 1.45,
                  }}
                >
                  Download a complete JSON archive of your profile, projects, generations, and usage ledger, or permanently delete your account.
                </p>
              </div>

              {exportStats ? (
                <div
                  className="vaani-font-mono"
                  style={{
                    padding: "0.625rem 0.75rem",
                    border: "1px solid var(--vaani-ink)",
                    backgroundColor: "var(--vaani-paper)",
                    fontSize: "0.75rem",
                  }}
                >
                  Last Export ({new Date(exportStats.exportedAt).toLocaleTimeString()}):{" "}
                  {exportStats.projects} projects · {exportStats.generations} generations ·{" "}
                  {exportStats.ledgerEntries} ledger entries
                </div>
              ) : null}

              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.625rem" }}>
                <Button
                  variant="outline"
                  size="md"
                  loading={exporting}
                  loadingLabel="Exporting..."
                  onClick={() => void handleExportJson()}
                >
                  Export Account JSON ↗
                </Button>
                <Button
                  variant="primary-red"
                  size="md"
                  onClick={() => {
                    setDeleteConfirmationText("");
                    setDeleteModalOpen(true);
                  }}
                >
                  Delete Account...
                </Button>
              </div>
            </div>
          </Panel>
        </div>
      </div>

      {/* Usage Ledger Table */}
      <Panel
        surface="surface"
        border="ink"
        topBarTone="ink"
        indexTag="USAGE LEDGER"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
            }}
          >
            <div>
              <h2
                className="vaani-font-display"
                style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
              >
                Quota &amp; Compute Ledger
              </h2>
              <p
                style={{
                  margin: "0.25rem 0 0",
                  fontSize: "0.8125rem",
                  color: "var(--vaani-ink-muted)",
                }}
              >
                Immutable append-only ledger of character grants, queue holds, synthesis settlements, and refunds.
              </p>
            </div>

            <div
              className="vaani-account-pills"
              role="group"
              aria-label="Filter usage ledger by kind"
            >
              {LEDGER_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className="vaani-account-pill"
                  aria-pressed={ledgerFilter === kind}
                  onClick={() => setLedgerFilter(kind)}
                >
                  {kind}
                </button>
              ))}
            </div>
          </div>

          {usageLoading ? (
            <p className="vaani-font-mono" style={{ margin: 0, fontSize: "0.8125rem" }}>
              Loading usage ledger...
            </p>
          ) : filteredEntries.length === 0 ? (
            <EmptyState
              title="No ledger entries match this filter"
              description="Usage ledger entries appear automatically as characters are granted, reserved, settled, or refunded."
              mark="grid-cross"
              markTone="ink"
            />
          ) : (
            <div className="vaani-ledger-table-wrap">
              <table className="vaani-ledger-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Kind</th>
                    <th>Characters</th>
                    <th>Compute</th>
                    <th>Note</th>
                    <th>Generation</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEntries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="vaani-font-mono vaani-tabular">
                        {new Date(entry.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <Badge tone={kindTone(entry.kind)} variant="tinted">
                          {entry.kind}
                        </Badge>
                      </td>
                      <td className="vaani-font-mono vaani-tabular">
                        {entry.kind === "RESERVE" || entry.kind === "SETTLE"
                          ? `-${entry.characters.toLocaleString("en-US")}`
                          : `+${entry.characters.toLocaleString("en-US")}`}
                      </td>
                      <td className="vaani-font-mono vaani-tabular">
                        {entry.computeMs > 0 ? `${entry.computeMs} ms` : "—"}
                      </td>
                      <td>{entry.note ?? "—"}</td>
                      <td className="vaani-font-mono">
                        {entry.generationId ? entry.generationId.slice(0, 12) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>

      {/* Typed Confirmation Account Deletion Modal */}
      <ModalDrawer
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        indexTag="IRREVERSIBLE ACTION"
        title="Confirm Permanent Account Deletion"
        subtitle="Revokes all active sessions, deletes OAuth links, and anonymizes your account record."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary-red"
              loading={deletingAccount}
              loadingLabel="Deleting..."
              disabled={deleteConfirmationText.trim().toUpperCase() !== "DELETE"}
              onClick={() => void handleDeleteAccount()}
            >
              Confirm Permanent Deletion
            </Button>
          </>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
          <ToastBanner
            tone="error"
            title="Account Deletion Warning"
            message="Your active session cookies will be immediately revoked and you will be signed out."
          />
          <Input
            label="Type DELETE to confirm"
            placeholder="DELETE"
            mono
            value={deleteConfirmationText}
            onChange={(e) => setDeleteConfirmationText(e.target.value)}
          />
        </div>
      </ModalDrawer>
    </div>
  );
}
