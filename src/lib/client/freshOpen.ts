"use client";
import { useState } from "react";

/**
 * 입력 창 열기 — 저장값에서 출발한 입력칸이 옛 값을 들고 있지 않게 한다.
 * 저장값이 그대로면 입력하던 내용을 지키고(실수로 닫아도 안 사라짐), 저장값이 바뀌었으면 새 값으로 다시 채운 뒤 연다.
 * (예전에는 거래처 정보를 고친 직후 다시 열면 고치기 전 값이 들어 있어, 그대로 저장하면 방금 고친 내용이 되돌아갔다)
 */
export function useFreshOpen(saved: unknown, reset: () => void) {
  const key = JSON.stringify(saved);
  const [base, setBase] = useState(key);
  const [open, setOpen] = useState(false);
  return {
    open,
    close: () => setOpen(false),
    openFresh: () => {
      if (key !== base) {
        reset();
        setBase(key);
      }
      setOpen(true);
    },
  };
}
