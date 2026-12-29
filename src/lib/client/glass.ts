"use client";
/** 내부 화면에서 재질·원판 코드(CL8 · CL8-3660x2440)를 이름(투명 8mm · 투명 8mm 3660×2440)으로 보여 준다 */
import { useMemo } from "react";
import { plainGlass } from "@/lib/shared/glassName";
import { useQuery } from "./data";

export function useGlass() {
  const { data } = useQuery<{ materials: Record<string, string>; skus: Record<string, string> }>("glass.names", {}, { poll: 600_000 });
  return useMemo(() => {
    const names = new Map(Object.entries(data?.materials ?? {}));
    return {
      name: (id: string) => names.get(id) ?? id,
      sku: (id: string) => data?.skus[id] ?? id,
      /** 품목 설명처럼 글 속에 섞인 코드 */
      text: (s: string) => plainGlass(s, names),
    };
  }, [data]);
}
