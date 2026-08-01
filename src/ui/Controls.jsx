import { memo } from "react";
import { PARAMS, format } from "./params.mjs";

/* ============================================================
   parameter rows

   INVARIANT 5: every row is the same grid — label | control | value.
   That geometry lives in .row in styles.css and is the only reason the
   two .pgrid columns line up. Rows without a readout get .row--full so
   the control spans into the third track. Do not special-case widths
   here; keep the geometry in the stylesheet.

   Control is memoised. Dragging one slider changes one entry in the
   params object, but every Control receives a new element on that
   render; without memo all thirteen reconcile per input event. React's
   dev build tags each created element for DevTools (addObjectToProperties
   / addValueToProperties), which made that the single largest cost in a
   profiled drag — far above the DSP itself. `onChange` must therefore
   stay referentially stable, which is why setParam is a useCallback.
   ============================================================ */

export function Row({ id, children, full }){
  const p = PARAMS[id];
  return (
    <div className={"row" + (full ? " row--full" : "")}>
      <label htmlFor={id}>{p.label}</label>
      {children}
    </div>
  );
}

/* One control, driven entirely by its PARAMS entry. Adding a knob means
   adding a line to params.mjs — not editing markup, a format table, and
   a defaults object in three files. */
export const Control = memo(function Control({ id, value, onChange }){
  const p = PARAMS[id];
  const set = e => onChange(id, e.target.value);

  if (p.kind === "select"){
    return (
      <Row id={id} full={!p.fmt}>
        <select id={id} value={value} onChange={set}>
          {p.options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </Row>
    );
  }

  if (p.kind === "number"){
    return (
      <input type="number" id={id} value={value} min={p.min} max={p.max}
             onChange={set} aria-label={p.label} />
    );
  }

  return (
    <Row id={id}>
      <input type="range" id={id} value={value}
             min={p.min} max={p.max} step={p.step} onChange={set} />
      <span className="val" data-testid={id + "V"}>{format(id, value)}</span>
    </Row>
  );
});
