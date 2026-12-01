import { FunnelStage } from '@prisma/client';
import { AuditFact, Facts, Finding, Level, OrderFact, OrderRef } from '../facts';

/** Пороги проверок в одном месте: их меняют чаще всего */
export const LIMITS = {
  /** Долг после уборки — решение владельца */
  debtDays: 7,
  oldDebtDays: 30,
  /** Заявка, к которой не прикасались */
  staleDays: 7,
  /** Деньги или расход внесли позже, чем через столько дней */
  lateEntryDays: 7,
  /** День уборки прошёл, а этап прежний */
  missedCleaningDays: 3,
  missedCleaningUrgentDays: 7,
  /** Черновик ведомости лежит без движения */
  draftReportDays: 7,
  /** Скидка и снижение цены: любая отмечается, срочность — по проценту */
  mediumCutPercent: 10,
  highCutPercent: 20,
  /** Зарплата больше этой доли цены */
  payPercent: 50,
  /** Расход во столько раз больше обычного, и сколько записей нужно для сравнения */
  bigExpenseTimes: 3,
  bigExpenseSample: 4,
  regularGuestOrders: 3,
  conversionMinOrders: 5,
  discountMinOrders: 3,
  discountMinPercent: 5,
} as const;

export const TOPIC = {
  prices: 'Цены и скидки',
  payments: 'Долги и оплаты',
  orders: 'Заказы',
  book: 'Доходы и расходы',
  staff: 'Клинеры и выезды',
  reports: 'Ведомости',
  removed: 'Удаления и доступ',
  managers: 'Работа менеджеров',
} as const;

/** Этапы до начала работ */
export const BEFORE_WORK: FunnelStage[] = [
  'NEW',
  'PROCESSING',
  'INSPECTION',
  'OFFER',
  'CONFIRMED',
];

export const inPeriod = (o: OrderFact) => o.inFunnel || o.inRevenue;

/** Отметка по заказу: клиент, телефон и ответственный берутся из него */
export function aboutOrder(
  o: OrderFact,
  f: Omit<Finding, 'who' | 'day' | 'subject' | 'phone' | 'orderId'> &
    Partial<Pick<Finding, 'who' | 'day'>>,
): Finding {
  return {
    who: o.managerName,
    day: o.cleaningEnd ?? o.day,
    subject: o.clientName,
    phone: o.phone,
    orderId: o.id,
    ...f,
  };
}

/** Отметка по записи истории: спрашивать того, кто это сделал */
export function aboutChange(
  facts: Facts,
  a: AuditFact,
  f: Omit<Finding, 'who' | 'day' | 'subject' | 'phone' | 'orderId'>,
): Finding {
  const ref = a.entity === 'ORDER' ? facts.orderRefs.get(a.entityId) : undefined;
  return {
    who: a.actorName,
    day: a.day,
    subject: ref?.clientName ?? a.title,
    phone: ref?.phone ?? null,
    orderId: ref ? ref.id : null,
    ...f,
  };
}

/**
 * С какого дня правка заказа считается запоздалой.
 *
 * Обычно это конец уборки. Но старые заказы часто вносят уже после неё, и
 * тогда цену и команду заполняют в день внесения — это обычная работа, а не
 * правка задним числом. null — дня уборки нет, судить не по чему.
 */
export function settledDay(ref: OrderRef | undefined): string | null {
  if (!ref?.cleaningEnd) return null;
  return ref.registeredDay > ref.cleaningEnd ? ref.registeredDay : ref.cleaningEnd;
}

/** Срочность снижения цены — по его доле */
export function cutLevel(percentOff: number): Level {
  if (percentOff >= LIMITS.highCutPercent) return 'HIGH';
  if (percentOff >= LIMITS.mediumCutPercent) return 'MEDIUM';
  return 'LOW';
}

/** «12,5 %» — как привыкли читать в отчётах */
export function pct(value: number): string {
  return `${(Math.round(value * 10) / 10).toString().replace('.', ',')}%`;
}

export function groupBy<T>(rows: T[], keyOf: (row: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

export const sum = (values: number[]): number => values.reduce((s, v) => s + v, 0);
