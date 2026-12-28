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
