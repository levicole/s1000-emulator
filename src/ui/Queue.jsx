import { memo, useState, useRef } from "react";

/* Drop zone + file queue. The window-level dragover/drop preventDefault
   pair stops the browser from navigating away when a break is dropped
   outside the target.

   Memoised: the queue only changes when files are added, removed, or
   selected, but the panel re-renders on every slider event. */
function Queue({ files, cur, onAdd, onSelect, onRemove }){
  const [over, setOver] = useState(false);
  const picker = useRef(null);

  const accept = e => {
    e.preventDefault();
    setOver(false);
    onAdd([...e.dataTransfer.files]);
  };

  return (
    <>
      <div
        id="drop"
        data-testid="drop"
        className={over ? "over" : ""}
        onClick={() => picker.current.click()}
        onDragEnter={e => { e.preventDefault(); setOver(true); }}
        onDragOver={e => { e.preventDefault(); setOver(true); }}
        onDragLeave={e => { e.preventDefault(); setOver(false); }}
        onDrop={accept}
      >
        Drop breaks here<br />or click to choose files
      </div>

      <input
        type="file" id="picker" ref={picker} hidden multiple
        accept="audio/*,.wav,.aif,.aiff,.mp3,.flac,.ogg"
        onChange={e => { onAdd([...e.target.files]); e.target.value = ""; }}
      />

      <ul id="queue">
        {files.map((f, i) => (
          <li key={i} className={i === cur ? "sel" : ""} onClick={() => onSelect(i)}>
            <span className="nm">{f.name}</span>
            <span className="sl">{f.slices ? f.slices.length : 0}</span>
            <span
              className="x" title="Remove"
              onClick={e => { e.stopPropagation(); onRemove(i); }}
            >&times;</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export default memo(Queue);
