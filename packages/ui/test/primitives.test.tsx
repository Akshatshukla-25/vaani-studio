import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  Badge,
  BauhausMark,
  Button,
  Card,
  IconButton,
  Panel,
  PlayIcon,
  SectionHeader,
  StatusStamp,
} from "../src/index.js";

describe("Geometric & Structural Primitives", () => {
  it("renders all 6 BauhausMark variants with accessible roles", () => {
    const variants = [
      "circle",
      "quarter-circle",
      "triangle",
      "solid-bar",
      "grid-cross",
      "acoustic-aperture",
    ] as const;

    const { container } = render(
      <div>
        {variants.map((variant) => (
          <BauhausMark
            key={variant}
            variant={variant}
            label={`Mark ${variant}`}
            tone="red"
          />
        ))}
        <BauhausMark variant="circle" decorative />
      </div>,
    );

    for (const variant of variants) {
      expect(screen.getByRole("img", { name: `Mark ${variant}` })).toBeInTheDocument();
    }
    const svgs = container.querySelectorAll("svg");
    expect(svgs).toHaveLength(7);
    expect(svgs[6]).toHaveAttribute("aria-hidden", "true");
  });

  it("renders SectionHeader with index, headline, subtitle, geometric mark, and actions", () => {
    render(
      <SectionHeader
        index="01 / SPEECH SYSTEM"
        title="Engine Synthesis"
        subtitle="Real-time Kokoro-82M and Engine B acoustic output."
        mark="acoustic-aperture"
        actions={<Button variant="primary-red">Synthesize</Button>}
      />,
    );

    expect(screen.getByText("01 / SPEECH SYSTEM")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Engine Synthesis" })).toBeInTheDocument();
    expect(
      screen.getByText("Real-time Kokoro-82M and Engine B acoustic output."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Synthesize" })).toBeInTheDocument();
  });

  it("supports all Button and IconButton variants, loading state, and press semantics", () => {
    const onClick = vi.fn();
    render(
      <div>
        <Button variant="primary-red" onClick={onClick}>
          Red Action
        </Button>
        <Button variant="primary-ink">Ink Action</Button>
        <Button variant="cobalt">Cobalt Action</Button>
        <Button variant="ochre">Ochre Action</Button>
        <Button variant="outline">Outline Action</Button>
        <Button variant="ghost">Ghost Action</Button>
        <Button loading loadingLabel="Rendering...">
          Generate
        </Button>
        <IconButton
          aria-label="Play take"
          icon={<PlayIcon />}
          pressed
          variant="primary-red"
        />
      </div>,
    );

    const redBtn = screen.getByRole("button", { name: "Red Action" });
    expect(redBtn).toHaveAttribute("type", "button");
    fireEvent.click(redBtn);
    expect(onClick).toHaveBeenCalledTimes(1);

    const loadingBtn = screen.getByRole("button", { name: "Rendering..." });
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute("aria-busy", "true");

    const iconBtn = screen.getByRole("button", { name: "Play take" });
    expect(iconBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("renders Badge and StatusStamp for engines, statuses, and language codes", () => {
    const statuses = [
      "ENGINE_A",
      "ENGINE_B",
      "QUEUED",
      "PROCESSING",
      "COMPLETED",
      "FAILED",
      "APPROVED",
      "DEPLOYED",
      "en-us",
      "hi",
      "cmn",
    ];

    render(
      <div>
        <Badge tone="blue" dot>
          VERIFIED
        </Badge>
        {statuses.map((status) => (
          <StatusStamp key={status} status={status} />
        ))}
        <StatusStamp status="hi" showFullLanguage />
      </div>,
    );

    expect(screen.getByText("ENGINE A")).toBeInTheDocument();
    expect(screen.getByText("ENGINE B")).toBeInTheDocument();
    expect(screen.getByText("COMPLETED")).toBeInTheDocument();
    expect(screen.getByText("DEPLOYED")).toBeInTheDocument();
    expect(screen.getByTitle("English (US)")).toHaveTextContent("EN-US");
    expect(screen.getByText("HI · Hindi")).toBeInTheDocument();
    expect(screen.getByTitle("Mandarin Chinese")).toHaveTextContent("CMN");
  });

  it("renders Panel and Card with top color bar and index tag", () => {
    render(
      <Panel
        topBarTone="red"
        indexTag="SPEC-01"
        header={<span>Header Slot</span>}
        footer={<span>Footer Slot</span>}
      >
        <Card surface="muted">Inner Card Content</Card>
      </Panel>,
    );

    expect(screen.getByText("SPEC-01")).toBeInTheDocument();
    expect(screen.getByText("Header Slot")).toBeInTheDocument();
    expect(screen.getByText("Inner Card Content")).toBeInTheDocument();
    expect(screen.getByText("Footer Slot")).toBeInTheDocument();
  });
});
