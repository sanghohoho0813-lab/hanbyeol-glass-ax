/** 명령·조회 등록부 — API는 여기 이름으로만 실행한다 (등록되지 않은 이름은 거부) */
import type { CommandDef, QueryDef } from "./kernel";
import * as sales from "./domain/sales";
import * as production from "./domain/production";
import * as inventory from "./domain/inventory";
import * as purchase from "./domain/purchase";
import * as finance from "./domain/finance";
import * as crm from "./domain/crm";
import * as admin from "./domain/admin";
import * as evidence from "./domain/evidence";
import * as intake from "./domain/intake";
import * as importer from "./domain/importer";
import * as files from "./domain/files";
import * as notify from "./domain/notify";
import * as aiUsage from "./domain/aiUsage";
import * as improve from "./domain/improve";
import { QUERIES } from "./queries";

const modules = [sales, production, inventory, purchase, finance, crm, admin, evidence, intake, importer, files, notify, aiUsage, improve];

function isCommand(x: unknown): x is CommandDef {
  return !!x && typeof x === "object" && "name" in x && "roles" in x && "args" in x && "run" in x && typeof (x as CommandDef).run === "function";
}

export const COMMANDS: Record<string, CommandDef> = {};
for (const m of modules)
  for (const v of Object.values(m)) {
    if (!isCommand(v)) continue;
    if (COMMANDS[v.name]) throw new Error(`중복 명령 이름: ${v.name}`);
    COMMANDS[v.name] = v;
  }

export function commandByName(name: unknown): CommandDef | undefined {
  return typeof name === "string" ? COMMANDS[name] : undefined;
}

export function queryByName(name: unknown): QueryDef | undefined {
  return typeof name === "string" ? (QUERIES as Record<string, QueryDef>)[name] : undefined;
}
