import { describe, it, expect, beforeAll } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import App from "../src/ui/App.jsx";
import { PARAMS, defaults, dspControls } from "../src/ui/params.mjs";
import { resolveParams } from "../src/dsp/stretch.mjs";

/* These replace the old headless-Chrome smoke test's DOM assertions:
   that the panel renders, that readouts track their controls, and that
   the slice buttons are wired. What they cannot cover is unchanged —
   real audio decode and whether the M8 reads the files. */

beforeAll(() => {
  window.AudioContext = class {
    createBuffer(){ return {copyToChannel(){}}; }
    createBufferSource(){ return {connect(){}, start(){}, stop(){}, buffer:null}; }
    get destination(){ return {}; }
  };
});

describe("panel renders", () => {
  it("shows the empty state before a sample is loaded", () => {
    render(<App />);
    expect(screen.getByText("no sample loaded")).toBeInTheDocument();
    expect(screen.getByText("Drop breaks below to begin")).toBeInTheDocument();
    expect(document.getElementById("lcdname").textContent).toBe("—");
    expect(document.getElementById("lcdslices").textContent).toBe("00");
  });

  it("renders every control declared in PARAMS", () => {
    render(<App />);
    for (const id of Object.keys(PARAMS)){
      expect(document.getElementById(id), `control #${id} missing`).toBeTruthy();
    }
  });

  it("renders the action buttons", () => {
    render(<App />);
    for (const id of ["btnPlay","btnStop","btnReset","btnEven","btnTrans","btnClearSl","btnOne","btnAll"]){
      expect(document.getElementById(id), `button #${id} missing`).toBeTruthy();
    }
  });
});

describe("readouts track their controls", () => {
  it("formats the length readout as a percentage", () => {
    render(<App />);
    expect(screen.getByTestId("ratioV").textContent).toBe("200%");
    fireEvent.change(document.getElementById("ratio"), {target:{value:"3.5"}});
    expect(screen.getByTestId("ratioV").textContent).toBe("350%");
  });

  it("formats splice, transpose and rate with their units", () => {
    render(<App />);
    fireEvent.change(document.getElementById("splice"), {target:{value:"75"}});
    expect(screen.getByTestId("spliceV").textContent).toBe("75 ms");

    fireEvent.change(document.getElementById("semi"), {target:{value:"7"}});
    expect(screen.getByTestId("semiV").textContent).toBe("+7 st");

    fireEvent.change(document.getElementById("dsr"), {target:{value:"22050"}});
    expect(screen.getByTestId("dsrV").textContent).toBe("22.1k");
  });

  it("updates the LCD footer from the live params", () => {
    render(<App />);
    fireEvent.change(document.getElementById("mode"), {target:{value:"intell"}});
    // no sample loaded, so the footer still shows the prompt
    expect(document.getElementById("lcdfoot").textContent).toBe("Drop breaks below to begin");
  });

  /* Reset used to be a hardcoded defaults object in btnReset that could
     drift from the markup's value attributes. Both now come from PARAMS. */
  it("reset returns every control to its declared default", () => {
    render(<App />);
    fireEvent.change(document.getElementById("ratio"), {target:{value:"3.5"}});
    fireEvent.change(document.getElementById("bits"),  {target:{value:"6"}});
    fireEvent.change(document.getElementById("mode"),  {target:{value:"intell"}});

    fireEvent.click(document.getElementById("btnReset"));

    const d = defaults();
    expect(document.getElementById("ratio").value).toBe(String(d.ratio));
    expect(document.getElementById("bits").value).toBe(String(d.bits));
    expect(document.getElementById("mode").value).toBe(d.mode);
    expect(screen.getByTestId("ratioV").textContent).toBe("200%");
  });
});

describe("slice controls", () => {
  it("clearing slices is safe with no sample loaded", () => {
    render(<App />);
    fireEvent.click(document.getElementById("btnClearSl"));
    expect(document.getElementById("lcdslices").textContent).toBe("00");
  });

  it("divide and transients do nothing without processed audio", () => {
    render(<App />);
    fireEvent.click(document.getElementById("btnEven"));
    fireEvent.click(document.getElementById("btnTrans"));
    expect(document.getElementById("lcdslices").textContent).toBe("00");
  });
});

describe("queue", () => {
  it("starts empty", () => {
    render(<App />);
    expect(document.getElementById("queue").children.length).toBe(0);
  });

  it("highlights the drop zone while dragging over it", () => {
    render(<App />);
    const drop = screen.getByTestId("drop");
    expect(drop.className).toBe("");
    fireEvent.dragEnter(drop);
    expect(drop.className).toBe("over");
    fireEvent.dragLeave(drop);
    expect(drop.className).toBe("");
  });
});

describe("params feed the DSP unchanged", () => {
  /* The port's real risk: the UI stops speaking the DSP's dialect.
     dspControls must produce exactly what resolveParams consumes. */
  it("dspControls maps panel values onto resolveParams inputs", () => {
    const p = {...defaults(), ratio:2, splice:40, xfade:30, semi:12, mode:"cyclic"};
    const r = resolveParams(dspControls(p), 44100);
    expect(r.splice).toBe(Math.round(40/1000*44100));
    expect(r.xfade).toBe(Math.round(r.splice * 0.30));
    expect(r.rate).toBeCloseTo(2, 9);
    expect(r.intell).toBe(false);
  });

  it("mode intell reaches the DSP as intell", () => {
    const r = resolveParams(dspControls({...defaults(), mode:"intell"}), 44100);
    expect(r.intell).toBe(true);
  });

  it("UI-only params are not passed to the DSP", () => {
    const keys = Object.keys(dspControls(defaults()));
    for (const k of ["sens","sliceN","chans","wcue"]) expect(keys).not.toContain(k);
  });

  /* Only the selected file is kept reprocessed as params change, so every
     other file's cached `processed` may predate the current settings. Batch
     export must re-render those rather than reuse the cache, or the zip
     silently mixes renders from different parameter sets. */
  it("dspControls is a pure projection, so batch re-render is deterministic", () => {
    const a = dspControls({...defaults(), ratio:2});
    const b = dspControls({...defaults(), ratio:2});
    expect(a).toEqual(b);
    expect(dspControls({...defaults(), ratio:3})).not.toEqual(a);
  });
});
