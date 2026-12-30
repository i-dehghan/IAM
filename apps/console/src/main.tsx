import { EntitlementAdminPanel } from "./entitlement-admin";
import React, {
  useEffect,
  useRef,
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
  ArrowUpLeft,
  Eye,
  EyeOff,
  Fingerprint,
  Smartphone,
  Settings2,
} from "lucide-react";
import "@fontsource/vazirmatn/400.css";
import "@fontsource/vazirmatn/700.css";
import "./style.css";
import { PRODUCT_NAME } from "./brand";
import { DeveloperPortal } from "./developer";
import { ThemeToggle, EmptyState, LoadingPage, ScopeSelect, Feedback, WorkspaceToggle, SkipLink, MetricCard } from "./shared/ui/primitives";
import "./shared/ui/workspace-ui.css";
import { RecordTable } from "./shared/ui/records";
import { safeTenantAccent } from "./shared/ui/appearance";
import { createManagementClient } from "./contexts/access-management/application/client";
import { managementSections, managementPageVisible, type ManagementPage } from "./contexts/access-management/domain/navigation";
import { fetchTransport } from "./shared/infrastructure/fetch-transport";
const origin = location.origin;
const path = location.pathname;
const client = path.startsWith("/client-a")
  ? "client-a"
  : path.startsWith("/client-b")
    ? "client-b"
    : path.startsWith("/account")
      ? "imbria-account"
      : path.startsWith("/developer")
        ? "imbria-developer"
        : "imbria-console";
const base =
  client === "imbria-console"
    ? "/console"
    : client === "imbria-account"
      ? "/account"
      : client === "imbria-developer"
        ? "/developer"
        : "/" + client;
