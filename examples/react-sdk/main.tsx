import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ImbriaProvider,
  useImbria,
  useImbriaQuery,
  useImbriaMutation,
} from "@imbria/client/react";
import "./style.css";
const csrfToken = async () => {
  const r = await fetch("/imbria-bff/csrf", {
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
  });
  if (!r.ok) throw Error("نشست معتبر نیست");
  return (await r.json()).csrfToken;
};
function Panel() {
  const { theme } = useImbria();
  const [permission, setPermission] = useState("orders.read");
  const [section, setSection] = useState("profile");
  const profile = useImbriaQuery(
    (sdk, signal) => sdk.identity.profile(signal),
    "profile",
  );
  const access = useImbriaQuery(
    (sdk, signal) => sdk.acl.permissions(signal),
    "access",
    section === "access",
  );
  const decision = useImbriaMutation((sdk, p: string, signal) =>
    sdk.acl.check(p, signal),
  );
  return (
    <main
      dir={theme?.direction ?? "rtl"}
      data-density={theme?.density}
      style={
        { "--accent": theme?.accentColor ?? "#6859ef" } as React.CSSProperties
      }
    >
      <header>
        <span className="badge">SDK / BFF</span>
        <h1>فضای محصول شما</h1>
        <p>ورود و دسترسی سازمانی، بدون توکن مرکزی در مرورگر.</p>
      </header>
      <section className="card">
        <h2>حساب کاربری</h2>
        {profile.loading ? (
          <p role="status">در حال دریافت حساب...</p>
        ) : profile.error ? (
          <>
            <p role="alert">نشست معتبر نیست یا سرویس در دسترس نیست.</p>
            <a href="/login">ورود</a>
          </>
        ) : profile.data ? (
          <>
            <strong>{profile.data.name ?? "کاربر"}</strong>
            <p>
              <bdi>{profile.data.organizationId}</bdi>
            </p>
          </>
        ) : null}
        <button onClick={profile.reload}>بروزرسانی</button>
      </section>
      <nav>
        <button
          onClick={() => setSection("profile")}
          aria-pressed={section === "profile"}
        >
          حساب
        </button>
        <button
          onClick={() => setSection("access")}
          aria-pressed={section === "access"}
        >
          دسترسی‌ها
        </button>
      </nav>
      {section === "access" && (
        <section className="card">
          <h2>مجوزهای فعلی</h2>
          {access.loading ? (
            <p role="status">دریافت دسترسی‌ها...</p>
          ) : access.error ? (
            <p role="alert">مجوزها در دسترس نیستند.</p>
          ) : (
            <ul>
              {access.data?.permissions.map((p) => (
                <li key={p}>
                  <bdi>{p}</bdi>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="card">
        <h2>بررسی مجوز</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void decision.run(permission).catch(() => {});
          }}
        >
          <label htmlFor="permission">کد مجوز</label>
          <input
            id="permission"
            required
            value={permission}
            onChange={(e) => setPermission(e.target.value)}
          />
          <button disabled={decision.loading || !profile.data}>بررسی</button>
          {decision.loading && (
            <button type="button" onClick={decision.cancel}>
              لغو درخواست
            </button>
          )}
        </form>
        {decision.error ? (
          <p role="alert">بررسی ناموفق بود.</p>
        ) : decision.data ? (
          <p role="status">{decision.data.allowed ? "مجاز" : "غیرمجاز"}</p>
        ) : null}
      </section>
    </main>
  );
}
function App() {
  const [scope, setScope] = useState("session"),
    [mode, setMode] = useState(false);
  return (
    <>
      <div className="toolbar">
        <button
          onClick={() =>
            setScope((v) => (v === "session" ? "changed" : "session"))
          }
        >
          نشست جدید
        </button>
        <button onClick={() => setMode((v) => !v)}>تغییر رنگ</button>
      </div>
      <ImbriaProvider
        scopeKey={scope}
        csrfToken={csrfToken}
        theme={{
          direction: "rtl",
          locale: "fa-IR",
          accentColor: mode ? "#12866e" : "#6859ef",
          density: "comfortable",
        }}
      >
        <Panel />
      </ImbriaProvider>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
