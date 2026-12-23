import { groupBy, sum } from './checks/finding';
import { LEVEL_ORDER } from './checks';
import { daysBetween, Facts, Finding, Level, ru } from './facts';
import { ComparedPeriod } from './period';
import type { PeriodTotals } from './sheets';

/*
 * Расчёты листа «Главное» — общие для Excel и PDF.
 *
 * Оба файла обязаны показывать одни и те же цифры: стоит одному считать
 * группу проверок или процент по-своему, и основатель увидит в PDF одно,
 * а в Excel другое. Поэтому всё, что попадает на «Главное», считается здесь
 * один раз, а файлы только раскладывают результат по-своему.
 */

export interface DayRow {
  key: string;
  leads: number;
  paid: number;
  revenue: number;
  discounts: number;
  cleaners: number;
  book: number;
}

/** Чистый доход дня или месяца — так же, как на экране «Аналитика» */
export const netOf = (r: DayRow): number => r.revenue - r.cleaners - r.book;

/** По дням до двух месяцев, дальше — по месяцам */
export function dynamicsOf(facts: Facts): { rows: DayRow[]; byDay: boolean } {
  const byDay = !!facts.from && daysBetween(facts.from, facts.to ?? facts.today) < 62;
  const rows = new Map<string, DayRow>();
  const at = (day: string | null): DayRow => {
    const key = day ? (byDay ? day : day.slice(0, 7)) : '';
    let row = rows.get(key);
    if (!row) {
      row = { key, leads: 0, paid: 0, revenue: 0, discounts: 0, cleaners: 0, book: 0 };
      rows.set(key, row);
    }
    return row;
  };
  for (const o of facts.orders) {
    if (o.inFunnel) at(o.day).leads += 1;
    if (!o.inRevenue) continue;
    const row = at(o.closedDay);
    row.paid += 1;
    row.revenue += o.price;
    row.discounts += o.discount;
    row.cleaners += o.staffPay + o.guestPay;
  }
  for (const e of facts.entries) if (e.kind === 'EXPENSE') at(e.day).book += e.amount;

  return { rows: [...rows.values()].sort((a, b) => a.key.localeCompare(b.key)), byDay };
}

// ── Шапка ──

export function periodText(facts: Facts): string {
  return facts.from || facts.to
    ? `${facts.from ? ru(facts.from) : 'начало'} — ${facts.to ? ru(facts.to) : 'сегодня'}`
    : 'всё время';
}

export function comparisonText(compared: ComparedPeriod | null): string {
  return !compared
    ? 'Сравнения нет: для этого периода нет предыдущего такого же.'
    : `Сравнение с периодом ${ru(compared.from)} — ${ru(compared.to)}` +
        (compared.partial
          ? ': выбранный период ещё не закончился, поэтому взято столько же дней.'
          : '.');
}

// ── Итоги ──

export type MetricKind = 'money' | 'percent' | 'count';

export interface MetricDef {
  label: string;
  /** Проценты — долей единицы: 0,319 — это 31,9 % */
  get: (t: PeriodTotals) => number;
  kind: MetricKind;
  /** 1 — рост хорош, −1 — рост плох, 0 — ни хорош, ни плох */
  good: 1 | -1 | 0;
}

const margin = (t: PeriodTotals) => (t.revenue > 0 ? t.net / t.revenue : 0);

/** Строки «Итогов» — те же плитки, что на экране, в том же порядке */
export const HOME_METRICS: MetricDef[] = [
  { label: 'Выручка', get: (t) => t.revenue, kind: 'money', good: 1 },
  { label: 'ЗП клинеров', get: (t) => t.cleaners, kind: 'money', good: 0 },
  { label: 'ЗП и премии сотрудников', get: (t) => t.staffPay, kind: 'money', good: 0 },
  { label: 'Все расходы', get: (t) => t.expenses, kind: 'money', good: -1 },
  { label: 'Расходы Анисы', get: (t) => t.ownerExpenses, kind: 'money', good: 0 },
  { label: 'Чистый доход', get: (t) => t.net, kind: 'money', good: 1 },
  { label: 'Рентабельность', get: margin, kind: 'percent', good: 1 },
  { label: 'Оплаченных заказов', get: (t) => t.paidOrders, kind: 'count', good: 1 },
  { label: 'Средний чек', get: (t) => t.average, kind: 'money', good: 1 },
  { label: 'Всего обращений', get: (t) => t.leads, kind: 'count', good: 1 },
  { label: 'Конверсия в оплату', get: (t) => t.conversion / 100, kind: 'percent', good: 1 },
  { label: 'Отказы', get: (t) => t.rejected, kind: 'count', good: -1 },
  { label: 'Скидки', get: (t) => t.discounts, kind: 'money', good: -1 },
  { label: 'Доп. услуги', get: (t) => t.extras, kind: 'money', good: 1 },
];

/** Выручка и чистый доход — главные строки, их выделяем */
export const KEY_METRICS = new Set(['Выручка', 'Чистый доход']);

