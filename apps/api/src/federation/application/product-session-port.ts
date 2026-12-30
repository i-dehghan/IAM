import type { EnterpriseMachine } from "./scim-directory-port.js";
import type {
  ProductSessionBinding,
  ProductSessionRevocation,
} from "../domain/product-sessions.js";
export type ProductAccess = { id: string; client: string; credential: string };
export abstract class ProductSessionPort {
  abstract bind(
    provider: string,
    product: string,
    access: ProductAccess,
  ): Promise<ProductSessionBinding>;
  abstract pending(
    provider: string,
    product: string,
    machine: EnterpriseMachine,
    limit: number,
  ): Promise<ProductSessionRevocation[]>;
  abstract acknowledge(
    provider: string,
    product: string,
    machine: EnterpriseMachine,
    ids: string[],
  ): Promise<void>;
}
