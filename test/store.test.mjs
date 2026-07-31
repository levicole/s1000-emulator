import { describe, it, expect } from "vitest";
import { reducer, initialState, currentFile, evenSlices } from "../src/ui/store.mjs";
import { MAX_SLICES } from "../src/dsp/transients.mjs";

/* The reducer is pure, so every state transition the UI can cause is
   testable without rendering anything. This is the layer that used to
   be untestable imperative code in main.mjs. */

const mkFile = (name, len = 1000) => ({
  name, buf: {}, slices: null, edited: false,
  lastLen: len, processed: [new Float32Array(len)], rate: 44100,
});

const withFiles = (...names) => {
  let s = reducer(initialState, {type:"addFiles", files: names.map(n => mkFile(n))});
  return s;
};

describe("file queue", () => {
  it("selects the first file added when nothing is selected", () => {
    const s = withFiles("a");
    expect(s.cur).toBe(0);
    expect(currentFile(s).name).toBe("a");
  });

  it("keeps the current selection when more files arrive", () => {
    let s = withFiles("a", "b");
    s = reducer(s, {type:"select", index:1});
    s = reducer(s, {type:"addFiles", files:[mkFile("c")]});
    expect(s.cur).toBe(1);
    expect(currentFile(s).name).toBe("b");
  });

  /* Removal index math is where the old imperative version was most
     fragile — it recomputed S.cur inline at the click handler. */
  it("shifts selection down when a file before it is removed", () => {
    let s = withFiles("a", "b", "c");
    s = reducer(s, {type:"select", index:2});
    s = reducer(s, {type:"removeFile", index:0});
    expect(currentFile(s).name).toBe("c");
  });

  it("keeps selection in range when the selected last file is removed", () => {
    let s = withFiles("a", "b");
    s = reducer(s, {type:"select", index:1});
    s = reducer(s, {type:"removeFile", index:1});
    expect(s.cur).toBe(0);
    expect(currentFile(s).name).toBe("a");
  });

  it("goes to no-selection when the last remaining file is removed", () => {
    let s = withFiles("a");
    s = reducer(s, {type:"removeFile", index:0});
    expect(s.cur).toBe(-1);
    expect(currentFile(s)).toBe(null);
  });
});

describe("slices", () => {
  it("sorts and dedupes on set", () => {
    let s = withFiles("a");
    s = reducer(s, {type:"setSlices", slices:[500, 100, 500, 300]});
    expect(currentFile(s).slices).toEqual([100, 300, 500]);
  });

  // INVARIANT 4: slice count caps at 128.
  it("caps at MAX_SLICES", () => {
    let s = withFiles("a", 5000);
    const many = Array.from({length: 400}, (_, i) => i * 4);   // all distinct, all in range
    s = reducer(s, {type:"setSlices", slices: many});
    expect(currentFile(s).slices.length).toBe(MAX_SLICES);
  });

  it("clamps slices into the processed buffer", () => {
    let s = withFiles("a", 1000);
    s = reducer(s, {type:"setSlices", slices:[-50, 99999]});
    expect(currentFile(s).slices).toEqual([0, 999]);
  });

  /* INVARIANT 2: slices index processed-sample space, so a length change
     must rescale them or exported cue points drift. */
  it("rescales markers when the processed length changes", () => {
    let s = withFiles("a", 1000);
    s = reducer(s, {type:"setSlices", slices:[0, 250, 500]});
    s = reducer(s, {type:"processed", index:0,
                    channels:[new Float32Array(2000)], rate:44100});
    expect(currentFile(s).slices).toEqual([0, 500, 1000]);
  });

  it("keeps rescaled markers inside the new buffer when shortening", () => {
    let s = withFiles("a", 1000);
    s = reducer(s, {type:"setSlices", slices:[0, 999]});
    s = reducer(s, {type:"processed", index:0,
                    channels:[new Float32Array(500)], rate:44100});
    const sl = currentFile(s).slices;
    expect(Math.max(...sl)).toBeLessThan(500);
  });

  it("leaves slices null on a file that was never edited", () => {
    let s = withFiles("a");
    s = reducer(s, {type:"processed", index:0,
                    channels:[new Float32Array(2000)], rate:44100});
    expect(currentFile(s).slices).toBe(null);
  });
});

describe("evenSlices", () => {
  it("divides the buffer evenly starting at zero", () => {
    expect(evenSlices(4, 1000)).toEqual([0, 250, 500, 750]);
  });
  it("clamps the count into 1..MAX_SLICES", () => {
    expect(evenSlices(0, 1000).length).toBe(1);
    expect(evenSlices(9999, 100000).length).toBe(MAX_SLICES);
  });
});
