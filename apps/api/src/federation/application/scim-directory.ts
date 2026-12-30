import { Injectable, NotFoundException } from "@nestjs/common";
import {
  EnterpriseDirectoryPort,
  type EnterpriseMachine,
} from "./scim-directory-port.js";
import type { DirectoryQuery } from "../domain/scim-directory.js";

@Injectable()
export class EnterpriseDirectory {
  constructor(private readonly port: EnterpriseDirectoryPort) {}
  read(provider: string, machine: EnterpriseMachine, query?: DirectoryQuery) {
    return this.port.read(provider, machine, query);
  }
  async user(provider: string, machine: EnterpriseMachine, id: string) {
    const result = await this.read(provider, machine, {
      startIndex: 1,
      count: 1,
      id,
      active: null,
    });
    if (!result.rows.length) throw new NotFoundException();
    return result.rows[0];
  }
}
