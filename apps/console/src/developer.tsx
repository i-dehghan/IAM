import { useState, useEffect, useRef, type FormEvent } from "react";
import type { User } from "oidc-client-ts";
import * as Dialog from "@radix-ui/react-dialog";
import {
  KeyRound,
  Code2,
  Building2,
  ShieldCheck,
  Plus,
  Activity,
  LogOut,
  Copy,
  ExternalLink,
  Boxes,
  Settings2,
  RefreshCw,
  Menu,
  ChevronDown,
} from "lucide-react";
import "./developer.css";
import { ProductPlans } from "./product-plans";
import { PRODUCT_NAME } from "./brand";
import { EmptyState, ThemeToggle, ScopeSelect, Feedback, WorkspaceToggle, SkipLink, MetricCard, ScrollableRegion } from "./shared/ui/primitives";
import type { DeveloperPage } from "./contexts/developer-directory/domain/navigation";
import { createDeveloperClient } from "./contexts/developer-directory/application/client";
import { fetchTransport } from "./shared/infrastructure/fetch-transport";
type Row = Record<string, any>;
const fa = (v: number) => v.toLocaleString("fa-IR");
export function DeveloperPortal({
  user,
  onLogout,
}: {
  user: User;
  onLogout: () => void;
}) {
  const [orgs, setOrgs] = useState<Row[]>([]),
    [org, setOrg] = useState(""),
    [apps, setApps] = useState<Row[]>([]),
    [keys, setKeys] = useState<Row[]>([]),
    [app, setApp] = useState(""),
    [scopeOptions, setScopeOptions] = useState<Row[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [tab, setTab] = useState<DeveloperPage>("keys"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [revealed, setRevealed] = useState<Row>(),
    [notice, setNotice] = useState(""),
    [loading, setLoading] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [mobileMenu, setMobileMenu] = useState(false);
  const mobileMenuToggle=useRef<HTMLButtonElement>(null);
  const scope = useRef({org: "", app: "", epoch: 0, page: 0});
  const orgRequest = useRef(0), scopesRequest = useRef(0), running = useRef(false);
  function chooseApp(value: string) {
    if (scope.current.app === value) return;
    scope.current.app = value;
    ++scopesRequest.current;
    setApp(value); setScopeOptions([]); setSelected([]);
  }
  function chooseOrg(value: string) {
    if (scope.current.org === value) return;
    scope.current.org = value;
    ++scope.current.epoch; ++orgRequest.current;
    chooseApp("");
    setOrg(value); setApps([]); setKeys([]); setRevealed(undefined);
    setError(""); setNotice(""); setLoading(Boolean(value));
  }
  const request = createDeveloperClient(fetchTransport, user.access_token);
  const api = (path: string, body?: Row) => request<any>(path, body);
  const root = "/organizations/" + org;
  async function refresh() {
    if (!org || scope.current.org !== org) return;
    const generation = scope.current.epoch, request = ++orgRequest.current;
    const current = () => scope.current.epoch === generation && orgRequest.current === request;
    setLoading(true);
    try {
      const [a, k] = await Promise.all([
        api(root + "/applications"),
        api(root + "/api-keys"),
      ]);
      if (!current()) return;
      setApps(a); setKeys(k);
      chooseApp(a.some((x: Row) => x.id === scope.current.app && x.auth_type !== "machine" && x.enabled)
        ? scope.current.app : (a.find((x: Row) => x.auth_type !== "machine" && x.enabled)?.id ?? ""));
    } catch (e) { if (current()) setError((e as Error).message); }
    finally { if (current()) setLoading(false); }
  }
  useEffect(() => {
    api("/organizations").then((a) => { setOrgs(a); chooseOrg(a[0]?.id ?? ""); })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => { void refresh(); }, [org]);
  useEffect(() => {
    if (!org || !app || scope.current.org !== org || scope.current.app !== app) return;
    const generation = scope.current.epoch, request = ++scopesRequest.current;
    const current = () => scope.current.epoch === generation && scopesRequest.current === request;
    api(root + "/applications/" + app + "/scopes")
      .then(x => { if (current()) setScopeOptions(x); })
      .catch(e => { if (current()) setError(e.message); });
  }, [org, app]);
  async function mutate(path: string, body: Row, show = false) {
    if (running.current || scope.current.org !== org) return;
    running.current = true;
    const generation = scope.current.epoch, page = scope.current.page;
    const current = () => scope.current.epoch === generation && scope.current.page === page;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api(path, body);
      if (scope.current.epoch === generation) await refresh();
      if (!current()) return;
      if (show) setRevealed(result);
      setNotice("تغییرات ثبت شد.");
    } catch (e) { if (current()) setError((e as Error).message); }
    finally { running.current = false; setBusy(false); }
  }
  function form(
    e: FormEvent<HTMLFormElement>,
    submit: (v: Record<string, string>) => void,
  ) {
    e.preventDefault();
    submit(
      Object.fromEntries(new FormData(e.currentTarget)) as Record<
        string,
        string
      >,
    );
  }
  const active = keys.filter(
    (k) => !k.revoked_at && new Date(k.expires_at) > new Date(),
  );
  return (
    <div
      dir="rtl"
      className={"developer-page ui-workspace grid grid-cols-1 lg:grid-cols-[245px_minmax(0,1fr)]" + (collapsed ? " ui-nav-collapsed" : "")}
    >
      <SkipLink target="developer-content" />
      <aside className={"dp-sidebar" + (mobileMenu?" dp-mobile-open":"")}>
        <div className="dp-brand">
          <div className="dp-brand-mark">
            <Code2 />
          </div>
          <div>
            <strong>{PRODUCT_NAME} Developer</strong>
            <small className="block text-xs text-slate-400 mt-1">
              پرتال توسعه‌دهندگان سازمانی
            </small>
          </div>
        </div>
        <button ref={mobileMenuToggle} type="button" className="dp-mobile-menu" aria-label="منوی پرتال" aria-expanded={mobileMenu} aria-controls="developer-navigation" onClick={()=>setMobileMenu(!mobileMenu)}><Menu size={19} aria-hidden="true"/><ChevronDown size={16} aria-hidden="true"/></button>
        <div className="dp-nav-heading">فضای توسعه و یکپارچه‌سازی</div>
        <div className="dp-mobile-current">{({keys:"کلیدهای API",clients:"OAuth Clients","product-plans":"پلن‌های تجاری",organization:"تنظیمات سازمان",docs:"مستندات اتصال"} as Record<DeveloperPage,string>)[tab]}</div>
        <nav id="developer-navigation" aria-label="ناوبری توسعه‌دهندگان" className="dp-nav-list" onKeyDown={event=>{if(event.key==="Escape"&&mobileMenu){setMobileMenu(false);mobileMenuToggle.current?.focus();}}}>{(
          [
            ["keys", "کلیدهای API", KeyRound],
            ["clients", "OAuth Clients", ShieldCheck],
            ["product-plans", "پلن‌های تجاری", Boxes],
            ["organization", "تنظیمات سازمان", Settings2],
            ["docs", "مستندات اتصال", ExternalLink],
          ] as const
        ).map(([v, label, Icon]) => (
          <button
            key={v}
            className={"dp-nav " + (tab === v ? "active" : "")}
            aria-current={tab === v ? "page" : undefined}
            aria-label={label}
            title={label}
            onClick={() => {
              ++scope.current.page;
              setTab(v);
              setRevealed(undefined);
              if(mobileMenu){setMobileMenu(false);mobileMenuToggle.current?.focus();}
            }}
          >
            <Icon size={20} aria-hidden="true" />
            <span className="ui-nav-text">{label}</span>
          </button>
        ))}</nav>
        <button className="dp-nav dp-logout" aria-label="خروج از پرتال" title="خروج از پرتال" onClick={onLogout}>
          <LogOut size={18} /> <span className="ui-nav-text">خروج از پرتال</span>
        </button>
      </aside>
      <main className="dp-content" id="developer-content" tabIndex={-1}>
        <header className="dp-top-header flex items-center justify-between flex-wrap gap-4 mb-7">
          <div>
            <p className="eyebrow top-breadcrumb">پرتال توسعه‌دهندگان <span aria-hidden="true">/</span> فضای کار</p>
            <h1 className="text-2xl font-bold mt-1">مدیریت اتصال سرویس‌ها</h1>
            <p className="ui-current-scope">{orgs.find(o=>o.id===org)?.name || "انتخاب فضای کاری"}</p>
          </div>
          <div className="dp-header-controls"><WorkspaceToggle collapsed={collapsed} onToggle={()=>setCollapsed(!collapsed)} /><ThemeToggle /><ScopeSelect label="سازمان پرتال" value={org} options={orgs.map(o=>({id:o.id,name:o.name}))} onChange={chooseOrg} />
          <button
            className="dp-secondary dp-refresh" disabled={!org || loading || busy}
            onClick={() => refresh().catch((e) => setError(e.message))}
          >
            <RefreshCw size={17} aria-hidden="true"/> به‌روزرسانی مصرف
          </button></div>
        </header>
        {loading && <div className="dp-loading" role="status"><span className="loading-dot" /> در حال دریافت اطلاعات سازمان…</div>}
        {error && (
          <Feedback kind="error">{error}</Feedback>
        )}
        {notice && (
          <Feedback kind="success">{notice}</Feedback>
        )}
        <div key={org} aria-busy={loading || busy} inert={loading || busy ? true : undefined}>
        <div className="dp-hero flex justify-between items-center gap-4 mb-5">
          <div>
            <p className="text-xs tracking-widest">SECURE INTEGRATIONS</p>
            <h2 className="text-2xl font-bold mt-3">
              یک مرکز برای همه یکپارچه‌سازی‌ها
            </h2>
            <p>
              کلیدهای محدود به محصول، حسابرسی و دسترسی مستقل برای سازمان شما.
            </p>
          </div>
          <ShieldCheck
            size={56}
            strokeWidth={1.2}
            className="hidden sm:block"
          />
        </div>
        <div className="dp-metrics grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
          {[
            [active.length, "کلید فعال", KeyRound],
            [apps.length, "محصول", Code2],
            [
              keys.reduce((a, k) => a + Number(k.use_count), 0),
              "درخواست مجاز",
              Activity,
            ],
          ].map(([n, label, I]: any) => (
            <MetricCard key={label} className="dp-metric" label={label} icon={I} value={n} />
          ))}
        </div>
        {tab === "keys" && (
          <section className="dp-panel">
            <div className="panel-heading"><div><h2>کلیدهای API</h2><p>صدور، چرخش و ابطال کلیدهای محدود به محصول</p></div><KeyRound size={23} aria-hidden="true"/></div>
            {org && (
              <form
                className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6"
                onSubmit={(e) =>
                  form(e, (v) =>
                    mutate(
                      root + "/api-keys",
                      {
                        label: v.label,
                        applicationId: app,
                        scopes: selected,
                        days: Number(v.days),
                      },
                      true,
                    ),
                  )
                }
              >
                <label>
                  نام کلید
                  <input
                    name="label"
                    required
                    placeholder="سرویس یکپارچه‌سازی"
                  />
                </label>
                <label>
                  محصول مقصد
                  <select
                    aria-label="محصول مقصد"
                    value={app}
                    onChange={(e) => chooseApp(e.target.value)}
                    required
                  >
                    <option value="">انتخاب</option>
                    {apps
                      .filter((a) => a.enabled && a.auth_type !== "machine")
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </label>
                <div>
                  <p className="text-sm mb-2">مجوزهای مجاز محصول</p>
                  <div className="flex flex-wrap gap-2">
                    {scopeOptions.map((s) => (
                      <label key={s.code} className="switch">
                        <input
                          type="checkbox"
                          checked={selected.includes(s.code)}
                          onChange={(e) =>
                            setSelected((v) =>
                              e.target.checked
                                ? [...v, s.code]
                                : v.filter((x) => x !== s.code),
                            )
                          }
                        />
                        <code dir="ltr">{s.code}</code>
                      </label>
                    ))}
                  </div>
                  {!scopeOptions.length && (
                    <p className="text-xs">
                      ابتدا مجوز محصول در IAM تعریف شود.
                    </p>
                  )}
                </div>
                <label>
                  اعتبار (روز، حداکثر ۹۰)
                  <input
                    type="number"
                    name="days"
                    min={1}
                    max={90}
                    defaultValue={30}
                    required
                  />
                </label>
                <button
                  className="dp-button"
                  disabled={busy || !app || !selected.length}
                >
                  <Plus size={18} /> ساخت API Key
                </button>
              </form>
            )}
            <ScrollableRegion label="جدول کلیدهای API">
              {!keys.length ? (
                <EmptyState text="هنوز کلیدی ساخته نشده است." detail="با فرم بالا اولین کلید محدود به محصول را بسازید."/>
              ) : (
                <table>
                  <thead>
                    <tr>
                      {[
                        "نام",
                        "محصول",
                        "پیشوند",
                        "مجوز",
                        "مصرف",
                        "وضعیت",
                        "عملیات",
                      ].map((x) => (
                        <th key={x} scope="col">{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k.id}>
                        <td>{k.label}</td>
                        <td>{k.application_id}</td>
                        <td dir="ltr">{k.preview}</td>
                        <td>{k.scopes.join("، ")}</td>
                        <td>
                          {fa(Number(k.use_count))}
                          <small className="block text-xs text-slate-400">
                            {k.last_used_at
                              ? new Date(k.last_used_at).toLocaleString("fa-IR")
                              : "بدون مصرف"}
                          </small>
                        </td>
                        <td>
                          <span
                            className={
                              "dp-pill " +
                              (active.some((a) => a.id === k.id) ? "" : "off")
                            }
                          >
                            {k.revoked_at
                              ? "ابطال‌شده"
                              : new Date(k.expires_at) <= new Date()
                                ? "منقضی"
                                : "فعال"}
                          </span>
                          <small className="block text-xs mt-1">
                            {new Date(k.expires_at).toLocaleDateString("fa-IR")}
                          </small>
                        </td>
                        <td>
                          {!k.revoked_at && (
                            <div className="flex gap-2">
                              <button
                                className="dp-secondary small"
                                onClick={() => {
                                  if (window.confirm("کلید قبلی ابطال شود؟"))
                                    mutate(
                                      root + "/api-keys/" + k.id + "/rotate",
                                      { days: 30 },
                                      true,
                                    );
                                }}
                              >
                                چرخش
                              </button>
                              <button
                                className="danger small"
                                onClick={() => {
                                  if (window.confirm("کلید ابطال شود؟"))
                                    mutate(
                                      root + "/api-keys/" + k.id + "/revoke",
                                      {},
                                    );
                                }}
                              >
                                ابطال
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </ScrollableRegion>
          </section>
        )}
        {tab === "clients" && (
          <section className="dp-panel">
            <div className="panel-heading"><div><h2>Clientهای OAuth</h2><p>مدیریت اتصال امن برنامه‌ها با هویت یکپارچه</p></div><ShieldCheck size={23} aria-hidden="true"/></div>
            {org && (
              <form
                className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6"
                onSubmit={(e) =>
                  form(e, (v) =>
                    mutate(
                      root + "/applications",
                      {
                        id: v.id,
                        name: v.name,
                        authType: v.authType,
                        redirectUris: [v.redirect],
                        logoutUris: v.logout ? [v.logout] : [],
                      },
                      true,
                    ),
                  )
                }
              >
                <label>
                  نام
                  <input name="name" required />
                </label>
                <label>
                  Client ID
                  <input name="id" dir="ltr" required />
                </label>
                <label>
                  نوع Client
                  <select name="authType">
                    <option value="public">Public</option>
                    <option value="confidential">Confidential</option>
                  </select>
                </label>
                <label>
                  Redirect URI
                  <input name="redirect" dir="ltr" required />
                </label>
                <label>
                  Logout URI
                  <input name="logout" dir="ltr" />
                </label>
                <button className="dp-button" disabled={busy}>
                  ثبت Client
                </button>
              </form>
            )}
            <ScrollableRegion label="جدول OAuth Clients">
              <table>
                <thead>
                  <tr>
                    {["نام", "شناسه", "نوع", "عملیات"].map((x) => (
                      <th key={x} scope="col">{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {apps.map((a) => (
                    <tr key={a.id}>
                      <td>{a.name}</td>
                      <td>{a.id}</td>
                      <td>{a.auth_type}</td>
                      <td>
                        {a.platform_managed ? <span className="dp-muted">مدیریت پلتفرم</span> : a.auth_type !== "public" && (
                          <button
                            className="dp-secondary small"
                            onClick={() => {
                              if (
                                window.confirm(
                                  "توکن‌های قبلی این Client ابطال می‌شوند. ادامه؟",
                                )
                              )
                                mutate(
                                  root +
                                    "/applications/" +
                                    a.id +
                                    "/rotate-secret",
                                  {},
                                  true,
                                );
                            }}
                          >
                            چرخش Secret
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollableRegion>
          </section>
        )}
        {tab === "product-plans" && org && (<ProductPlans key={org} user={user} org={org} apps={apps.map(a=>({id:a.id,name:a.name,enabled:a.enabled,auth_type:a.auth_type}))} />)}
        {tab === "organization" && org && (
          <><AuthorizationModeSettings key={"mode:" + org} user={user} org={org} /><OrganizationSettings key={org} user={user} org={org} /></>
        )}
        {tab === "docs" && (
          <section className="dp-panel">
            <h2>مستندات اتصال</h2>
            <div className="grid gap-3">
              <a
                className="dp-secondary p-4 rounded-lg"
                href="/api/v1/auth/openapi.json"
                target="_blank"
                rel="noreferrer"
              >
                OpenAPI JSON
              </a>
              <a
                className="dp-secondary p-4 rounded-lg"
                href="https://github.com/i-dehghan/IAM/blob/main/docs/api/OAUTH_CLIENTS_FA.md"
                target="_blank"
                rel="noreferrer"
              >
                راهنمای OAuth و SDK
              </a>
              <a
                className="dp-secondary p-4 rounded-lg"
                href="https://github.com/i-dehghan/IAM/blob/main/docs/api/DEVELOPER_PORTAL_FA.md"
                target="_blank"
                rel="noreferrer"
              >
                راهنمای API Key و مصرف
              </a>
              <a className="dp-secondary p-4 rounded-lg" href="https://github.com/i-dehghan/IAM/tree/main/examples/dotnet-product" target="_blank" rel="noreferrer">نمونه اتصال ASP.NET Core</a>
            </div>
          </section>
        )}
        </div>
      </main>
      <Dialog.Root
        open={!!(revealed?.key || revealed?.clientSecret)}
        onOpenChange={(v) => {
          if (!v) setRevealed(undefined);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="dp-dialog-overlay" />
          <Dialog.Content className="dp-dialog">
            <Dialog.Title>کلید جدید، فقط همین یک‌بار</Dialog.Title>
            <Dialog.Description>
              کلید را در Secret Store سرویس ذخیره کنید. پس از بستن، قابل مشاهده
              نیست.
            </Dialog.Description>
            <code aria-label="کلید ایجاد شده">
              {revealed?.key ?? revealed?.clientSecret}
            </code>
            <div className="flex gap-2 mt-4">
              <button
                className="dp-button"
                onClick={() =>
                  navigator.clipboard
                    .writeText(revealed?.key ?? revealed?.clientSecret ?? "")
                    .then(() => setNotice("کپی شد"))
                    .catch(() => setError("کپی ناموفق"))
                }
              >
                <Copy size={17} /> کپی
              </button>
              <Dialog.Close asChild>
                <button className="dp-secondary">بستن و فراموش کردن</button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function AuthorizationModeSettings({ user, org }: { user: User; org: string }) {
  const [mode, setMode] = useState<"centralized" | "identity_only">();
  const [selected, setSelected] = useState<"centralized" | "identity_only">("centralized");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = "/api/v1/developer/organizations/" + org + "/authorization-mode";
  const request = async (body?: Row) => {
    const r = await fetch(endpoint, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + user.access_token, ...(body ? {"Content-Type": "application/json"} : {}) },
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    if (!r.ok) throw Error("تنظیمات دسترسی دریافت یا ثبت نشد. صفحه را بازخوانی کنید.");
    return r.json();
  };
  useEffect(() => {
    let active = true;
    request().then(x => { if (active) { setMode(x.mode); setSelected(x.mode); } })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [org]);
  return <section className="dp-panel">
    <h2>مدل مدیریت دسترسی کاربران</h2>
    <p>در حالت فقط هویت و SSO، نقش‌ها و مجوزهای محصول باید در سامانه خودتان بررسی شوند.
      Imbria هیچ مجوز کاربری محصولی صادر نمی‌کند. عضویت سازمان و مجوزهای سرویس و مدیریت بدون تغییر بررسی می‌شوند.</p>
    {error && <p role="alert">{error}</p>}
    {mode && <form className="form-grid" onSubmit={async e => {
      e.preventDefault();
      if (busy || selected === mode) return;
      setBusy(true); setError("");
      try {
        const result = await request({mode:selected,expectedMode:mode});
        setMode(result.mode); setSelected(result.mode);
      } catch(e) { setError((e as Error).message); }
      finally { setBusy(false); }
    }}>
      <label>نوع مدیریت دسترسی
        <select value={selected} disabled={busy} onChange={e => setSelected(e.target.value as "centralized" | "identity_only")}>
          <option value="centralized">هویت و SSO + ACL مرکزی</option>
          <option value="identity_only">فقط هویت و SSO (ACL محصول داخلی)</option>
        </select>
      </label>
      <p>تغییر برای همه محصولات همین سازمان فوری است. با انتخاب مجدد ACL مرکزی، نقش‌ها و مجوزهای ذخیره‌شده دوباره اعمال می‌شوند.</p>
      <button disabled={busy || selected === mode}>ذخیره مدل دسترسی</button>
    </form>}
  </section>;
}

function OrganizationSettings({ user, org }: { user: User; org: string }) {
  const [info, setInfo] = useState<Row>(),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [challenge, setChallenge] = useState<Row>(),
    [busy, setBusy] = useState(false);
  const api = async (path = "", method = "GET", body?: Row) => {
    const r = await fetch("/api/v1/saas/organizations/" + org + path, {
      method,
      headers: {
        Authorization: "Bearer " + user.access_token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await r.json();
    if (!r.ok)
      throw Error(
        typeof data.message === "string" ? data.message : "درخواست ناموفق",
      );
    return data;
  };
  const refresh = async () => setInfo(await api());
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
  }, [org]);
  const run = async (
    e: FormEvent<HTMLFormElement>,
    path: string,
    method: string,
  ) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    const body = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const result = await api(path, method, body);
      if (result.value) setChallenge(result);
      else {
        setNotice("تغییر ثبت شد.");
        setChallenge(undefined);
      }
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel">
      <h2>تنظیمات سازمان</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {info && (
        <>
          <h3>پلن و سهمیه: {info.plan_id ?? "بدون محدودیت"}</h3>
          <div className="grid gap-3 md:grid-cols-2">
            {(
              [
                ["members", "کاربران"],
                ["apps", "برنامه‌ها"],
                ["keys", "کلیدها"],
                ["monthly_checks", "درخواست‌های ماه"],
              ] as const
            ).map(([v, label]) => (
              <div className="p-4 border rounded-xl" key={v}>
                {label}: {Number(info[v]).toLocaleString("fa-IR")} /{" "}
                {info[v === "monthly_checks" ? "max_checks" : "max_" + v] ??
                  "نامحدود"}
              </div>
            ))}
          </div>
          <h3>برند سازمان</h3>
          <form
            className="form-grid"
            onSubmit={(e) => run(e, "/branding", "PATCH")}
          >
            <label>
              نام نمایشی
              <input
                name="name"
                required
                defaultValue={info.brand_name ?? info.name}
              />
            </label>
            <label>
              رنگ برند
              <input
                name="color"
                type="color"
                defaultValue={info.brand_color ?? "#635bff"}
              />
            </label>
            <button disabled={busy}>ذخیره برند</button>
          </form>
          <h3>دامنه اختصاصی</h3>
          <p>
            اثبات مالکیت DNS؛ فعال‌سازی مسیر و TLS نیازمند تنظیم زیرساخت است.
          </p>
          <form
            className="form-grid"
            onSubmit={(e) => run(e, "/domains", "POST")}
          >
            <label>
              دامنه
              <input
                name="hostname"
                dir="ltr"
                required
                placeholder="login.example.com"
              />
            </label>
            <button disabled={busy}>دریافت رکورد TXT</button>
          </form>
          {challenge && (
            <div dir="ltr" className="p-3 border rounded-xl">
              <p>{challenge.recordName}</p>
              <code className="break-all">{challenge.value}</code>
            </div>
          )}
          {(info.domains ?? []).map((d: Row) => (
            <form
              key={d.hostname}
              className="form-grid"
              onSubmit={(e) => run(e, "/domains/verify", "POST")}
            >
              <span dir="ltr">{d.hostname}</span>
              <input type="hidden" name="hostname" value={d.hostname} />
              {d.verified_at ? (
                <span>مالکیت تأیید شد</span>
              ) : (
                <button disabled={busy}>بررسی DNS</button>
              )}
            </form>
          ))}
        </>
      )}
    </section>
  );
}
