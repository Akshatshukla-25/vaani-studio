import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Badge, Button, SpecTable, StatusStamp } from "@vaani/ui";

const SECURITY_PILLARS = [
  {
    index: "SEC-01",
    stamp: "OWASP OAUTH 2.0",
    title: "OAuth 2.0 with PKCE",
    summary:
      "Google and GitHub sign-in enforce Authorization Code + S256 PKCE, verified email checks, zero cross-provider auto-linking, and SHA-256 hashed HttpOnly sessions.",
    spec: "HMAC-SHA256 sealed state cookie · 7-day revocable DB sessions",
  },
  {
    index: "SEC-02",
    stamp: "PRIVATE S3",
    title: "Private audio storage",
    summary:
      "Generated WAV/MP3 assets and Model Lab artifacts stay strictly private in MinIO S3—streamed via authenticated HTTP 206 Range endpoints.",
    spec: "Bucket vaani-storage · GET /api/generations/:id/audio",
  },
  {
    index: "SEC-03",
    stamp: "BULLMQ + LEDGER",
    title: "Isolated queues",
    summary:
      "Inference and training run on separate Redis BullMQ queues. Every render locks the user row FOR UPDATE, reserves quota atomically, and refunds on failure.",
    spec: "Idempotency-Key deduplication · RESERVE -> SETTLE / REFUND",
  },
  {
    index: "SEC-04",
    stamp: "MODEL GOVERNANCE",
    title: "Consent-gated models",
    summary:
      "Only consent-verified voices can be trained and promoted. Checkpoints require A/B evaluation and explicit ADMIN promotion PENDING -> APPROVED -> DEPLOYED.",
    spec: "64-char SHA-256 artifact checksums · AuditEvent ledger",
  },
] as const;

const TIERS = [
  {
    code: "EDITION 01",
    plan: "FREE",
    name: "Open Self-Hosted",
    quota: "50,000 chars / month",
    summary:
      "Run the full platform on your own hardware with Engine A (Kokoro-82M + Manhwa blends), PostgreSQL, Redis, and private MinIO.",
    specs: [
      { key: "engines", label: "Engines", value: "Engine A (57 voices) + Engine B" },
      { key: "projects", label: "Projects & Casts", value: "Unlimited local scripts" },
      { key: "formats", label: "Audio Output", value: "24 kHz MP3 / WAV + peaks" },
    ],
    ctaLabel: "Launch Free Studio ↗",
    ctaVariant: "outline" as const,
  },
  {
    code: "EDITION 02",
    plan: "CREATOR",
    name: "Creator Studio",
    quota: "250,000 chars / month",
    summary:
      "Projects, multi-speaker casts, Aniflow narrator blends, and a dedicated monthly character quota for production pipelines.",
    specs: [
      { key: "blends", label: "Aniflow Blends", value: "Adam+Michael / Puck / Fenrir" },
      { key: "queue", label: "Queue Priority", value: "Idempotent BullMQ synthesis" },
      { key: "export", label: "Compliance", value: "Full JSON data export & delete" },
    ],
    ctaLabel: "Open Creator Workspace ↗",
    ctaVariant: "primary-red" as const,
  },
  {
    code: "EDITION 03",
    plan: "ENTERPRISE",
    name: "Enterprise Lab",
    quota: "2,000,000+ chars / month",
    summary:
      "Consent-verified Engine B fine-tuning, objective A/B acoustic evaluation, checkpoint promotion gates, and full audit log.",
    specs: [
      { key: "lab", label: "Model Lab", value: "PyTorch Engine B checkpoints" },
      { key: "gate", label: "Promotion Gate", value: "PENDING -> APPROVED -> DEPLOYED" },
      { key: "audit", label: "Audit Trail", value: "Full /api/admin/audit-events" },
    ],
    ctaLabel: "Explore Model Lab ↗",
    ctaVariant: "cobalt" as const,
  },
] as const;

export function GovernanceAndTiersSection() {
  return (
    <>
      <motion.section
        id="governance"
        className="vaani-band vaani-band--paper vaani-gutter"
        aria-labelledby="governance-heading"
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.12 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="vaani-section-intro">
          <span className="vaani-tag">SECURITY &amp; GOVERNANCE</span>
          <h2 id="governance-heading" className="vaani-display-h2">
            Built to be trusted
          </h2>
          <p className="vaani-lead">
            Every audio byte, speaker consent record, and fine-tuned checkpoint
            is traceable from dataset ingestion to private Range playback.
          </p>
        </div>

        <div className="vaani-bauhaus-grid vaani-bauhaus-grid--2col">
          {SECURITY_PILLARS.map((pillar) => (
            <article
              key={pillar.index}
              className="vaani-bauhaus-card vaani-bauhaus-card--shaped"
            >
              <div className="vaani-bauhaus-card__head">
                <StatusStamp status={pillar.stamp} />
                <span className="vaani-font-mono vaani-bauhaus-card__index">
                  {pillar.index}
                </span>
              </div>
              <h3>{pillar.title}</h3>
              <p className="vaani-bauhaus-card__body">{pillar.summary}</p>
              <p className="vaani-bauhaus-card__meta">{pillar.spec}</p>
            </article>
          ))}
        </div>
      </motion.section>

      <motion.section
        id="plans"
        className="vaani-band vaani-band--surface vaani-gutter"
        aria-labelledby="plans-heading"
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.12 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="vaani-section-intro">
          <span className="vaani-tag">EDITIONS</span>
          <h2 id="plans-heading" className="vaani-display-h2">
            Choose your setup
          </h2>
          <p className="vaani-lead">
            Provisioned directly in PostgreSQL Subscription &amp; UsageLedger
            models.
          </p>
        </div>

        <div className="vaani-bauhaus-grid">
          {TIERS.map((tier) => (
            <article
              key={tier.code}
              className="vaani-bauhaus-card vaani-bauhaus-card--shaped vaani-bauhaus-card--tier"
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                <div className="vaani-bauhaus-card__head">
                  <StatusStamp status={tier.plan} />
                  <Badge tone="neutral" variant="outline">
                    {tier.quota}
                  </Badge>
                </div>
                <h3>{tier.name}</h3>
                <p className="vaani-bauhaus-card__body">{tier.summary}</p>
                <SpecTable dense rows={tier.specs} />
              </div>

              <Link
                to={tier.plan === "ENTERPRISE" ? "/model-lab" : "/studio"}
                style={{ textDecoration: "none", marginTop: "0.5rem" }}
              >
                <Button variant={tier.ctaVariant} size="md" fullWidth>
                  {tier.ctaLabel}
                </Button>
              </Link>
            </article>
          ))}
        </div>
      </motion.section>
    </>
  );
}
