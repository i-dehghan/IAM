import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Req,
  UseGuards,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { Database, type Sql } from "../platform/db.js";
import {
  DirectoryService,
  TokenGuard,
  type ApiRequest,
} from "../directory/management.js";
import { audit } from "../identity/service.js";
import { parse, uuid, slug, name } from "../platform/validation.js";
@Injectable()
export class GroupService {
  constructor(
    private db: Database,
    private directory: DirectoryService,
  ) {}
  async list(p: ApiRequest["principal"], org: string) {
    await this.directory.admin(p, org);
    return this.db.query(
      "SELECT g.id,g.name,(SELECT count(*)::int FROM access_group_members m WHERE m.group_id=g.id) AS members,(SELECT count(*)::int FROM access_group_roles r WHERE r.group_id=g.id) AS roles FROM access_groups g WHERE g.organization_id=$1 ORDER BY g.name",
      [org],
    );
  }
  async create(p: ApiRequest["principal"], org: string, name: string) {
    await this.directory.admin(p, org);
    const id = randomUUID();
    await this.db.tx(async (q) => {
      await q.query(
        "INSERT INTO access_groups(id,organization_id,name) VALUES($1,$2,$3)",
        [id, org, name],
      );
      await audit(q, "group.created", p.id, org, id);
    });
    return { id };
  }
  private async group(q: Sql, org: string, id: string) {
    if (
      !(
        await q.query(
          "SELECT 1 FROM access_groups WHERE id=$1 AND organization_id=$2",
          [id, org],
        )
      ).length
    )
      throw new NotFoundException();
  }
  async membership(
    p: ApiRequest["principal"],
    org: string,
    group: string,
    user: string,
    enabled: boolean,
  ) {
    await this.directory.admin(p, org);
    await this.db.tx(async (q) => {
      await this.group(q, org, group);
      if (
        !(
          await q.query(
            "SELECT 1 FROM memberships WHERE organization_id=$1 AND identity_id=$2",
            [org, user],
          )
        ).length
      )
        throw new NotFoundException();
      if (enabled)
        await q.query(
          "INSERT INTO access_group_members(group_id,identity_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [group, user],
        );
      else
        await q.query(
          "DELETE FROM access_group_members WHERE group_id=$1 AND identity_id=$2",
          [group, user],
        );
      await audit(
        q,
        enabled ? "group.member_added" : "group.member_removed",
        p.id,
        org,
        group,
      );
    });
    return { ok: true };
  }
  async assignRole(
    p: ApiRequest["principal"],
    org: string,
    group: string,
    role: string,
    enabled: boolean,
  ) {
    await this.directory.admin(p, org);
    await this.db.tx(async (q) => {
      await this.group(q, org, group);
      if (
        !(
          await q.query(
            "SELECT 1 FROM roles r JOIN applications a ON a.id=r.application_id WHERE r.id=$1 AND a.organization_id=$2",
            [role, org],
          )
        ).length
      )
        throw new NotFoundException();
      if (enabled)
        await q.query(
          "INSERT INTO access_group_roles(group_id,role_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [group, role],
        );
      else
        await q.query(
          "DELETE FROM access_group_roles WHERE group_id=$1 AND role_id=$2",
          [group, role],
        );
      await audit(
        q,
        enabled ? "group.role_added" : "group.role_removed",
        p.id,
        org,
        group,
      );
    });
    return { ok: true };
  }
  async override(
    p: ApiRequest["principal"],
    org: string,
    app: string,
    user: string,
    code: string,
    decision: boolean | null,
  ) {
    await this.directory.admin(p, org);
    await this.db.tx(async (q) => {
      await this.directory.app(org, app, q);
      if (
        !(
          await q.query(
            "SELECT 1 FROM memberships WHERE organization_id=$1 AND identity_id=$2",
            [org, user],
          )
        ).length ||
        !(
          await q.query(
            "SELECT 1 FROM permissions WHERE application_id=$1 AND code=$2",
            [app, code],
          )
        ).length
      )
        throw new NotFoundException();
      if (decision === null)
        await q.query(
          "DELETE FROM access_overrides WHERE identity_id=$1 AND application_id=$2 AND code=$3",
          [user, app, code],
        );
      else
        await q.query(
          "INSERT INTO access_overrides(identity_id,application_id,code,allowed) VALUES($1,$2,$3,$4) ON CONFLICT(identity_id,application_id,code) DO UPDATE SET allowed=excluded.allowed",
          [user, app, code, decision],
        );
      await audit(q, "permission.override_changed", p.id, org, user);
    });
    return { ok: true };
  }
}
@Controller("api/v1/organizations/:org")
@UseGuards(TokenGuard)
export class GroupController {
  constructor(private service: GroupService) {}
  @Get("groups") list(@Req() r: ApiRequest, @Param("org") org: string) {
    return this.service.list(r.principal, parse(uuid, org));
  }
  @Post("groups") create(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Body() b: unknown,
  ) {
    return this.service.create(
      r.principal,
      parse(uuid, org),
      parse(z.object({ name }).strict(), b).name,
    );
  }
  @Post("groups/:group/members") membership(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("group") group: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({ identityId: uuid, enabled: z.boolean() }).strict(),
      b,
    );
    return this.service.membership(
      r.principal,
      parse(uuid, org),
      parse(uuid, group),
      x.identityId,
      x.enabled,
    );
  }
  @Post("groups/:group/roles") role(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("group") group: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({ roleId: uuid, enabled: z.boolean() }).strict(),
      b,
    );
    return this.service.assignRole(
      r.principal,
      parse(uuid, org),
      parse(uuid, group),
      x.roleId,
      x.enabled,
    );
  }
  @Post("applications/:app/permission-overrides") override(
    @Req() r: ApiRequest,
    @Param("org") org: string,
    @Param("app") app: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z
        .object({
          identityId: uuid,
          code: z.string().regex(/^[a-z][a-z0-9._:-]{1,79}$/),
          decision: z.boolean().nullable(),
        })
        .strict(),
      b,
    );
    return this.service.override(
      r.principal,
      parse(uuid, org),
      parse(slug, app),
      x.identityId,
      x.code,
      x.decision,
    );
  }
}
