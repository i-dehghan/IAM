import { useState, useEffect, useRef, type FormEvent } from "react";
import type { User } from "oidc-client-ts";
import { Plus, BookOpen } from "lucide-react";
import "./product-plans.css";
type ModuleItem = { code: string; name: string };
type Plan = {
  id: string;
  code: string;
  version: number;
  name: string;
  currency: "IRR" | "USD" | "EUR";
  price_minor: string;
  billing_interval: "one_time" | "monthly" | "yearly";
  modules: ModuleItem[];
  enabled: boolean;
};
type Draft = {
  code: string;
  name: string;
  currency: Plan["currency"];
  price: string;
  interval: Plan["billing_interval"];
  enabled: boolean;
  modules: ModuleItem[];
};
const fresh = (): Draft => ({
  code: "",
  name: "",
  currency: "IRR",
  price: "0",
  interval: "monthly",
  enabled: true,
  modules: [{ code: "", name: "" }],
});
const intervals = { one_time: "یک‌بار", monthly: "ماهانه", yearly: "سالانه" };
const currencies = {
  IRR: "ریال (IRR)",
  USD: "سنت دلار (USD)",
  EUR: "سنت یورو (EUR)",
};
export function ProductPlans({
  user,
  org,
  apps,
}: {
  user: User;
  org: string;
  apps: { id: string; name: string; enabled: boolean; auth_type: string }[];
}) {
  const options = apps.filter((a) => a.enabled && a.auth_type !== "machine");
  const [picked, setPicked] = useState("");
  const app = options.some((a) => a.id === picked)
    ? picked
    : (options[0]?.id ?? "");
  return (
    <section className="dp-panel product-plan-panel">
      <h2 className="flex items-center gap-2">
        <BookOpen size={22} />
        پلن‌های تجاری محصول
      </h2>
      <p className="text-sm text-slate-400 mb-4">
        ماژول‌ها و قیمت فروش محصولات خودتان را تعریف کنید. این پلن‌ها مستقل از
        اشتراک Imbria هستند و مجوز دسترسی یا پرداخت ایجاد نمی‌کنند.
      </p>
      <label className="flex flex-col gap-1 min-w-0">
        محصول تجاری
        <select value={app} onChange={(e) => setPicked(e.target.value)}>
          <option value="" disabled>
            محصول انتخاب کنید
          </option>
          {options.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      {app ? (
        <Catalog key={org + ":" + app} user={user} org={org} app={app} />
      ) : (
        <p className="text-slate-400 mt-4">
          ابتدا یک OAuth Client فعال بسازید.
        </p>
      )}
    </section>
  );
}
function Catalog({ user, org, app }: { user: User; org: string; app: string }) {
  const [plans, setPlans] = useState<Plan[]>([]),
    [draft, setDraft] = useState<Draft>(fresh),
    [editing, setEditing] = useState<Plan>(),
    [history, setHistory] = useState<Plan[]>(),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const alive = useRef(false),
    lock = useRef(false),
    historyRequest = useRef(0);
  const root =
    "/api/v1/developer/organizations/" +
    org +
    "/applications/" +
    app +
    "/product-plans";
  async function api(path = "", body?: Record<string, unknown>) {
    const res = await fetch(root + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + user.access_token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await res.json();
    if (!res.ok)
      throw Error(
        typeof result.message === "string" ? result.message : "درخواست ناموفق",
      );
    return result;
  }
  async function load() {
    setLoading(true);
    try {
      const rows = await api();
      if (alive.current) setPlans(rows);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setLoading(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      ++historyRequest.current;
    };
  }, []);
  const update = (patch: Partial<Draft>) =>
    setDraft((d) => ({ ...d, ...patch }));
  function edit(p: Plan) {
    setEditing(p);
    ++historyRequest.current;
    setHistory(undefined);
    setDraft({
      code: p.code,
      name: p.name,
      currency: p.currency,
      price: p.price_minor,
      interval: p.billing_interval,
      modules: p.modules.map((m) => ({ ...m })),
      enabled: p.enabled,
    });
    setError("");
    setNotice("");
  }
  function reset() {
    setEditing(undefined);
    setDraft(fresh());
    ++historyRequest.current;
    setHistory(undefined);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    const price = Number(draft.price);
    if (
      !/^\d+$/.test(draft.price) ||
      !Number.isSafeInteger(price) ||
      price < 0
    ) {
      setError("قیمت باید عدد صحیح نامنفی و معتبر باشد.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = {
        name: draft.name,
        currency: draft.currency,
        priceMinor: price,
        billingInterval: draft.interval,
        modules: draft.modules,
        enabled: draft.enabled,
      };
      await api(
        editing ? "/" + editing.id + "/revisions" : "",
        editing
          ? { ...data, expectedVersion: editing.version }
          : { ...data, code: draft.code },
      );
      if (!alive.current) return;
      reset();
      setNotice("نسخه پلن ثبت شد.");
      await load();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function viewHistory(p: Plan) {
    const request = ++historyRequest.current;
    setHistory(undefined);
    try {
      const x = await api("/" + p.id + "/history");
      if (alive.current && request === historyRequest.current) setHistory(x);
    } catch (e) {
      if (alive.current && request === historyRequest.current)
        setError((e as Error).message);
    }
  }
  return (
    <div className="mt-4 grid gap-4">
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-emerald-300">
          {notice}
        </p>
      )}
      <form onSubmit={submit} className="grid gap-3">
        <h3>{editing ? "ویرایش نسخه " + editing.version : "تعریف پلن جدید"}</h3>
        <fieldset disabled={busy} className="grid gap-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 min-w-0">
              کد پلن
              <input
                dir="ltr"
                required
                maxLength={63}
                pattern="[a-z][a-z0-9._\-]{0,62}"
                disabled={!!editing}
                value={draft.code}
                onChange={(e) => update({ code: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 min-w-0">
              نام پلن
              <input
                required
                maxLength={120}
                value={draft.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 min-w-0">
              واحد قیمت
              <select
                value={draft.currency}
                onChange={(e) =>
                  update({ currency: e.target.value as Plan["currency"] })
                }
              >
                {Object.entries(currencies).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 min-w-0">
              قیمت (واحد خرد)
              <input
                dir="ltr"
                inputMode="numeric"
                required
                value={draft.price}
                onChange={(e) => update({ price: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 min-w-0">
              دوره فروش
              <select
                value={draft.interval}
                onChange={(e) =>
                  update({
                    interval: e.target.value as Plan["billing_interval"],
                  })
                }
              >
                {Object.entries(intervals).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="product-plan-toggle">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => update({ enabled: e.target.checked })}
              />
              فعال برای ارائه
            </label>
          </div>
          <p className="text-xs text-slate-400">
            برای دلار و یورو مبلغ را به سنت و برای ریال به ریال وارد کنید.
          </p>
          <h3>ماژول‌ها</h3>
          {draft.modules.map((m, i) => (
            <div
              key={i}
              className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 items-end"
            >
              <label className="flex flex-col gap-1 min-w-0">
                کد ماژول {i + 1}
                <input
                  dir="ltr"
                  required
                  maxLength={63}
                  value={m.code}
                  onChange={(e) =>
                    update({
                      modules: draft.modules.map((v, j) =>
                        j === i ? { ...v, code: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
              <label className="flex flex-col gap-1 min-w-0">
                نام ماژول {i + 1}
                <input
                  required
                  maxLength={120}
                  value={m.name}
                  onChange={(e) =>
                    update({
                      modules: draft.modules.map((v, j) =>
                        j === i ? { ...v, name: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
              <button
                type="button"
                className="dp-secondary"
                disabled={draft.modules.length < 2}
                onClick={() =>
                  update({ modules: draft.modules.filter((_, j) => j !== i) })
                }
              >
                حذف از این نسخه
              </button>
            </div>
          ))}
          <button
            type="button"
            className="dp-secondary w-fit"
            disabled={draft.modules.length >= 50}
            onClick={() =>
              update({ modules: [...draft.modules, { code: "", name: "" }] })
            }
          >
            <Plus size={16} />
            افزودن ماژول
          </button>
          <div className="flex flex-wrap gap-2">
            <button className="dp-button" type="submit">
              {busy ? "در حال ثبت…" : "ثبت نسخه پلن"}
            </button>
            {editing && (
              <button type="button" className="dp-secondary" onClick={reset}>
                انصراف
              </button>
            )}
          </div>
        </fieldset>
      </form>
      <h3>پلن‌های ثبت‌شده</h3>
      {loading ? (
        <p role="status">در حال بارگیری…</p>
      ) : plans.length === 0 ? (
        <p className="text-slate-400">هنوز پلنی تعریف نشده است.</p>
      ) : (
        plans.map((p) => (
          <article
            key={p.id}
            className="border border-slate-700 rounded-xl p-4 grid gap-2"
          >
            <div className="flex justify-between flex-wrap gap-2">
              <strong>
                {p.name} · نسخه {p.version}
              </strong>
              <span>{p.enabled ? "فعال" : "غیرفعال"}</span>
            </div>
            <p dir="ltr">
              {p.code} · {Number(p.price_minor).toLocaleString("fa-IR")}{" "}
              {currencies[p.currency]} · {intervals[p.billing_interval]}
            </p>
            <div className="flex flex-wrap gap-2">
              {p.modules.map((m) => (
                <span className="product-plan-module" key={m.code}>
                  {m.name} ({m.code})
                </span>
              ))}
            </div>
            <div className="flex gap-2 flex-wrap">
              <button
                disabled={busy}
                className="dp-secondary"
                onClick={() => edit(p)}
              >
                ویرایش پلن {p.name}
              </button>
              <button
                className="dp-secondary"
                onClick={() => void viewHistory(p)}
              >
                تاریخچه پلن {p.name}
              </button>
            </div>
          </article>
        ))
      )}
      {history && (
        <section className="border border-slate-700 rounded-xl p-4">
          <h3>تاریخچه نسخه‌ها</h3>
          {history.map((v) => (
            <p key={v.version}>
              نسخه {v.version} · {v.name} · {v.price_minor}{" "}
              {currencies[v.currency]} · {intervals[v.billing_interval]} ·{" "}
              {v.enabled ? "فعال" : "غیرفعال"} ·{" "}
              {v.modules.map((m) => m.name + " (" + m.code + ")").join("، ")}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}
