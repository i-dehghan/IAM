import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { TokenGuard, type ApiRequest } from "../directory/management.js";
import { parse, uuid, slug, name } from "../platform/validation.js";
import { ProductPlanService } from "./service.js";

const code = z.string().regex(/^[a-z][a-z0-9._-]{0,62}$/);
const modules = z
  .array(z.object({ code, name }).strict())
  .min(1)
  .max(50)
  .refine(
    (items) => new Set(items.map((x) => x.code)).size === items.length,
    "Duplicate module code",
  );
const snapshot = z
  .object({
    name,
    currency: z.enum(["IRR", "USD", "EUR"]),
    priceMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    billingInterval: z.enum(["one_time", "monthly", "yearly"]),
    modules,
    enabled: z.boolean(),
  })
  .strict();
@Controller(
  "api/v1/developer/organizations/:org/applications/:app/product-plans",
)
@UseGuards(TokenGuard)
export class ProductPlanController {
  constructor(private readonly plans: ProductPlanService) {}
  @Get() list(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("app") app: string,
  ) {
    return this.plans.list(r.principal, parse(uuid, org), parse(slug, app));
  }
  @Get(":id/history") history(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("app") app: string,
    @Param("id") id: string,
  ) {
    return this.plans.history(
      r.principal,
      parse(uuid, org),
      parse(slug, app),
      parse(uuid, id),
    );
  }
  @Post() create(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("app") app: string,
    @Body() b: unknown,
  ) {
    const { code: key, ...input } = parse(snapshot.extend({ code }), b);
    return this.plans.create(
      r.principal,
      parse(uuid, org),
      parse(slug, app),
      key,
      input,
    );
  }
  @Post(":id/revisions") revise(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("app") app: string,
    @Param("id") id: string,
    @Body() b: unknown,
  ) {
    const { expectedVersion, ...input } = parse(
      snapshot.extend({ expectedVersion: z.number().int().min(1).max(100) }),
      b,
    );
    return this.plans.revise(
      r.principal,
      parse(uuid, org),
      parse(slug, app),
      parse(uuid, id),
      expectedVersion,
      input,
    );
  }
}

// Relying products obtain their own current catalog without a developer/admin
// token or caller-selected tenant/application identifier.
@Controller("api/v1/product-plans")
@UseGuards(TokenGuard)
export class ProductCatalogController {
  constructor(private readonly plans: ProductPlanService) {}
  @Get()
  list(@Req() r: ApiRequest) {
    return this.plans.activeCatalog(r.principal);
  }
}
