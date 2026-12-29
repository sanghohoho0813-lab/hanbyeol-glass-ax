"use client";
/** 원판 소요·발주 — 확정 주문 전체에서 모자란 원판, 들어올 원판, 원판을 기다리는 주문 (내부 화면 · 단가 없음) */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarClock, PackageCheck, PackagePlus, Truck } from "lucide-react";
import { day } from "@/lib/client/format";
import { CmdForm } from "@/components/forms/CmdForm";
import { Section } from "@/components/common";
import { movedText } from "@/lib/client/moved";
import { Badge, Button, Empty, Notice, cx } from "@/components/ui/ui";

interface NeedOrder {
  id: string;
  case_no: string;
  customer_name: string;
  promised_date: string | null;
  sheets: number;
  forecast_ship: string | null;
  late_days: number;
  order_by: string | null;
  shared_with: string[];
  ship_if_ordered: string | null;
}
interface NeedSku {
  skuId: string;
  materialId: string;
  materialName: string;
  widthMm: number;
  heightMm: number;
  onHand: number;
  reserved: number;
  available: number;
  fromStock: number;
  incoming: number;
  fromIncoming: number;
  toOrder: number;
  retired: boolean;
  orderBy: string | null;
  alreadyLate: number;
  lastSupplier: string;
  orders: NeedOrder[];
}
interface Purchase {
  id: string;
  sku_id: string;
  supplier: string;
  qty: number;
  received_qty: number;
  ordered_on: string;
  expected_on: string;
  note: string;
  version: number;
  left: number;
  overdue: boolean;
  data_class: string;
  created_by_name: string | null;
}
export interface Needs {
  today: string;
  leadDays: number;
  arrivalIfToday: string;
  skus: NeedSku[];
  waiting: (NeedOrder & { material_on: string; from_incoming: number })[];
  purchases: Purchase[];
  recent: { id: string; sku_id: string; supplier: string; qty: number; received_qty: number; ordered_on: string; status: string }[];
  together: { materialId: string; mix: { skuId: string; sheets: number }[] }[];
  noSheet: { id: string; case_no: string; customer_name: string; promised_date: string | null; materialName: string; pieces: number }[];
  toOrderSkus: number;
  toOrderSheets: number;
  overdue: number;
}

