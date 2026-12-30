import test from "node:test";
import assert from "node:assert/strict";
import { createServerClient, ImbriaError } from "../server.mjs";
import { createBffClient } from "../features.mjs";
import { createInteractionClient } from "../interaction.mjs";
const origin = "http://127.0.0.1:8123";
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
test("server feature paths, secrets remain server only and no redirect", async () => {
  const calls = [];
  const server = createServerClient({
    origin,
    token: () => "server_fixture",
    transport: async (url, init) => {
      calls.push({ url, init });
      return json({ ok: true });
    },
  });
  await server.users.list("some-org");
  await server.apiKeys.create("some-org", {
    label: "test",
    applicationId: "app",
    scopes: ["read"],
  });
  assert.equal(calls[0].url, origin + "/api/v1/organizations/some-org/users");
  assert.equal(calls[1].init.headers.authorization, "Bearer server_fixture");
  assert.equal(calls[1].init.redirect, "error");
  assert.equal(calls[1].init.credentials, "omit");
  assert.throws(() => server.users.list("../other"), /Invalid route/);
  await server.federation.deprovision("provider", {
    subject: "test",
    eventId: "test",
  });
  assert.equal(
    calls[2].url,
    origin + "/api/v1/enterprise/provider/deprovision",
  );
  await server.federation.scimUsers("provider",{startIndex:2,count:0,filter:'active eq false'});
  assert.equal(new URL(calls.at(-1).url).pathname,"/scim/v2/provider/Users");
  assert.equal(new URL(calls.at(-1).url).searchParams.get("filter"),"active eq false");
  assert.equal(new URL(calls.at(-1).url).searchParams.get("count"),"0");
  await server.federation.scimUser("provider","identity");
  assert.equal(calls.at(-1).url,origin+"/scim/v2/provider/Users/identity");
  await server.federation.scimUserSchema("provider");
  assert.equal(decodeURIComponent(new URL(calls.at(-1).url).pathname),"/scim/v2/provider/Schemas/urn:ietf:params:scim:schemas:core:2.0:User");
  assert.throws(
    () =>
      createServerClient({ origin: "https://bad.test/path", token: () => "x" }),
    /Expected HTTPS origin/,
  );
});
test("BFF never exposes credential API, uses only same-origin cookie and CSRF", async () => {
  const calls = [];
  const client = createBffClient({
    origin,
    csrfToken: () => "csrf",
    transport: async (url, init) => {
      calls.push({ url, init });
      return json({ ok: true });
    },
  });
  await client.acl.check("orders.read");
  assert.equal(calls[0].url, origin + "/imbria-bff/api/v1/access/check");
  assert.equal(calls[0].init.headers["x-csrf-token"], "csrf");
  assert.equal(calls[0].init.headers.authorization, undefined);
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(client.apiKeys.create, undefined);
  assert.equal(client.federation, undefined);
});
test("interaction attaches signed cookie and never returns or generates an OTP itself", async () => {
  const calls = [];
  const client = createInteractionClient({
    origin,
    uid: "valid_uid",
    transport: async (url, init) => {
      calls.push({ url, init });
      return json({ accepted: true });
    },
  });
  assert.deepEqual(await client.requestOtp({ mobile: "+989000000001" }), {
    accepted: true,
  });
  assert.equal(calls[0].init.credentials, "include");
  assert.equal(
    calls[0].url,
    origin + "/interaction/valid_uid/api/v1/otp/request",
  );
  assert.equal(calls[0].init.headers.authorization, undefined);
  assert.deepEqual(JSON.parse(calls[0].init.body), { mobile: "+989000000001" });
});
test("errors redact response body, HTML and invalid JSON denied, abort mapped", async () => {
  const make = (transport) =>
    createBffClient({ origin, csrfToken: () => "csrf", transport });
  await assert.rejects(
    make(async () => json({ secret: "do not print" }, 403)).identity.profile(),
    (e) =>
      e instanceof ImbriaError && e.status === 403 && e.message === "forbidden",
  );
  await assert.rejects(
    make(async () => new Response("<html>")).identity.profile(),
    (e) => e.code === "invalid_response",
  );
  let ctl = new AbortController();
  ctl.abort();
  await assert.rejects(
    make(async (_u, { signal }) => {
      signal.throwIfAborted();
    }).identity.profile(ctl.signal),
    (e) => e.code === "aborted",
  );
});
test("expanded user/group/application/contract and account feature routes remain explicit", async () => {
  const calls = [];
  const transport = async (url, init) => {
    calls.push({ url, init });
    return json({ ok: true });
  };
  const srv = createServerClient({ origin, token: () => "fixture", transport });
  const bff = createBffClient({ origin, csrfToken: () => "csrf", transport });
  await srv.oauthClients.createMachine("org", {
    id: "machine",
    name: "Machine",
    targetId: "target",
    scopes: ["read"],
  });
  assert.equal(
    calls.at(-1).url,
    origin + "/api/v1/organizations/org/machine-clients",
  );
  assert.equal(bff.oauthClients.createMachine, undefined);
  assert.equal(bff.users.create, undefined);
  await bff.groups.setMember("org", "group", {
    identityId: "user",
    enabled: true,
  });
  assert.equal(
    calls.at(-1).url,
    origin + "/imbria-bff/api/v1/organizations/org/groups/group/members",
  );
  await bff.entitlements.details("org", "app");
  assert.equal(
    calls.at(-1).url,
    origin +
      "/imbria-bff/api/v1/entitlement-admin/organizations/org/applications/app",
  );
});

test("downstream session binding and machine inbox are server only",async()=>{
 const calls=[],bindingId="fbd75bd0-84ab-4f20-8c82-bf75e6f4a54c";
 const server=createServerClient({origin,token:()=>"server_fixture",transport:async(url,init)=>{
   calls.push({url,init});
   if(url.endsWith("/ack"))return new Response(null,{status:204});
   if(url.includes("/revocations"))return json({events:[{bindingId,type:"session.revoked",revokedAt:"2026-01-01T00:00:00.000Z"}]});
   return json({bindingId,expiresAt:2000000000});
 }});
 assert.equal((await server.federation.bindProductSession("provider","product")).bindingId,bindingId);
 assert.equal((await server.federation.pullSessionRevocations("provider","product",1)).events[0].bindingId,bindingId);
 await server.federation.acknowledgeSessionRevocations("provider","product",[bindingId]);
 assert.deepEqual(calls.map(x=>x.url),["/bind","/revocations?limit=1","/revocations/ack"].map(path=>origin+"/api/v1/enterprise/provider/products/product/sessions"+path));
 assert.deepEqual(JSON.parse(calls[2].init.body),{ids:[bindingId]});
 assert.ok(calls.every(x=>x.init.headers.authorization==="Bearer server_fixture"&&x.init.redirect==="error"));
 const browser=createBffClient({origin,csrfToken:()=>"fixture",transport:async()=>json({})});
 assert.equal(browser.federation,undefined);
});
