import React, {
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  UserManager,
  WebStorageStateStore,
  InMemoryWebStorage,
  type User,
} from "oidc-client-ts";
import {
  ShieldCheck,
  Building2,
  Users,
  LayoutGrid,
  KeyRound,
  History,
  LogOut,
  Layers,
  ChevronLeft,
  Lock,
  Activity,
  Plus,
  Menu,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import "@fontsource/vazirmatn/400.css";
import "@fontsource/vazirmatn/700.css";
import "./style.css";
const origin = location.origin;
const path = location.pathname;
const client = path.startsWith("/client-a")
  ? "client-a"
  : path.startsWith("/client-b")
    ? "client-b"
    : "iam-console";
const base = client === "iam-console" ? "/console" : "/" + client;
const manager = new UserManager({
  authority: origin + "/oidc",
  client_id: client,
  redirect_uri: origin + base + "/callback",
  post_logout_redirect_uri: origin + base,
  response_type: "code",
  scope: "openid profile email offline_access",
  automaticSilentRenew: true,
  userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
  stateStore: new WebStorageStateStore({ store: sessionStorage }),
});
type Row = Record<string, any>;
const fa = (n: number) => n.toLocaleString("fa-IR");
function Brand() {
  return (
    <div className="brand">
      <div className="brand-mark">
        <ShieldCheck size={26} />
      </div>
      <div>
        <strong>
          IAM<span> /</span> PLATFORM
        </strong>
        <small>زیرساخت هویت و دسترسی</small>
      </div>
    </div>
  );
}
function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="notice">
      <AlertCircle size={18} />
      {children}
    </div>
  );
}
async function json(url: string, options: RequestInit = {}) {
  const r = await fetch(url, options);
  const x = await r.json().catch(() => ({}));
  if (!r.ok)
    throw new Error(
      typeof x?.message === "string" ? x.message : "درخواست ناموفق بود",
    );
  return x;
}
function Login() {
  const uid = path.split("/")[2],
    url = "/interaction/" + encodeURIComponent(uid) + "/api/v1";
  const [data, setData] = useState<Row>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [mode, setMode] = useState<"password" | "otp" | "code">("password"),
    [identifier, setIdentifier] = useState(""),
    [secret, setSecret] = useState("");
  useEffect(() => {
    json(url + "/details")
      .then(setData)
      .catch(() =>
        setError("درخواست ورود منقضی شده است. دوباره از محصول وارد شوید."),
      );
  }, [url]);
  async function send(action: string, body: Row) {
    setBusy(true);
    setError("");
    try {
      const x = await json(url + "/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (x.redirect) location.assign(x.redirect);
      else if (action === "otp/request") {
        setMode("code");
        setSecret("");
      }
    } catch {
      setError(
        "اطلاعات ورود نامعتبر است یا سرویس در دسترس نیست. دوباره تلاش کنید.",
      );
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === "password")
      void send("password", { identifier, password: secret });
    else if (mode === "otp") void send("otp/request", { mobile: identifier });
    else
      void send("otp/verify", {
        code: secret.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))),
      });
  }
  return (
    <div className="auth-page">
      <section className="auth-hero">
        <Brand />
        <div className="hero-art">
          <div className="orbit o1" />
          <div className="orbit o2" />
          <div className="orbit o3" />
          <div className="hero-icon">
            <ShieldCheck size={80} strokeWidth={1.3} />
          </div>
        </div>
        <div>
          <div className="eyebrow">ENTERPRISE IDENTITY</div>
          <h1>
            یک هویت.
            <br />
            دسترسی بی‌مرز.
          </h1>
          <p>
            ورود امن و یکپارچه به محصولات سازمان شما؛ با کنترل دقیق هویت، نشست و
            دسترسی.
          </p>
        </div>
        <div className="security-label">
          <Lock size={16} /> OpenID Connect · PKCE
        </div>
      </section>
      <main className="auth-main">
        <div className="auth-card">
          <div className="eyebrow">درگاه ورود امن</div>
          <h2>
            {data?.prompt === "consent"
              ? "تأیید دسترسی"
              : "به حساب خود وارد شوید"}
          </h2>
          <p>
            {data?.client ? "محصول: " + data.client : "در حال بررسی درخواست..."}
          </p>
          {error && <Notice>{error}</Notice>}
          {data?.prompt === "consent" ? (
            <>
              <p>این محصول درخواست دسترسی به اطلاعات زیر را دارد:</p>
              <div className="chips">
                {data.scopes.map((s: string) => (
                  <span key={s}>{s}</span>
                ))}
              </div>
              <button
                disabled={busy}
                onClick={() => send("consent", { accept: true })}
              >
                تأیید و ادامه
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => send("consent", { accept: false })}
              >
                رد درخواست
              </button>
            </>
          ) : (
            data && (
              <form onSubmit={submit}>
                {mode !== "code" && (
                  <label>
                    {mode === "otp"
                      ? "شماره موبایل"
                      : "نام کاربری، ایمیل یا شماره موبایل"}
                    <input
                      dir="ltr"
                      autoComplete="username"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                    />
                  </label>
                )}
                {mode !== "otp" && (
                  <label>
                    {mode === "code" ? "کد تأیید شش‌رقمی" : "رمز عبور"}
                    <input
                      dir="ltr"
                      type={mode === "password" ? "password" : "text"}
                      inputMode={mode === "code" ? "numeric" : undefined}
                      autoComplete={
                        mode === "password"
                          ? "current-password"
                          : "one-time-code"
                      }
                      maxLength={mode === "code" ? 6 : 256}
                      required
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                    />
                  </label>
                )}
                <button disabled={busy}>
                  {busy
                    ? "در حال بررسی…"
                    : mode === "otp"
                      ? "ارسال کد"
                      : "ورود"}
                </button>
                {data.googleEnabled && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => send("google", {})}
                  >
                    ورود با Google
                  </button>
                )}
                {data.otpEnabled && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setMode(mode === "password" ? "otp" : "password");
                      setSecret("");
                    }}
                  >
                    {mode === "password" ? "ورود با پیامک" : "ورود با رمز عبور"}
                  </button>
                )}
              </form>
            )
          )}
          <div className="auth-footer">
            <ShieldCheck size={16} /> اطلاعات احراز هویت در اختیار محصول مقصد
            قرار نمی‌گیرد.
          </div>
        </div>
      </main>
    </div>
  );
}
function App() {
  const [user, setUser] = useState<User | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    const loaded = (u: User) => setUser(u),
      unloaded = () => setUser(null);
    manager.events.addUserLoaded(loaded);
    manager.events.addUserUnloaded(unloaded);
    manager.events.addSilentRenewError(() => {
      setError("نشست منقضی شده است. دوباره وارد شوید.");
      setUser(null);
    });
    (async () => {
      try {
        if (path.endsWith("/callback")) {
          const u = await manager.signinRedirectCallback();
          history.replaceState(null, "", base);
          setUser(u);
        } else setUser(await manager.getUser());
      } catch (e) {
        setError("ورود کامل نشد. دوباره تلاش کنید.");
      } finally {
        setLoading(false);
      }
    })();
    return () => {
      manager.events.removeUserLoaded(loaded);
      manager.events.removeUserUnloaded(unloaded);
    };
  }, []);
  if (loading) return <div className="center">در حال بارگذاری…</div>;
  if (!user)
    return (
      <div className="auth-page">
        <section className="auth-hero">
          <Brand />
          <div className="hero-art">
            <div className="orbit o1" />
            <div className="orbit o2" />
            <div className="hero-icon">
              <ShieldCheck size={80} />
            </div>
          </div>
          <h1>هویت، در مرکز همه چیز.</h1>
          <p>مدیریت یکپارچه کاربران و محصولات سازمان</p>
        </section>
        <main className="auth-main">
          <div className="auth-card">
            <div className="eyebrow">
              {client === "iam-console" ? "کنسول مدیریتی" : client}
            </div>
            <h2>خوش آمدید</h2>
            {error && <Notice>{error}</Notice>}
            <p>با هویت سازمانی خود وارد شوید.</p>
            <button
              onClick={() =>
                manager
                  .signinRedirect()
                  .catch(() => setError("ارتباط با درگاه ورود برقرار نشد"))
              }
            >
              ورود یکپارچه <ChevronLeft size={18} />
            </button>
          </div>
        </main>
      </div>
    );
  return <Console user={user} />;
}
function Console({ user }: { user: User }) {
  const [me, setMe] = useState<Row>(),
    [orgs, setOrgs] = useState<Row[]>([]),
    [org, setOrg] = useState(""),
    [tab, setTab] = useState("dashboard"),
    [apps, setApps] = useState<Row[]>([]),
    [members, setMembers] = useState<Row[]>([]),
    [app, setApp] = useState(""),
    [roles, setRoles] = useState<Row[]>([]),
    [assignments, setAssignments] = useState<Row[]>([]),
    [events, setEvents] = useState<Row[]>([]),
    [sessions, setSessions] = useState<Row[]>([]),
    [sandbox, setSandbox] = useState<Row[]>([]),
    [sandboxEnabled, setSandboxEnabled] = useState(false),
    [access, setAccess] = useState<Row>(),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [mobileNav, setMobileNav] = useState(false);
  const api = (p: string, method = "GET", body?: Row) =>
    json("/api/v1" + p, {
      method,
      headers: {
        Authorization: "Bearer " + user.access_token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const orgPath = "/organizations/" + org;
  async function refreshOrgs() {
    const o = await api("/organizations");
    setOrgs(o);
    setOrg((v) => (o.some((x: Row) => x.id === v) ? v : (o[0]?.id ?? "")));
  }
  async function refreshOrg() {
    if (!org) return;
    const [a, m, e] = await Promise.all([
      api(orgPath + "/applications"),
      api(orgPath + "/users"),
      api(orgPath + "/audit"),
    ]);
    setApps(a);
    setMembers(m);
    setEvents(e);
    setApp((v) => (a.some((x: Row) => x.id === v) ? v : (a[0]?.id ?? "")));
  }
  async function refreshRoles() {
    if (!app || !org) return;
    const [r, a] = await Promise.all([
      api(orgPath + "/applications/" + app + "/roles"),
      api(orgPath + "/applications/" + app + "/assignments"),
    ]);
    setRoles(r);
    setAssignments(a);
  }
  useEffect(() => {
    api("/me")
      .then(setMe)
      .catch((e) => setError(e.message));
    if (client === "iam-console")
      refreshOrgs().catch((e) => setError(e.message));
    else
      api("/access/me")
        .then(setAccess)
        .catch((e) => setError(e.message));
    api("/sessions")
      .then(setSessions)
      .catch(() => {});
    if (client === "iam-console")
      api("/sandbox/messages")
        .then((x) => {
          setSandbox(x);
          setSandboxEnabled(true);
        })
        .catch(() => {});
  }, []);
  useEffect(() => {
    setApps([]);
    setMembers([]);
    setEvents([]);
    setApp("");
    setRoles([]);
    setAssignments([]);
    refreshOrg().catch((e) => setError(e.message));
  }, [org]);
  useEffect(() => {
    setRoles([]);
    setAssignments([]);
    refreshRoles().catch((e) => setError(e.message));
  }, [app, org]);
  async function mutate(
    p: string,
    b: Row,
    method = "POST",
    refresh = refreshOrg,
  ) {
    setError("");
    setMessage("");
    try {
      await api(p, method, b);
      await refresh();
      setMessage("تغییرات ذخیره شد.");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function form(
    e: FormEvent<HTMLFormElement>,
    submit: (v: Record<string, string>) => void,
  ) {
    e.preventDefault();
    const f = Object.fromEntries(
      new FormData(e.currentTarget).entries(),
    ) as Record<string, string>;
    submit(f);
  }
  const menu = [
    ["dashboard", "نمای کلی", LayoutGrid],
    ["organizations", "سازمان‌ها", Building2],
    ["users", "کاربران", Users],
    ["applications", "محصولات و Clientها", Layers],
    ["roles", "نقش‌ها و دسترسی", KeyRound],
    ["sessions", "نشست‌های فعال", Lock],
    ["audit", "گزارش حسابرسی", History],
    ...(sandboxEnabled
      ? [["sandbox", "صندوق پیامک آزمایشی", Activity] as const]
      : []),
  ] as const;
  if (client !== "iam-console")
    return (
      <main className="product-view">
        <Brand />
        <div className="panel">
          <div className="eyebrow">{client.toUpperCase()}</div>
          <h1>ورود یکپارچه موفق بود</h1>
          <p>{me?.name ?? user.profile.name}</p>
          {error && <Notice>{error}</Notice>}
          <h3>مجوزهای محصول</h3>
          <div className="chips">
            {access?.permissions?.map((x: string) => (
              <span key={x}>{x}</span>
            )) ?? "در حال دریافت مجوزها"}
          </div>
          <button onClick={() => manager.signoutRedirect()}>خروج سراسری</button>
        </div>
      </main>
    );
  return (
    <div className="layout">
      <aside className={mobileNav ? "sidebar open" : "sidebar"}>
        <Brand />
        <div className="nav-caption">فضای مدیریت</div>
        {menu.map(([key, label, Icon]) => (
          <button
            key={key}
            className={"nav " + (key === tab ? "active" : "")}
            onClick={() => {
              setTab(key);
              setMobileNav(false);
            }}
          >
            <Icon size={20} />
            {label}
          </button>
        ))}
        <div className="side-bottom">
          <div className="user-avatar">{me?.name?.slice(0, 1) ?? "A"}</div>
          <div>
            {me?.name ?? "مدیر سامانه"}
            <small>{me?.platformAdmin ? "مدیر پلتفرم" : "مدیر سازمان"}</small>
          </div>
        </div>
        <button
          className="nav logout"
          onClick={() => manager.signoutRedirect()}
        >
          <LogOut size={18} /> خروج از حساب
        </button>
      </aside>
      <main className="workspace">
        <header className="top">
          <button
            className="menu-toggle"
            onClick={() => setMobileNav(!mobileNav)}
          >
            <Menu />
          </button>
          <div>
            <div className="eyebrow">کنسول سازمانی</div>
            <h1>{menu.find((x) => x[0] === tab)?.[1]}</h1>
          </div>
          <div className="tenant-select">
            <Building2 size={18} />
            <select
              aria-label="سازمان فعال"
              value={org}
              onChange={(e) => setOrg(e.target.value)}
            >
              <option value="">انتخاب سازمان</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        </header>
        {error && <Notice>{error}</Notice>}
        {message && (
          <div className="success">
            <CheckCircle2 size={18} />
            {message}
          </div>
        )}
        {tab === "dashboard" && (
          <>
            <div className="welcome">
              <div>
                <div className="eyebrow">IDENTITY CONTROL CENTER</div>
                <h2>مدیریت متمرکز هویت و دسترسی</h2>
                <p>
                  وضعیت کاربران، محصولات و سیاست‌های سازمان خود را در یک نگاه
                  مدیریت کنید.
                </p>
              </div>
              <ShieldCheck size={78} strokeWidth={1.2} />
            </div>
            <div className="metrics">
              {[
                [orgs.length, "سازمان", Building2],
                [members.length, "کاربر سازمان", Users],
                [apps.length, "محصول متصل", Layers],
                [events.length, "رخداد اخیر", Activity],
              ].map(([n, label, I]: any) => (
                <article className="metric" key={label}>
                  <I size={24} />
                  <div>
                    <strong>{fa(n)}</strong>
                    <small>{label}</small>
                  </div>
                </article>
              ))}
            </div>
            <section className="panel">
              <h2>رخدادهای اخیر</h2>
              <Records
                rows={events.slice(0, 8)}
                cols={["action", "subject", "created_at"]}
              />
            </section>
          </>
        )}
        {tab === "organizations" && (
          <section className="panel">
            <h2>سازمان‌ها</h2>
            {me?.platformAdmin && (
              <form
                className="form-grid"
                onSubmit={(e) =>
                  form(e, (v) =>
                    mutate("/organizations", v, "POST", refreshOrgs),
                  )
                }
              >
                <Field label="نام سازمان" name="name" />
                <Field label="شناسه یکتا" name="slug" ltr />
                <button>
                  <Plus size={18} /> افزودن سازمان
                </button>
              </form>
            )}
            <Records rows={orgs} cols={["name", "slug", "enabled"]} />
          </section>
        )}
        {tab === "users" && (
          <section className="panel">
            <h2>مدیریت عضویت کاربران</h2>
            {org && (
              <form
                className="form-grid"
                onSubmit={(e) =>
                  form(e, (v) =>
                    mutate(orgPath + "/users", {
                      ...v,
                      mobile: v.mobile || undefined,
                      username: v.username || undefined,
                      orgAdmin: v.orgAdmin === "on",
                    }),
                  )
                }
              >
                <Field label="نام" name="name" />
                <Field label="ایمیل" name="email" type="email" ltr />
                <Field
                  label="نام کاربری (اختیاری)"
                  name="username"
                  optional
                  ltr
                />
                <Field label="موبایل (اختیاری)" name="mobile" optional ltr />
                <Field
                  label="رمز اولیه (حداقل ۱۲ حرف)"
                  name="password"
                  type="password"
                  ltr
                />
                <label className="switch">
                  <input type="checkbox" name="orgAdmin" /> مدیر سازمان
                </label>
                <button>
                  <Plus size={18} /> افزودن کاربر
                </button>
              </form>
            )}
            <Records
              rows={members}
              cols={[
                "name",
                "username",
                "email",
                "mobile",
                "enabled",
                "org_admin",
              ]}
              action={(m) => (
                <button
                  className="secondary small"
                  onClick={() =>
                    mutate(
                      orgPath + "/users/" + m.id,
                      { enabled: !m.enabled },
                      "PATCH",
                    )
                  }
                >
                  {m.enabled ? "غیرفعال‌سازی" : "فعال‌سازی"}
                </button>
              )}
            />
          </section>
        )}
        {tab === "applications" && (
          <section className="panel">
            <h2>محصولات و Clientهای OAuth</h2>
            {org && (
              <form
                className="form-grid"
                onSubmit={(e) =>
                  form(e, (v) =>
                    mutate(orgPath + "/applications", {
                      id: v.id,
                      name: v.name,
                      redirectUris: [v.redirect],
                      logoutUris: v.logout ? [v.logout] : [],
                    }),
                  )
                }
              >
                <Field label="نام محصول" name="name" />
                <Field label="Client ID" name="id" ltr />
                <Field label="Redirect URI دقیق" name="redirect" ltr />
                <Field label="Logout URI" name="logout" optional ltr />
                <button>
                  <Plus size={18} /> ثبت محصول
                </button>
              </form>
            )}
            <Records
              rows={apps}
              cols={[
                "name",
                "id",
                "redirect_uris",
                "login_ui_origin",
                "enabled",
              ]}
            />
            {me?.platformAdmin && org && apps.length > 0 && (
              <>
                <h3>صفحه ورود اختصاصی محصول</h3>
                <p>
                  فقط Origin تأییدشده توسط مالک استقرار و هم‌سایت IAM مجاز است.
                  فیلد خالی، صفحه ورود پیش‌فرض را بازمی‌گرداند.
                </p>
                <form
                  className="form-grid"
                  onSubmit={(e) =>
                    form(e, (v) =>
                      mutate(
                        orgPath + "/applications/" + v.clientId + "/login-ui",
                        { origin: v.origin.trim() || null },
                        "PATCH",
                      ),
                    )
                  }
                >
                  <label>
                    محصول مورد اعتماد
                    <select name="clientId" required>
                      <option value="">انتخاب کنید</option>
                      {apps.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Field
                    label="Origin رابط ورود (اختیاری)"
                    name="origin"
                    optional
                    ltr
                  />
                  <button>ذخیره رابط ورود</button>
                </form>
              </>
            )}
          </section>
        )}
        {tab === "roles" && (
          <section className="panel">
            <h2>کنترل دسترسی محصول</h2>
            <label>
              محصول
              <select value={app} onChange={(e) => setApp(e.target.value)}>
                <option value="">انتخاب</option>
                {apps.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            {app && (
              <>
                <form
                  className="form-grid"
                  onSubmit={(e) =>
                    form(e, (v) =>
                      mutate(
                        orgPath + "/applications/" + app + "/roles",
                        {
                          name: v.name,
                          permissions: v.permissions
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        },
                        "POST",
                        refreshRoles,
                      ),
                    )
                  }
                >
                  <Field label="نام نقش" name="name" />
                  <Field
                    label="مجوزها با کاما، مانند orders.read"
                    name="permissions"
                    ltr
                  />
                  <button>
                    <Plus size={18} /> ایجاد نقش
                  </button>
                </form>
                <Records rows={roles} cols={["name", "permissions"]} />
                <h3>تخصیص نقش به کاربر</h3>
                <form
                  className="form-grid"
                  onSubmit={(e) =>
                    form(e, (v) =>
                      mutate(
                        orgPath + "/applications/" + app + "/assignments",
                        {
                          identityId: v.identityId,
                          roleId: v.roleId,
                          enabled: true,
                        },
                        "POST",
                        refreshRoles,
                      ),
                    )
                  }
                >
                  <label>
                    کاربر
                    <select name="identityId" required>
                      <option value="">انتخاب کنید</option>
                      {members
                        .filter((m) => m.enabled)
                        .map((m) => (
                          <option value={m.id} key={m.id}>
                            {m.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    نقش
                    <select name="roleId" required>
                      <option value="">انتخاب کنید</option>
                      {roles.map((r) => (
                        <option value={r.id} key={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button>تخصیص</button>
                </form>
                <Records
                  rows={assignments.map((a) => ({
                    ...a,
                    name: members.find((m) => m.id === a.identity_id)?.name,
                    role: roles.find((r) => r.id === a.role_id)?.name,
                  }))}
                  cols={["name", "role"]}
                  action={(a) => (
                    <button
                      className="secondary small"
                      onClick={() =>
                        mutate(
                          orgPath + "/applications/" + app + "/assignments",
                          {
                            identityId: a.identity_id,
                            roleId: a.role_id,
                            enabled: false,
                          },
                          "POST",
                          refreshRoles,
                        )
                      }
                    >
                      لغو نقش
                    </button>
                  )}
                />
              </>
            )}
          </section>
        )}
        {tab === "audit" && (
          <section className="panel">
            <h2>رخدادهای سازمان</h2>
            <Records
              rows={events}
              cols={["action", "subject", "actor_id", "created_at"]}
            />
          </section>
        )}
        {tab === "sandbox" && (
          <section className="panel">
            <h2>صندوق پیامک محیط غیرتولیدی</h2>
            <p>
              فقط کدهای منقضی‌نشده محیط ایزوله تست نمایش داده می‌شوند. پیامکی به
              مقصد واقعی ارسال نمی‌شود.
            </p>
            <button
              className="secondary"
              onClick={() =>
                api("/sandbox/messages")
                  .then(setSandbox)
                  .catch((e) => setError(e.message))
              }
            >
              به‌روزرسانی
            </button>
            <Records
              rows={sandbox}
              cols={["recipient", "code", "created_at", "expires_at"]}
            />
          </section>
        )}
        {tab === "sessions" && (
          <section className="panel">
            <h2>نشست‌های حساب من</h2>
            <Records rows={sessions} cols={["uid", "expires_at"]} />
            <button
              className="danger"
              onClick={async () => {
                try {
                  await api("/sessions/revoke-all", "POST", {});
                  await manager.removeUser();
                  location.assign("/console");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              ابطال تمام نشست‌های من
            </button>
          </section>
        )}
      </main>
    </div>
  );
}
function Field({
  label,
  name,
  type = "text",
  ltr,
  optional,
}: {
  label: string;
  name: string;
  type?: string;
  ltr?: boolean;
  optional?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type}
        required={!optional}
        dir={ltr ? "ltr" : "rtl"}
      />
    </label>
  );
}
const titles: Row = {
  username: "نام کاربری",
  recipient: "شماره مقصد",
  code: "کد ورود",
  name: "نام",
  id: "شناسه",
  slug: "شناسه سازمان",
  enabled: "وضعیت",
  email: "ایمیل",
  mobile: "موبایل",
  org_admin: "مدیر سازمان",
  redirect_uris: "آدرس بازگشت",
  login_ui_origin: "Origin رابط ورود",
  permissions: "مجوزها",
  role: "نقش",
  action: "رخداد",
  subject: "موضوع",
  actor_id: "کاربر",
  created_at: "زمان",
  uid: "شناسه نشست",
  expires_at: "انقضا",
};
function Records({
  rows,
  cols,
  action,
}: {
  rows: Row[];
  cols: string[];
  action?: (r: Row) => ReactNode;
}) {
  if (!rows.length)
    return <div className="empty">موردی برای نمایش وجود ندارد.</div>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c}>{titles[c] ?? c}</th>
            ))}
            {action && <th>عملیات</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? i}>
              {cols.map((c) => (
                <td key={c}>
                  {typeof r[c] === "boolean" ? (
                    <span className={"badge " + (r[c] ? "good" : "")}>
                      {r[c] ? "بله" : "خیر"}
                    </span>
                  ) : Array.isArray(r[c]) ? (
                    r[c].join("، ")
                  ) : (
                    (r[c] ?? "—")
                  )}
                </td>
              ))}
              {action && <td>{action(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  path.startsWith("/interaction/") ? <Login /> : <App />,
);
