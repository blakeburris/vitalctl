import { useEffect } from "react";
import { Keyboard, X } from "lucide-react";
import { compactIcon } from "./iconProps";

const SHORTCUTS = [
  { keys: ["["], desc: "Cool mattress by 2" },
  { keys: ["]"], desc: "Warm mattress by 2" },
  { keys: ["P"], desc: "Toggle mattress power on / off" },
  { keys: ["1"], desc: "Switch to Mattress" },
  { keys: ["2"], desc: "Switch to Checklist" },
  { keys: ["3"], desc: "Switch to Biometrics" },
  { keys: ["?"], desc: "Toggle keyboard shortcuts" },
  { keys: ["Esc"], desc: "Close dialogs" },
];

export default function ShortcutSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-sheet card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-sheet-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="card-head">
          <h2 id="shortcut-sheet-title" className="heading-with-icon">
            <Keyboard {...compactIcon} />
            Keyboard shortcuts
          </h2>
          <button type="button" className="btn ghost compact" aria-label="Close shortcuts" onClick={onClose}>
            <X {...compactIcon} />
            Close
          </button>
        </div>
        <dl className="shortcut-list">
          {SHORTCUTS.map((entry) => (
            <div key={entry.desc} className="shortcut-row">
              <dt>{entry.desc}</dt>
              <dd>
                {entry.keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
