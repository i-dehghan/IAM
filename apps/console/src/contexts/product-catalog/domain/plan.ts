export type ModuleItem = { code: string; name: string };
export type Plan = {
  id: string; code: string; version: number; name: string;
  currency: "IRR" | "USD" | "EUR"; price_minor: string;
  billing_interval: "one_time" | "monthly" | "yearly";
  modules: ModuleItem[]; enabled: boolean;
};
export type Draft = {
  code: string; name: string; currency: Plan["currency"]; price: string;
  interval: Plan["billing_interval"]; enabled: boolean; modules: ModuleItem[];
};
export const fresh = (): Draft => ({code:"",name:"",currency:"IRR",price:"0",interval:"monthly",enabled:true,modules:[{code:"",name:""}]});
export function minorPrice(raw: string): number | undefined {
  const price = Number(raw);
  return /^\d+$/.test(raw) && Number.isSafeInteger(price) && price >= 0 ? price : undefined;
}
