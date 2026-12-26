/// <reference types="vite/client" />
// Working display name; routing, client identifiers and issuer remain unchanged.
export const PRODUCT_NAME =
  import.meta.env.VITE_PRODUCT_NAME?.trim() || "Imbria";
