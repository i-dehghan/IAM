import { useState, useEffect, useRef, type ReactNode } from "react";
import { Archive, LoaderCircle, Moon, Sun, Building2, AlertCircle, CheckCircle2, PanelRight, MoveHorizontal, type LucideIcon } from "lucide-react";
import { applyAppearance, deploymentAppearance, type Theme } from "./appearance";

// Only the visual preference is persisted, never identity or session state.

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
applyAppearance(deploymentAppearance);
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

// These are presentation-only: the caller retains ownership of scope and auth.
export function ScopeSelect({label, value, options, onChange}: {
  label: string; value: string; options: {id:string; name:string}[];
  onChange: (value:string)=>void;
}) {
  return <div className="tenant-select ui-scope-select">
    <Building2 size={18} aria-hidden="true"/>
    <select aria-label={label} value={value} onChange={event=>onChange(event.target.value)}>
      <option value="">انتخاب سازمان</option>
      {options.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
    </select>
  </div>;
}

export function MetricCard({label, value, icon: Icon, className = ""}: {
  label: string; value: number | string; icon: LucideIcon; className?: string;
}) {
  return <article className={className + " ui-metric"}><Icon size={22} aria-hidden="true" />
    <div><strong>{typeof value === "number" ? value.toLocaleString("fa-IR") : value}</strong><small>{label}</small></div>
  </article>;
}

export function Feedback({kind, children}: {kind:"error"|"success";children:ReactNode}) {
  const Icon = kind === "error" ? AlertCircle : CheckCircle2;
  return <div role={kind==="error"?"alert":"status"} className={kind==="error"?"notice":"success"}><Icon size={18} aria-hidden="true" /><div>{children}</div></div>;
}

export function WorkspaceToggle({collapsed,onToggle}: {collapsed:boolean;onToggle:()=>void}) {
  return <button type="button" className="ui-nav-toggle theme-toggle" aria-label={collapsed?"باز کردن نوار کناری":"جمع کردن نوار کناری"} aria-expanded={!collapsed} onClick={onToggle}><PanelRight size={18} aria-hidden="true"/></button>;
}

export function SkipLink({target}: {target:string}) {
  return <a className="ui-skip-link" href={"#"+target}>رفتن به محتوای اصلی</a>;
}

// Preserve real table semantics and keyboard scrolling; only show a hint when needed.
export function ScrollableRegion({label,children}:{label:string;children:ReactNode}) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflow,setOverflow] = useState(false);
  useEffect(()=>{
    const element = ref.current;
    if(!element)return;
    const update=()=>setOverflow(element.scrollWidth>element.clientWidth+1);
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if(element.firstElementChild)observer.observe(element.firstElementChild);
    update();
    return ()=>observer.disconnect();
  },[children]);
  return <div className="ui-scrollable-region">
    {overflow&&<div className="ui-scroll-hint"><MoveHorizontal size={16} aria-hidden="true"/> برای مشاهده ستون‌های دیگر، جدول را به صورت افقی حرکت دهید.</div>}
    <div ref={ref} className="table-scroll" tabIndex={0} role="region" aria-label={label}>{children}</div>
  </div>;
}
