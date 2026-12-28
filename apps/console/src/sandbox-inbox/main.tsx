import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  UserManager,
  WebStorageStateStore,
  InMemoryWebStorage,
  type User,
} from "oidc-client-ts";
import {
  Activity,
  ArrowLeft,
  CheckCheck,
  Clock3,
  Eye,
  EyeOff,
  Inbox,
  LockKeyhole,
  LogOut,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import "@fontsource/vazirmatn/400.css";
import "@fontsource/vazirmatn/700.css";
import "../shared/ui/tokens.css";
import "./style.css";
import { ThemeToggle } from "../shared/ui/primitives";
import { PRODUCT_NAME } from "../brand";

const route = "/sandbox-inbox";
const client = new UserManager({
  authority: location.origin + "/oidc",
  client_id: "imbria-sandbox-inbox",
  redirect_uri: location.origin + route + "/callback",
  post_logout_redirect_uri: location.origin + route,
  response_type: "code",
  scope: "openid",
  automaticSilentRenew: false,
  userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
  stateStore: new WebStorageStateStore({ store: sessionStorage }),
});
type Message = {
  id: string;
  recipient: string;
  created_at: string;
  expires_at: string;
};
type Reveal = { code: string; expires_at: string };
const fa = (n: number) => n.toLocaleString("fa-IR");
const clock = (s: string) =>
  new Date(s).toLocaleTimeString("fa-IR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
function latin(value: string) {
  return value
    .replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c)))
    .replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c)));
}
async function request<T>(user: User, path = "", method = "GET"): Promise<T> {
  const r = await fetch("/api/v1/sandbox/inbox/messages" + path, {
    method,
    cache: "no-store",
    credentials: "omit",
    headers: { authorization: "Bearer " + user.access_token },
  });
  if (!r.ok)
    throw Object.assign(new Error("Inbox request failed"), {
      status: r.status,
    });
  return r.json() as Promise<T>;
}
function Brand() {
  return (
    <div className="brand">
      <div className="mark">
        <MessageSquare size={25} />
      </div>
      <div>
        <strong>
          {PRODUCT_NAME} <b>Inbox</b>
        </strong>
        <small>صندوق پیامک توسعه</small>
      </div>
    </div>
  );
}
function App() {
  const [user, setUser] = useState<User>(),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [records, setRecords] = useState<Message[]>([]),
    [search, setSearch] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<string>(),
    [revealed, setRevealed] = useState<Reveal>(),
    [now, setNow] = useState(Date.now()),
    [updated, setUpdated] = useState<Date>(),
    [revealBusy, setRevealBusy] = useState(false);
  const currentUser = useRef<User | undefined>(undefined);
  const inflight = useRef(false),
    revealGeneration = useRef(0);
  const clearReveal = useCallback(() => {
    revealGeneration.current++;
    setRevealed(undefined);
    setRevealBusy(false);
  }, []);
  const lock = useCallback(
    (message: string) => {
      currentUser.current = undefined;
      setUser(undefined);
      setRecords([]);
      setSelected(undefined);
      clearReveal();
      setError(message);
      void client.removeUser();
    },
    [clearReveal],
  );
  useEffect(() => {
    async function init() {
      try {
        if (location.pathname.endsWith("/callback")) {
          const u = await client.signinRedirectCallback();
          history.replaceState(null, "", route);
          if (!u.expired) {
            currentUser.current = u;
            setUser(u);
          }
        }
      } catch {
        history.replaceState(null, "", route);
        setError("ورود انجام نشد. فقط مدیران محیط توسعه مجاز هستند.");
      } finally {
        setReady(true);
      }
    }
    void init();
    return client.events.addAccessTokenExpired(() =>
      lock("نشست امن شما منقضی شد؛ دوباره وارد شوید."),
    );
  }, [lock]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const refresh = useCallback(
    async (u: User) => {
      if (inflight.current || currentUser.current !== u) return;
      inflight.current = true;
      setBusy(true);
      try {
        const result = await request<Message[]>(u);
        if (currentUser.current !== u) return;
        setRecords(result);
        setUpdated(new Date());
        setError("");
        setSelected((old) =>
          old && result.some((r) => r.id === old) ? old : result[0]?.id,
        );
      } catch (e) {
        if (currentUser.current !== u) return;
        const status = (e as { status?: number }).status;
        if (status === 401 || status === 403 || status === 404)
          lock("نشست یا دسترسی شما معتبر نیست. دوباره وارد شوید.");
        else {
          setRecords([]);
          clearReveal();
          setError("دریافت پیام‌ها ناموفق بود. دوباره تلاش کنید.");
        }
      } finally {
        inflight.current = false;
        setBusy(false);
      }
    },
    [clearReveal, lock],
  );
  useEffect(() => {
    if (!user) return;
    void refresh(user);
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(user);
    }, 8000);
    const visible = () => {
      clearReveal();
      if (!document.hidden) void refresh(user);
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [user, refresh, clearReveal]);
  useEffect(() => {
    clearReveal();
  }, [selected, clearReveal]);
  const active = records.filter((m) => new Date(m.expires_at).getTime() > now);
  const filtered = active.filter((m) =>
    m.recipient.includes(
      latin(search).trim().replace(/[\s-]/g, "").replace(/^0/, "+98"),
    ),
  );
  const detail = filtered.find((m) => m.id === selected);
  const code =
    detail && revealed && Date.parse(revealed.expires_at) > now
      ? revealed.code
      : undefined;
  async function reveal() {
    if (!detail || !user || revealBusy) return;
    if (code) {
      clearReveal();
      return;
    }
    const generation = ++revealGeneration.current;
    setRevealBusy(true);
    try {
      const result = await request<Reveal>(
        user,
        "/" + encodeURIComponent(detail.id) + "/reveal",
        "POST",
      );
      if (
        currentUser.current === user &&
        generation === revealGeneration.current
      )
        setRevealed(result);
    } catch (e) {
      if (generation !== revealGeneration.current) return;
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 403) lock("دسترسی امن شما منقضی شد.");
      else {
        setError("این پیام دیگر فعال نیست یا قابل مشاهده نیست.");
        await refresh(user);
      }
    } finally {
      if (generation === revealGeneration.current) setRevealBusy(false);
    }
  }
  async function signout() {
    if (!user) return;
    clearReveal();
    setRecords([]);
    setUser(undefined);
    currentUser.current = undefined;
    try {
      await client.revokeTokens(["access_token"]);
      await client.signoutRedirect({ id_token_hint: user.id_token });
    } catch {
      void client.removeUser();
      location.replace(route);
    }
  }
  if (!ready)
    return (
      <main className="welcome">
        <Brand />
        <p role="status">در حال بررسی نشست امن...</p>
      </main>
    );
  if (!user)
    return (
      <main className="welcome">
        <div className="login-card">
          <div className="inbox-login-header"><Brand /><ThemeToggle /></div>
          <div className="chip">
            <span /> DEV / SANDBOX
          </div>
          <div className="hero-icon">
            <ShieldCheck size={44} />
          </div>
          <h1>محیط امن پیامک آزمایشی</h1>
          <p>
            کدهای ورود محیط توسعه، بدون ارسال پیامک واقعی. فقط مدیر مجاز محیط
            می‌تواند پیام‌های فعال را ببیند.
          </p>
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
          <button
            className="primary full"
            onClick={() =>
              client
                .signinRedirect({ prompt: "login" })
                .catch(() => setError("ارتباط با سرویس ورود برقرار نشد."))
            }
          >
            <LockKeyhole size={18} /> ورود امن مدیر <ArrowLeft size={18} />
          </button>
          <div className="helper">
            کدها موقت هستند و در مرورگر ذخیره نمی‌شوند.
          </div>
        </div>
      </main>
    );
  return (
    <div className="shell">
      <header>
        <Brand />
        <div className="top-actions">
          <ThemeToggle />
          <div className="chip">
            <span /> DEV / SANDBOX
          </div>
          <button className="subtle" onClick={signout}>
            <LogOut size={18} /> خروج
          </button>
        </div>
      </header>
      <main>
        <section className="intro">
          <div>
            <div className="eyebrow">
              <Activity size={15} /> مرکز پیام‌های غیرعملیاتی
            </div>
            <h1>صندوق پیامک</h1>
            <p>پیام‌های ورود را مشاهده کنید؛ هیچ پیامک واقعی ارسال نمی‌شود.</p>
          </div>
          <button
            className="subtle refresh"
            disabled={busy}
            onClick={() => {
              clearReveal();
              void refresh(user);
            }}
          >
            <RefreshCw size={18} className={busy ? "spin" : ""} /> به‌روزرسانی
          </button>
        </section>
        <div className="stats">
          <article>
            <div className="stat-icon">
              <Inbox size={23} />
            </div>
            <div>
              <span>پیام‌های فعال اخیر</span>
              <strong>{fa(active.length)}</strong>
            </div>
          </article>
          <article>
            <div className="stat-icon teal">
              <ShieldCheck size={23} />
            </div>
            <div>
              <span>مسیر ارسال</span>
              <strong>صندوق امن</strong>
            </div>
          </article>
          <article>
            <div className="stat-icon gold">
              <Clock3 size={23} />
            </div>
            <div>
              <span>آخرین بررسی</span>
              <strong>{updated ? clock(updated.toISOString()) : "—"}</strong>
            </div>
          </article>
        </div>
        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}
        <section className="board" aria-busy={busy}>
          <div className="list">
            <div className="panel-title">
              <h2>پیام‌های دریافتی</h2>
              <span className="count">{fa(filtered.length)}</span>
            </div>
            <label className="search">
              <Search size={19} />
              <input
                aria-label="جستجوی شماره موبایل"
                placeholder="جستجوی شماره موبایل"
                value={search}
                onChange={(e) => {
                  clearReveal();
                  setSearch(e.target.value);
                }}
              />
            </label>
            <div className="messages">
              {filtered.map((m) => (
                <button
                  key={m.id}
                  className={"message " + (detail?.id === m.id ? "active" : "")}
                  aria-pressed={detail?.id === m.id}
                  onClick={() => setSelected(m.id)}
                >
                  <div className="phone">
                    <Smartphone size={21} />
                  </div>
                  <div className="message-text">
                    <strong dir="ltr">{m.recipient}</strong>
                    <span>کد ورود یک‌بارمصرف</span>
                  </div>
                  <time>{clock(m.created_at)}</time>
                </button>
              ))}
              {!filtered.length && (
                <div className="empty small">
                  <Inbox size={32} />
                  <strong>
                    {busy
                      ? "در حال دریافت پیام‌ها"
                      : search
                        ? "شماره‌ای یافت نشد"
                        : "هنوز پیامی دریافت نشده"}
                  </strong>
                  <p>
                    {search
                      ? "شماره دیگری را جستجو کنید."
                      : "پس از درخواست ورود، کد اینجا ظاهر می‌شود."}
                  </p>
                </div>
              )}
            </div>
          </div>
          <div className="detail">
            {detail ? (
              <>
                <div className="panel-title">
                  <h2>جزئیات پیام</h2>
                  <span className="available">
                    <CheckCheck size={15} /> فعال
                  </span>
                </div>
                <div className="recipient">
                  <div className="phone">
                    <Smartphone size={24} />
                  </div>
                  <div>
                    <span>شماره گیرنده</span>
                    <strong dir="ltr">{detail.recipient}</strong>
                  </div>
                </div>
                <div className="code-card">
                  <span>کد تأیید ورود</span>
                  <div className="code" dir="ltr" aria-live="polite">
                    {code ?? "••••••"}
                  </div>
                  <button
                    className="primary full"
                    onClick={reveal}
                    disabled={revealBusy}
                  >
                    {code ? <EyeOff size={17} /> : <Eye size={17} />}{" "}
                    {code
                      ? "پنهان کردن کد"
                      : revealBusy
                        ? "در حال دریافت"
                        : "نمایش کد"}
                  </button>
                </div>
                <div className="expiry">
                  <Clock3 size={18} />
                  <span>زمان باقی‌مانده</span>
                  <strong>
                    {fa(
                      Math.max(
                        0,
                        Math.ceil((Date.parse(detail.expires_at) - now) / 1000),
                      ),
                    )}{" "}
                    ثانیه
                  </strong>
                </div>
                <div className="privacy">
                  <LockKeyhole size={17} /> مشاهده کد در تاریخچه امنیتی ثبت
                  می‌شود. از کد تنها در محیط توسعه استفاده کنید.
                </div>
              </>
            ) : (
              <div className="empty">
                <MessageSquare size={44} />
                <h2>انتخاب پیام</h2>
                <p>برای مشاهده جزئیات، یک پیام فعال را انتخاب کنید.</p>
              </div>
            )}
          </div>
        </section>
        <footer>
          <span>
            <ShieldCheck size={16} /> محیط ایزوله توسعه | بدون ارسال واقعی
          </span>
          <span>بررسی خودکار هر ۸ ثانیه</span>
        </footer>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
