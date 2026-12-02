import { useEffect } from "react";
import { useApp } from "../store/app";
import { THEMES } from "../lib/themes";
import { DEFAULT_SETTINGS, MAX_ZOOM_LEVEL, MIN_ZOOM_LEVEL, zoomFactor, type Settings } from "../lib/settings";
import { CloseIcon } from "./Icons";

export function SettingsModal() {
  const settings = useApp((s) => s.settings);
  const update = useApp((s) => s.updateSettings);
  const close = () => useApp.getState().setModal(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const select = <K extends keyof Settings>(key: K, options: [Settings[K], string][]) => (
    <select value={String(settings[key])} onChange={(e) => update({ [key]: options.find(([v]) => String(v) === e.target.value)?.[0] } as Partial<Settings>)}>
      {options.map(([v, label]) => (
        <option key={String(v)} value={String(v)}>
          {label}
        </option>
      ))}
    </select>
  );

  const number = (key: keyof Settings, min: number, max: number) => (
    <input
      type="number"
      min={min}
      max={max}
      value={settings[key] as number}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (v >= min && v <= max) update({ [key]: v } as Partial<Settings>);
      }}
    />
  );

  const toggle = (key: keyof Settings) => (
    <input type="checkbox" checked={settings[key] as boolean} onChange={(e) => update({ [key]: e.target.checked } as Partial<Settings>)} />
  );

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal settings">
        <div className="modal-header">
          <span>Settings</span>
          <button className="icon-btn" onClick={close}>
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="settings-body">
          <h3>Appearance</h3>
          <Row label="Theme">
            {select(
              "theme",
              THEMES.map((t) => [t.id, `${t.name} (${t.kind === "dark" ? "dark" : "light"})`]),
            )}
          </Row>
          {/* A div, not a <label>: clicking the label text would press the first button. */}
          <div className="settings-row">
            <span>Zoom</span>
            <span className="zoom-control">
              <button className="btn" onClick={() => useApp.getState().zoom(-1)} disabled={settings.zoomLevel <= MIN_ZOOM_LEVEL}>
                −
              </button>
              <span className="zoom-value">{Math.round(zoomFactor(settings.zoomLevel) * 100)}%</span>
              <button className="btn" onClick={() => useApp.getState().zoom(1)} disabled={settings.zoomLevel >= MAX_ZOOM_LEVEL}>
                +
              </button>
            </span>
          </div>
          <Row label="Sidebar position">
            {select("sidebarSide", [
              ["left", "Left"],
              ["right", "Right"],
            ])}
          </Row>
          <Row label="Terminal position">
            {select("terminalPosition", [
              ["bottom", "Bottom"],
              ["right", "Right"],
            ])}
          </Row>
          <h3>Editor</h3>
          <Row label="Font size">{number("editorFontSize", 8, 40)}</Row>
          <Row label="Line height">{number("editorLineHeight", 0, 80)}</Row>
          <Row label="Font family">
            <input type="text" value={settings.editorFontFamily} onChange={(e) => update({ editorFontFamily: e.target.value || DEFAULT_SETTINGS.editorFontFamily })} />
          </Row>
          <Row label="Tab size">{number("tabSize", 1, 16)}</Row>
          <Row label="Insert spaces">{toggle("insertSpaces")}</Row>
          <Row label="Word wrap">{toggle("wordWrap")}</Row>
          <Row label="Minimap">{toggle("minimap")}</Row>
          <Row label="Font ligatures">{toggle("fontLigatures")}</Row>
          <Row label="Render whitespace">
            {select("renderWhitespace", [
              ["none", "None"],
              ["selection", "Selection"],
              ["all", "All"],
            ])}
          </Row>
          <h3>Git</h3>
          <Row label="Side-by-side diffs">{toggle("diffSideBySide")}</Row>
          <h3>Terminal</h3>
          <Row label="Font size">{number("terminalFontSize", 8, 40)}</Row>
          <Row label="Shell">
            <input type="text" placeholder="$SHELL" value={settings.terminalShell} onChange={(e) => update({ terminalShell: e.target.value })} />
          </Row>
        </div>
        <div className="modal-footer">
          <button
            className="btn"
            onClick={() => {
              close();
              useApp.getState().openFile(useApp.getState().settingsPath, { preview: false });
            }}
          >
            Open settings.json
          </button>
          <button className="btn" onClick={() => update(DEFAULT_SETTINGS)}>
            Reset to defaults
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="settings-row">
      <span>{label}</span>
      {children}
    </label>
  );
}
