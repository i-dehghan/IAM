const $ = (id) => document.getElementById(id);
const { issuerOrigin } = await fetch("/config.json").then((r) => r.json());
const uid = location.pathname.split("/")[2];
const prefix =
  issuerOrigin + "/interaction/" + encodeURIComponent(uid) + "/api/v1/";
let busy = false;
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
  busy = true;
  $("error").textContent = "";
  try {
    const r = await api(action, body);
    if (r.redirect) location.assign(r.redirect);
    else done?.(r);
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    busy = false;
  }
}
try {
  const info = await api("details");
  $("product").textContent = "Access to " + info.client;
  $("cancel").hidden = false;
  if (info.prompt === "login") {
    $("password").hidden = false;
    $("otp-switch").hidden = !info.otpEnabled;
    $("google").hidden = !info.googleEnabled;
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
$("accept").onclick = () => run("consent", { accept: true });
$("decline").onclick = () => run("consent", { accept: false });
$("cancel").onclick = () => run("cancel", {});
