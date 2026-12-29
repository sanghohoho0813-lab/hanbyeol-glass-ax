/** 조회 등록부 */
import type { QueryDef } from "../kernel";
import * as sales from "./sales";
import * as production from "./production";
import * as ops from "./ops";
import * as evidence from "./evidence";
import * as portal from "./portal";
import * as importer from "./importer";
import * as files from "./files";
import * as close from "./close";
import * as ai from "./ai";
import * as docs from "./docs";
import * as search from "./search";
import * as notify from "./notify";
import * as lists from "./lists";
import * as improve from "./improve";
import * as material from "./material";

function isQuery(x: unknown): x is QueryDef {
  return !!x && typeof x === "object" && "name" in x && "roles" in x && "run" in x && "args" in x;
}

export const QUERIES: Record<string, QueryDef> = {};
for (const m of [sales, production, ops, evidence, portal, importer, files, close, ai, docs, search, notify, lists, improve, material])
  for (const q of Object.values(m)) {
    if (!isQuery(q)) continue;
    if (QUERIES[q.name]) throw new Error(`중복 조회 이름: ${q.name}`);
    QUERIES[q.name] = q;
  }
