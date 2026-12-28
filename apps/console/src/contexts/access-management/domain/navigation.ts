export type ManagementPage = "dashboard" | "organizations" | "users" | "groups" | "applications" | "roles" | "entitlements" | "sessions" | "audit" | "providers" | "mail" | "sandbox";
export type ManagementAvailability = { platformAdmin: boolean; providerStatus: boolean; mailInbox: boolean; smsInbox: boolean };
export const managementSections: readonly { label: string; keys: readonly ManagementPage[] }[] = [
  { label: "فضای کار", keys: ["dashboard", "organizations"] },
  { label: "هویت و دسترسی", keys: ["users", "groups", "applications", "roles", "entitlements"] },
  { label: "امنیت و عملیات", keys: ["sessions", "audit", "providers", "mail", "sandbox"] },
];
export function managementPageVisible(page: ManagementPage, options: ManagementAvailability): boolean {
  return page === "entitlements" ? options.platformAdmin : page === "providers" ? options.providerStatus : page === "mail" ? options.mailInbox : page === "sandbox" ? options.smsInbox : true;
}
