/**
 * 클릭 전수 — 실제 휴대폰 컨텍스트 × 기본 보기 (v5.2 Q18 · B-12)
 * 06-walk(PC)와 같은 기준에 더해: 가로 넘침 0 · 대화상자가 화면 안 · 하단 메뉴나 고정 막대에 가려 누를 수 없는 버튼 0
 */
import { test } from "@playwright/test";
import { phoneCases } from "./walker";

for (const c of phoneCases("standard")) test(c.name, c.run);
