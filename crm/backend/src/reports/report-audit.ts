import { AuditChange } from '../audit/audit.types';

/**
 * Что человек поменял в ведомости руками (решение владельца).
 *
 * Ведомость — документ, по которому людям платят. Сохранение формы стирает
 * строки и создаёт их заново, поэтому раньше нельзя было узнать ни кто
 * увеличил дни, ни кому подняли ставку, ни откуда взялся расход.
 */
export interface ReportState {
  clientName: string;
  address: string | null;
  workDate: Date | null;
  workEndDate: Date | null;
  unitsLabel: string | null;
  extraServices: string | null;
  discount: number;
  totalPrice: number;
  arrivedBy: string | null;
  brigadierName: string | null;
  managerName: string | null;
  workers: {
    cleanerId: string | null;
    fullName: string;
    days: number;
    rate: number;
    fine: number;
    extra: number;
  }[];
  expenses: {
    title: string;
    amount: number;
    initiator: string | null;
    comment: string | null;
  }[];
}

type Worker = ReportState['workers'][number];
type Expense = ReportState['expenses'][number];

/** Даты ведомости — календарные дни (полночь UTC), сдвигать их нельзя */
function day(d: Date | null): string | null {
  if (!d) return null;
  const iso = d.toISOString();
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

function workerText(w: Worker): string {
  const parts = [`${w.days} дн. × ${w.rate}`];
  if (w.fine) parts.push(`штраф ${w.fine}`);
  if (w.extra) parts.push(`доплата ${w.extra}`);
  return `${w.fullName}: ${parts.join(', ')} = ${w.days * w.rate - w.fine + w.extra}`;
}

function expenseText(e: Expense): string {
  const note = [e.initiator, e.comment].filter(Boolean).join('; ');
  return `${e.title} — ${e.amount}${note ? ` (${note})` : ''}`;
}

/**
 * Сравнение двух списков строк.
 *
 * Полностью совпавшие строки снимаются первыми: порядок в форме ничего не
 * значит, а однофамильцы не должны «меняться» друг с другом. Из оставшихся
 * строки с одним ключом — правка, остальное — удалили или добавили.
 */
function rowChanges<T>(
  before: T[],
  after: T[],
  keyOf: (row: T) => string,
  textOf: (row: T) => string,
): { before: string | null; after: string | null }[] {
  const restAfter = [...after];
  const restBefore = before.filter((row) => {
    const same = restAfter.findIndex(
      (x) => keyOf(x) === keyOf(row) && textOf(x) === textOf(row),
    );
    if (same < 0) return true;
    restAfter.splice(same, 1);
    return false;
  });

  const result: { before: string | null; after: string | null }[] = [];
  for (const row of restBefore) {
    const edited = restAfter.findIndex((x) => keyOf(x) === keyOf(row));
    const next = edited < 0 ? null : restAfter.splice(edited, 1)[0];
    result.push({ before: textOf(row), after: next ? textOf(next) : null });
  }
  for (const row of restAfter) result.push({ before: null, after: textOf(row) });
  return result;
}

const nameKey = (s: string) => s.trim().toLowerCase();

export function reportChanges(before: ReportState, after: ReportState): AuditChange[] {
  const changes: AuditChange[] = [];
  const add = (field: string, label: string, was: string | null, now: string | null) => {
    if ((was || null) !== (now || null)) {
      changes.push({ field, label, before: was || null, after: now || null });
    }
  };

  add('clientName', 'Клиент', before.clientName, after.clientName);
  add('address', 'Адрес', before.address, after.address);
  add('workDate', 'Дата работ', day(before.workDate), day(after.workDate));
  add('workEndDate', 'Дата завершения', day(before.workEndDate), day(after.workEndDate));
  add('unitsLabel', 'Объём и цена', before.unitsLabel, after.unitsLabel);
  add('extraServices', 'Доп. услуги', before.extraServices, after.extraServices);
  add('discount', 'Скидка', String(before.discount), String(after.discount));
  add('totalPrice', 'Сумма ведомости', String(before.totalPrice), String(after.totalPrice));
  add('arrivedBy', 'Прибыл(а)', before.arrivedBy, after.arrivedBy);
  add('brigadierName', 'Бригадир', before.brigadierName, after.brigadierName);
  add('managerName', 'Ответственный менеджер', before.managerName, after.managerName);

  for (const row of rowChanges(
    before.workers,
    after.workers,
    (w) => w.cleanerId ?? `гость:${nameKey(w.fullName)}`,
    workerText,
  )) {
    changes.push({ field: 'workers', label: 'Работники', ...row });
  }
  for (const row of rowChanges(
    before.expenses,
    after.expenses,
    (e) => nameKey(e.title),
    expenseText,
  )) {
    changes.push({ field: 'expenses', label: 'Доп. расходы', ...row });
  }
  return changes;
}
