import { type FormEvent, useState } from "react";
import { themeColor } from "../theme-color";
import type { Project } from "./bridge";
import { Dialog } from "./Dialog";

/** A card's look: its color and display name. The folder on disk keeps its own name. */
export function EditProject({
  project,
  palette,
  onSave,
  onClose,
}: {
  project: Project;
  palette: string[];
  onSave: (look: { color: string; name: string }) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [color, setColor] = useState(project.color);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave({ color, name });
  };

  return (
    <Dialog title="Edit project" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label>
          <span>Name</span>
          <input
            ref={(input) => input?.focus()}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="dialog-field">
          <span>Color</span>
          <div className="dialog-swatches">
            {palette.map((option) => (
              <button
                key={option}
                type="button"
                className="swatch"
                style={{ background: themeColor(option) }}
                aria-label={`Color ${option}`}
                aria-pressed={option === color}
                onClick={() => setColor(option)}
              />
            ))}
          </div>
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit">Save</button>
        </div>
      </form>
    </Dialog>
  );
}