export function MaterialNeeds({ d }: { d: Needs }) {
  const name = (id: string) => {
    const s = d.skus.find((x) => x.skuId === id);
    return s ? `${s.materialName} ${s.widthMm}×${s.heightMm}` : id;
  };
  const need = d.skus.filter((s) => s.toOrder > 0).sort((a, b) => b.alreadyLate - a.alreadyLate || (a.orderBy ?? "9999").localeCompare(b.orderBy ?? "9999") || b.toOrder - a.toOrder);
  const left = d.purchases.reduce((t, p) => t + p.left, 0);
  // 새로 발주해야 하는 주문은 위 목록에 이미 있다 — 여기는 발주를 마치고 기다리는 주문만
  const coming = d.waiting.filter((o) => o.sheets === 0);
  // 발주는 냈지만 늦게 들어와 약속일을 넘기는 주문 — '발주할 원판이 없다'로 끝내지 않는다
  const lateComing = coming.filter((o) => o.late_days > 0);
  /** 같은 재질을 한꺼번에 재단하면 사야 할 원판 (규격 구성이 달라질 수 있어 규격까지 적는다) */
  const together = (s: NeedSku) => {
    const t = d.together.find((x) => x.materialId === s.materialId);
    if (!t) return null;
    const size = (id: string) => d.skus.find((x) => x.skuId === id);
    return t.mix.length ? t.mix.map((x) => `${size(x.skuId)?.widthMm}×${size(x.skuId)?.heightMm} ${x.sheets}장`).join(" + ") : "새로 발주하지 않아도 됩니다";
  };
  const used = d.skus.filter((s) => s.onHand || s.reserved || s.fromStock || s.incoming || s.toOrder);
  const unused = d.skus.filter((s) => !used.includes(s));
  const options = d.skus.filter((s) => !s.retired).map((s): [string, string] => [s.skuId, name(s.skuId)]);
  return (
    <div className="space-y-5">
      {d.noSheet.length > 0 && (
        <div data-testid="needs-no-sheet">
          <Notice tone="bad" title={`맞는 원판 규격이 없는 주문 ${new Set(d.noSheet.map((x) => x.id)).size}건`}>
            사용 중인 원판 규격 어디에도 들어가지 않는 조각이 있어 계획을 세울 수 없습니다. 대표가 운영 설정에서 규격을 다시 켜거나 새로 등록해야 합니다.
            <span className="mt-2 flex flex-wrap gap-2">
              {d.noSheet.map((x) => (
                <Link key={`${x.id}-${x.materialName}`} href={`/ax/orders/${x.id}`} className="hov press inline-flex min-h-11 items-center rounded-xl border border-line-2 bg-surface px-3 text-[0.82rem] font-semibold text-ink">
                  <span className="num">{x.case_no}</span>&nbsp;· {x.materialName} {x.pieces}조각
                </Link>
              ))}
            </span>
          </Notice>
        </div>
      )}
      <Section
        primary
        title={need.length ? `발주할 원판 ${d.toOrderSheets}장 · ${need.length}종` : "발주할 원판이 없습니다"}
        sub="확정된 주문을 급한 순서로 세워 재고 → 들어올 원판 순으로 나눠 주고, 그래도 모자란 장수입니다. 같은 원판을 여러 주문이 겹쳐 세지 않습니다."
        testid="needs-order"
        right={<OrderForm options={options} d={d} button={<><PackagePlus size={16} /> 발주 기록</>} testid="purchase-new" />}
      >
        {need.length === 0 && lateComing.length > 0 ? (
          <Notice tone="warn" title={`들어올 원판이 늦어 약속일을 넘기는 주문 ${lateComing.length}건`}>
            발주는 모두 냈지만 입고 예정일이 늦습니다. 공급사에 앞당길 수 있는지 묻거나, 아래 &lsquo;발주한 원판을 기다리는 주문&rsquo;에서 따로 발주했을 때의 출하일을 비교해보세요.
          </Notice>
        ) : need.length === 0 ? (
          <Empty title={d.noSheet.length ? "맞는 규격이 없는 주문을 빼면, 지금 재고와 들어올 원판으로 만들 수 있습니다." : "확정된 주문은 지금 재고와 들어올 원판으로 만들 수 있습니다."} />
        ) : (
          <ul className="space-y-3">
            {need.map((s) => (
              <li key={s.skuId} className="rounded-2xl border border-line p-4" data-testid={`need-${s.skuId}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[0.98rem] font-bold">
                      {s.materialName} <span className="num font-semibold text-ink-3">{s.widthMm}×{s.heightMm}</span> {s.retired && <Badge tone="warn">사용 중지한 규격</Badge>}
                    </p>
                    <p className="mt-0.5 text-[0.82rem] text-ink-2">
                      확정 주문에 필요 <b className="num">{s.fromStock + s.fromIncoming + s.toOrder}장</b> · 재고로 {s.fromStock}장{s.fromIncoming > 0 && ` · 들어올 원판으로 ${s.fromIncoming}장`}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="num text-[1.3rem] font-extrabold leading-tight text-warn">{s.toOrder}장</p>
                    <p className="text-[0.72rem] text-ink-3">발주 필요</p>
                  </div>
                </div>
                {together(s) && (
                  <p className="mt-1.5 text-[0.82rem] text-ink-2" data-testid="need-together">
                    {s.materialName} 주문을 한꺼번에 재단하면: <b className="num">{together(s)}</b>
                  </p>
                )}
                {s.retired && <p className="mt-1.5 text-[0.82rem] text-ink-2">세워 둔 계획이 이 규격을 기다립니다. 규격을 다시 켜거나, 계획을 취소하고 다시 세워주세요.</p>}
                <p className={cx("mt-2 text-[0.84rem] font-semibold", s.alreadyLate ? "text-bad" : "text-ink-2")} data-testid="need-by">
                  {s.alreadyLate
                    ? `오늘 발주해도 ${s.alreadyLate}건이 약속일을 넘깁니다 — 거래처와 새 날짜를 상의해주세요`
                    : s.orderBy
                      ? s.orderBy === d.today
                        ? "오늘 발주해야 약속일을 지킵니다 (어림)"
                        : `늦어도 ${day(s.orderBy)}까지 발주 (어림)`
                      : "약속일이 없는 주문입니다"}
                </p>
                <OrderList orders={s.orders} />
                <div className="mt-3 flex justify-end">
                  <OrderForm options={options} d={d} sku={s} together={together(s)} button={<><PackagePlus size={16} /> {s.toOrder}장 발주 기록</>} testid={`purchase-${s.skuId}`} primary />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={`들어올 원판 ${left}장`} sub="발주한 날짜와 수량을 적은 기록입니다. 입고 예정일이 바뀌면 고쳐 주세요 — 그날부터 만드는 것으로 출하 예정일을 다시 계산합니다." testid="needs-incoming">
        {d.overdue > 0 && (
          <div className="mb-3">
            <Notice tone="warn" title={`입고 예정일이 지난 발주 ${d.overdue}건`}>
              공급사에 확인해 예정일을 고치거나, 들어왔으면 입고를 기록해주세요. 고칠 때까지는 다음 근무일에 들어오는 것으로 계산합니다.
            </Notice>
          </div>
        )}
        {d.purchases.length === 0 ? (
          <Empty title="기다리는 원판이 없습니다." />
        ) : (
          <ul className="space-y-2.5">
            {d.purchases.map((p) => (
              <li key={p.id} className="rounded-2xl border border-line px-4 py-3" data-testid="purchase-row">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 text-[0.9rem]">
                    <b>{name(p.sku_id)}</b> <span className="num font-bold">{p.left}장</span> {p.data_class === "PRACTICE" && <Badge tone="neutral">연습 기록</Badge>}
                    {p.received_qty > 0 && <span className="text-[0.78rem] text-ink-3"> (발주 {p.qty} · 들어온 것 {p.received_qty})</span>}
                  </p>
                  <span className="flex items-center gap-1.5 text-[0.84rem] font-semibold">
                    <Truck size={16} className="text-ink-3" aria-hidden /> {day(p.expected_on)} 입고 예정 {p.overdue && <Badge tone="bad">예정일 지남</Badge>}
                  </span>
                </div>
                <p className="mt-0.5 wrap-any text-[0.78rem] text-ink-3">
                  {day(p.ordered_on)} 발주{p.supplier && ` · ${p.supplier}`}{p.created_by_name && ` · ${p.created_by_name}`}{p.note && ` · ${p.note}`}
                </p>
                <div className="mt-2 flex flex-wrap justify-end gap-2">
                  <CmdForm
                    name="purchase.cancel"
                    title="발주 취소"
                    variant="ghost"
                    button="취소"
                    fixed={{ purchaseId: p.id, expectedVersion: p.version }}
                    intro={<>{name(p.sku_id)} — 아직 들어오지 않은 {p.left}장을 취소로 기록합니다. 공급사 연락은 따로 해주세요.</>}
                    okLabel="취소로 기록"
                    done={(r) => movedText(`남은 ${(r as { left: number }).left}장을 취소로 기록했습니다.`, r)}
                    fields={[{ k: "reason", label: "취소 사유", type: "text" }]}
                    testid="purchase-cancel"
                  />
                  <CmdForm
                    name="purchase.update"
                    title="입고 예정일 변경"
                    button={<><CalendarClock size={15} /> 예정일 변경</>}
                    fixed={{ purchaseId: p.id, expectedVersion: p.version }}
                    done={(r) => movedText(`입고 예정일을 ${day((r as { expectedOn: string }).expectedOn)}로 바꿨습니다.`, r)}
                    fields={[
                      { k: "expectedOn", label: "새 입고 예정일", type: "date", initial: p.expected_on < d.today ? d.arrivalIfToday : p.expected_on },
                      { k: "reason", label: "바뀐 이유", type: "text" },
                    ]}
                    testid="purchase-move"
                  />
                  <CmdForm
                    name="inventory.receive"
                    title="원판 입고"
                    variant="primary"
                    button={<><PackageCheck size={15} /> 입고 기록</>}
                    okLabel="입고 기록"
                    fixed={{ purchaseId: p.id, skuId: p.sku_id }}
                    intro={<>{name(p.sku_id)} — 실제로 들어온 장수를 적어주세요. 일부만 들어왔으면 나머지는 계속 기다립니다.</>}
                    done={(r) => {
                      const left = (r as { purchaseLeft: number | null }).purchaseLeft;
                      return movedText(`입고를 기록했습니다.${left ? ` 남은 ${left}장은 계속 기다립니다.` : ""}`, r);
                    }}
                    fields={[
                      { k: "qty", label: "들어온 수량(장)", type: "number", initial: p.left },
                      { k: "over", label: `발주보다 많이 들어왔습니다 (남은 발주 ${p.left}장)`, type: "toggle", show: (v) => Number(v.qty) > p.left },
                      { k: "lotNo", label: "LOT 번호", type: "text" },
                      { k: "receivedOn", label: "입고일", type: "date", today: true },
                      { k: "supplier", label: "공급사", type: "text", optional: true, initial: p.supplier },
                    ]}
                    testid="purchase-receive"
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <Recent rows={d.recent} name={name} />
      </Section>

      {coming.length > 0 && (
        <Section title={`발주한 원판을 기다리는 주문 ${coming.length}건`} sub="원판이 다 들어오는 날부터 만드는 것으로 출하 예상을 계산했습니다." testid="needs-waiting">
          <ul className="divide-y divide-line">
            {coming.map((o) => (
              <li key={o.id}>
                <Link href={`/ax/orders/${o.id}`} className="hov hov-row press flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-[0.86rem]">
                  <span className="min-w-0">
                    <b className="num whitespace-nowrap">{o.case_no}</b> · {o.customer_name}
                    <span className="block text-[0.78rem] text-ink-3">
                      {o.from_incoming}장 · {day(o.material_on)}부터 시작 가능
                      {o.shared_with.length > 0 && ` · ${o.shared_with.join(", ")}와 함께 묶인 계획`}
                      {o.ship_if_ordered && <b className="block font-semibold text-ink-2">오늘 따로 발주하면 {day(o.ship_if_ordered)} 출하 예상 ({d.leadDays}근무일 안에 받을 때)</b>}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 text-[0.82rem]">
                    <span className="num whitespace-nowrap">출하 예상 {day(o.forecast_ship)}</span>
                    <LateBadge days={o.late_days} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="규격별 여유" sub="여유 = 재고 − 생산계획 예약 − 아직 계획 전인 확정 주문 몫. 새 견적은 이 여유 장수로 부족을 판단합니다." testid="needs-free">
        <div className="-mx-5 overflow-x-auto border-t border-line">
          <table className="tbl tbl-cards min-w-[640px]" data-cols="5">
            <thead>
              <tr>
                <th>재질</th>
                <th>규격</th>
                <th className="text-right">재고</th>
                <th className="text-right">예약</th>
                <th className="text-right">확정 주문 몫</th>
                <th className="text-right">여유</th>
                <th className="text-right">들어올 것</th>
              </tr>
            </thead>
            <tbody>
              {used.map((s) => (
                <tr key={s.skuId}>
                  <td className="font-semibold" data-c="title">{s.materialName}</td>
                  <td className="num" data-c="tag">{s.widthMm}×{s.heightMm}</td>
                  <td className="num text-right" data-label="재고">{s.onHand}</td>
                  <td className="num text-right text-ink-3" data-label="예약">{s.reserved}</td>
                  <td className="num text-right text-ink-3" data-label="주문 몫">{s.fromStock}</td>
                  <td className={cx("num text-right font-bold", s.toOrder > 0 ? "text-bad" : "")} data-label={s.toOrder > 0 ? "부족" : "여유"}>{s.toOrder > 0 ? <>{s.toOrder}장<span className="hidden @2xl/main:inline"> 부족</span></> : s.available - s.fromStock}</td>
                  <td className="num text-right" data-label="들어올 것">{s.incoming || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {unused.length > 0 && (
          <p className="mt-3 text-[0.8rem] text-ink-3">
            재고도 주문도 없는 규격 {unused.length}종은 뺐습니다: {unused.map((s) => `${s.materialName} ${s.widthMm}×${s.heightMm}`).join(", ")}
          </p>
        )}
      </Section>

      <Notice tone="info" title="이 계산이 하는 일과 하지 않는 일">
        <ul className="mt-1 list-disc pl-5">
          <li>주문마다 따로 재단하는 것으로 셉니다. 같은 재질을 한꺼번에 재단해 살 원판이 줄어들면 그 구성을 함께 보여줍니다.</li>
          <li>급한 주문부터 재고를 나눠 줍니다. 다만 어차피 다른 원판을 기다릴 주문이 잡은 재고는, 그 재고면 바로 만들 수 있는 주문에 넘깁니다 — 넘겨준 주문은 늦어지지 않습니다.</li>
          <li>발주한 원판이 없으면 ‘오늘 발주하면 {d.leadDays}근무일 뒤 입고’로 계산합니다. 기간은 운영 설정에서 바꿀 수 있습니다.</li>
          <li>‘늦어도 발주할 날’은 지금 일정이 그대로라고 볼 때의 어림입니다. 보류 중인 주문은 넣지 않습니다.</li>
          <li>공급사에 발주서를 보내지 않습니다. 낸 발주를 적어 두는 기록입니다.</li>
        </ul>
      </Notice>
    </div>
  );
}

const LateBadge = ({ days }: { days: number }) => (days > 0 ? <Badge tone="bad">{days}일 늦음</Badge> : null);

const FIRST = 4;
function OrderList({ orders }: { orders: NeedOrder[] }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="mt-2 divide-y divide-line border-t border-line">
        {(all ? orders : orders.slice(0, FIRST)).map((o) => (
          <li key={o.id}>
            <Link href={`/ax/orders/${o.id}`} className="hov hov-row press flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-[0.84rem]">
              <span className="min-w-0">
                <b className="num whitespace-nowrap">{o.case_no}</b> · {o.customer_name}
              </span>
              <span className="flex items-center gap-2 text-[0.8rem] text-ink-3">
                <span className="num">{o.shared_with.length ? `묶음 전체 ${o.sheets}장` : `${o.sheets}장`}</span>
                <span className="num whitespace-nowrap">약속 {day(o.promised_date)}</span>
                <LateBadge days={o.late_days} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {orders.length > FIRST && (
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "접기" : `나머지 ${orders.length - FIRST}건 보기`}
        </Button>
      )}
    </>
  );
}

const DONE: Record<string, string> = { RECEIVED: "모두 들어옴", CANCELLED: "취소" };
/** 방금 끝난 발주를 확인할 곳 — 누가 이미 입고를 적었는지, 잘못 적지 않았는지 */
function Recent({ rows, name }: { rows: Needs["recent"]; name: (id: string) => string }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <div className="mt-3">
      <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="purchase-recent">
        {open ? "최근 끝난 발주 접기" : `최근 끝난 발주 ${rows.length}건 보기`}
      </Button>
      {open && (
        <ul className="mt-1 divide-y divide-line border-t border-line">
          {rows.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-[0.84rem]">
              <span className="min-w-0">
                {name(p.sku_id)} <span className="num text-ink-3">발주 {p.qty}장 · 들어온 것 {p.received_qty}장</span>
              </span>
              <span className="flex items-center gap-2 text-[0.78rem] text-ink-3">
                {day(p.ordered_on)} 발주 <Badge tone={p.status === "RECEIVED" ? "ok" : "neutral"}>{DONE[p.status] ?? p.status}</Badge>
              </span>
            </li>
          ))}
          <li className="py-2 text-[0.78rem] text-ink-3">잘못 적은 입고는 &lsquo;원판 재고&rsquo; 탭의 입고 LOT에서 취소합니다. 그 발주도 다시 기다리는 상태로 돌아갑니다.</li>
        </ul>
      )}
    </div>
  );
}

function OrderForm({ options, d, sku, button, testid, primary, together }: { options: [string, string][]; d: Needs; sku?: NeedSku; button: ReactNode; testid: string; primary?: boolean; together?: string | null }) {
  return (
    <CmdForm
      name="purchase.order"
      title="원판 발주 기록"
      variant={primary ? "primary" : "secondary"}
      button={button}
      done={(r) => movedText("발주를 기록했습니다.", r)}
      intro="공급사에 낸 발주를 적어 두면 출하 예정일과 새 견적이 입고 예정일을 기준으로 계산됩니다. 공급사로 보내지는 않습니다."
      okLabel="기록"
      fields={[
        { k: "skuId", label: "원판 규격", type: "select", options, initial: sku?.skuId },
        { k: "qty", label: "수량(장)", type: "number", initial: sku?.toOrder, hint: together ? `한꺼번에 재단하면: ${together}` : undefined },
        { k: "expectedOn", label: "입고 예정일", type: "date", initial: d.arrivalIfToday, hint: `공급사가 알려준 날짜로 고쳐주세요 (기본 ${d.leadDays}근무일).` },
        { k: "supplier", label: "공급사", type: "text", optional: true, initial: sku?.lastSupplier },
        { k: "note", label: "메모", type: "text", optional: true },
      ]}
      testid={testid}
    />
  );
}
