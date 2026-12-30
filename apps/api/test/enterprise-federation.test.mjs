import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  createHash,
  sign,
} from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { RevocationInbox } from "../../../examples/nest-product/src/revocation-inbox.ts";

// A synthetic upstream IdP: real discovery, HTTP redirect and PKCE grant,
// JWKS and asymmetric JWS. No actual provider, credentials or message send.
test(
  "enterprise OIDC federation: tenant isolation, pseudonymous provisioning and adversarial callbacks",
  { timeout: 300000 },
  async () => {
    const temp = mkdtempSync(join(tmpdir(), "enterprise-oidc-test-"));
    const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const badKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = {
      ...key.publicKey.export({ format: "jwk" }),
      alg: "RS256",
      use: "sig",
      kid: "enterprise-ci-key",
    };
    const secret = randomBytes(32).toString("base64url"),
      upstreamClient = "enterprise-ci";
    const subject = "external-ci-" + randomUUID();
    let upstreamSubject = subject;
    const localEmail = "local-" + randomUUID() + "@example.invalid";
    let issuer,
      mode = "valid",
      beginCount = 0,
      tokenCount = 0,
      unexpectedCount = 0;
    let metadataOverrides = {};
    const codes = new Map();
    const encode = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const json = (res, obj, status = 200) =>
      res
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(obj));
    const upstream = createServer(async (req, res) => {
      try {
        const url = new URL(req.url, issuer);
        if (url.pathname === "/.well-known/openid-configuration")
          return json(res, {
            issuer,
            authorization_endpoint: issuer + "/authorize",
            token_endpoint: issuer + "/token",
            jwks_uri: issuer + "/jwks",
            response_types_supported: ["code"],
            subject_types_supported: ["public"],
            id_token_signing_alg_values_supported: ["RS256"],
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["client_secret_basic"],
            scopes_supported: ["openid"],
            ...metadataOverrides,
          });
        if (url.pathname === "/authorize") {
          assert.equal(url.searchParams.get("scope"), "openid");
          assert.ok(
            url.searchParams
              .get("client_id")
              ?.startsWith(upstreamClient + "-provider-"),
          );
          assert.equal(url.searchParams.get("response_type"), "code");
          assert.equal(url.searchParams.get("code_challenge_method"), "S256");
          assert.equal(url.searchParams.get("max_age"), "0");
          assert.equal(url.searchParams.get("prompt"), "login");
          beginCount++;
          const code = randomBytes(32).toString("base64url");
          codes.set(code, { params: url.searchParams, mode });
          const callback = new URL(url.searchParams.get("redirect_uri"));
          callback.searchParams.set("code", code);
          callback.searchParams.set("state", url.searchParams.get("state"));
          return res.writeHead(302, { location: callback.href }).end();
        }
        if (url.pathname === "/token") {
          tokenCount++;
          assert.equal(req.method, "POST");
          const credentials = Buffer.from(
            (req.headers.authorization ?? "").replace(/^Basic /, ""),
            "base64",
          )
            .toString()
            .split(":")
            .map(decodeURIComponent);
          assert.ok(
            credentials.length === 2 &&
              credentials[0]?.startsWith(upstreamClient + "-provider-") &&
              credentials[1] === secret,
          );
          let body = "";
          for await (const chunk of req) body += chunk;
          const params = new URLSearchParams(body);
          const row = codes.get(params.get("code"));
          codes.delete(params.get("code"));
          if (
            !row ||
            credentials[0] !== row.params.get("client_id") ||
            params.get("grant_type") !== "authorization_code" ||
            params.get("redirect_uri") !== row.params.get("redirect_uri") ||
            createHash("sha256")
              .update(params.get("code_verifier") ?? "")
              .digest("base64url") !== row.params.get("code_challenge")
          )
            return json(res, { error: "invalid_grant" }, 400);
          const now = Math.floor(Date.now() / 1000);
          const payload = {
            iss: row.mode === "issuer" ? issuer + "/other" : issuer,
            aud:
              row.mode === "audience"
                ? "wrong-client"
                : row.params.get("client_id"),
            sub: upstreamSubject,
            nonce:
              row.mode === "nonce" ? "wrong-nonce" : row.params.get("nonce"),
            iat: now,
            auth_time: row.mode === "stale" ? now - 600 : now,
            exp: row.mode === "expired" ? now - 600 : now + 120,
            email: localEmail,
            email_verified: true,
            name: "Do Not Copy Any Upstream Name",
            phone_number: "+989000000001",
          };
          const input =
            encode({ alg: "RS256", kid: jwk.kid }) + "." + encode(payload);
          const id_token =
            input +
            "." +
            sign(
              "RSA-SHA256",
              Buffer.from(input),
              row.mode === "signature" ? badKey.privateKey : key.privateKey,
            ).toString("base64url");
          return json(res, {
            access_token: randomBytes(24).toString("base64url"),
            token_type: "Bearer",
            id_token,
            expires_in: 120,
          });
        }
        if (url.pathname === "/jwks") return json(res, { keys: [jwk] });
        unexpectedCount++;
        return json(res, { error: "unexpected" }, 404);
      } catch (e) {
        return json(res, { error: "synthetic_upstream_error" }, 400);
      }
    });
    await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    issuer = "http://127.0.0.1:" + upstream.address().port;
    const orgA = randomUUID(),
      orgB = randomUUID(),
      orgC = randomUUID(),
      localUser = randomUUID(),
      unique = randomBytes(4).toString("hex");
    const a = "enterprise-a-" + unique,
      b = "enterprise-b-" + unique,
      c = "enterprise-c-" + unique,
      d = "enterprise-d-" + unique,
      unmapped = "enterprise-u-" + unique,
      nojit = "enterprise-n-" + unique,
      machineA = "enterprise-machine-a-" + unique,
      machineB = "enterprise-machine-b-" + unique,
      readerA = "enterprise-reader-a-" + unique,
      readerB = "enterprise-reader-b-" + unique,
      unprotectedReader = "enterprise-reader-unprotected-" + unique,
      resourceA = "enterprise-resource-a-" + unique,
      resourceB = "enterprise-resource-b-" + unique,
      sessionReaderA="session-reader-a-"+unique, sessionReaderB="session-reader-b-"+unique, sessionReaderC="session-reader-c-"+unique,
      sessionResourceA="session-resource-a-"+unique, sessionResourceB="session-resource-b-"+unique, sessionResourceC="session-resource-c-"+unique,
      unprotectedSession="session-unprotected-"+unique,
      unprotectedMachine = "enterprise-unprotected-" + unique;
    const provider = (
      id,
      organizationId,
      applicationIds,
      enabled,
      allowJitProvisioning = true,
    ) => ({
      id,
      label: "Synthetic Corporate IdP",
      organizationId,
      applicationIds,
      enabled,
      mode: "enterprise_only",
      allowJitProvisioning,
      issuer,
      discoveryUrl: issuer + "/.well-known/openid-configuration",
      authorizationEndpoint: issuer + "/authorize",
      tokenEndpoint: issuer + "/token",
      jwksUri: issuer + "/jwks",
      clientId: upstreamClient + "-" + id,
      clientSecret: secret,
      backchannelLogout: id === "provider-a" || id === "provider-b",
      ...(id === "provider-a"
        ? { deprovisioner: { clientId: machineA, resource: resourceA },directoryReader:{clientId:readerA,resource:resourceA},sessionReaders:[{applicationId:a,clientId:sessionReaderA,resource:sessionResourceA},{applicationId:b,clientId:sessionReaderB,resource:sessionResourceB}] }
        : id === "provider-b"
          ? { deprovisioner: { clientId: machineB, resource: resourceB },directoryReader:{clientId:readerB,resource:resourceB},sessionReaders:[{applicationId:c,clientId:sessionReaderC,resource:sessionResourceC}] }
          : {}),
    });
    const providers = [
      provider("provider-a", orgA, [a, b], true),
      provider("provider-b", orgB, [c], true),
      provider("provider-disabled", orgC, [d], false),
      provider("provider-nojit", orgC, [nojit], true, false),
    ];
    const file = join(temp, "idps.json"),
      configuration = {
        subjectKey: randomBytes(32).toString("hex"),
        providers,
      };
    writeFileSync(file, JSON.stringify(configuration), { mode: 0o600 });
    let nativeSource;
    if (process.env.IAM_TEST_EXTERNAL_POSTGRES !== "1")
      delete process.env.DATABASE_URL;
    else {
      const u = new URL(process.env.DATABASE_URL ?? "");
      assert.ok(
        ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) &&
          /^\/[a-zA-Z0-9_]+_ci$/.test(u.pathname),
        "isolated loopback *_ci database required",
      );
      nativeSource = u;
    }
    process.env.IAM_TEST_DB = "memory";
    process.env.IAM_ENTERPRISE_SYNTHETIC = "1";
    process.env.IMBRIA_ENTERPRISE_IDPS_FILE = file;
    process.env.IAM_SECRETS_FILE = join(temp, "secrets.json");
    process.env.PUBLIC_ORIGIN = "http://127.0.0.1:18135";
    process.env.NODE_ENV = "test";
    process.env.OTP_MODE = "disabled";
    process.env.EMAIL_MODE = "disabled";
    process.env.CAPTCHA_MODE = "disabled";
    delete process.env.IMBRIA_SANDBOX_TLS;
    delete process.env.IMBRIA_DATA_PLANE;
    delete process.env.IMBRIA_INSTANCE_ID;
    let app,
      fixtureAdmin,
      fixtureName,
      fixtureCreated = false;
    try {
      // Independent fixtures and crypto keys: never interfere with parallel IAM
      // acceptance (which checks its own exact directory count), or other suites.
      if (nativeSource) {
        fixtureName =
          "imbria_enterprise_" + randomBytes(8).toString("hex") + "_ci";
        fixtureAdmin = new Client({ connectionString: nativeSource.href });
        await fixtureAdmin.connect();
        await fixtureAdmin.query('CREATE DATABASE "' + fixtureName + '"');
        fixtureCreated = true;
        const target = new URL(nativeSource);
        target.pathname = "/" + fixtureName;
        process.env.DATABASE_URL = target.href;
      }
      const { provisionSecrets, config } =
        await import("../dist/platform/config.js");
      const { parseEnterpriseDefinitions } =
        await import("../dist/federation/enterprise-config.js");
      assert.throws(() =>
        parseEnterpriseDefinitions({
          ...configuration,
          providers: [
            {
              ...providers[0],
              authorizationEndpoint: "http://example.invalid/authorize",
            },
          ],
        }),
      );
      assert.throws(() =>
        parseEnterpriseDefinitions({
          ...configuration,
          providers: [{ ...providers[0], applicationIds: ["imbria-console"] }],
        }),
      );
      assert.throws(() =>
        parseEnterpriseDefinitions({
          ...configuration,
          providers: [providers[0], { ...providers[1], applicationIds: [a] }],
        }),
      );
      assert.throws(() =>
        parseEnterpriseDefinitions({
          ...configuration,
          providers: [
            providers[0],
            { ...providers[1], clientId: providers[0].clientId },
          ],
        }),
      );
      assert.throws(()=>parseEnterpriseDefinitions({...configuration,
        providers:[{...providers[0],directoryReader:providers[0].deprovisioner}]}));
      assert.throws(()=>parseEnterpriseDefinitions({...configuration,
        providers:[providers[0],{...providers[1],directoryReader:providers[0].directoryReader}]}));
      provisionSecrets();
      const { createApp } = await import("../dist/main.js"),
        { Database } = await import("../dist/platform/db.js");
      const { hashPassword, IdentityService } =
        await import("../dist/identity/service.js");
      app = await createApp();
      await app.listen(18135, "127.0.0.1");
      const db = app.get(Database),
        identities = app.get(IdentityService);
      const pass = randomBytes(24).toString("base64url"),
        passwordHash = await hashPassword(pass);
      for (const [org, slug] of [
        [orgA, "ea"],
        [orgB, "eb"],
        [orgC, "ec"],
      ]) {
        await db.query(
          "INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)",
          [org, slug + "-" + unique, "CI synthetic"],
        );
      }
      await db.query(
        "INSERT INTO identities(id,email,name,password_hash,platform_admin) VALUES($1,$2,'Existing local CI account',$3,true)",
        [localUser, localEmail, passwordHash],
      );
      await db.query(
        "INSERT INTO memberships(organization_id,identity_id) VALUES($1,$2),($3,$2),($4,$2)",
        [orgA, localUser, orgB, orgC],
      );
      for (const [client, org] of [
        [a, orgA],
        [b, orgA],
        [c, orgB],
        [d, orgC],
        [unmapped, orgA],
        [nojit, orgC],
      ]) {
        await db.query(
          "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris) VALUES($1,$2,$3,$4,'[]')",
          [
            client,
            org,
            client,
            JSON.stringify([config.origin + "/" + client + "/callback"]),
          ],
        );
      }
      const { createClientSecret } =
        await import("../dist/protocol/client-policy.js");
      const machineSecrets = new Map();
      for (const [resource, org] of [
        [resourceA, orgA],
        [resourceB, orgB],
        [sessionResourceA,orgA],[sessionResourceB,orgA],[sessionResourceC,orgB],
      ]) {
        const credentials = createClientSecret(resource);
        await db.query(
          "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext) VALUES($1,$2,$3,'[]','[]','confidential',$4)",
          [resource, org, resource, credentials.ciphertext],
        );
        await db.query(
          "INSERT INTO permissions(application_id,code) VALUES($1,'enterprise.deprovision'),($1,'enterprise.directory.read'),($1,'enterprise.sessions.consume')",
          [resource],
        );
      }
      for (const [machine, resource, org, protectedFlag,scopeCode="enterprise.deprovision"] of [
        [machineA, resourceA, orgA, true],
        [machineB, resourceB, orgB, true],
        [unprotectedMachine, resourceA, orgA, false],
        [readerA,resourceA,orgA,true,"enterprise.directory.read"],
        [readerB,resourceB,orgB,true,"enterprise.directory.read"],
        [unprotectedReader,resourceA,orgA,false,"enterprise.directory.read"],
        [sessionReaderA,sessionResourceA,orgA,true,"enterprise.sessions.consume"],
        [sessionReaderB,sessionResourceB,orgA,true,"enterprise.sessions.consume"],
        [sessionReaderC,sessionResourceC,orgB,true,"enterprise.sessions.consume"],
        [unprotectedSession,sessionResourceA,orgA,false,"enterprise.sessions.consume"],
      ]) {
        const credentials = createClientSecret(machine);
        machineSecrets.set(machine, credentials.secret);
        await db.query(
          "INSERT INTO applications(id,organization_id,name,redirect_uris,logout_uris,auth_type,client_secret_ciphertext,machine_target_id,machine_scopes,platform_managed) VALUES($1,$2,$3,'[]','[]','machine',$4,$5,$6,$7)",
          [
            machine,
            org,
            machine,
            credentials.ciphertext,
            resource,
            JSON.stringify([scopeCode]),
            protectedFlag,
          ],
        );
      }
      async function machineToken(machine, resource, expected = 200,scopeCode="enterprise.deprovision") {
        const r = await fetch(config.origin + "/oidc/token", {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            authorization:
              "Basic " +
              Buffer.from(machine + ":" + machineSecrets.get(machine)).toString(
                "base64",
              ),
          },
          body: new URLSearchParams({
            grant_type: "client_credentials",
            resource: "urn:imbria:api:" + resource,
            scope: scopeCode,
          }),
        });
        if (expected !== 200) {
          assert.notEqual(r.status, 200);
          return;
        }
        const body = await r.json();
        assert.equal(r.status, 200, JSON.stringify(body));
        return body.access_token;
      }
      const downstreamScope="enterprise.sessions.consume";
      await machineToken(unprotectedSession,sessionResourceA,400,downstreamScope);
      const downstreamToken=(machine,resource)=>machineToken(machine,resource,200,downstreamScope);
      let sessionTokenA=await downstreamToken(sessionReaderA,sessionResourceA),
        sessionTokenB=await downstreamToken(sessionReaderB,sessionResourceB),
        sessionTokenC=await downstreamToken(sessionReaderC,sessionResourceC);
      const {createServerClient:sessionSdk}=await import("../../../packages/sdk-node/server.mjs");
      const sessionClient=token=>sessionSdk({origin:config.origin,token:()=>token}).federation;
      const sessionHttp=(token,provider,product,path,body)=>fetch(config.origin+"/api/v1/enterprise/"+provider+"/products/"+product+"/sessions/"+path,{
        method:body===undefined?"GET":"POST",headers:{authorization:"Bearer "+token,...(body===undefined?{}:{"content-type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body)
      });
      const localScopeA=JSON.stringify([orgA,"provider-a",a,config.origin]),
        localScopeB=JSON.stringify([orgA,"provider-a",b,config.origin]),
        localScopeC=JSON.stringify([orgB,"provider-b",c,config.origin]);
      let inboxA=new RevocationInbox(join(temp,"product-a.sqlite"),localScopeA);
      const inboxB=new RevocationInbox(join(temp,"product-b.sqlite"),localScopeB),
        inboxC=new RevocationInbox(join(temp,"product-c.sqlite"),localScopeC);
      let machineTokenA = await machineToken(machineA, resourceA);
      let machineTokenB = await machineToken(machineB, resourceB);
      await machineToken(unprotectedMachine, resourceA, 400);
      await machineToken(unprotectedReader,resourceA,400,"enterprise.directory.read");
      let readerTokenA=await machineToken(readerA,resourceA,200,"enterprise.directory.read");
      let readerTokenB=await machineToken(readerB,resourceB,200,"enterprise.directory.read");
      const scimGet=(token,provider,path,query={},headers={})=>fetch(config.origin+"/scim/v2/"+provider+"/"+path+"?"+new URLSearchParams(query),{
        headers:{authorization:"Bearer "+token,accept:"application/scim+json",...headers}
      });

      class Browser {
        cookies = new Map();
        async request(path, options = {}) {
          const u = new URL(path, config.origin);
          assert.equal(
            u.origin,
            config.origin,
            "central cookies never sent to upstream",
          );
          const headers = { ...(options.headers ?? {}) };
          if (this.cookies.size)
            headers.cookie = [...this.cookies.values()]
              .filter((x) => u.pathname.startsWith(x.path))
              .map((x) => x.pair)
              .join("; ");
          const r = await fetch(u, { ...options, headers, redirect: "manual" });
          for (const raw of r.headers.getSetCookie()) {
            const [pair, ...attrs] = raw.split(";").map((s) => s.trim());
            const cookiePath =
              attrs
                .find((x) => x.toLowerCase().startsWith("path="))
                ?.slice(5) ?? "/";
            const name = pair.slice(0, pair.indexOf("="));
            const k = name + "|" + cookiePath;
            if (
              pair.endsWith("=") ||
              attrs.some((x) => x.toLowerCase() === "max-age=0")
            )
              this.cookies.delete(k);
            else this.cookies.set(k, { pair, path: cookiePath });
          }
          return r;
        }
        async post(path, body, origin = config.origin) {
          return this.request(path, {
            method: "POST",
            headers: { "content-type": "application/json", origin },
            body: JSON.stringify(body),
          });
        }
      }
      async function init(browser, client, { force = false } = {}) {
        const verifier = randomBytes(32).toString("base64url"),
          state = randomUUID();
        const callback =
          config.origin +
          (client === "imbria-console" ? "/console" : "/" + client) +
          "/callback";
        const r = await browser.request(
          "/oidc/auth?" +
            new URLSearchParams({
              client_id: client,
              redirect_uri: callback,
              response_type: "code",
              scope: "openid profile email offline_access",
              code_challenge: createHash("sha256")
                .update(verifier)
                .digest("base64url"),
              code_challenge_method: "S256",
              state,
              nonce: randomBytes(16).toString("hex"),
              prompt: force ? "login consent" : "consent",
            }),
        );
        return { browser, client, verifier, state, callback, r };
      }
      async function complete(flow, expectLogin = true, adminMode = false) {
        let prompted = false,
          r = flow.r;
        for (let step = 0; step < 12; step++) {
          const loc = r.headers.get("location");
          // oidc-provider reports an account switch via its genuine browser
          // session-end confirmation auto-submit form. Emulate only that
          // exact same-origin protocol form in this HTTP test harness.
          if (!loc && r.status === 200) {
            const html = await r.text();
            const action = html.match(
              /<form method="post" action="([^"]+)"/,
            )?.[1];
            const xsrf = html.match(/name="xsrf" value="([^"]+)"/)?.[1];
            assert.equal(action, config.origin + "/oidc/session/end/confirm");
            assert.ok(xsrf);
            r = await flow.browser.request(action, {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({ xsrf, logout: "yes" }),
            });
            continue;
          }
          assert.ok(
            loc,
            "redirect required, " + r.status + " " + (await r.text()),
          );
          const url = new URL(loc, config.origin);
          if (url.href.startsWith(flow.callback)) {
            assert.equal(url.searchParams.get("state"), flow.state);
            assert.ok(url.searchParams.get("code"), url.href);
            assert.equal(prompted, expectLogin);
            const token = await flow.browser.request("/oidc/token", {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({
                grant_type: "authorization_code",
                code: url.searchParams.get("code"),
                code_verifier: flow.verifier,
                client_id: flow.client,
                redirect_uri: flow.callback,
              }),
            });
            const t = await token.json();
            assert.equal(token.status, 200, JSON.stringify(t));
            return t;
          }
          if (
            url.pathname.startsWith("/interaction/") &&
            !url.pathname.endsWith("/finish")
          ) {
            const prefix = url.pathname + "/api/v1/";
            const detail = await flow.browser
              .request(prefix + "details")
              .then((r) => r.json());
            if (detail.prompt === "login") {
              prompted = true;
              if (adminMode) {
                const passwordResponse = await flow.browser.post(
                  prefix + "password",
                  { identifier: localEmail, password: pass },
                );
                assert.equal(
                  passwordResponse.status,
                  201,
                  await passwordResponse.clone().text(),
                );
                r = await flow.browser.request(
                  (await passwordResponse.json()).redirect,
                );
                continue;
              }
              assert.equal(detail.enterpriseOnly, true);
              assert.equal(detail.enterprise.label, "Synthetic Corporate IdP");
              const response = await flow.browser.post(
                prefix + "enterprise",
                {},
              );
              assert.equal(response.status, 201, await response.clone().text());
              const { redirect } = await response.json();
              const next = await fetch(redirect, { redirect: "manual" });
              assert.equal(next.status, 302);
              r = await flow.browser.request(next.headers.get("location"));
            } else {
              const response = await flow.browser.post(prefix + "consent", {
                accept: true,
              });
              assert.equal(response.status, 201, await response.clone().text());
              const { redirect } = await response.json();
              r = await flow.browser.request(redirect);
            }
          } else r = await flow.browser.request(url.href);
        }
        assert.fail("OIDC did not complete");
      }
      async function profile(tokens) {
        const r = await fetch(config.origin + "/api/v1/profile", {
          headers: { authorization: "Bearer " + tokens.access_token },
        });
        assert.equal(r.status, 200);
        return r.json();
      }
      const browser = new Browser();
      const first = await complete(await init(browser, a));
      const firstProfile = await profile(first);
      assert.notEqual(firstProfile.subject, localUser);
      assert.equal(firstProfile.organizationId, orgA);
      assert.equal(firstProfile.email, null);
      const [storedPlaceholder] = await db.query(
        "SELECT email FROM identities WHERE id=$1",
        [firstProfile.subject],
      );
      assert.equal(
        storedPlaceholder.email,
        firstProfile.subject + "@enterprise.invalid",
      );
      const userinfo = await fetch(config.origin + "/oidc/me", {
        headers: { authorization: "Bearer " + first.access_token },
      });
      assert.equal(userinfo.status, 200);
      const claims = await userinfo.json();
      assert.equal(claims.sub, firstProfile.subject);
      assert.equal(claims.email, undefined);
      assert.equal(firstProfile.emailVerified, false);
      assert.equal(firstProfile.name, "Enterprise member");
      assert.equal(firstProfile.username, null);
      assert.deepEqual(firstProfile.permissions, []);
      const rows = await db.query(
        "SELECT * FROM enterprise_subjects WHERE organization_id=$1",
        [orgA],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].identity_id, firstProfile.subject);
      assert.equal(JSON.stringify(rows).includes(subject), false);
      assert.match(rows[0].subject_digest, /^[a-f0-9]{64}$/);
      // Centrally scoped SSO within the same tenant; distinct products receive
      // fresh product tokens. Different tenant must actually restart federation.
      const before = beginCount;
      const second = await complete(await init(browser, b), false);
      assert.equal(beginCount, before);
      assert.equal((await profile(second)).subject, firstProfile.subject);
      assert.notEqual(first.access_token, second.access_token);
      const cross = await complete(await init(browser, c));
      const crossProfile = await profile(cross);
      assert.equal(beginCount, before + 1);
      assert.notEqual(crossProfile.subject, firstProfile.subject);
      assert.equal(crossProfile.organizationId, orgB);
      const bindingA=await sessionClient(first.access_token).bindProductSession("provider-a",a);
      const bindingB=await sessionClient(second.access_token).bindProductSession("provider-a",b);
      const bindingC=await sessionClient(cross.access_token).bindProductSession("provider-b",c);
      assert.deepEqual(await sessionClient(first.access_token).bindProductSession("provider-a",a),bindingA);
      assert.deepEqual(Object.keys(bindingA).sort(),["bindingId","expiresAt"]);
      assert.notEqual(bindingA.bindingId,bindingB.bindingId);
      assert.notEqual(bindingA.bindingId,bindingC.bindingId);
      const localA=randomUUID(),localB=randomUUID(),localC=randomUUID();
      assert.ok(inboxA.bind(localA,bindingA,bindingA.expiresAt));
      assert.ok(inboxB.bind(localB,bindingB,bindingB.expiresAt));
      assert.ok(inboxC.bind(localC,bindingC,bindingC.expiresAt));
      assert.equal((await sessionHttp(first.access_token,"provider-a",b,"bind",{})).status,403);
      assert.equal((await sessionHttp(first.access_token,"provider-a",a,"bind",{subject:crossProfile.subject})).status,400);
      assert.equal((await sessionHttp(first.access_token,"provider-a",a,"revocations")).status,401);
      assert.equal((await sessionHttp(sessionTokenA,"provider-a",b,"revocations")).status,403);
      assert.equal((await sessionHttp(sessionTokenA,"provider-b",c,"revocations")).status,403);
      assert.equal((await sessionHttp(sessionTokenA,"provider-a",a,"revocations?limit=101")).status,400);
      assert.deepEqual((await sessionClient(sessionTokenA).pullSessionRevocations("provider-a",a)).events,[]);
      assert.equal((await sessionHttp(sessionTokenA,"provider-a",a,"revocations/ack",{ids:[bindingA.bindingId]})).status,403);
      // The independent directory credential sees only known pseudonymous
      // resources within the exact provider/authority/tenant mapping.
      const listA=await scimGet(readerTokenA,"provider-a","Users",{startIndex:"1",count:"1"});
      assert.equal(listA.status,200);assert.match(listA.headers.get("content-type"),/application\/scim\+json/);
      assert.equal(listA.headers.get("cache-control"),"no-store");
      const pageA=await listA.json();
      assert.equal(pageA.totalResults,1);assert.equal(pageA.itemsPerPage,1);
      const itemA=pageA.Resources[0];
      assert.deepEqual(Object.keys(itemA).sort(),["active","id","meta","schemas","userName"]);
      assert.equal(itemA.id,firstProfile.subject);assert.equal(itemA.userName,itemA.id);assert.equal(itemA.active,true);
      assert.equal(JSON.stringify(pageA).includes(subject),false);
      const onlyCount=await (await scimGet(readerTokenA,"provider-a","Users",{count:"0"})).json();
      assert.deepEqual([onlyCount.totalResults,onlyCount.itemsPerPage,onlyCount.Resources.length],[1,0,0]);
      const past=await (await scimGet(readerTokenA,"provider-a","Users",{startIndex:"2",count:"1"})).json();
      assert.deepEqual([past.totalResults,past.itemsPerPage],[1,0]);
      const exact=await (await scimGet(readerTokenA,"provider-a","Users",{filter:'userName eq "'+itemA.id+'"'})).json();
      assert.equal(exact.Resources[0].id,itemA.id);
      const crossList=await (await scimGet(readerTokenB,"provider-b","Users")).json();
      assert.equal(crossList.Resources.length,1);assert.equal(crossList.Resources[0].id,crossProfile.subject);
      assert.equal((await scimGet(readerTokenA,"provider-a","Users/"+crossProfile.subject)).status,404);
      assert.equal((await scimGet(readerTokenA,"provider-a","Users/"+localUser)).status,404);
      assert.equal((await scimGet(readerTokenA,"provider-b","Users")).status,403);
      assert.equal((await scimGet(readerTokenA,"provider-nojit","Users")).status,403);
      assert.equal((await scimGet(machineTokenA,"provider-a","Users")).status,403);
      assert.equal((await scimGet(first.access_token,"provider-a","Users")).status,401);
      assert.equal((await scimGet(readerTokenA,"provider-a","Users",{},{"x-imbria-resource":resourceB})).status,403);
      const invalidFilter=await scimGet(readerTokenA,"provider-a","Users",{filter:'emails.value eq "private@example.invalid"'});
      assert.equal(invalidFilter.status,400);assert.equal((await invalidFilter.json()).scimType,"invalidFilter");
      assert.equal((await scimGet(readerTokenA,"provider-a","Users",{count:"101"})).status,400);
      const directoryConfig=await (await scimGet(readerTokenA,"provider-a","ServiceProviderConfig")).json();
      assert.equal(directoryConfig.filter.maxResults,100);assert.equal(directoryConfig.bulk.supported,false);
      assert.equal(directoryConfig.patch.supported,true);
      const types=await (await scimGet(readerTokenA,"provider-a","ResourceTypes")).json();
      assert.equal(types.Resources[0].name,"User");
      const schema=(await (await scimGet(readerTokenA,"provider-a","Schemas")).json()).Resources[0];
      assert.deepEqual(schema.attributes.map(x=>x.name),["id","userName","active"]);
      const {createServerClient}=await import("../../../packages/sdk-node/server.mjs");
      const readerClient=createServerClient({origin:config.origin,token:()=>readerTokenA});
      assert.equal((await readerClient.federation.scimUser("provider-a",itemA.id)).id,itemA.id);
      assert.equal((await readerClient.federation.scimUsers("provider-a",{count:0})).totalResults,1);
      assert.equal((await readerClient.federation.scimServiceProviderConfig("provider-a")).filter.maxResults,100);
      assert.equal((await readerClient.federation.scimResourceTypes("provider-a")).Resources[0].name,"User");
      assert.equal((await readerClient.federation.scimUserResourceType("provider-a")).name,"User");
      assert.equal((await readerClient.federation.scimSchemas("provider-a")).totalResults,1);
      assert.equal((await readerClient.federation.scimUserSchema("provider-a")).id,schema.id);

      const repeat = await complete(
        await init(new Browser(), a, { force: true }),
      );
      assert.equal((await profile(repeat)).subject, firstProfile.subject);
      assert.equal(
        (
          await db.query(
            "SELECT * FROM enterprise_subjects WHERE organization_id=$1",
            [orgA],
          )
        ).length,
        1,
      );
      // Membership granted elsewhere or even platform promotion cannot turn a
      // tenant-local federation identity into a cross-tenant/control-plane one.
      await db.query(
        "INSERT INTO memberships(organization_id,identity_id) VALUES($1,$2)",
        [orgB, firstProfile.subject],
      );
      assert.equal(await identities.allowed(firstProfile.subject, c), false);
      assert.equal(
        await identities.allowed(firstProfile.subject, unmapped),
        false,
      );
      assert.equal(
        await identities.allowed(firstProfile.subject, "imbria-console"),
        false,
      );
      assert.equal(await identities.allowed(localUser, a), false);
      assert.equal(await identities.allowed(localUser, d), false);
      assert.equal(await identities.allowed(localUser, unmapped), true);
      // Operator file absence must not reopen an app previously reserved
      // enterprise-only. Simulate a guard left by an earlier deployment.
      const [guard] = await db.query(
        "SELECT organization_id FROM enterprise_application_guards WHERE application_id=$1",
        [a],
      );
      assert.equal(guard.organization_id, orgA);
      await db.query(
        "INSERT INTO enterprise_application_guards(application_id,organization_id) VALUES($1,$2)",
        [unmapped, orgA],
      );
      assert.equal(await identities.allowed(localUser, unmapped), false);

      async function prepareCallback(browser = new Browser(), client = a) {
        const flow = await init(browser, client, { force: true });
        const path = new URL(flow.r.headers.get("location"), config.origin)
          .pathname;
        const prefix = path + "/api/v1/";
        return { browser, prefix };
      }
      for (const fault of [
        "nonce",
        "issuer",
        "audience",
        "signature",
        "expired",
        "stale",
      ]) {
        mode = fault;
        const { browser: br, prefix } = await prepareCallback();
        const response = await br.post(prefix + "enterprise", {});
        assert.equal(response.status, 201);
        const next = await fetch((await response.json()).redirect, {
          redirect: "manual",
        });
        const callback = next.headers.get("location");
        const bad = await br.request(callback);
        assert.equal(bad.status, 403, "reject " + fault);
        assert.equal(
          (await br.request(callback)).status,
          403,
          "replay " + fault,
        );
      }
      mode = "valid";
      const { browser: disabled, prefix: disabledPrefix } =
        await prepareCallback(new Browser(), d);
      const disabledDetail = await disabled
        .request(disabledPrefix + "details")
        .then((r) => r.json());
      assert.equal(disabledDetail.enterprise, null);
      assert.equal(disabledDetail.enterpriseOnly, true);
      assert.equal(
        (await disabled.post(disabledPrefix + "enterprise", {})).status,
        404,
      );
      assert.equal(
        (
          await disabled.post(disabledPrefix + "password", {
            identifier: localEmail,
            password: pass,
          })
        ).status,
        401,
      );

      const noProvision = await prepareCallback(new Browser(), nojit);
      const noProvisionBegin = await noProvision.browser.post(
        noProvision.prefix + "enterprise",
        {},
      );
      assert.equal(noProvisionBegin.status, 201);
      const noProvisionCallback = await fetch(
        (await noProvisionBegin.json()).redirect,
        { redirect: "manual" },
      );
      assert.equal(
        (
          await noProvision.browser.request(
            noProvisionCallback.headers.get("location"),
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await db.query(
            "SELECT id FROM identities i JOIN enterprise_subjects s ON i.id=s.identity_id WHERE s.organization_id=$1",
            [orgC],
          )
        ).length,
        0,
      );
      // A subject provisioned by a previous explicitly-authorized JIT window
      // may still sign in after new provisioning is turned off.
      const { configuredEnterpriseProvider, enterpriseSubjectDigest } =
        await import("../dist/federation/enterprise-config.js");
      const existingProvider = configuredEnterpriseProvider(nojit),
        existingId = randomUUID();
      await db.query(
        "INSERT INTO identities(id,email,name,password_hash) VALUES($1,$2,'Enterprise member',$3)",
        [
          existingId,
          existingId + "@enterprise.invalid",
          await hashPassword(randomBytes(24).toString("base64url")),
        ],
      );
      await db.query(
        "INSERT INTO enterprise_subjects(organization_id,provider_id,authority,subject_digest,identity_id) VALUES($1,$2,$3,$4,$5)",
        [
          orgC,
          existingProvider.id,
          existingProvider.authority,
          enterpriseSubjectDigest(existingProvider, subject),
          existingId,
        ],
      );
      await db.query(
        "INSERT INTO memberships(organization_id,identity_id) VALUES($1,$2)",
        [orgC, existingId],
      );
      assert.equal(
        (await profile(await complete(await init(new Browser(), nojit))))
          .subject,
        existingId,
      );
      const missing = await prepareCallback(new Browser(), unmapped);
      const missingDetail = await missing.browser
        .request(missing.prefix + "details")
        .then((r) => r.json());
      assert.equal(missingDetail.enterpriseOnly, true);
      assert.equal(missingDetail.enterprise, null);
      assert.equal(
        (await missing.browser.post(missing.prefix + "enterprise", {})).status,
        404,
      );
      assert.equal(
        (
          await missing.browser.post(missing.prefix + "password", {
            identifier: localEmail,
            password: pass,
          })
        ).status,
        401,
      );

      const { browser: br, prefix } = await prepareCallback();
      assert.equal(
        (await br.post(prefix + "enterprise", {}, "http://127.0.0.1:9999"))
          .status,
        403,
      );
      metadataOverrides = { token_endpoint: issuer + "/unexpected" };
      assert.equal((await br.post(prefix + "enterprise", {})).status, 403);
      assert.equal(unexpectedCount, 0);
      metadataOverrides = {};
      const response = await br.post(prefix + "enterprise", {});
      assert.equal(response.status, 201);
      const next = await fetch((await response.json()).redirect, {
        redirect: "manual",
      });
      const callback = next.headers.get("location"),
        count = tokenCount;
      assert.equal((await new Browser().request(callback)).status, 403);
      assert.equal(tokenCount, count);
      const cb = await br.request(callback);
      assert.equal(cb.status, 303);
      assert.equal(tokenCount, count + 1);
      assert.equal((await br.request(callback)).status, 403);
      assert.equal(tokenCount, count + 1);
      const finish = cb.headers.get("location");
      const fin = await br.request(finish);
      assert.equal(fin.status, 303);
      assert.ok((await br.request(finish)).status >= 400);

      if (process.env.IAM_ENTERPRISE_TEST_BROWSER === "1") {
        const { chromium } = await import("playwright-core");
        const chrome = await chromium.launch({
          executablePath: process.env.IAM_BROWSER_EXECUTABLE || undefined,
          headless: true,
          args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
        });
        try {
          const context = await chrome.newContext({
            viewport: { width: 390, height: 844 },
          });
          const page = await context.newPage();
          const browserVerifier = randomBytes(32).toString("base64url"),
            browserState = randomUUID();
          const browserCallback = config.origin + "/" + a + "/callback";
          const authUrl = (client, callback, state) =>
            config.origin +
            "/oidc/auth?" +
            new URLSearchParams({
              client_id: client,
              redirect_uri: callback,
              response_type: "code",
              scope: "openid profile email",
              code_challenge: createHash("sha256")
                .update(browserVerifier)
                .digest("base64url"),
              code_challenge_method: "S256",
              state,
              nonce: randomBytes(16).toString("hex"),
            });
          // These are synthetic products, not hosted product pages. Capture
          // only the registered callback navigation, then exchange the real code.
          await page.route(browserCallback + "?*", (route) =>
            route.fulfill({ status: 200, body: "Synthetic product callback" }),
          );
          await page.goto(authUrl(a, browserCallback, browserState));
          await page
            .getByRole("button", { name: /ورود با Synthetic Corporate IdP/ })
            .waitFor();
          assert.equal(
            await page
              .locator('input[autocomplete="username"],input[type="password"]')
              .count(),
            0,
          );
          assert.equal(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
            true,
          );
          if (process.env.IAM_ENTERPRISE_BROWSER_SCREENSHOT)
            await page.screenshot({
              path: process.env.IAM_ENTERPRISE_BROWSER_SCREENSHOT,
              fullPage: true,
            });
          await page
            .getByRole("button", { name: /ورود با Synthetic Corporate IdP/ })
            .click();
          await page
            .getByRole("button", { name: "تأیید و ادامه", exact: true })
            .click();
          await page.waitForURL(browserCallback + "?*");
          const result = new URL(page.url());
          assert.equal(result.searchParams.get("state"), browserState);
          const token = await fetch(config.origin + "/oidc/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code: result.searchParams.get("code"),
              code_verifier: browserVerifier,
              client_id: a,
              redirect_uri: browserCallback,
            }),
          });
          assert.equal(token.status, 200);
          assert.equal(
            (await profile(await token.json())).subject,
            firstProfile.subject,
          );
          await context.close();
          const disabledContext = await chrome.newContext({
            viewport: { width: 390, height: 844 },
          });
          const disabledPage = await disabledContext.newPage();
          await disabledPage.goto(
            authUrl(d, config.origin + "/" + d + "/callback", randomUUID()),
          );
          await disabledPage
            .getByText(
              "سرویس هویت سازمانی در دسترس نیست. با مدیر سامانه تماس بگیرید.",
            )
            .waitFor();
          assert.equal(
            await disabledPage
              .locator('input[autocomplete="username"],input[type="password"]')
              .count(),
            0,
          );
          await disabledContext.close();
          const operatorContext = await chrome.newContext({
            viewport: { width: 390, height: 844 },
          });
          const operatorPage = await operatorContext.newPage();
          await operatorPage.goto(config.origin + "/console");
          await operatorPage
            .getByRole("button", { name: "ورود یکپارچه" })
            .click();
          await operatorPage
            .getByLabel("نام کاربری، ایمیل یا شماره موبایل")
            .fill(localEmail);
          await operatorPage.getByLabel("رمز عبور", { exact: true }).fill(pass);
          await operatorPage
            .getByRole("button", { name: "ورود", exact: true })
            .click();
          await operatorPage
            .getByRole("button", { name: "تأیید و ادامه" })
            .click();
          await operatorPage
            .getByRole("heading", { name: "مدیریت متمرکز هویت و دسترسی" })
            .waitFor();
          await operatorPage
            .getByRole("button", { name: "باز کردن منو" })
            .click();
          await operatorPage
            .getByRole("button", { name: "ارائه‌دهندگان هویت و اعلان" })
            .click();
          await operatorPage
            .getByRole("heading", { name: "هویت سازمانی و لغو دسترسی" })
            .waitFor();
          await operatorPage.locator(".enterprise-ops-card").first().waitFor();
          assert.equal(
            await operatorPage.locator(".enterprise-ops-card").count(),
            4,
          );
          assert.equal(
            await operatorPage.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
            true,
          );
          if (process.env.IAM_ENTERPRISE_STATUS_SCREENSHOT)
            await operatorPage.screenshot({
              path: process.env.IAM_ENTERPRISE_STATUS_SCREENSHOT,
              fullPage: true,
            });
          await operatorContext.close();
        } finally {
          await chrome.close();
        }
      }

      assert.equal((await profile(repeat)).subject, firstProfile.subject);
      assert.ok(repeat.refresh_token, "real offline grant issued");
      const stillCross = await complete(await init(new Browser(), c));
      assert.equal((await profile(stillCross)).subject, crossProfile.subject);
      const pendingBeforeLogout = await prepareCallback();
      const pbl = await pendingBeforeLogout.browser.post(
        pendingBeforeLogout.prefix + "enterprise",
        {},
      );
      assert.equal(pbl.status, 201);
      const pendingCallback = (
        await fetch((await pbl.json()).redirect, { redirect: "manual" })
      ).headers.get("location");
      const staleCredentials = await db.query(
        "SELECT model,id,payload,expires_at FROM oidc_records WHERE payload->>'accountId'=$1 AND model IN ('AccessToken','AuthorizationCode','RefreshToken','Session','Grant')",
        [firstProfile.subject],
      );
      assert.ok(staleCredentials.some((x) => x.model === "AccessToken"));
      assert.ok(staleCredentials.some((x) => x.model === "RefreshToken"));
      const epoch = () => Math.floor(Date.now() / 1000);
      const logoutBody = () => ({
        iss: issuer,
        aud: providers[0].clientId,
        sub: subject,
        jti: randomUUID(),
        iat: epoch(),
        exp: epoch() + 90,
        events: { "http://schemas.openid.net/event/backchannel-logout": {} },
      });
      const signLogout = (
        claims,
        signingKey = key.privateKey,
        header = { alg: "RS256", kid: jwk.kid, typ: "logout+jwt" },
      ) => {
        const input = encode(header) + "." + encode(claims);
        return (
          input +
          "." +
          sign("RSA-SHA256", Buffer.from(input), signingKey).toString(
            "base64url",
          )
        );
      };
      const sendLogout = (token, providerId = "provider-a") =>
        fetch(
          config.origin +
            "/federation/enterprise/" +
            providerId +
            "/backchannel-logout",
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ logout_token: token }),
          },
        );
      for (const altered of [
        { iss: issuer + "/other" },
        { aud: providers[1].clientId },
        { aud: [providers[0].clientId, "other"] },
        { nonce: "forbidden" },
        { sid: "upstream-specific-session" },
        { events: { other: {} } },
        { jti: "" },
        { iat: epoch() - 600, exp: epoch() + 60 },
        { exp: epoch() - 1 },
      ])
        assert.equal(
          (await sendLogout(signLogout({ ...logoutBody(), ...altered })))
            .status,
          400,
        );
      const noSub = logoutBody();
      delete noSub.sub;
      assert.equal((await sendLogout(signLogout(noSub))).status, 400);
      assert.equal(
        (await sendLogout(signLogout(logoutBody(), badKey.privateKey))).status,
        400,
      );
      assert.equal(
        (await sendLogout(signLogout(logoutBody()), "provider-b")).status,
        400,
      );
      assert.equal(
        (await sendLogout(signLogout(logoutBody()), "provider-disabled"))
          .status,
        400,
      );
      assert.equal((await profile(repeat)).subject, firstProfile.subject);
      const event = logoutBody(),
        signedEvent = signLogout(event);
      const results = await Promise.all([
        sendLogout(signedEvent),
        sendLogout(signedEvent),
      ]);
      assert.deepEqual(
        results.map((r) => r.status),
        [200, 200],
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM enterprise_revocation_receipts WHERE organization_id=$1 AND kind='logout'",
            [orgA],
          )
        )[0].n,
        1,
      );
      // Each opt-in product receives only previously bound, opaque grants.
      sessionTokenA=await downstreamToken(sessionReaderA,sessionResourceA);
      sessionTokenB=await downstreamToken(sessionReaderB,sessionResourceB);
      sessionTokenC=await downstreamToken(sessionReaderC,sessionResourceC);
      const revPageA=(await sessionClient(sessionTokenA).pullSessionRevocations("provider-a",a,1)).events;
      const revPageB=(await sessionClient(sessionTokenB).pullSessionRevocations("provider-a",b,1)).events;
      assert.deepEqual(revPageA.map(x=>x.bindingId),[bindingA.bindingId]);
      assert.deepEqual(revPageB.map(x=>x.bindingId),[bindingB.bindingId]);
      assert.deepEqual(Object.keys(revPageA[0]).sort(),["bindingId","revokedAt","type"]);
      assert.deepEqual((await sessionClient(sessionTokenC).pullSessionRevocations("provider-b",c)).events,[]);
      assert.equal((await sessionHttp(sessionTokenA,"provider-a",a,"revocations/ack",{ids:[bindingA.bindingId,bindingB.bindingId]})).status,403);
      assert.deepEqual((await sessionClient(sessionTokenA).pullSessionRevocations("provider-a",a,1)).events,revPageA);
      assert.deepEqual(inboxA.apply(revPageA),[bindingA.bindingId]);
      assert.deepEqual(inboxB.apply(revPageB),[bindingB.bindingId]);
      assert.equal(inboxA.active(localA,bindingA.bindingId),false);
      assert.equal(inboxB.active(localB,bindingB.bindingId),false);
      assert.equal(inboxC.active(localC,bindingC.bindingId),true);
      inboxA.close(); // lost ACK and process restart, local tombstone survives.
      inboxA=new RevocationInbox(join(temp,"product-a.sqlite"),localScopeA);
      assert.equal(inboxA.bind(randomUUID(),bindingA,bindingA.expiresAt),false);
      assert.deepEqual((await sessionClient(sessionTokenA).pullSessionRevocations("provider-a",a,1)).events,revPageA);
      await sessionClient(sessionTokenB).acknowledgeSessionRevocations("provider-a",b,inboxB.apply(revPageB));
      const deniedProfile = (token) =>
        fetch(config.origin + "/api/v1/profile", {
          headers: { authorization: "Bearer " + token },
        });
      assert.equal((await deniedProfile(repeat.access_token)).status, 401);
      assert.equal((await profile(stillCross)).subject, crossProfile.subject);
      const refresh = (token, client) =>
        fetch(config.origin + "/oidc/token", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: client,
            refresh_token: token,
          }),
        });
      assert.equal((await refresh(repeat.refresh_token, a)).status, 400);
      // A stale local browser or in-flight credential cannot resurrect token
      // payloads after a committed logout; test the actual adapter write fence.
      const { fencedCredentialWrite } =
        await import("../dist/federation/enterprise-session-fence.js");
      for (const row of staleCredentials.filter((x) =>
        [
          "AccessToken",
          "RefreshToken",
          "Session",
          "AuthorizationCode",
        ].includes(x.model),
      )) {
        await assert.rejects(
          fencedCredentialWrite(db, row.model, row.payload, () => {
            throw Error("stale write callback should not run");
          }),
          (e) =>
            e?.message === "invalid_grant" &&
            e?.error_detail === "Enterprise session revoked",
        );
      }
      // If a stale server process bypassed the write path, the live read
      // fence still rejects the old bearer. Reinsert only this test fixture.
      const staleBearer=staleCredentials.find(x=>x.model==="AccessToken"&&x.id===repeat.access_token);
      assert.ok(staleBearer);
      await db.query("INSERT INTO oidc_records(model,id,payload,expires_at) VALUES($1,$2,$3,$4)",[
        staleBearer.model,staleBearer.id,JSON.stringify(staleBearer.payload),staleBearer.expires_at
      ]);
      assert.equal((await deniedProfile(repeat.access_token)).status,401);
      await db.query("DELETE FROM oidc_records WHERE model=$1 AND id=$2",[staleBearer.model,staleBearer.id]);
      assert.equal(
        (await pendingBeforeLogout.browser.request(pendingCallback)).status,
        403,
      );
      await new Promise((resolve) => setTimeout(resolve, 1250));
      const afterLogout = await complete(await init(new Browser(), a));
      assert.equal((await profile(afterLogout)).subject, firstProfile.subject);
      assert.equal(
        (await sendLogout(signedEvent)).status,
        200,
        "identical retry must ACK without revoking new session",
      );
      assert.equal((await profile(afterLogout)).subject, firstProfile.subject);
      const freshBinding=await sessionClient(afterLogout.access_token).bindProductSession("provider-a",a),freshLocal=randomUUID();
      assert.notEqual(freshBinding.bindingId,bindingA.bindingId);
      assert.ok(inboxA.bind(freshLocal,freshBinding,freshBinding.expiresAt));
      const retry=(await sessionClient(sessionTokenA).pullSessionRevocations("provider-a",a,1)).events;
      assert.deepEqual(retry,revPageA);
      await sessionClient(sessionTokenA).acknowledgeSessionRevocations("provider-a",a,inboxA.apply(retry));
      await sessionClient(sessionTokenA).acknowledgeSessionRevocations("provider-a",a,inboxA.apply(retry));
      assert.equal(inboxA.active(freshLocal,freshBinding.bindingId),true);
      assert.deepEqual((await sessionClient(sessionTokenA).pullSessionRevocations("provider-a",a)).events,[]);
      const refreshed=await refresh(afterLogout.refresh_token,a);
      assert.equal(refreshed.status,200,await refreshed.clone().text());
      const rotated=await refreshed.json();
      assert.equal((await profile(rotated)).subject,firstProfile.subject);
      assert.equal(
        (await sendLogout(signLogout({ ...event, sub: "another-subject" })))
          .status,
        400,
      );
      // A revoked upstream account is now permanently disabled. SCIM is a
      // bounded PATCH subset and an exact subject endpoint can pre-deny JIT.
      machineTokenA=await machineToken(machineA,resourceA);
      machineTokenB=await machineToken(machineB,resourceB);
      readerTokenA=await machineToken(readerA,resourceA,200,"enterprise.directory.read");
      const patchBody = {
        schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
        Operations: [{ op: "replace", path: "active", value: false }],
      };
      const patchScim = (token, providerId, id, body = patchBody) =>
        fetch(config.origin + "/scim/v2/" + providerId + "/Users/" + id, {
          method: "PATCH",
          headers: {
            "content-type": "application/scim+json",
            authorization: "Bearer " + token,
          },
          body: JSON.stringify(body),
        });
      assert.equal(
        (await patchScim(machineTokenB, "provider-a", firstProfile.subject))
          .status,
        403,
      );
      assert.equal(
        (await patchScim(machineTokenA, "provider-b", crossProfile.subject))
          .status,
        403,
      );
      assert.equal(
        (await patchScim(machineTokenA, "provider-a", crossProfile.subject))
          .status,
        404,
      );
      assert.equal(
        (await patchScim(machineTokenA, "provider-a", localUser)).status,
        404,
      );
      assert.equal(
        (
          await patchScim(
            afterLogout.access_token,
            "provider-a",
            firstProfile.subject,
          )
        ).status,
        401,
      );
      assert.equal(
        (
          await patchScim(machineTokenA, "provider-a", firstProfile.subject, {
            ...patchBody,
            Operations: [{ op: "replace", path: "active", value: true }],
          })
        ).status,
        400,
      );
      assert.equal((await patchScim(readerTokenA,"provider-a",firstProfile.subject)).status,403);
      assert.equal((await (await scimGet(readerTokenA,"provider-a","Users/"+firstProfile.subject)).json()).active,true);
      assert.equal((await profile(afterLogout)).subject, firstProfile.subject);
      assert.equal(
        (await patchScim(machineTokenA, "provider-a", firstProfile.subject))
          .status,
        204,
      );
      assert.equal(
        (await patchScim(machineTokenA, "provider-a", firstProfile.subject))
          .status,
        204,
      );
      assert.equal((await deniedProfile(afterLogout.access_token)).status, 401);
      assert.equal((await refresh(rotated.refresh_token,a)).status,400);
      assert.equal((await deniedProfile(rotated.access_token)).status,401);
      assert.equal((await profile(stillCross)).subject, crossProfile.subject);
      const deprovisionEvents=(await sessionClient(sessionTokenA).pullSessionRevocations("provider-a",a)).events;
      assert.deepEqual(deprovisionEvents.map(x=>x.bindingId),[freshBinding.bindingId]);
      await sessionClient(sessionTokenA).acknowledgeSessionRevocations("provider-a",a,inboxA.apply(deprovisionEvents));
      assert.equal(inboxA.active(freshLocal,freshBinding.bindingId),false);
      assert.equal(inboxC.active(localC,bindingC.bindingId),true);
      inboxA.close();inboxB.close();inboxC.close();
      // Ordinary membership reenable cannot resurrect an upstream tombstone.
      await db.query(
        "UPDATE memberships SET enabled=true WHERE organization_id=$1 AND identity_id=$2",
        [orgA, firstProfile.subject],
      );
      assert.equal(await identities.allowed(firstProfile.subject, a), false);
      const inactive=await (await scimGet(readerTokenA,"provider-a","Users",{filter:"active eq false"})).json();
      assert.ok(inactive.Resources.some(x=>x.id===firstProfile.subject&&x.active===false));
      assert.equal((await (await scimGet(readerTokenA,"provider-a","Users/"+firstProfile.subject)).json()).active,false);
      await db.query("UPDATE applications SET enabled=false WHERE id=$1",[readerA]);
      assert.equal((await scimGet(readerTokenA,"provider-a","Users")).status,401);
      await db.query("UPDATE applications SET enabled=true WHERE id=$1",[readerA]);
      readerTokenA=await machineToken(readerA,resourceA,200,"enterprise.directory.read");
      await db.query("DELETE FROM oidc_records WHERE model='ClientCredentials' AND id=$1",[readerTokenA]);
      assert.equal((await scimGet(readerTokenA,"provider-a","Users")).status,401);
      const unexpectedSubject = "unprovisioned-" + randomUUID(),
        deprovEvent = randomUUID();
      const direct = (token, providerId, body) =>
        fetch(
          config.origin + "/api/v1/enterprise/" + providerId + "/deprovision",
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + token,
            },
            body: JSON.stringify(body),
          },
        );
      assert.equal(
        (
          await direct(machineTokenA, "provider-a", {
            subject: unexpectedSubject,
            eventId: deprovEvent,
          })
        ).status,
        204,
      );
      assert.equal(
        (
          await direct(machineTokenA, "provider-a", {
            subject: unexpectedSubject,
            eventId: deprovEvent,
          })
        ).status,
        204,
      );
      assert.equal(
        (
          await direct(machineTokenA, "provider-a", {
            subject: "mismatched-subject",
            eventId: deprovEvent,
          })
        ).status,
        409,
      );
      upstreamSubject = unexpectedSubject;
      const unknown = await prepareCallback(),
        ub = await unknown.browser.post(unknown.prefix + "enterprise", {});
      assert.equal(ub.status, 201);
      const ul = await fetch((await ub.json()).redirect, {
        redirect: "manual",
      });
      assert.equal(
        (await unknown.browser.request(ul.headers.get("location"))).status,
        403,
      );
      upstreamSubject = subject;
      await db.query(
        "UPDATE memberships SET enabled=false WHERE organization_id=$1 AND identity_id=$2",
        [orgA, firstProfile.subject],
      );
      assert.equal(
        (
          await fetch(config.origin + "/api/v1/profile", {
            headers: { authorization: "Bearer " + repeat.access_token },
          })
        ).status,
        401,
      );
      const revoked = await prepareCallback();
      const response2 = await revoked.browser.post(
        revoked.prefix + "enterprise",
        {},
      );
      assert.equal(response2.status, 201);
      const next2 = await fetch((await response2.json()).redirect, {
        redirect: "manual",
      });
      assert.equal(
        (await revoked.browser.request(next2.headers.get("location"))).status,
        403,
      );
      assert.equal(
        (
          await db.query(
            "SELECT enabled FROM memberships WHERE organization_id=$1 AND identity_id=$2",
            [orgA, firstProfile.subject],
          )
        )[0].enabled,
        false,
      );
      const operatorToken = await complete(
        await init(new Browser(), "imbria-console"),
        true,
        true,
      );
      const responseStatus = await fetch(
        config.origin + "/api/v1/providers/status",
        { headers: { authorization: "Bearer " + operatorToken.access_token } },
      );
      assert.equal(responseStatus.status, 200);
      const status = await responseStatus.json();
      const pA = status.enterprise.providers.find((p) => p.id === "provider-a");
      assert.equal(pA.directoryReadConfigured,true);
      assert.equal(pA.logoutReceipts, 1);
      assert.equal(pA.deprovisioned, 1);
      assert.equal(pA.deprovisionReceipts, 2);
      assert.equal(status.enterprise.liveVerified, false);
      assert.equal(JSON.stringify(status).includes(secret), false);
      assert.equal(JSON.stringify(status).includes(subject), false);
      assert.equal(unexpectedCount, 0);
    } finally {
      try {
        await app?.close();
        if (fixtureCreated)
          await fixtureAdmin.query('DROP DATABASE "' + fixtureName + '"');
      } finally {
        await fixtureAdmin?.end();
        await new Promise((resolve) => upstream.close(resolve));
        rmSync(temp, { recursive: true, force: true });
      }
    }
  },
);
