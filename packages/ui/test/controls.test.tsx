import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  Button,
  EmptyState,
  Input,
  ModalDrawer,
  RangeSlider,
  Select,
  Tabs,
  Textarea,
  ToastBanner,
} from "../src/index.js";

describe("Form Controls & Overlay Primitives", () => {
  it("wires Input, Textarea character count, and Select labels and errors", () => {
    render(
      <div>
        <Input label="Project Name" placeholder="Narrator Cast" error="Required" />
        <Textarea label="Script" maxLength={5000} defaultValue="Hello Vaani" />
        <Select
          label="Language"
          defaultValue="en-us"
          options={[
            { value: "en-us", label: "English (US)" },
            { value: "hi", label: "Hindi" },
          ]}
        />
      </div>,
    );

    const nameInput = screen.getByLabelText("Project Name");
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Required");

    const scriptArea = screen.getByLabelText("Script");
    expect(screen.getByText("11 / 5000")).toBeInTheDocument();
    fireEvent.change(scriptArea, { target: { value: "Namaste" } });
    expect(screen.getByText("7 / 5000")).toBeInTheDocument();

    const select = screen.getByLabelText("Language") as HTMLSelectElement;
    expect(select.value).toBe("en-us");
    fireEvent.change(select, { target: { value: "hi" } });
    expect(select.value).toBe("hi");
  });

  it("updates RangeSlider hardware fader readout via input and tick buttons", () => {
    const onChange = vi.fn();
    render(
      <RangeSlider
        label="Playback Speed"
        min={0.5}
        max={2.0}
        step={0.05}
        defaultValue={1.0}
        ticks={[0.5, 1.0, 1.5, 2.0]}
        onChange={onChange}
      />,
    );

    const readout = screen.getByRole("status");
    expect(readout).toHaveTextContent("1.00x");

    fireEvent.click(screen.getByRole("button", { name: "1.50x" }));
    expect(onChange).toHaveBeenCalledWith(1.5);
    expect(readout).toHaveTextContent("1.50x");

    const slider = screen.getByRole("slider", { name: "Playback Speed" });
    fireEvent.change(slider, { target: { value: "0.75" } });
    expect(onChange).toHaveBeenCalledWith(0.75);
    expect(readout).toHaveTextContent("0.75x");
  });

  it("supports keyboard arrow navigation and click selection in Tabs", () => {
    render(
      <Tabs
        items={[
          { id: "a", label: "Engine A", content: <div>Kokoro 82M Panel</div> },
          { id: "b", label: "Disabled", disabled: true, content: <div>Hidden</div> },
          { id: "c", label: "Engine B", content: <div>Fine-Tuned Panel</div> },
        ]}
      />,
    );

    expect(screen.getByText("Kokoro 82M Panel")).toBeInTheDocument();
    const tabA = screen.getByRole("tab", { name: "Engine A" });
    tabA.focus();
    fireEvent.keyDown(tabA, { key: "ArrowRight" });

    expect(screen.getByText("Fine-Tuned Panel")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Engine B" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("opens ModalDrawer and dismisses on Escape or close button", () => {
    const onClose = vi.fn();
    render(
      <ModalDrawer
        open
        onClose={onClose}
        title="Register Checkpoint"
        indexTag="ADMIN / ENGINE B"
        variant="drawer-right"
      >
        <p>Checkpoint verification details</p>
      </ModalDrawer>,
    );

    const dialog = screen.getByRole("dialog", { name: "Register Checkpoint" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("renders EmptyState and interactive ToastBanner", () => {
    const onDismiss = vi.fn();
    const onAction = vi.fn();

    render(
      <div>
        <EmptyState
          title="No generations yet"
          description="Enter a script and select a voice to synthesize audio."
          actions={<Button variant="primary-red">Create Take</Button>}
        />
        <ToastBanner
          tone="error"
          title="Quota exhausted"
          message="Upgrade plan or contact workspace admin."
          action={{ label: "View Usage", onClick: onAction }}
          onDismiss={onDismiss}
        />
      </div>,
    );

    expect(screen.getByText("No generations yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create Take" })).toBeInTheDocument();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Quota exhausted");
    fireEvent.click(screen.getByRole("button", { name: "View Usage" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
