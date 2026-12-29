"use client";
/** 원판 소요·발주 — 확정 주문 전체에서 모자란 원판, 들어올 원판, 원판을 기다리는 주문 (내부 화면 · 단가 없음) */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarClock, PackageCheck, PackagePlus, Truck } from "lucide-react";
import { day } from "@/lib/client/format";
import { CmdForm } from "@/components/forms/CmdForm";
import { Section } from "@/components/common";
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
}
interface NeedSku {
  skuId: string;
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
  toOrderTogether: number;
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
  toOrderSkus: number;
  toOrderSheets: number;
  overdue: number;
}

const moved = (n: number) => (n > 0 ? ` 주문 ${n}건의 출하 예정일을 다시 계산했습니다.` : "");

export function MaterialNeeds({ d }: { d: Needs }) {
  const name = (id: string) => {
    const s = d.skus.find((x) => x.skuId === id);
    return s ? `${s.materialName} ${s.widthMm}×${s.heightMm}` : id;
  };
  const need = d.skus.filter((s) => s.toOrder > 0).sort((a, b) => b.alreadyLate - a.alreadyLate || (a.orderBy ?? "9999").localeCompare(b.orderBy ?? "9999") || b.toOrder - a.toOrder);
  const left = d.purchases.reduce((t, p) => t + p.left, 0);
  // 새로 발주해야 하는 주문은 위 목록에 이미 있다 — 여기는 발주를 마치고 기다리는 주문만
  const coming = d.waiting.filter((o) => o.sheets === 0);
  const used = d.skus.filter((s) => s.onHand || s.reserved || s.fromStock || s.incoming || s.toOrder);
  const unused = d.skus.filter((s) => !used.includes(s));
  const options = d.skus.map((s): [string, string] => [s.skuId, name(s.skuId)]);
  return (
    <div className="space-y-5">
      <Section
        primary
        title={need.length ? `발주할 원판 ${d.toOrderSheets}장 · ${need.length}종` : "발주할 원판이 없습니다"}
        sub="확정된 주문을 급한 순서로 세워 재고 → 들어올 원판 순으로 나눠 주고, 그래도 모자란 장수입니다. 같은 원판을 여러 주문이 겹쳐 세지 않습니다."
        testid="needs-order"
        right={<OrderForm options={options} d={d} button={<><PackagePlus size={16} /> 발주 기록</>} testid="purchase-new" />}
      >
        {need.length === 0 ? (
          <Empty title="확정된 주문은 지금 재고와 들어올 원판으로 만들 수 있습니다." />
        ) : (
          <ul className="space-y-3">
            {need.map((s) => (
              <li key={s.skuId} className="rounded-2xl border border-line p-4" data-testid={`need-${s.skuId}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[0.98rem] font-bold">
                      {s.materialName} <span className="num font-semibold text-ink-3">{s.widthMm}×{s.heightMm}</span>
                    </p>
                    <p className="mt-0.5 text-[0.82rem] text-ink-2">
                      확정 주문에 필요 <b className="num">{s.fromStock + s.fromIncoming + s.toOrder}장</b> · 재고로 {s.fromStock}장{s.fromIncoming > 0 && ` · 들어올 원판으로 ${s.fromIncoming}장`}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="num text-[1.3rem] font-extrabold leading-tight text-warn">{s.toOrder}장</p>
                    <p className="text-[0.72rem] text-ink-3">{s.toOrderTogether < s.toOrder ? `함께 재단하면 ${s.toOrderTogether}장` : "발주 필요"}</p>
                  </div>
                </div>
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
                  <OrderForm options={options} d={d} sku={s} button={<><PackagePlus size={16} /> {s.toOrder}장 발주 기록</>} testid={`purchase-${s.skuId}`} primary />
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
                    <b>{name(p.sku_id)}</b> <span className="num font-bold">{p.left}장</span>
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
                    done={(r) => ({ tone: "ok", text: `남은 ${(r as { left: number }).left}장을 취소로 기록했습니다.${moved((r as { moved: number }).moved)}` })}
                    fields={[{ k: "reason", label: "취소 사유", type: "text" }]}
                    testid="purchase-cancel"
                  />
                  <CmdForm
                    name="purchase.update"
                    title="입고 예정일 변경"
                    button={<><CalendarClock size={15} /> 예정일 변경</>}
                    fixed={{ purchaseId: p.id, expectedVersion: p.version }}
                    done={(r) => ({ tone: "ok", text: `입고 예정일을 ${day((r as { expectedOn: string }).expectedOn)}로 바꿨습니다.${moved((r as { moved: number }).moved)}` })}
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
                      const x = r as { purchaseLeft: number | null; moved: number };
                      return { tone: "ok", text: `입고를 기록했습니다.${x.purchaseLeft ? ` 남은 ${x.purchaseLeft}장은 계속 기다립니다.` : ""}${moved(x.moved)}` };
                    }}
                    fields={[
                      { k: "qty", label: "들어온 수량(장)", type: "number", initial: p.left },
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
          <table className="tbl tbl-cards min-w-[640px]" data-cols="3">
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
                  <td className={cx("num text-right font-bold", s.toOrder > 0 ? "text-bad" : "")} data-label="여유">{s.toOrder > 0 ? `${s.toOrder}장 부족` : s.available - s.fromStock}</td>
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
          <li>주문마다 따로 재단하는 것으로 셉니다. 생산계획에서 여러 주문을 함께 재단하면 더 적게 들 수 있어 그 장수를 함께 보여줍니다.</li>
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
                <span className="num">{o.sheets}장</span>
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

function OrderForm({ options, d, sku, button, testid, primary }: { options: [string, string][]; d: Needs; sku?: NeedSku; button: ReactNode; testid: string; primary?: boolean }) {
  return (
    <CmdForm
      name="purchase.order"
      title="원판 발주 기록"
      variant={primary ? "primary" : "secondary"}
      button={button}
      done={(r) => ({ tone: "ok", text: `발주를 기록했습니다.${moved((r as { moved: number }).moved)}` })}
      intro="공급사에 낸 발주를 적어 두면 출하 예정일과 새 견적이 입고 예정일을 기준으로 계산됩니다. 공급사로 보내지는 않습니다."
      okLabel="기록"
      fields={[
        { k: "skuId", label: "원판 규격", type: "select", options, initial: sku?.skuId },
        { k: "qty", label: "수량(장)", type: "number", initial: sku?.toOrder, hint: sku && sku.toOrderTogether < sku.toOrder ? `모자란 원판을 함께 재단하면 ${sku.toOrderTogether}장으로 됩니다.` : undefined },
        { k: "expectedOn", label: "입고 예정일", type: "date", initial: d.arrivalIfToday, hint: `공급사가 알려준 날짜로 고쳐주세요 (기본 ${d.leadDays}근무일).` },
        { k: "supplier", label: "공급사", type: "text", optional: true, initial: sku?.lastSupplier },
        { k: "note", label: "메모", type: "text", optional: true },
      ]}
      testid={testid}
    />
  );
}
