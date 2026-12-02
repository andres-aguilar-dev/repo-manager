import { useEffect, useRef } from "react";
import { Allotment } from "allotment";
import { useApp } from "../store/app";
import { useTerminals } from "../store/terminal";
import { attachTerminal, fitTerminal, focusTerminal, getTerminal } from "../lib/terminals";
import { CloseIcon, PanelBottomIcon, PanelRightIcon, PlusIcon, SplitIcon, TerminalIcon, TrashIcon } from "./Icons";

export function TerminalPanel() {
  const groups = useTerminals((s) => s.groups);
  const activeGroup = useTerminals((s) => s.activeGroup);
  const activeTerminal = useTerminals((s) => s.activeTerminal);
  const position = useApp((s) => s.settings.terminalPosition);
  const store = useTerminals.getState();

  useEffect(() => {
    const s = useTerminals.getState();
    s.ensureOne();
    const active = useTerminals.getState().activeTerminal;
    if (active) setTimeout(() => focusTerminal(active), 50);
  }, []);

  const group = groups.find((g) => g.id === activeGroup);

  return (
    <div className="terminal-panel">
      <div className="panel-header">
        <div className="panel-tabs">
          {groups.map((g, i) => (
            <button
              key={g.id}
              className={"panel-tab" + (g.id === activeGroup ? " active" : "")}
              onClick={() => store.setActiveGroup(g.id)}
              title={g.terminals.map((t) => getTerminal(t)?.title ?? "").join(" | ")}
            >
              <TerminalIcon size={13} />
              <span>
                {i + 1}
                {g.terminals.length > 1 ? ` (${g.terminals.length})` : ""}
              </span>
            </button>
          ))}
        </div>
        <div className="panel-actions">
          <button className="icon-btn" title="New Terminal" onClick={() => store.newTerminal()}>
            <PlusIcon size={14} />
          </button>
          <button className="icon-btn" title={`Split Terminal (${navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl+"}\\)`} onClick={() => store.split()}>
            <SplitIcon size={14} />
          </button>
          <button
            className="icon-btn"
            title="Kill Terminal"
            disabled={!activeTerminal}
            onClick={() => activeTerminal && store.close(activeTerminal)}
          >
            <TrashIcon size={14} />
          </button>
          <button
            className="icon-btn"
            title={position === "bottom" ? "Move Panel Right" : "Move Panel to Bottom"}
            onClick={() => useApp.getState().updateSettings({ terminalPosition: position === "bottom" ? "right" : "bottom" })}
          >
            {position === "bottom" ? <PanelRightIcon size={14} /> : <PanelBottomIcon size={14} />}
          </button>
          <button className="icon-btn" title="Hide Panel" onClick={() => useApp.getState().togglePanel(false)}>
            <CloseIcon size={14} />
          </button>
        </div>
      </div>
      <div className="panel-body">
        {group && (
          <Allotment key={group.id + position} vertical={position === "right"} separator>
            {group.terminals.map((id) => (
              <Allotment.Pane key={id} minSize={80}>
                <TerminalView id={id} active={id === activeTerminal} />
              </Allotment.Pane>
            ))}
          </Allotment>
        )}
      </div>
    </div>
  );
}

function TerminalView({ id, active }: { id: string; active: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current!;
    attachTerminal(id, host);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitTerminal(id));
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [id]);

  useEffect(() => {
    if (active) focusTerminal(id);
  }, [active, id]);

  return (
    <div
      className={"terminal-view" + (active ? " active" : "")}
      ref={hostRef}
      onMouseDown={() => useTerminals.getState().setActiveTerminal(id)}
    />
  );
}
