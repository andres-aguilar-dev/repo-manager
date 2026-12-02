import { create } from "zustand";
import { createTerminal, disposeAll, disposeTerminal, focusTerminal } from "../lib/terminals";
import { useApp } from "./app";

/** A tab in the terminal panel holding one or more split terminals. */
export interface TermGroup {
  id: string;
  terminals: string[];
}

interface TerminalState {
  groups: TermGroup[];
  activeGroup: string | null;
  activeTerminal: string | null;

  ensureOne(): void;
  newTerminal(): void;
  split(): void;
  close(id: string): void;
  closeAll(): void;
  setActiveGroup(id: string): void;
  setActiveTerminal(id: string): void;
}

let groupCounter = 0;

function spawn(): string {
  const { settings, root } = useApp.getState();
  return createTerminal(settings, root ?? "/").id;
}

export const useTerminals = create<TerminalState>((set, get) => ({
  groups: [],
  activeGroup: null,
  activeTerminal: null,

  ensureOne() {
    if (get().groups.length === 0) get().newTerminal();
  },

  newTerminal() {
    const term = spawn();
    const group: TermGroup = { id: `group-${++groupCounter}`, terminals: [term] };
    set((s) => ({ groups: [...s.groups, group], activeGroup: group.id, activeTerminal: term }));
    setTimeout(() => focusTerminal(term), 50);
  },

  split() {
    const { groups, activeGroup, activeTerminal } = get();
    const group = groups.find((g) => g.id === activeGroup);
    if (!group) return get().newTerminal();
    const term = spawn();
    const idx = activeTerminal ? group.terminals.indexOf(activeTerminal) + 1 : group.terminals.length;
    const terminals = [...group.terminals];
    terminals.splice(idx, 0, term);
    set({
      groups: groups.map((g) => (g.id === group.id ? { ...g, terminals } : g)),
      activeTerminal: term,
    });
    setTimeout(() => focusTerminal(term), 50);
  },

  close(id) {
    disposeTerminal(id);
    const groups = get()
      .groups.map((g) => ({ ...g, terminals: g.terminals.filter((t) => t !== id) }))
      .filter((g) => g.terminals.length > 0);
    let { activeGroup, activeTerminal } = get();
    if (!groups.some((g) => g.id === activeGroup)) activeGroup = groups[groups.length - 1]?.id ?? null;
    const group = groups.find((g) => g.id === activeGroup);
    if (!group?.terminals.includes(activeTerminal ?? "")) activeTerminal = group?.terminals[0] ?? null;
    set({ groups, activeGroup, activeTerminal });
    if (groups.length === 0) useApp.getState().togglePanel(false);
    else if (activeTerminal) setTimeout(() => focusTerminal(activeTerminal!), 30);
  },

  closeAll() {
    disposeAll();
    set({ groups: [], activeGroup: null, activeTerminal: null });
  },

  setActiveGroup(id) {
    const group = get().groups.find((g) => g.id === id);
    set({ activeGroup: id, activeTerminal: group?.terminals[0] ?? null });
    if (group) setTimeout(() => focusTerminal(group.terminals[0]), 30);
  },

  setActiveTerminal(id) {
    set({ activeTerminal: id });
  },
}));
