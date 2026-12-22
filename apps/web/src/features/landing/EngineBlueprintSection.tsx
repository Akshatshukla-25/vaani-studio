import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { SpecTable, StatusStamp } from "@vaani/ui";
import {
  ENGINE_BASELINE_BENCHMARKS,
  FASTAPI_BRIDGE_SNIPPET,
  PIPELINE_FLOW_SNIPPET,
  SPEECH_ENGINE_TS_SNIPPET,
} from "./landingData";

const CONTRACT_TABS = [
  {
    id: "ts-contract",
    label: "TypeScript Contract",
    badge: "@vaani/contracts",
    code: SPEECH_ENGINE_TS_SNIPPET,
  },
  {
    id: "fastapi-bridge",
    label: "FastAPI Bridge",
    badge: ":8100",
    code: FASTAPI_BRIDGE_SNIPPET,
  },
  {
    id: "pipeline-flow",
    label: "Worker & S3",
    badge: "BullMQ + S3",
    code: PIPELINE_FLOW_SNIPPET,
  },
] as const;

export function EngineBlueprintSection() {
  const [activeTab, setActiveTab] = useState<(typeof CONTRACT_TABS)[number]["id"]>(
    "ts-contract",
  );

  const selected =
    CONTRACT_TABS.find((t) => t.id === activeTab) ?? CONTRACT_TABS[0];

  return (
    <motion.section
      id="engines"
      className="vaani-band vaani-band--surface vaani-gutter"
      aria-labelledby="engines-heading"
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="vaani-section-head-row">
        <div className="vaani-section-intro">
          <span className="vaani-tag">FORM / FUNCTION / SOUND</span>
          <h2 id="engines-heading" className="vaani-display-h2">
            Two engines, one contract
          </h2>
          <p className="vaani-lead">
            Both engines sit behind a unified SpeechEngine interface, pairing
            immediate 9-language coverage with consent-verified Engine B
            fine-tuned acoustic checkpoints.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
          <StatusStamp status="ENGINE_A" />
          <StatusStamp status="ENGINE_B" />
        </div>
      </div>

      <div className="vaani-bauhaus-grid vaani-bauhaus-grid--2col">
        <article className="vaani-bauhaus-card vaani-bauhaus-card--shaped">
          <div className="vaani-bauhaus-card__head">
            <StatusStamp status="ENGINE_A" />
            <span className="vaani-font-mono vaani-bauhaus-card__index">
              kokoro-82m-v1.0
            </span>
          </div>
          <h3>Engine A — Kokoro-82M + Manhwa Blends</h3>
          <p className="vaani-bauhaus-card__body">
            54 open-weight Kokoro v1.0 voices and 3 weighted Aniflow narrator
            blends synthesized via ONNX Runtime at 24 kHz.
          </p>
          <SpecTable
            dense
            rows={[
              {
                key: "voices",
                label: "Voice Coverage",
                value: "54 pretrained voices + 3 weighted Manhwa blends",
              },
              {
                key: "blends",
                label: "Aniflow Blends",
                value:
                  "am_adam_michael (60/40), am_adam_puck (65/35), am_adam_fenrir (60/40)",
              },
              {
                key: "languages",
                label: "Languages",
                value: "9 locales (en-us, en-gb, hi, ja, es, fr-fr, it, pt-br, cmn)",
              },
              {
                key: "license",
                label: "License",
                value: "Apache-2.0 · 24 kHz PCM / MP3 / WAV",
              },
            ]}
          />
        </article>

        <article className="vaani-bauhaus-card vaani-bauhaus-card--shaped">
          <div className="vaani-bauhaus-card__head">
            <StatusStamp status="ENGINE_B" />
            <span className="vaani-font-mono vaani-bauhaus-card__index">
              vaani-acoustic-v1
            </span>
          </div>
          <h3>Engine B — Fine-Tuned Checkpoints</h3>
          <p className="vaani-bauhaus-card__body">
            Consent-verified 256-dim speaker-style residuals and 16-band
            log10-frequency EQ bundles gated by objective A/B evaluation.
          </p>
          <SpecTable
            dense
            rows={[
              {
                key: "baseline",
                label: "Shipped Baseline",
                value: `${ENGINE_BASELINE_BENCHMARKS.targetSlug} (vaani_editorial_v1, vaani_hindi_warm_v1)`,
              },
              {
                key: "spectral",
                label: "Spectral Distance",
                value: `${ENGINE_BASELINE_BENCHMARKS.engineA.spectralDistance} -> ${ENGINE_BASELINE_BENCHMARKS.engineB.spectralDistance} (-${ENGINE_BASELINE_BENCHMARKS.spectralImprovementPct}%)`,
              },
              {
                key: "mcd",
                label: "MCD Proxy Delta",
                value: `${ENGINE_BASELINE_BENCHMARKS.engineA.mcdProxy} -> ${ENGINE_BASELINE_BENCHMARKS.engineB.mcdProxy} (-${ENGINE_BASELINE_BENCHMARKS.mcdImprovementPct}%)`,
              },
              {
                key: "security",
                label: "Artifact Format",
                value: "Pickle-free weights.npz + SHA-256 bundle.tar.gz",
              },
            ]}
          />
        </article>
      </div>

      <div className="vaani-contract-tabs-wrap">
        <div
          className="vaani-motion-tabs"
          role="tablist"
          aria-label="SpeechEngine contract specifications"
        >
          {CONTRACT_TABS.map((tab) => {
            const isSelected = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className="vaani-motion-tab"
                onClick={() => setActiveTab(tab.id)}
              >
                {isSelected ? (
                  <motion.span
                    layoutId="contract-tab-indicator"
                    className="vaani-motion-tab__bg"
                    transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  />
                ) : null}
                <span className="vaani-motion-tab__label">
                  {tab.label}
                  <span className="vaani-motion-tab__badge">{tab.badge}</span>
                </span>
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={selected.id}
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            <pre className="vaani-code-block">
              <code>{selected.code}</code>
            </pre>
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.section>
  );
}
