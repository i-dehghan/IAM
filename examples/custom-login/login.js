const $ = (id) => document.getElementById(id);
const { issuerOrigin } = await fetch("/config.json").then((r) => r.json());
const uid = location.pathname.split("/")[2];
const prefix =
  issuerOrigin + "/interaction/" + encodeURIComponent(uid) + "/api/v1/";
let busy = false;
let captchaToken = "",
  captchaWidget,
  captchaRequired = false;
function showMfa() {
  [
    "password",
    "otp-request",
    "otp-verify",
    "otp-switch",
    "google",
    "enterprise",
    "captcha",
  ].forEach((id) => ($(id).hidden = true));
  $("mfa-verify").hidden = false;
}
async function captcha(info) {
  if (!info?.required) return;
  captchaRequired = true;
  const s = document.createElement("script");
  s.src =
    "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  s.async = true;
  await new Promise((ok, no) => {
    s.onload = ok;
    s.onerror = no;
    document.head.appendChild(s);
  });
  captchaWidget = window.turnstile.render("#captcha", {
    sitekey: info.siteKey,
    action: "iam_login",
    callback: (t) => (captchaToken = t),
    "expired-callback": () => (captchaToken = ""),
  });
}
async function api(action, body) {
  const r = await fetch(prefix + action, {
    credentials: "include",
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await r.json();
  if (!r.ok)
    throw new Error("IAM request failed (" + r.status + "). Please try again.");
  return result;
}
async function run(action, body, done) {
  if (busy) return;
  const primary = ["password", "otp/request", "google", "enterprise"].includes(action);
  if (primary && captchaRequired && !captchaToken) {
    $("error").textContent = "Complete CAPTCHA first";
    return;
  }
  busy = true;
  $("error").textContent = "";
  try {
    const r = await api(action, {
      ...body,
      ...(primary && captchaToken ? { captchaToken } : {}),
    });
    if (r.redirect) location.assign(r.redirect);
    else if (r.mfaRequired) showMfa();
    else done?.(r);
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    if (primary && captchaWidget !== undefined) {
      captchaToken = "";
      window.turnstile.reset(captchaWidget);
    }
    busy = false;
  }
}
try {
  const info = await api("details");
  $("product").textContent = "Access to " + info.client;
  $("cancel").hidden = false;
  if (info.prompt === "login") {
    if (info.mfaRequired) showMfa();
    else {
      $("password").hidden = !!info.enterpriseOnly;
      $("otp-switch").hidden = !info.otpEnabled;
      $("google").hidden = !info.googleEnabled;
      $("enterprise").hidden = !info.enterprise;
      if (info.enterprise) $("enterprise").textContent = "Continue with " + info.enterprise.label;
      if (info.enterpriseOnly && !info.enterprise) $("error").textContent = "Enterprise identity service unavailable. Contact your administrator.";
      await captcha(info.captcha);
    }
  } else if (info.prompt === "consent") {
    $("consent").hidden = false;
    $("scopes").textContent = info.scopes.join(", ");
  } else throw Error("Unsupported interaction");
} catch (e) {
  $("error").textContent = e.message;
}
$("password").addEventListener("submit", (e) => {
  e.preventDefault();
  const password = $("password-value").value;
  $("password-value").value = "";
  run("password", { identifier: $("identifier").value, password });
});
$("otp-switch").onclick = () => {
  $("password").hidden = true;
  $("otp-switch").hidden = true;
  $("otp-request").hidden = false;
};
$("otp-request").addEventListener("submit", (e) => {
  e.preventDefault();
  run("otp/request", { mobile: $("mobile").value }, () => {
    $("otp-request").hidden = true;
    $("otp-verify").hidden = false;
  });
});
$("otp-verify").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $("otp-code").value;
  $("otp-code").value = "";
  run("otp/verify", { code });
});
$("google").onclick = () => run("google", {});
$("enterprise").onclick = () => run("enterprise", {});
$("accept").onclick = () => run("consent", { accept: true });
$("decline").onclick = () => run("consent", { accept: false });
$("cancel").onclick = () => run("cancel", {});

$("mfa-verify").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $("mfa-code").value;
  $("mfa-code").value = "";
  run("mfa/verify", { code });
});
