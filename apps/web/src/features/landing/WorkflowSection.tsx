import { motion } from "framer-motion";

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Write",
    description:
      "Draft a script in any of nine supported languages, from English Manhwa recaps to Hindi and Japanese narration.",
    detail: "Up to 5,000 chars per studio render · 160 chars live audition",
  },
  {
    step: "02",
    title: "Cast",
    description:
      "Give the narrator and each character a dedicated Kokoro-82M voice, weighted Aniflow blend, or fine-tuned Engine B checkpoint.",
    detail: "59 voices · weighted (510 × 256) style blends · project casts",
  },
  {
    step: "03",
    title: "Listen",
    description:
      "Generate asynchronously on isolated BullMQ workers, inspect the 64-bar waveform, and stream or download 24 kHz MP3 and WAV.",
    detail: "Private MinIO S3 storage · HTTP 206 Range streaming",
  },
] as const;

export function WorkflowSection() {
  return (
    <motion.section
      id="workflow"
      className="vaani-band vaani-band--paper vaani-gutter"
      aria-labelledby="workflow-heading"
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="vaani-section-intro">
        <span className="vaani-tag">WORKFLOW</span>
        <h2 id="workflow-heading" className="vaani-display-h2">
          From script to sound
        </h2>
        <p className="vaani-lead">
          A deterministic studio pipeline built for multi-character storytellers,
          editorial rooms, and acoustic research teams.
        </p>
      </div>

      <div className="vaani-bauhaus-grid">
        {WORKFLOW_STEPS.map((item) => (
          <article key={item.step} className="vaani-bauhaus-card vaani-bauhaus-card--shaped">
            <div className="vaani-bauhaus-card__head">
              <span className="vaani-font-mono vaani-bauhaus-card__index">
                STEP {item.step}
              </span>
            </div>
            <h3>{item.title}</h3>
            <p className="vaani-bauhaus-card__body">{item.description}</p>
            <p className="vaani-bauhaus-card__meta">{item.detail}</p>
          </article>
        ))}
      </div>
    </motion.section>
  );
}
