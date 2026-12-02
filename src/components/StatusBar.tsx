import { useApp } from "../store/app";

export function StatusBar() {
  const cursor = useApp((s) => s.cursor);
  const language = useApp((s) => s.language);
  const settings = useApp((s) => s.settings);
  return (
    <div className="statusbar">
      <div className="statusbar-left" id="statusbar-left" />
      <div className="statusbar-right">
        {cursor && (
          <span>
            Ln {cursor.line}, Col {cursor.column}
          </span>
        )}
        {cursor && <span>{settings.insertSpaces ? `Spaces: ${settings.tabSize}` : `Tab Size: ${settings.tabSize}`}</span>}
        {language && <span>{language}</span>}
      </div>
    </div>
  );
}
