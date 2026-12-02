import { useApp } from "../store/app";
import { CloseIcon } from "./Icons";

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={"toast " + t.kind}>
          <span>{t.text}</span>
          <button className="icon-btn" onClick={() => useApp.getState().dismissToast(t.id)}>
            <CloseIcon size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