const manager = new UserManager({
  authority: origin + "/oidc",
  client_id: client,
  redirect_uri: origin + base + "/callback",
  post_logout_redirect_uri: origin + base,
  response_type: "code",
  scope:
    client === "client-a"
      ? "openid profile email phone offline_access"
      : "openid profile email offline_access",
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
          {PRODUCT_NAME}
          <span> /</span> IAM
        </strong>
        <small>زیرساخت هویت و دسترسی</small>
      </div>
    </div>
  );
}
function Notice({ children }: { children: ReactNode }) {
  return (
    <Feedback kind="error">{children}</Feedback>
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

type CaptchaConfig = { required: boolean; siteKey?: string; provider?: string };
let turnstileScript: Promise<any> | undefined;
function loadTurnstile() {
  const w = window as any;
  if (w.turnstile) return Promise.resolve(w.turnstile);
  if (!turnstileScript)
    turnstileScript = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = () => resolve(w.turnstile);
      s.onerror = () => {
        turnstileScript = undefined;
        reject(new Error("CAPTCHA unavailable"));
      };
      document.head.appendChild(s);
    });
  return turnstileScript;
}
function CaptchaWidget({
  settings,
  action,
  onToken,
  revision,
}: {
  settings?: CaptchaConfig;
  action: string;
  onToken: (value: string) => void;
  revision: number;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!settings?.required || !settings.siteKey) return;
    let disposed = false,
      widgetId: string | undefined,
      api: any;
    onToken("");
    setFailed(false);
    loadTurnstile()
      .then((t) => {
        if (disposed || !ref.current) return;
        api = t;
        widgetId = t.render(ref.current, {
          sitekey: settings.siteKey,
          action,
          callback: (token: string) => onToken(token),
          "expired-callback": () => onToken(""),
          "error-callback": () => {
            onToken("");
            setFailed(true);
          },
        });
      })
      .catch(() => setFailed(true));
    return () => {
      disposed = true;
      if (widgetId !== undefined) api.remove(widgetId);
    };
  }, [settings?.required, settings?.siteKey, action, revision]);
  if (!settings?.required) return null;
  return (
    <div>
      <div ref={ref} />
      {failed && <Notice>سرویس تأیید امنیتی در دسترس نیست.</Notice>}
    </div>
  );
}
function Login() {
  const uid = path.split("/")[2],
    url = "/interaction/" + encodeURIComponent(uid) + "/api/v1";
  const [data, setData] = useState<Row>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [mode, setMode] = useState<"password" | "otp" | "code" | "mfa">("password"),
    [identifier, setIdentifier] = useState(""),
    [secret, setSecret] = useState(""),
    [captchaToken, setCaptchaToken] = useState(""),
    [captchaRevision, setCaptchaRevision] = useState(0),
    [showPassword, setShowPassword] = useState(false);
  useEffect(() => {
    json(url + "/details")
      .then((x) => {
        setData(x);
        if (x.mfaRequired) setMode("mfa");
      })
      .catch(() =>
        setError("درخواست ورود منقضی شده است. دوباره از محصول وارد شوید."),
      );
  }, [url]);
  useEffect(() => { setShowPassword(false); }, [mode]);
  async function send(action: string, body: Row) {
    const primary = ["password", "otp/request", "google", "enterprise"].includes(action);
    if (primary && data?.captcha?.required && !captchaToken) {
      setError("ابتدا چالش امنیتی را تأیید کنید.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const x = await json(url + "/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          ...(primary && captchaToken ? { captchaToken } : {}),
        }),
      });
      if (x.redirect) location.assign(x.redirect);
      else if (x.mfaRequired) {
        setMode("mfa");
        setSecret("");
      } else if (action === "otp/request") {
        setMode("code");
        setSecret("");
      }
    } catch {
      setError(
        "اطلاعات ورود نامعتبر است یا سرویس در دسترس نیست. دوباره تلاش کنید.",
      );
    } finally {
      if (primary) {
        setCaptchaToken("");
        setCaptchaRevision((v) => v + 1);
      }
      setBusy(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === "password")
      void send("password", { identifier, password: secret });
    else if (mode === "otp") void send("otp/request", { mobile: identifier });
    else if (mode === "mfa")
      void send("mfa/verify", {
        code: secret.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))),
      });
    else
      void send("otp/verify", {
        code: secret.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))),
      });
  }
  return (
    <div className="auth-page">
      <section
        className="auth-hero"
        style={
          safeTenantAccent(data?.branding?.color)
            ? { "--tenant-accent": safeTenantAccent(data?.branding?.color) } as React.CSSProperties
            : undefined
        }
      >
        <Brand />
        {data?.branding?.name && <h2>{data.branding.name}</h2>}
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
        <div className="auth-card login-card">
          <div className="auth-topline"><span className="secure-badge"><Lock size={14} aria-hidden="true" /> درگاه ورود امن</span><ThemeToggle /></div>
          <h2>
            {data?.prompt === "consent"
              ? "تأیید دسترسی"
              : "به حساب خود وارد شوید"}
          </h2>
          <p>
            {data?.client ? <>ورود به <bdi>{data.branding?.name || data.client}</bdi></> : "در حال بررسی درخواست..."}
          </p>
          {!data && !error && <div className="login-loading" role="status"><span className="loading-dot" /> در حال آماده‌سازی درگاه ورود…</div>}
          {error && <Notice>{error}</Notice>}
          {data?.prompt === "consent" ? (
            <>
              <div className="consent-info"><ShieldCheck size={24} aria-hidden="true"/><p>این محصول درخواست دسترسی به اطلاعات زیر را دارد. موارد درخواستی را پیش از ادامه بررسی کنید.</p></div>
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
            data && data.enterpriseOnly && mode !== "mfa" ? (
              <div className="enterprise-signin">
                <div className="consent-info"><Building2 size={26} aria-hidden="true"/><p>احراز هویت توسط سرویس سازمان شما انجام می‌شود. هیچ رمز عبور یا اطلاعات تماس سازمانی در Imbria ذخیره نمی‌شود.</p></div>
                {data.enterprise ? <>
                  <CaptchaWidget settings={data.captcha} action="iam_login" onToken={setCaptchaToken} revision={captchaRevision} />
                  <button type="button" disabled={busy || (data.captcha?.required && !captchaToken)}
                    onClick={() => send("enterprise", {})}>{busy ? "در حال اتصال…" : <>ورود با <bdi>{data.enterprise.label}</bdi></>}</button>
                </> : <Notice>سرویس هویت سازمانی در دسترس نیست. با مدیر سامانه تماس بگیرید.</Notice>}
              </div>
            ) : data && (
              <form onSubmit={submit} aria-busy={busy}>
                <div className="login-method"><span className="method-icon">{mode === "otp" || mode === "code" ? <Smartphone size={21} aria-hidden="true" /> : <Fingerprint size={21} aria-hidden="true" />}</span><div><strong>{mode === "otp" ? "رمز یک‌بارمصرف" : mode === "code" ? "تأیید شماره موبایل" : mode === "mfa" ? "تأیید دومرحله‌ای" : "ورود با حساب"}</strong><small>{mode === "otp" ? "شماره‌تان را وارد کنید" : mode === "code" ? "کد ارسال‌شده را وارد کنید" : mode === "mfa" ? "از برنامه احراز هویت استفاده کنید" : "با اطلاعات هویت سازمانی خود"}</small></div></div>
                {mode !== "code" && mode !== "mfa" && (
                  <label>
                    {mode === "otp"
                      ? "شماره موبایل"
                      : "نام کاربری، ایمیل یا شماره موبایل"}
                    <input
                      dir="ltr"
                      autoComplete={mode === "otp" ? "tel" : "username"}
                      inputMode={mode === "otp" ? "tel" : undefined}
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                    />
                  </label>
                )}
                {mode !== "otp" && (
                  <label>
                    {mode === "mfa"
                      ? "کد Authenticator یا کد بازیابی"
                      : mode === "code"
                        ? "کد تأیید شش‌رقمی"
                        : "رمز عبور"}
                    <div className={"secret-field " + (mode === "code" ? "otp-code-field" : "")}><input
                      dir="ltr"
                      type={mode === "password" && !showPassword ? "password" : "text"}
                      aria-label={mode === "mfa" ? "کد Authenticator یا کد بازیابی" : mode === "code" ? "کد تأیید شش‌رقمی" : "رمز عبور"}
                      inputMode={mode === "code" ? "numeric" : undefined}
                      autoComplete={
                        mode === "password"
                          ? "current-password"
                          : "one-time-code"
                      }
                      maxLength={
                        mode === "code" ? 6 : mode === "mfa" ? 22 : 256
                      }
                      required
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                    />
                    {mode === "password" && <button className="visibility-toggle" type="button" aria-label={showPassword ? "پنهان کردن رمز" : "نمایش رمز"} aria-pressed={showPassword} onClick={() => setShowPassword(v => !v)}>{showPassword ? <EyeOff size={19} aria-hidden="true"/> : <Eye size={19} aria-hidden="true"/>}</button>}</div>
                  </label>
                )}
                {["password", "otp"].includes(mode) && (
                  <CaptchaWidget
                    settings={data.captcha}
                    action="iam_login"
                    onToken={setCaptchaToken}
                    revision={captchaRevision}
                  />
                )}
                <button
                  disabled={
                    busy ||
                    (["password", "otp"].includes(mode) &&
                      data.captcha?.required &&
                      !captchaToken)
                  }
                >
                  {busy
                    ? "در حال بررسی…"
                    : mode === "otp"
                      ? "ارسال کد"
                      : "ورود"}
                </button>
                {["password", "otp"].includes(mode) && data.enterprise && (
                  <button type="button" className="secondary auth-alt" disabled={busy}
                    onClick={() => send("enterprise", {})}>ورود با <bdi>{data.enterprise.label}</bdi></button>
                )}
                {mode !== "mfa" && data.googleEnabled && (
                  <button
                    type="button"
                    className="secondary auth-alt" disabled={busy}
                    onClick={() => send("google", {})}
                  >
                    ورود با Google
                  </button>
                )}
                {mode !== "mfa" && data.otpEnabled && (
                  <button
                    type="button"
                    className="secondary auth-alt" disabled={busy}
                    onClick={() => {
                      setMode(mode === "password" ? "otp" : "password");
                      setSecret("");
                    }}
                  >
                    {mode === "password" ? "ورود با پیامک" : "ورود با رمز عبور"}
                  </button>
                )}
                {mode === "password" && (
                  <a href="/account/recover">رمز عبور را فراموش کرده‌اید؟</a>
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
  if (loading) return <LoadingPage />;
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
            <div className="auth-topline"><span className="secure-badge"><ShieldCheck size={14} aria-hidden="true"/> ورود سازمانی</span><ThemeToggle /></div>
            <div className="eyebrow">
              {client === "imbria-console" ? "کنسول مدیریتی" : client}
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
            <p>
              <a href="/account/onboard">ثبت سازمان جدید</a>
            </p>
          </div>
        </main>
      </div>
    );
  if (client === "imbria-developer")
    return (
      <DeveloperPortal
        user={user}
        onLogout={() => {
          void manager.signoutRedirect();
        }}
      />
    );
  return client === "imbria-account" ? (
    <AccountSecurity user={user} />
  ) : (
    <Console user={user} />
  );
}

function Onboarding() {
  const accept = path.endsWith("/accept");
  const [token] = useState(() => location.hash.slice(1));
  const [settings, setSettings] = useState<CaptchaConfig>();
  const [captcha, setCaptcha] = useState("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (location.hash) history.replaceState(null, "", location.pathname);
    json("/api/v1/auth/config")
      .then((x) => setSettings(x.captcha))
      .catch(() => {});
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await json("/api/v1/saas/signup" + (accept ? "/accept" : ""), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          accept
            ? { token, name: f.name, password: f.password }
            : {
                slug: f.slug,
                name: f.name,
                email: f.email,
                ...(captcha ? { captchaToken: captcha } : {}),
              },
        ),
      });
      setDone(true);
    } catch {
      setError("ثبت سازمان انجام نشد. اطلاعات یا اعتبار لینک را بررسی کنید.");
    } finally {
      setBusy(false);
      setCaptcha("");
      setRevision((v) => v + 1);
    }
  }
  return (
    <div className="auth-page">
      <section className="auth-hero">
        <Brand />
        <h1>هویت یکپارچه، برای سازمان شما.</h1>
      </section>
      <main className="auth-main">
        <div className="auth-card">
          <div className="auth-topline"><span className="secure-badge"><Building2 size={14} aria-hidden="true"/> ثبت سازمان</span><ThemeToggle /></div>
          <div className="eyebrow">فضای سازمانی</div>
          <h2>{accept ? "تکمیل ثبت سازمان" : "ایجاد سازمان جدید"}</h2>
          {error && <Notice>{error}</Notice>}
          {done ? (
            <>
              <p>
                {accept
                  ? "سازمان شما ایجاد شد. با حساب خود وارد پرتال شوید."
                  : "در صورت امکان ثبت، لینک تأیید به ایمیل شما ارسال می‌شود."}
              </p>
              {accept && <a href="/developer">ورود به پرتال توسعه‌دهندگان</a>}
            </>
          ) : (
            <form onSubmit={submit}>
              <Field
                label={accept ? "نام و نام خانوادگی" : "نام سازمان"}
                name="name"
              />
              {accept ? (
                <Field
                  label="رمز عبور (برای حساب موجود، رمز فعلی)"
                  name="password"
                  type="password"
                  ltr
                />
              ) : (
                <>
                  <Field label="شناسه یکتا (لاتین)" name="slug" ltr />
                  <Field
                    label="ایمیل مالک سازمان"
                    name="email"
                    type="email"
                    ltr
                  />
                  <CaptchaWidget
                    settings={settings}
                    action="iam_invite"
                    onToken={setCaptcha}
                    revision={revision}
                  />
                </>
              )}
              <button
                disabled={
                  busy || (accept ? !token : !!settings?.required && !captcha)
                }
              >
                {accept ? "ایجاد سازمان" : "ارسال لینک تأیید"}
              </button>
            </form>
          )}
          <p>
            <a href="/developer">بازگشت به ورود</a>
          </p>
        </div>
      </main>
    </div>
  );
}
function AccountFlow() {
  const kind = path.endsWith("invite")
    ? "invite"
    : path.endsWith("reset")
      ? "reset"
      : "recover";
  const [token] = useState(() => location.hash.slice(1)),
    [error, setError] = useState(""),
    [done, setDone] = useState(false),
    [busy, setBusy] = useState(false),
    [captchaSettings, setCaptchaSettings] = useState<CaptchaConfig>(),
    [captchaToken, setCaptchaToken] = useState(""),
    [captchaRevision, setCaptchaRevision] = useState(0);
  useEffect(() => {
    if (location.hash) history.replaceState(null, "", location.pathname);
    json("/api/v1/auth/config")
      .then((x) => setCaptchaSettings(x.captcha))
      .catch(() => {});
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    if (kind !== "reset" && captchaSettings?.required && !captchaToken) {
      setError("ابتدا چالش امنیتی را تأیید کنید.");
      return;
    }
    setBusy(true);
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const url =
        kind === "invite"
          ? "/account/invite/accept"
          : kind === "reset"
            ? "/account/password/reset/complete"
            : "/account/password/reset/request";
      const body =
        kind === "recover"
          ? { email: f.email }
          : kind === "invite"
            ? { token, name: f.name, password: f.password }
            : { token, password: f.password };
      await json("/api/v1" + url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          ...(captchaToken ? { captchaToken } : {}),
        }),
      });
      setDone(true);
    } catch {
      setError("درخواست معتبر نیست یا منقضی شده. دوباره تلاش کنید.");
    } finally {
      setCaptchaToken("");
      setCaptchaRevision((v) => v + 1);
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <section className="auth-hero">
        <Brand />
        <h1>حساب شما، امن‌تر.</h1>
      </section>
      <main className="auth-main">
        <div className="auth-card">
          <div className="auth-topline"><span className="secure-badge"><Lock size={14} aria-hidden="true"/> امنیت حساب</span><ThemeToggle /></div>
          <div className="eyebrow">مدیریت حساب</div>
          <h2>
            {kind === "invite"
              ? "پذیرش دعوت سازمان"
              : kind === "reset"
                ? "تعیین رمز جدید"
                : "بازیابی رمز عبور"}
          </h2>
          {error && <Notice>{error}</Notice>}
          {done ? (
            <>
              <p>
                {kind === "recover"
                  ? "اگر حساب تأییدشده‌ای وجود داشته باشد، راهنمای بازیابی ارسال خواهد شد."
                  : "عملیات با موفقیت انجام شد. به محصول یا صفحه حساب بازگردید."}
              </p>
              <a href="/account">ورود به حساب</a>
            </>
          ) : (
            <form onSubmit={submit}>
              {kind === "recover" ? (
                <Field label="ایمیل حساب" name="email" type="email" ltr />
              ) : (
                <>
                  {kind === "invite" && (
                    <Field label="نام و نام خانوادگی" name="name" />
                  )}
                  <Field
                    label={
                      kind === "invite"
                        ? "رمز عبور (برای حساب موجود، رمز فعلی)"
                        : "رمز عبور جدید (حداقل ۱۲ حرف)"
                    }
                    name="password"
                    type="password"
                    ltr
                  />
                </>
              )}
              {kind !== "reset" && (
                <CaptchaWidget
                  settings={captchaSettings}
                  action={kind === "invite" ? "iam_invite" : "iam_recover"}
                  onToken={setCaptchaToken}
                  revision={captchaRevision}
                />
              )}
              <button
                disabled={
                  busy ||
                  (kind !== "recover" && !token) ||
                  (kind !== "reset" &&
                    captchaSettings?.required &&
                    !captchaToken)
                }
              >
                {kind === "recover" ? "ارسال لینک بازیابی" : "تأیید"}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
function AccountSecurity({ user }: { user: User }) {
  const [status, setStatus] = useState<Row>(),
    [setup, setSetup] = useState<Row>(),
    [codes, setCodes] = useState<string[]>([]),
    [error, setError] = useState(""),
    [done, setDone] = useState(false);
  const api = (p: string, b?: Row) =>
    json("/api/v1/account/mfa" + p, {
      method: b ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + user.access_token,
        ...(b ? { "Content-Type": "application/json" } : {}),
      },
      ...(b ? { body: JSON.stringify(b) } : {}),
    });
  useEffect(() => {
    api("")
      .then(setStatus)
      .catch((e) => setError(e.message));
  }, []);
  const submit = async (e: FormEvent<HTMLFormElement>, action: string) => {
    e.preventDefault();
    setError("");
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const body =
        action === "enroll"
          ? { password: f.password }
          : action === "confirm"
            ? { code: f.code }
            : { password: f.password, code: f.code };
      const result = await api("/" + action, body);
      if (action === "enroll") setSetup(result);
      else if (action === "confirm") {
        setCodes(result.recoveryCodes);
        setSetup(undefined);
        setDone(true);
      } else setDone(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <main className="product-view">
      <div className="product-top"><Brand /><ThemeToggle /></div>
      <div className="panel account-panel">
        <h1>امنیت حساب من</h1>
        {error && <Notice>{error}</Notice>}
        {done ? (
          <>
            <h3>تغییرات ثبت شد. نشست‌های قبلی ابطال شدند.</h3>
            {codes.length > 0 && (
              <>
                <p>
                  کدهای بازیابی را در محل امن نگه دارید. فقط همین‌بار نمایش داده
                  می‌شوند.
                </p>
                <div className="chips">
                  {codes.map((c) => (
                    <span key={c}>{c}</span>
                  ))}
                </div>
              </>
            )}
            <button onClick={() => location.assign("/account")}>
              ورود مجدد
            </button>
          </>
        ) : status?.enabled ? (
          <>
            <p>
              احراز هویت دومرحله‌ای فعال است. کد بازیابی باقی‌مانده:{" "}
              {fa(status.recoveryCodesRemaining)}
            </p>
            <form className="form-grid" onSubmit={(e) => submit(e, "disable")}>
              <Field label="رمز عبور" name="password" type="password" ltr />
              <Field label="کد Authenticator یا بازیابی" name="code" ltr />
              <button className="danger">غیرفعال‌سازی MFA</button>
            </form>
          </>
        ) : setup ? (
          <>
            <p>
              این کلید را در برنامه Authenticator وارد کنید؛ سپس کد فعلی را وارد
              کنید.
            </p>
            <div className="chips">
              <span>{setup.secret}</span>
            </div>
            <form className="form-grid" onSubmit={(e) => submit(e, "confirm")}>
              <Field label="کد شش‌رقمی Authenticator" name="code" ltr />
              <button>فعال‌سازی</button>
            </form>
          </>
        ) : (
          status && (
            <form className="form-grid" onSubmit={(e) => submit(e, "enroll")}>
              <Field label="رمز فعلی" name="password" type="password" ltr />
              <button>تنظیم احراز هویت دومرحله‌ای</button>
            </form>
          )
        )}
        {!done && (
          <button
            className="secondary"
            onClick={() => manager.signoutRedirect()}
          >
            خروج
          </button>
        )}
      </div>
    </main>
  );
}
function Console({ user }: { user: User }) {
  const [me, setMe] = useState<Row>(),
    [orgs, setOrgs] = useState<Row[]>([]),
    [org, setOrg] = useState(""),
    [tab, setTab] = useState<ManagementPage>("dashboard"),
    [apps, setApps] = useState<Row[]>([]),
    [members, setMembers] = useState<Row[]>([]),
    [app, setApp] = useState(""),
    [roles, setRoles] = useState<Row[]>([]),
    [assignments, setAssignments] = useState<Row[]>([]),
    [events, setEvents] = useState<Row[]>([]),
    [sessions, setSessions] = useState<Row[]>([]),
    [sandbox, setSandbox] = useState<Row[]>([]),
    [sandboxEnabled, setSandboxEnabled] = useState(false),
    [mailEnabled, setMailEnabled] = useState(false),
    [mail, setMail] = useState<Row[]>([]),
    [providers, setProviders] = useState<Row>(),
    [groups, setGroups] = useState<Row[]>([]),
    [newClientSecret, setNewClientSecret] = useState<Row>(),
    [invites, setInvites] = useState<Row[]>([]),
    [access, setAccess] = useState<Row>(),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [mobileNav, setMobileNav] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [orgLoading, setOrgLoading] = useState(false);
  const scope = useRef({ org: "", app: "", epoch: 0, page: 0 });
  const orgRequest = useRef(0), rolesRequest = useRef(0);
  function chooseApp(value: string) {
    if (scope.current.app === value) return;
    scope.current.app = value;
    ++rolesRequest.current;
    setApp(value);
    setRoles([]);
    setAssignments([]);
  }
  function chooseOrg(value: string) {
    if (scope.current.org === value) return;
    scope.current.org = value;
    ++scope.current.epoch;
    ++orgRequest.current;
    chooseApp("");
    setOrg(value);
    setApps([]); setMembers([]); setEvents([]); setGroups([]); setInvites([]);
    setNewClientSecret(undefined); setError(""); setMessage("");
    setOrgLoading(Boolean(value));
  }
  // Existing generic administrative record UI uses the feature application port.
  const request = createManagementClient(fetchTransport, user.access_token);
  const api = (p: string, method = "GET", body?: Row) => request<any>(p, method, body);
  const orgPath = "/organizations/" + org;
  async function refreshOrgs() {
    const o = await api("/organizations");
    setOrgs(o);
    chooseOrg(o.some((x: Row) => x.id === scope.current.org) ? scope.current.org : (o[0]?.id ?? ""));
  }
  async function refreshOrg() {
    if (!org || scope.current.org !== org) return;
    const generation = scope.current.epoch, request = ++orgRequest.current;
    const current = () => scope.current.epoch === generation && orgRequest.current === request;
    setOrgLoading(true);
    try {
      const [a, m, e, g, i] = await Promise.all([
        api(orgPath + "/applications"),
        api(orgPath + "/users"),
        api(orgPath + "/audit"),
        api(orgPath + "/groups").catch(() => []),
        api(orgPath + "/invitations").catch(() => []),
      ]);
      if (!current()) return;
      setApps(a); setMembers(m); setEvents(e); setGroups(g); setInvites(i);
      chooseApp(a.some((x: Row) => x.id === scope.current.app) ? scope.current.app : (a[0]?.id ?? ""));
    } catch (e) {
      if (current()) setError((e as Error).message);
    } finally { if (current()) setOrgLoading(false); }
  }
  async function refreshRoles() {
    if (!app || !org || scope.current.org !== org || scope.current.app !== app) return;
    const generation = scope.current.epoch, request = ++rolesRequest.current;
    const current = () => scope.current.epoch === generation && rolesRequest.current === request;
    try {
      const [r, a] = await Promise.all([
        api(orgPath + "/applications/" + app + "/roles"),
        api(orgPath + "/applications/" + app + "/assignments"),
      ]);
      if (current()) { setRoles(r); setAssignments(a); }
    } catch(e) { if (current()) setError((e as Error).message); }
  }
  useEffect(() => {
    api("/me")
      .then(setMe)
      .catch((e) => setError(e.message));
    if (client === "imbria-console")
      refreshOrgs().catch((e) => setError(e.message));
    else
      api("/profile")
        .then((profile) => {
          if (
            profile.subject !== user.profile.sub ||
            profile.application !== client
          )
            throw new Error("هویت محصول نامعتبر است");
          setAccess(profile);
        })
        .catch((e) => setError(e.message));
    api("/sessions")
      .then(setSessions)
      .catch(() => {});
    if (client === "imbria-console")
      api("/sandbox/account-messages")
        .then((x) => {
          setMail(x);
          setMailEnabled(true);
        })
        .catch(() => {});
    if (client === "imbria-console")
      api("/providers/status")
        .then(setProviders)
        .catch(() => {});
    if (client === "imbria-console")
      api("/sandbox/messages")
        .then((x) => {
          setSandbox(x);
          setSandboxEnabled(true);
        })
        .catch(() => {});
  }, []);
  useEffect(() => {
    refreshOrg();
  }, [org]);
  useEffect(() => {
    refreshRoles();
  }, [app, org]);
  async function mutate(
    p: string,
    b: Row,
    method = "POST",
    refresh = refreshOrg,
  ) {
    const generation = scope.current.epoch;
    setError("");
    setMessage("");
    try {
      await api(p, method, b);
      if (scope.current.epoch !== generation) return;
      await refresh();
      if (scope.current.epoch === generation) setMessage("تغییرات ذخیره شد.");
    } catch (e) {
      if (scope.current.epoch === generation) setError((e as Error).message);
    }
  }
  async function createOAuth(p: string, b: Row) {
    setError("");
    setMessage("");
    setNewClientSecret(undefined);
    const generation = scope.current.epoch, page = scope.current.page;
    const current = () => scope.current.epoch === generation && scope.current.page === page;
    try {
      const x = await api(p, "POST", b);
      if (!current()) return;
      await refreshOrg();
      if (!current()) return;
      if (x.clientSecret) setNewClientSecret(x);
      setMessage("تغییرات ذخیره شد.");
    } catch (e) {
      if (current()) setError((e as Error).message);
    }
  }
  useEffect(() => {
    setNewClientSecret(undefined);
  }, [org, tab]);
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
  useEffect(() => {
    if (!mobileNav) return;
    const sidebar = document.getElementById("management-navigation");
    const trigger = document.getElementById("management-menu-toggle");
    const media = window.matchMedia("(max-width: 850px)");
    const focusables = () => Array.from(sidebar?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileNav(false);
      if (event.key === "Tab") {
        const items = focusables(), first=items[0], last=items[items.length-1];
        if (event.shiftKey && document.activeElement===first) {event.preventDefault();last?.focus();}
        else if (!event.shiftKey && document.activeElement===last) {event.preventDefault();first?.focus();}
      }
    };
    const closeOnResize = () => { if(!media.matches)setMobileNav(false); };
    (sidebar?.querySelector<HTMLButtonElement>('[aria-current="page"]') ?? focusables()[0])?.focus();
    window.addEventListener("keydown", onKey);
    media.addEventListener("change",closeOnResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      media.removeEventListener("change",closeOnResize);
      if(media.matches) requestAnimationFrame(()=>trigger?.focus());
    };
  }, [mobileNav]);
  const menu = [
    ["dashboard", "نمای کلی", LayoutGrid],
    ["organizations", "سازمان‌ها", Building2],
    ["users", "کاربران", Users],
    ["groups", "گروه‌های دسترسی", Users],
    ["applications", "محصولات و Clientها", Layers],
    ["roles", "نقش‌ها و دسترسی", KeyRound],
    ["entitlements", "اشتراک و سیاست پلن", Layers],
    ["sessions", "نشست‌های فعال", Lock],
    ["audit", "گزارش حسابرسی", History],
    ["providers", "ارائه‌دهندگان هویت و اعلان", Activity],
    ["mail", "صندوق ایمیل آزمایشی", Activity],
    ["sandbox", "صندوق پیامک آزمایشی", Activity],
  ] as const;
  const visibleMenu = menu.filter(([page]) => managementPageVisible(page,{platformAdmin:!!me?.platformAdmin,providerStatus:!!providers,mailInbox:mailEnabled,smsInbox:sandboxEnabled}));
  function navigate(key: ManagementPage) {
    ++scope.current.page; setNewClientSecret(undefined); setTab(key); setMobileNav(false);
  }
  if (client !== "imbria-console")
    return (
      <main className="product-view">
        <div className="product-top"><Brand /><ThemeToggle /></div>
        <div className="panel">
          <div className="product-success"><CheckCircle2 size={30} aria-hidden="true"/></div>
          <div className="eyebrow">{client.toUpperCase()}</div>
          <h1>ورود یکپارچه موفق بود</h1>
          <p>{me?.name ?? user.profile.name}</p>
          {error && <Notice>{error}</Notice>}
          {access && (
            <>
              <h3>اطلاعات دریافتی از Imbria</h3>
              <p>
                نام کاربری: <bdi>{access.username ?? "—"}</bdi>
              </p>
              {"mobile" in access && (
                <p>
                  شماره همراه: <bdi>{access.mobile ?? "—"}</bdi>{" "}
                  {!access.mobileVerified && <small>(تأیید مالکیت نشده)</small>}
                </p>
              )}
              <h3>نقش‌های محصول</h3>
              <div className="chips">
                {access.roles.map((role: Row) => (
                  <span key={role.id}>{role.name}</span>
                ))}
              </div>
            </>
          )}
          {access?.planEntitlements?.required && <>
            <h3>ماژول‌های مجاز اشتراک سازمان</h3>
            <p>{access.planEntitlements.status === "active" ? access.planEntitlements.subscription?.name : "اشتراک فعال ندارد"}</p>
            <div className="chips">{access.planEntitlements.modules.map((m:string)=><span key={m}>{m}</span>)}</div>
          </>}
          <h3>مجوزهای مؤثر محصول</h3>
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
    <div className={"layout ui-workspace" + (collapsed ? " ui-nav-collapsed" : "")}>
      <SkipLink target="management-content" />
      <aside id="management-navigation" className={mobileNav ? "sidebar open" : "sidebar"} role={mobileNav?"dialog":undefined} aria-modal={mobileNav?true:undefined} aria-label="منوی مدیریت">
        <Brand />
        <div className="workspace-identity"><span className="workspace-mark"><Building2 size={17} aria-hidden="true"/></span><div><small>فضای مدیریت</small><strong>{orgs.find(o => o.id === org)?.name || "Imbria Platform"}</strong></div></div>
        <nav aria-label="ناوبری مدیریت" className="nav-list">
        {managementSections.map(section => <div className="nav-group" key={section.label}><div className="nav-caption">{section.label}</div>{visibleMenu.filter(([key]) => section.keys.includes(key)).map(([key, label, Icon]) => (
          <button
            key={key}
            className={"nav " + (key === tab ? "active" : "")}
            aria-current={key === tab ? "page" : undefined}
            aria-label={label}
            title={label}
            onClick={() => navigate(key)}
          >
            <Icon size={20} aria-hidden="true" />
            <span className="ui-nav-text">{label}</span>
          </button>
        ))}</div>)}
        </nav>
        <div className="side-bottom">
          <div className="user-avatar">{me?.name?.slice(0, 1) ?? "A"}</div>
          <div>
            {me?.name ?? "مدیر سامانه"}
            <small>{me?.platformAdmin ? "مدیر پلتفرم" : "مدیر سازمان"}</small>
          </div>
        </div>
        <button
          className="nav logout" aria-label="خروج از حساب" title="خروج از حساب"
          onClick={() => manager.signoutRedirect()}
        >
          <LogOut size={18} /> <span className="ui-nav-text">خروج از حساب</span>
        </button>
      </aside>
      {mobileNav && <button className="sidebar-backdrop" aria-label="بستن منو" onClick={() => setMobileNav(false)} />}
      <main className="workspace" id="management-content" tabIndex={-1} inert={mobileNav?true:undefined}>
        <header className="top">
          <button
            className="menu-toggle" id="management-menu-toggle" aria-controls="management-navigation"
            aria-label="باز کردن منو"
            aria-expanded={mobileNav}
            onClick={() => setMobileNav(!mobileNav)}
          >
            <Menu />
          </button>
          <div>
            <div className="eyebrow top-breadcrumb">کنسول سازمانی <span aria-hidden="true">/</span> مدیریت دسترسی</div>
            <h1>{visibleMenu.find((x) => x[0] === tab)?.[1]}</h1>
          </div>
          <div className="workspace-controls"><WorkspaceToggle collapsed={collapsed} onToggle={()=>setCollapsed(!collapsed)} /><ThemeToggle /><ScopeSelect label="سازمان فعال" value={org} options={orgs.map(o=>({id:o.id,name:o.name}))} onChange={chooseOrg} /></div>
        </header>
        {orgLoading && <div className="workspace-loading" role="status"><span className="loading-dot" /> در حال دریافت اطلاعات سازمان…</div>}
        {error && <Notice>{error}</Notice>}
        {message && (
          <Feedback kind="success">{message}</Feedback>
        )}
        <div key={org} className="workspace-body" aria-busy={orgLoading} inert={orgLoading ? true : undefined}>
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
                <MetricCard key={label} className="metric" label={label} icon={I} value={n} />
              ))}
            </div>
            <div className="dashboard-grid"><section className="panel dashboard-events">
              <div className="panel-heading"><div><h2>رخدادهای اخیر</h2><p>آخرین فعالیت‌های ثبت شده در این سازمان</p></div><button type="button" className="secondary small" onClick={() => navigate("audit")}>همه رخدادها <ChevronLeft size={15}/></button></div>
              <Records
                rows={events.slice(0, 8)}
                cols={["action", "subject", "created_at"]}
              />
            </section><section className="panel dashboard-shortcuts"><div className="panel-heading"><div><h2>دسترسی سریع</h2><p>ابزارهای پرکاربرد مدیریت</p></div><Settings2 size={20} aria-hidden="true" /></div>{([ ["users", "مدیریت اعضا", "دعوت و وضعیت حساب‌ها", Users], ["applications", "اتصال محصول", "تنظیم OAuth Client", Layers], ["roles", "تعریف سیاست", "نقش‌ها و مجوزهای محصول", KeyRound] ] as const).map(([key,title,description,Icon]) => <button key={key} type="button" className="quick-action" onClick={() => navigate(key)}><span className="quick-icon"><Icon size={20} aria-hidden="true"/></span><span className="quick-label"><strong>{title}</strong><small>{description}</small></span><ArrowUpLeft size={16} aria-hidden="true"/></button>)}</section></div>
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
            <Records
              rows={orgs}
              cols={["name", "slug", "enabled", "plan_id"]}
            />
            {me?.platformAdmin && org && (
              <form
                className="form-grid"
                onSubmit={(e) =>
                  form(e, (v) =>
                    mutate(
                      "/saas" + orgPath + "/plan",
                      v,
                      "PATCH",
                      refreshOrgs,
                    ),
                  )
                }
              >
                <Field label="شناسه پلن (starter یا team)" name="planId" ltr />
                <button>تخصیص پلن</button>
              </form>
            )}
            {me?.platformAdmin && (
              <form
                className="form-grid"
                onSubmit={(e) =>
                  form(e, (v) =>
                    mutate(
                      "/saas/plans",
                      {
                        id: v.id,
                        name: v.name,
                        members: Number(v.members),
                        apps: Number(v.apps),
                        keys: Number(v.keys),
                        checks: Number(v.checks),
                      },
                      "POST",
                      refreshOrgs,
                    ),
                  )
                }
              >
                <Field name="id" label="شناسه پلن" ltr />
                <Field name="name" label="نام پلن" />
                <Field name="members" label="حداکثر اعضا" type="number" ltr />
                <Field name="apps" label="حداکثر برنامه‌ها" type="number" ltr />
                <Field name="keys" label="حداکثر کلیدها" type="number" ltr />
                <Field name="checks" label="سهمیه ماهانه" type="number" ltr />
                <button>ایجاد یا به‌روزرسانی پلن</button>
              </form>
            )}
          </section>
        )}
        {tab === "users" && (
          <section className="panel">
            <h2>مدیریت عضویت کاربران</h2>
            {org && (
              <>
                <h3>دعوت کاربر جدید</h3>
                <form
                  className="form-grid"
                  onSubmit={(e) =>
                    form(e, (v) =>
                      mutate(orgPath + "/invitations", { email: v.email }),
                    )
                  }
                >
                  <Field
                    label="ایمیل دعوت‌شونده"
                    name="email"
                    type="email"
                    ltr
                  />
                  <button>ارسال دعوت</button>
                </form>
                <Records
                  rows={invites}
                  cols={["email", "created_at", "expires_at", "used_at"]}
                  action={(a) =>
                    !a.used_at && (
                      <button
                        className="secondary small"
                        onClick={() =>
                          mutate(
                            orgPath + "/invitations/" + a.id + "/revoke",
                            {},
                            "PATCH",
                          )
                        }
                      >
                        ابطال دعوت
                      </button>
                    )
                  }
                />
                <h3>ایجاد مستقیم حساب (موقت)</h3>
              </>
            )}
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

        {tab === "groups" && (
          <section className="panel">
            <h2>گروه‌های دسترسی سازمان</h2>
            {org && (
              <>
                <form
                  className="form-grid"
                  onSubmit={(e) =>
                    form(e, (v) =>
                      mutate(orgPath + "/groups", { name: v.name }),
                    )
                  }
                >
                  <Field label="نام گروه" name="name" />
                  <button>ایجاد گروه</button>
                </form>
                <Records rows={groups} cols={["name", "members", "roles"]} />
                <h3>مدیریت عضویت گروه</h3>
                <form
                  className="form-grid"
                  onSubmit={(e) =>
                    form(e, (v) =>
                      mutate(orgPath + "/groups/" + v.group + "/members", {
                        identityId: v.identityId,
                        enabled: v.enabled === "true",
                      }),
                    )
                  }
                >
                  <label>
                    گروه
                    <select name="group" required>
                      <option value="">انتخاب</option>
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    کاربر
                    <select name="identityId" required>
                      <option value="">انتخاب</option>
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    عملیات
                    <select name="enabled">
                      <option value="true">افزودن</option>
                      <option value="false">حذف عضویت</option>
                    </select>
                  </label>
                  <button>ذخیره</button>
                </form>
                <h3>نقش گروه در محصول</h3>
                <label>
                  محصول
                  <select value={app} onChange={(e) => chooseApp(e.target.value)}>
                    {apps
                      .filter((a) => a.auth_type !== "machine")
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </label>
                <form
                  className="form-grid"
                  onSubmit={(e) =>
                    form(e, (v) =>
                      mutate(orgPath + "/groups/" + v.group + "/roles", {
                        roleId: v.roleId,
                        enabled: v.enabled === "true",
                      }),
                    )
                  }
                >
                  <label>
                    گروه
                    <select name="group" required>
                      <option value="">انتخاب</option>
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    نقش
                    <select name="roleId" required>
                      <option value="">انتخاب</option>
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    عملیات
                    <select name="enabled">
                      <option value="true">تخصیص</option>
                      <option value="false">حذف</option>
                    </select>
                  </label>
                  <button>ذخیره نقش</button>
                </form>
                <h3>سیاست اختصاصی کاربر (Deny مقدم است)</h3>
                {app && (
                  <form
                    className="form-grid"
                    onSubmit={(e) =>
                      form(e, (v) =>
                        mutate(
                          orgPath +
                            "/applications/" +
                            app +
                            "/permission-overrides",
                          {
                            identityId: v.identityId,
                            code: v.code,
                            decision:
                              v.decision === "none"
                                ? null
                                : v.decision === "allow",
                          },
                        ),
                      )
                    }
                  >
                    <label>
                      کاربر
                      <select name="identityId" required>
                        <option value="">انتخاب</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Field label="مجوز (Permission Code)" name="code" ltr />
                    <label>
                      تصمیم
                      <select name="decision">
                        <option value="deny">عدم اجازه</option>
                        <option value="allow">اجازه</option>
                        <option value="none">حذف استثنا</option>
                      </select>
                    </label>
                    <button>ثبت سیاست</button>
                  </form>
                )}
              </>
            )}
          </section>
        )}
        {tab === "entitlements" && me?.platformAdmin && <EntitlementAdminPanel key={org} token={user.access_token} org={org} apps={apps.map(a=>({id:a.id,name:a.name,enabled:a.enabled,auth_type:a.auth_type}))}/>}
        {tab === "applications" && (
          <section className="panel">
            <h2>محصولات و Clientهای OAuth</h2>
            {org && (
              <form
                className="form-grid"
                onSubmit={(e) =>
                  form(e, (v) =>
                    createOAuth(orgPath + "/applications", {
                      id: v.id,
                      name: v.name,
                      redirectUris: [v.redirect],
                      logoutUris: v.logout ? [v.logout] : [],
                      authType: v.authType,
                    }),
                  )
                }
              >
                <Field label="نام محصول" name="name" />
                <Field label="Client ID" name="id" ltr />
                <label>
                  نوع Client
                  <select name="authType" aria-label="نوع Client">
                    <option value="public">Public (SPA)</option>
                    <option value="confidential">Confidential (Backend)</option>
                  </select>
                </label>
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
                "auth_type",
                "machine_target_id",
                "redirect_uris",
                "login_ui_origin",
                "enabled",
              ]}
              action={(a) =>
                a.platform_managed && !me?.platformAdmin ? <span>مدیریت پلتفرم</span> : a.auth_type !== "public" && (
                  <button
                    className="secondary small"
                    onClick={() => {
                      if (
                        window.confirm(
                          "کلید قبلی و توکن‌های این Client ابطال می‌شوند. ادامه می‌دهید؟",
                        )
                      )
                        createOAuth(
                          orgPath + "/applications/" + a.id + "/rotate-secret",
                          {},
                        );
                    }}
                  >
                    چرخش کلید
                  </button>
                )
              }
            />

            {newClientSecret && (
              <section className="panel">
                <h3>کلید محرمانه (فقط همین‌بار)</h3>
                <p>
                  کلید را در Secret Store سرویس ذخیره کنید و در کد یا مرورگر
                  قرار ندهید.
                </p>
                <div className="chips">
                  <span>{newClientSecret.clientSecret}</span>
                </div>
                {newClientSecret.audience && (
                  <p dir="ltr">{newClientSecret.audience}</p>
                )}
                <button
                  className="secondary"
                  onClick={() => setNewClientSecret(undefined)}
                >
                  بستن و فراموش کردن
                </button>
              </section>
            )}
            {org && apps.some((a) => a.auth_type === "confidential") && (
              <>
                <h3>Client Credentials برای سرویس‌ها</h3>
                <form
                  className="form-grid"
                  onSubmit={(e) =>
                    form(e, (v) =>
                      createOAuth(orgPath + "/machine-clients", {
                        id: v.id,
                        name: v.name,
                        targetId: v.targetId,
                        scopes: v.scopes
                          .split(",")
                          .map((x) => x.trim())
                          .filter(Boolean),
                      }),
                    )
                  }
                >
                  <Field label="نام سرویس" name="name" />
                  <Field label="شناسه سرویس" name="id" ltr />
                  <label>
                    محصول مقصد
                    <select name="targetId" required>
                      <option value="">انتخاب کنید</option>
                      {apps
                        .filter(
                          (a) => a.enabled && a.auth_type === "confidential",
                        )
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <Field label="مجوزهای مقصد با کاما" name="scopes" ltr />
                  <button>ایجاد کلاینت سرویس</button>
                </form>
              </>
            )}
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
              <select value={app} onChange={(e) => chooseApp(e.target.value)}>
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
        {tab === "providers" && providers && (
          <section className="panel">
            <h2>وضعیت ارائه‌دهندگان</h2>
            <p>
              پیکربندی موفق با تحویل زنده متفاوت است؛ هیچ کلید خصوصی در این صفحه
              نمایش داده نمی‌شود.
            </p>
            <button
              className="secondary"
              onClick={() =>
                api("/providers/status")
                  .then(setProviders)
                  .catch((e) => setError(e.message))
              }
            >
              به‌روزرسانی
            </button>
            <Records
              rows={Object.entries(providers).filter(([name])=>name!=="enterprise").map(
                ([name, value]: [string, any]) => ({
                  name,
                  mode: value.mode ?? "OIDC",
                  configured: value.configured,
                  liveVerified: value.liveVerified,
                  queue: value.queue
                    ?.map((q: Row) => q.state + ": " + q.count)
                    .join("، "),
                }),
              )}
              cols={["name", "mode", "configured", "liveVerified", "queue"]}
            />
            <div className="panel-heading enterprise-ops-heading"><div><h2>هویت سازمانی و لغو دسترسی</h2><p>تنظیمات اپراتور و رخدادهای پذیرفته‌شده، بدون نمایش شناسه خام کاربر یا کلید خصوصی.</p></div><ShieldCheck size={24} aria-hidden="true"/></div>
            {providers.enterprise?.providers?.length ? (
              <div className="enterprise-ops-grid">
                {providers.enterprise.providers.map((p:Row)=><article className="enterprise-ops-card" key={p.id}>
                  <header><div><h3>{p.label}</h3><small><bdi>{p.id}</bdi></small></div><span className={"badge "+(p.enabled?"good":"")}>{p.enabled?"فعال":"غیرفعال"}</span></header>
                  <div className="enterprise-ops-badges">
                    <span className="badge">{p.mode==="enterprise_only"?"فقط ورود سازمانی":"ورود ترکیبی"}</span>
                    <span className={"badge "+(p.logoutConfigured?"good":"")}>خروج مرکزی: {p.logoutConfigured?"پیکربندی‌شده":"خاموش"}</span>
                    <span className={"badge "+(p.deprovisionConfigured?"good":"")}>لغو عضویت: {p.deprovisionConfigured?"پیکربندی‌شده":"خاموش"}</span>
                    <span className={"badge "+(p.directoryReadConfigured?"good":"")}>دایرکتوری SCIM: {p.directoryReadConfigured?"پیکربندی‌شده":"خاموش"}</span>
                  </div>
                  <dl><div><dt>هویت‌های متصل</dt><dd>{p.linked}</dd></div><div><dt>لغو دائمی</dt><dd>{p.deprovisioned}</dd></div><div><dt>رخداد خروج</dt><dd>{p.logoutReceipts}</dd></div><div><dt>رخداد لغو دسترسی</dt><dd>{p.deprovisionReceipts}</dd></div></dl>
                  {p.logoutUri&&<p className="enterprise-ops-uri"><small>نشانی ثبت خروج مرکزی (فقط subject)</small><code dir="ltr">{p.logoutUri}</code></p>}
                  <small>اتصال زنده به ارائه‌دهنده واقعی هنوز تأیید نشده است.</small>
                </article>)}
              </div>
            ) : <EmptyState text="ارائه‌دهنده سازمانی پیکربندی نشده" detail="نگاشت IdP و مجوز لغو دسترسی توسط تنظیمات امن اپراتور ایجاد می‌شود."/>}
          </section>
        )}
        {tab === "mail" && (
          <section className="panel">
            <h2>صندوق ایمیل محیط غیرتولیدی</h2>
            <p>فقط لینک‌های فعال در محیط ایزوله؛ پیام خارجی ارسال نمی‌شود.</p>
            <button
              className="secondary"
              onClick={() =>
                api("/sandbox/account-messages")
                  .then(setMail)
                  .catch((e) => setError(e.message))
              }
            >
              به‌روزرسانی
            </button>
            <Records
              rows={mail}
              cols={["recipient", "kind", "created_at", "expires_at"]}
              action={(m) => (
                <a href={m.link} target="_blank" rel="noreferrer">
                  بازکردن لینک آزمایشی
                </a>
              )}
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
            <a className="sandbox-workspace-link" href="/sandbox-inbox" target="_blank" rel="noreferrer"><Smartphone size={17} aria-hidden="true"/> ورود به محیط مستقل دریافت پیامک <ArrowUpLeft size={17} aria-hidden="true"/></a>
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
        </div>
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
  members: "اعضا",
  roles: "نقش‌ها",
  auth_type: "نوع Client",
  machine_target_id: "مقصد سرویس",
  mode: "حالت",
  configured: "پیکربندی‌شده",
  liveVerified: "تأیید زنده",
  queue: "وضعیت صف",
  kind: "نوع پیام",
  used_at: "مصرف/ابطال",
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
  return <RecordTable rows={rows} columns={cols.map(c=>({key:c,label:titles[c]??c,value:(row:Row)=>row[c]}))} rowKey={(row,index)=>row.id??index} action={action} searchableColumns={!cols.some(c=>["code","recipient"].includes(c))} />;
}

createRoot(document.getElementById("root")!).render(
  path.startsWith("/interaction/") ? (
    <Login />
  ) : ["/account/onboard", "/account/onboard/accept"].includes(path) ? (
    <Onboarding />
  ) : ["/account/invite", "/account/reset", "/account/recover"].includes(
      path,
    ) ? (
    <AccountFlow />
  ) : (
    <App />
  ),
);
