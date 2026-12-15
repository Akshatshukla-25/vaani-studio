import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  AudioTransportProvider,
  CompactAudioTransport,
  LossCurveChart,
  MetricBlock,
  SpecTable,
  WaveformPlayer,
  useAudioTransport,
} from "../src/index.js";

const SAMPLE_PEAKS = Array.from({ length: 64 }, (_, i) =>
  Number((0.2 + 0.7 * Math.abs(Math.sin(i * 0.25))).toFixed(3)),
);

describe("Audio & Telemetry Components", () => {
  it("renders 64 real waveform bars, timecode, speed toggle, and Vermilion played state", () => {
    const onSeek = vi.fn();
    const onTogglePlay = vi.fn();
    const { container } = render(
      <WaveformPlayer
        src="https://example.com/audio.mp3"
        peaks={SAMPLE_PEAKS}
        durationMs={4200}
        title="Chapter 01 Narration"
        voiceLabel="YouTube Storyteller"
        engine="ENGINE_A"
        language="en-us"
        downloadUrl="https://example.com/audio.mp3"
        playing={false}
        currentTimeSec={2.1}
        onTogglePlay={onTogglePlay}
        onSeek={onSeek}
      />,
    );

    const bars = container.querySelectorAll("rect[data-bar-index]");
    expect(bars).toHaveLength(64);
    expect(bars[0]).toHaveAttribute("data-played", "true");
    expect(bars[0]).toHaveAttribute("fill", "var(--vaani-red)");
    expect(bars[63]).toHaveAttribute("data-played", "false");
    expect(bars[63]).toHaveAttribute("fill", "var(--vaani-ink)");

    expect(screen.getByTestId("waveform-timecode")).toHaveTextContent(
      "00:02.10 / 00:04.20",
    );

    const speedBtn = screen.getByRole("button", {
      name: /Playback speed 1.00x/i,
    });
    fireEvent.click(speedBtn);
    expect(speedBtn).toHaveTextContent("1.25x");

    const scrub = screen.getByRole("slider", { name: "Audio playback position" });
    fireEvent.keyDown(scrub, { key: "ArrowRight" });
    expect(onSeek).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Play audio" }));
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it("does not fabricate fake waveform bars when peaks are empty", () => {
    render(<WaveformPlayer peaks={[]} durationMs={3000} />);
    expect(screen.getByText("NO WAVEFORM PEAKS")).toBeInTheDocument();
  });

  it("drives standalone HTMLAudioElement playback, metadata duration, and timeupdate", () => {
    const { container } = render(
      <WaveformPlayer
        src="/api/public/audition/demo"
        peaks={SAMPLE_PEAKS}
        title="Standalone Audio"
      />,
    );

    const audio = container.querySelector("audio") as HTMLAudioElement;
    expect(audio).toBeInTheDocument();

    Object.defineProperty(audio, "duration", {
      configurable: true,
      value: 4.5,
    });
    fireEvent.loadedMetadata(audio);
    expect(screen.getByTestId("waveform-timecode")).toHaveTextContent(
      "00:00.00 / 00:04.50",
    );

    Object.defineProperty(audio, "currentTime", {
      configurable: true,
      writable: true,
      value: 1.5,
    });
    fireEvent.timeUpdate(audio);
    expect(screen.getByTestId("waveform-timecode")).toHaveTextContent(
      "00:01.50 / 00:04.50",
    );
  });

  it("renders CompactAudioTransport and coordinates state via AudioTransportProvider", () => {
    function TransportHarness() {
      const transport = useAudioTransport();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              transport.playTrack({
                id: "gen-1",
                title: "Hindi Warm Intro",
                src: "/api/generations/gen-1/audio",
                peaks: SAMPLE_PEAKS,
                durationMs: 5000,
                engine: "ENGINE_B",
                language: "hi",
              })
            }
          >
            Load Track
          </button>
          <CompactAudioTransport
            track={transport.track}
            isPlaying={transport.isPlaying}
            currentTimeSec={transport.currentTimeSec}
            durationSec={transport.durationSec}
            speed={transport.speed}
            onTogglePlay={() => transport.togglePlay()}
            onSeek={(t) => transport.seek(t)}
            onSpeedChange={(s) => transport.setSpeed(s)}
            onClose={() => transport.stop()}
          />
        </div>
      );
    }

    render(
      <AudioTransportProvider>
        <TransportHarness />
      </AudioTransportProvider>,
    );

    expect(
      screen.queryByRole("complementary", { name: "Global audio transport" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load Track" }));
    const bar = screen.getByRole("complementary", {
      name: "Global audio transport",
    });
    expect(bar).toHaveTextContent("Hindi Warm Intro");
    expect(bar).toHaveTextContent("ENGINE B");
    expect(bar).toHaveTextContent("HI");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss audio transport" }));
    expect(
      screen.queryByRole("complementary", { name: "Global audio transport" }),
    ).not.toBeInTheDocument();
  });

  it("renders MetricBlock and SpecTable with clipboard copy action", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText },
    });

    render(
      <div>
        <MetricBlock
          label="Loudness Target"
          value="-16.0"
          unit="LUFS"
          delta="+59.6% spectral"
          deltaTone="green"
          note="Normalized via ffmpeg"
          topBarTone="blue"
        />
        <SpecTable
          title="Artifact Provenance"
          indexTag="SHA-256"
          rows={[
            {
              key: "sha",
              label: "Checksum",
              value: "79787d467a29c68ac4b96b91a787d1ea",
              copyValue: "79787d467a29c68ac4b96b91a787d1ea",
            },
          ]}
        />
      </div>,
    );

    expect(screen.getByText("-16.0")).toBeInTheDocument();
    expect(screen.getByText("LUFS")).toBeInTheDocument();
    expect(screen.getByText("+59.6% spectral")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Copy Checksum" }));
    expect(writeText).toHaveBeenCalledWith("79787d467a29c68ac4b96b91a787d1ea");
    await waitFor(() => {
      expect(screen.getByText("COPIED")).toBeInTheDocument();
    });
  });

  it("renders LossCurveChart with train/val series and interactive epoch scrubbing", () => {
    const points = [
      { epoch: 1, trainLoss: 0.85, valLoss: 0.91 },
      { epoch: 2, trainLoss: 0.54, valLoss: 0.62 },
      { epoch: 3, trainLoss: 0.31, valLoss: 0.41 },
    ];

    const { container } = render(<LossCurveChart data={points} />);

    expect(container.querySelector('polyline[data-series="train"]')).toHaveAttribute(
      "stroke",
      "var(--vaani-red)",
    );
    expect(container.querySelector('polyline[data-series="val"]')).toHaveAttribute(
      "stroke",
      "var(--vaani-chart-val)",
    );

    const readout = screen.getByTestId("loss-chart-readout");
    expect(readout).toHaveTextContent("EPOCH 3");
    expect(readout).toHaveTextContent("TRAIN 0.3100");
    expect(readout).toHaveTextContent("VAL 0.4100");

    const chart = screen.getByRole("img", {
      name: /Training \/ Validation Loss across 3 epochs/i,
    });
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(readout).toHaveTextContent("EPOCH 2");
    expect(readout).toHaveTextContent("TRAIN 0.5400");
  });
});
