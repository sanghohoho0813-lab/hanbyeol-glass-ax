/** 내부 AX 메뉴 구조 (4그룹 · 12메뉴) — 역할별 표시는 서버 권한과 같은 기준 */
import { Activity, BadgeCheck, BarChart3, Boxes, Building2, ClipboardList, Factory, Gauge, LayoutDashboard, Settings, ShieldCheck, Sparkles, Truck, type LucideIcon } from "lucide-react";
import type { Role } from "@/lib/shared/roles";

export type GroupId = "ops" | "ax" | "growth" | "sys";
export interface NavItem {
  href: string;
  label: string;
  short: string;
  icon: LucideIcon;
  roles: Role[];
  badge?: "quotes" | "production" | "quality" | "finance" | "inquiries" | "coach";
  /** 이 경로로 시작하면 활성 */
  match?: string[];
}
export interface NavGroup {
  id: GroupId;
  label: string;
  items: NavItem[];
}

const ALL: Role[] = ["ceo", "office", "production"];
const BIZ: Role[] = ["ceo", "office"];

export const NAV: NavGroup[] = [
  {
    id: "ops",
    label: "운영",
    items: [
      { href: "/ax", label: "오늘의 업무", short: "오늘", icon: LayoutDashboard, roles: ALL },
      { href: "/ax/quotes", label: "견적·수주", short: "견적", icon: ClipboardList, roles: ALL, badge: "quotes", match: ["/ax/quotes", "/ax/orders"] },
      { href: "/ax/production", label: "생산계획", short: "생산", icon: Factory, roles: ALL, badge: "production" },
      { href: "/ax/quality", label: "품질·재작업", short: "품질", icon: BadgeCheck, roles: ALL, badge: "quality" },
    ],
  },
  {
    id: "ax",
    label: "AX·최적화",
    items: [
      { href: "/ax/optimize", label: "원판·잔재 최적화", short: "최적화", icon: Boxes, roles: ALL },
      { href: "/ax/profit", label: "원가·수익성", short: "원가", icon: BarChart3, roles: ["ceo"] },
      { href: "/ax/coach", label: "AX 코치", short: "코치", icon: Sparkles, roles: ALL, badge: "coach" },
      { href: "/ax/evidence", label: "실증·성과", short: "실증", icon: Activity, roles: ALL },
    ],
  },
  {
    id: "growth",
    label: "고객·매출",
    items: [
      { href: "/ax/customers", label: "거래처", short: "거래처", icon: Building2, roles: BIZ, badge: "inquiries" },
      { href: "/ax/finance", label: "출하·매출", short: "출하", icon: Truck, roles: ALL, badge: "finance" },
    ],
  },
  {
    id: "sys",
    label: "관리",
    items: [
      { href: "/ax/settings", label: "설정", short: "설정", icon: Settings, roles: ALL },
      { href: "/ax/admin", label: "운영 관리", short: "운영", icon: ShieldCheck, roles: BIZ },
    ],
  },
];

export const WHY_ITEM: NavItem = { href: "/ax/why", label: "왜 이 시스템인가", short: "소개", icon: Gauge, roles: ALL };

export function navFor(role: Role | undefined) {
  if (!role || role === "customer") return [];
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.roles.includes(role)) })).filter((g) => g.items.length);
}

export function isActive(item: NavItem, path: string) {
  if (item.href === "/ax") return path === "/ax";
  return (item.match ?? [item.href]).some((m) => path === m || path.startsWith(m + "/"));
}

/** 모바일 하단 탭 (역할별 자주 쓰는 4개 + 전체) */
export function bottomTabs(role: Role | undefined): NavItem[] {
  const flat = NAV.flatMap((g) => g.items);
  const pick = (hrefs: string[]) => hrefs.map((h) => flat.find((i) => i.href === h)!).filter(Boolean);
  if (role === "production") return pick(["/ax", "/ax/production", "/ax/quality", "/ax/finance"]);
  return pick(["/ax", "/ax/quotes", "/ax/production", "/ax/customers"]);
}

export function groupOf(path: string): GroupId | null {
  for (const g of NAV) if (g.items.some((i) => isActive(i, path))) return g.id;
  return null;
}

export function titleOf(path: string): string {
  for (const g of NAV) for (const i of g.items) if (isActive(i, path)) return i.label;
  if (path.startsWith("/ax/why")) return WHY_ITEM.label;
  return "HANBYEOL GLASS AX";
}
