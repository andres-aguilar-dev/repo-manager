import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fuzzyFilter } from "../lib/fuzzy";

export interface PickItem {
  id: string;
  label: string;
  detail?: string;
  icon?: ReactNode;
  /** Always shown at the top, not filtered. */
  pinned?: boolean;
}

/** A command-palette style list with fuzzy filtering and keyboard navigation. */
export function QuickPick(props: {
  placeholder: string;
  items: PickItem[];
  extraItems?: (query: string) => PickItem[];
  filterKey?: (item: PickItem) => string;
  loading?: boolean;
  onPick(item: PickItem, query: string): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => {
    const extra = props.extraItems?.(query) ?? [];
    const filtered = fuzzyFilter(props.items, query, props.filterKey ?? ((i) => i.label));
    return [...extra, ...filtered];
  }, [props.items, query, props.extraItems, props.filterKey]);

  useEffect(() => setIndex(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector(".pick-item.selected")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const pick = (i: number) => {
    const item = visible[i];
    if (item) props.onPick(item, query);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal quick-pick">
        <input
          autoFocus
          className="pick-input"
          value={query}
          placeholder={props.placeholder}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setIndex((i) => Math.min(i + 1, visible.length - 1));
            else if (e.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === "Enter") pick(index);
            else if (e.key === "Escape") props.onClose();
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
        <div className="pick-list" ref={listRef}>
          {props.loading && visible.length === 0 && <div className="pick-empty">Loading…</div>}
          {!props.loading && visible.length === 0 && <div className="pick-empty">No results</div>}
          {visible.map((item, i) => (
            <div
              key={item.id}
              className={"pick-item" + (i === index ? " selected" : "")}
              onMouseMove={() => setIndex(i)}
              onClick={() => pick(i)}
            >
              {item.icon}
              <span className="pick-label">{item.label}</span>
              {item.detail && <span className="pick-detail">{item.detail}</span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
