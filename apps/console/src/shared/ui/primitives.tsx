import { useState } from "react";
import { Archive, LoaderCircle, Moon, Sun } from "lucide-react";

// Only the visual preference is persisted, never identity or session state.
type Theme = "light" | "dark";
const themeKey = "imbria-appearance";
function initialTheme(): Theme {
  try {
    const stored = localStorage.getItem(themeKey);
    if (stored === "light" || stored === "dark") return stored;
  } catch { /* appearance is available even when storage is disabled */ }
  return location.pathname.startsWith("/developer") ? "dark" : "light";
}
function applyTheme(theme: Theme) {
  document.documentElement.dataset.imbriaTheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#111827" : "#f6f8fb");
}
applyTheme(initialTheme());
export function ThemeToggle() {
  const [theme, setTheme] = useState(initialTheme);
  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    applyTheme(next);
    try { localStorage.setItem(themeKey, next); } catch { /* nonessential state */ }
  }
  return <button type="button" className="theme-toggle" aria-label="تغییر پوسته" aria-pressed={theme === "dark"} title={theme === "dark" ? "پوسته روشن" : "پوسته تیره"} onClick={toggle}>
    {theme === "dark" ? <Sun size={18} aria-hidden="true"/> : <Moon size={18} aria-hidden="true"/>}
  </button>;
}
export function EmptyState({ text = "موردی برای نمایش وجود ندارد.", detail }: { text?: string; detail?: string }) {
  return <div className="empty ui-empty"><span className="ui-empty-icon"><Archive size={23} strokeWidth={1.6} aria-hidden="true" /></span><strong>{text}</strong>{detail && <span>{detail}</span>}</div>;
}
export function LoadingPage({ text = "در حال بارگذاری…" }: {text?: string}) {
  return <div className="center ui-loading-page" role="status"><div><LoaderCircle size={31} aria-hidden="true"/><span>{text}</span></div></div>;
}
