import { createTransport, segment as s } from "./transport.mjs";
import { featureModules } from "./features.mjs";
export { ImbriaError } from "./transport.mjs";
export { ImbriaClient, checkApiKey } from "./index.mjs";
export function createServerClient({ origin, token, transport, timeoutMs }) {
  if (typeof window !== "undefined")
    throw new TypeError("Server SDK is not available in a browser");
  if (typeof token !== "function")
    throw new TypeError("Server token callback required");
  const r = createTransport({ origin, token, transport, timeoutMs });
  return Object.freeze({
    ...featureModules(r, { secrets: true }),
    federation: Object.freeze({
      bindProductSession: (provider,product,signal) => r("/api/v1/enterprise/"+s(provider)+"/products/"+s(product)+"/sessions/bind","POST",{},signal),
      pullSessionRevocations: (provider,product,limit=50,signal) => r("/api/v1/enterprise/"+s(provider)+"/products/"+s(product)+"/sessions/revocations?limit="+encodeURIComponent(String(limit)),"GET",undefined,signal),
      acknowledgeSessionRevocations: (provider,product,ids,signal) => r("/api/v1/enterprise/"+s(provider)+"/products/"+s(product)+"/sessions/revocations/ack","POST",{ids},signal),
      scimUser: (provider, id, signal) =>
        r(
          "/scim/v2/" + s(provider) + "/Users/" + s(id),
          "GET",
          undefined,
          signal,
        ),
      scimUsers: (provider, options = {}, signal) => {
        const query = new URLSearchParams();
        if (options.startIndex !== undefined)
          query.set("startIndex", String(options.startIndex));
        if (options.count !== undefined)
          query.set("count", String(options.count));
        if (options.filter !== undefined) query.set("filter", options.filter);
        return r(
          "/scim/v2/" +
            s(provider) +
            "/Users" +
            (query.size ? "?" + query : ""),
          "GET",
          undefined,
          signal,
        );
      },
      scimServiceProviderConfig: (provider, signal) =>
        r(
          "/scim/v2/" + s(provider) + "/ServiceProviderConfig",
          "GET",
          undefined,
          signal,
        ),
      scimResourceTypes: (provider, signal) =>
        r(
          "/scim/v2/" + s(provider) + "/ResourceTypes",
          "GET",
          undefined,
          signal,
        ),
      scimUserResourceType: (provider, signal) =>
        r(
          "/scim/v2/" + s(provider) + "/ResourceTypes/User",
          "GET",
          undefined,
          signal,
        ),
      scimSchemas: (provider, signal) =>
        r("/scim/v2/" + s(provider) + "/Schemas", "GET", undefined, signal),
      scimUserSchema: (provider, signal) =>
        r(
          "/scim/v2/" +
            s(provider) +
            "/Schemas/" +
            encodeURIComponent("urn:ietf:params:scim:schemas:core:2.0:User"),
          "GET",
          undefined,
          signal,
        ),

      deprovision: (provider, input, signal) =>
        r(
          "/api/v1/enterprise/" + s(provider) + "/deprovision",
          "POST",
          input,
          signal,
        ),
      scimDisable: (provider, id, signal) =>
        r(
          "/scim/v2/" + s(provider) + "/Users/" + s(id),
          "PATCH",
          {
            schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
            Operations: [{ op: "replace", path: "active", value: false }],
          },
          signal,
          "application/scim+json",
        ),
    }),
  });
}
