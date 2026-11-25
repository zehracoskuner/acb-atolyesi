import { Handle, Position } from "@xyflow/react";
import { STATUS_META } from "./constants";

const HANDLE_POSITIONS = [Position.Top, Position.Right, Position.Bottom, Position.Left];

export default function SceneNode({ data, selected }) {
  const status = STATUS_META[data.status] || STATUS_META.idea;
  const summary = data.goal?.trim() || data.desc?.trim();
  const actColor = data.isAlternative ? "#a66b21" : data.actColor || "#868075";
  const actLabel = data.isAlternative ? "Alternatif dal" : data.actLabel || data.act;

  return (
    <article
      className={[
        "wn-node",
        data.isAlternative && "wn-node--alt",
        selected && "wn-node--selected",
        data.dimmed && "wn-node--dimmed",
        data.highlighted && "wn-node--hilite",
      ].filter(Boolean).join(" ")}
      style={{ "--act-color": actColor }}
      aria-label={`Sahne: ${data.label}`}
    >
      {HANDLE_POSITIONS.map(position => (
        <Handle
          key={`target-${position}`}
          id={`target-${position}`}
          type="target"
          position={position}
          className={`wn-handle wn-handle--target wn-handle--${position}`}
        />
      ))}
      {HANDLE_POSITIONS.map(position => (
        <Handle
          key={`source-${position}`}
          id={`source-${position}`}
          type="source"
          position={position}
          className={`wn-handle wn-handle--source wn-handle--${position}`}
        />
      ))}

      <div className="wn-rail" aria-hidden="true" />
      <div className="wn-inner">
        {actLabel && <span className="wn-act-label">{actLabel}</span>}
        <div className="wn-title">{data.label}</div>
        {summary && <p className="wn-goal-text">{summary}</p>}
        <div className="wn-status">
          <span className="wn-status-pip" style={{ background: status.color }} aria-hidden="true" />
          {status.label}
        </div>
      </div>
    </article>
  );
}
