import type { JsonTransport } from "../../../shared/application/json-port";
import type { Plan } from "../domain/plan";
export function createCatalogClient(transport: JsonTransport, bearer: string, organization: string, application: string) {
  const root = `/api/v1/developer/organizations/${encodeURIComponent(organization)}/applications/${encodeURIComponent(application)}/product-plans`;
  return {
    list: () => transport.request<Plan[]>(root, {bearer}, "درخواست ناموفق"),
    history: (id: string) => transport.request<Plan[]>(root+`/${encodeURIComponent(id)}/history`, {bearer}, "درخواست ناموفق"),
    save: (id: string | undefined, data: Record<string, unknown>) => transport.request<Plan>(id ? root+`/${encodeURIComponent(id)}/revisions` : root, {method:"POST",bearer,body:data}, "درخواست ناموفق"),
  };
}