// ── Что проверить ──

export const LEVELS: Level[] = ['HIGH', 'MEDIUM', 'LOW'];

export const countLevel = (list: Finding[], level: Level): number =>
  list.filter((f) => f.level === level).length;

export interface FindingGroup {
  title: string;
  count: number;
  amount: number;
  level: Level;
  topic: string;
}

/** «Где могут теряться деньги»: случаи одного вида — одной строкой, срочные сверху */
export function findingGroups(findings: Finding[]): FindingGroup[] {
  return groupBy(findings, (f) => f.title)
    .map((list) => ({
      title: list[0].title,
      count: list.length,
      amount: sum(list.map((f) => f.amount ?? 0)),
      level: [...list].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])[0].level,
      topic: list[0].topic,
    }))
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.amount - a.amount);
}

export interface PersonMarks {
  who: string;
  /** Отметок по срочности — в порядке LEVELS */
  levels: number[];
  total: number;
}

/** «С кем поговорить в первую очередь»: больше срочных — выше */
export function findingPeople(findings: Finding[]): PersonMarks[] {
  return groupBy(
    findings.filter((f) => f.who),
    (f) => f.who as string,
  )
    .map((list) => ({
      who: list[0].who as string,
      levels: LEVELS.map((l) => countLevel(list, l)),
      total: list.length,
    }))
    .sort((a, b) => b.levels[0] - a.levels[0] || b.total - a.total);
}

// ── График выручки и чистого дохода ──

export type ChartUnit = 'day' | 'week' | 'month' | 'quarter';

export interface ChartPoint {
  key: string;
  label: string;
  revenue: number;
  net: number;
}

export interface ChartSeries {
  unit: ChartUnit;
  points: ChartPoint[];
}

/** Больше столбиков на странице A4 не прочитать — дальше крупнее шаг */
const MAX_POINTS = 31;
const MAX_MONTHS = 24;
const MONTH_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/**
 * Ряд для графика — из тех же строк, что лист «Динамика».
 *
 * В отличие от листа, здесь есть и пустые дни и месяцы: без них столбики
 * стоят вплотную, и провал в продажах на графике не виден. Записи без даты
 * в график не попадают — им нет места на оси времени.
 */
export function chartSeries(facts: Facts, rows: DayRow[], byDay: boolean): ChartSeries {
  const dated = rows.filter((r) => r.key);
  const value = (from: string, to: string) => {
    const inside = dated.filter((r) => r.key >= from && r.key <= to);
    return {
      revenue: sum(inside.map((r) => r.revenue)),
      net: sum(inside.map(netOf)),
    };
  };

  if (byDay && facts.from) {
    const start = facts.from;
    const end = facts.to ?? facts.today;
    const days = Math.max(daysBetween(start, end) + 1, 1);
    const step = days > MAX_POINTS ? 7 : 1;
    const points: ChartPoint[] = [];
    for (let i = 0; i < days; i += step) {
      const from = addDays(start, i);
      const to = addDays(start, Math.min(i + step, days) - 1);
      points.push({ key: from, label: `${from.slice(8, 10)}.${from.slice(5, 7)}`, ...value(from, to) });
    }
    return { unit: step === 1 ? 'day' : 'week', points };
  }

  // по месяцам: от начала периода (или первой записи) до его конца
  const first = [facts.from?.slice(0, 7), dated[0]?.key.slice(0, 7)].filter(Boolean).sort()[0];
  if (!first) return { unit: 'month', points: [] };
  const lastKnown = [(facts.to ?? facts.today).slice(0, 7), dated[dated.length - 1]?.key.slice(0, 7)]
    .filter((m): m is string => !!m)
    .sort()
    .pop() as string;
  const months: string[] = [];
  for (let m = first; m <= lastKnown; m = nextMonth(m)) months.push(m);

  const years = new Set(months.map((m) => m.slice(0, 4)));
  const monthLabel = (m: string) =>
    MONTH_SHORT[Number(m.slice(5, 7)) - 1] + (years.size > 1 ? ` ${m.slice(2, 4)}` : '');

  if (months.length <= MAX_MONTHS) {
    return {
      unit: 'month',
      points: months.map((m) => ({ key: m, label: monthLabel(m), ...value(m, `${m}-31`) })),
    };
  }

  // больше двух лет — по кварталам
  const quarters = new Map<string, ChartPoint>();
  for (const m of months) {
    const q = Math.floor((Number(m.slice(5, 7)) - 1) / 3) + 1;
    const key = `${m.slice(0, 4)}-Q${q}`;
    const v = value(m, `${m}-31`);
    const point = quarters.get(key) ?? {
      key,
      label: `${['I', 'II', 'III', 'IV'][q - 1]} кв. ${m.slice(2, 4)}`,
      revenue: 0,
      net: 0,
    };
    point.revenue += v.revenue;
    point.net += v.net;
    quarters.set(key, point);
  }
  return { unit: 'quarter', points: [...quarters.values()] };
}
