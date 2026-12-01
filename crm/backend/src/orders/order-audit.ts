import { AuditChange } from '../audit/audit.types';
import { guestsOf } from '../common/order-guests';

/**
 * Что из денег заказа попадает в «Историю изменений» (решение владельца).
 *
 * Скидка, допуслуги, разовые клинеры и дата оформления раньше менялись без
 * следа. Это самые удобные места, чтобы спрятать деньги: дать «скидку» и
 * забрать разницу, вписать разового, которого не было, перенести заказ в
 * другой месяц.
 *
 * Значения сравниваются уже ТЕКСТОМ, а не сырым JSON: null, пустой список и
 * мусор из старых заказов означают одно и то же — «ничего нет», и запись
 * «— → —» в истории была бы шумом.
 */
export interface OrderMoneyState {
  discount: number | null;
  customExtras: unknown;
  additionalServices: unknown;
  guestCleaners: unknown;
  createdAt: Date;
}

const rowsOf = (raw: unknown): Record<string, unknown>[] =>
  Array.isArray(raw)
    ? raw.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    : [];

const money = (v: unknown): number => Math.round(Number(v) || 0);

const joined = (parts: string[]): string | null => (parts.length ? parts.join('; ') : null);

function extrasText(raw: unknown): string | null {
  return joined(
    rowsOf(raw)
      .filter((r) => String(r.title ?? '').trim())
      .map(
        (r) =>
          `${String(r.title).trim()} — ${money(r.price)}${r.checked === false ? ' (не в сумме)' : ''}`,
      ),
  );
}

function servicesText(raw: unknown): string | null {
  return joined(
    rowsOf(raw)
      .filter((r) => String(r.title ?? r.key ?? '').trim())
      .map((r) => `${String(r.title ?? r.key).trim()} — ${money(r.total)}`),
  );
}

function guestsText(raw: unknown): string | null {
  return joined(guestsOf(raw).map((g) => `${g.fullName} — ${g.rate}`));
}

/** Минута — точность поля в форме: она отбрасывает секунды при каждом сохранении */
const minuteOf = (d: Date) => Math.floor(d.getTime() / 60_000);

/** before = null — заказ только что создан: записываем лишь то, что заполнено */
export function orderMoneyChanges(
  before: OrderMoneyState | null,
  after: OrderMoneyState,
): AuditChange[] {
  const changes: AuditChange[] = [];
  const add = (field: string, label: string, was: string | null, now: string | null) => {
    if (was !== now) changes.push({ field, label, before: was, after: now });
  };

  add('discount', 'Скидка', String(money(before?.discount)), String(money(after.discount)));
  add(
    'customExtras',
    'Доп. услуги',
    extrasText(before?.customExtras),
    extrasText(after.customExtras),
  );
  add(
    'additionalServices',
    'Дополнительные работы',
    servicesText(before?.additionalServices),
    servicesText(after.additionalServices),
  );
  add(
    'guestCleaners',
    'Разовые клинеры',
    guestsText(before?.guestCleaners),
    guestsText(after.guestCleaners),
  );
  if (before && minuteOf(before.createdAt) !== minuteOf(after.createdAt)) {
    add(
      'createdAt',
      'Дата оформления',
      before.createdAt.toISOString(),
      after.createdAt.toISOString(),
    );
  }
  return changes;
}

/**
 * Запись об удалении заказа.
 *
 * Деньги идут первыми: текст записи обрезается по длине, и длинная причина не
 * должна вытеснить сумму — ради неё запись и смотрят.
 */
interface DeletedOrder {
  finalPrice: number | null;
  estimatedPrice: number | null;
  paidAmount: number | null;
}

const totalOf = (o: DeletedOrder) => o.finalPrice ?? o.estimatedPrice ?? 0;

export function deletedOrderSummary(order: DeletedOrder, reason?: string | null): string {
  const total = totalOf(order);
  const why = reason?.trim();
  return (
    `Сумма ${total} сомони, оплачено ${order.paidAmount ?? 0}. ` +
    (why ? `Перенесён в корзину: ${why}` : 'Перенесён в корзину')
  );
}

/**
 * Запись об удалении клиента. Его заказы уходят в корзину вместе с ним и своей
 * записи в истории не получают — поэтому их деньги пишем здесь.
 */
export function deletedClientSummary(orders: DeletedOrder[]): string {
  const base = `Перенесён в корзину вместе с заказами (${orders.length})`;
  if (!orders.length) return base;
  const total = orders.reduce((s, o) => s + totalOf(o), 0);
  const paid = orders.reduce((s, o) => s + (o.paidAmount ?? 0), 0);
  return `${base}: сумма ${total} сомони, оплачено ${paid}`;
}
