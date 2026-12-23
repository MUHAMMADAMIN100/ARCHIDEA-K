import { daysBetween, Facts, ru } from './facts';
import { ComparedPeriod } from './period';
import type { PeriodTotals } from './sheets';

/*
 * Расчёты отчёта основателя — общие для Excel и PDF.
 *
 * Оба файла обязаны показывать одни и те же цифры и одни и те же подписи:
 * стоит одному считать процент или «изменение к прошлому» по-своему, и
 * основатель увидит в PDF одно, а в Excel другое. Поэтому всё считается
 * здесь один раз, а файлы только раскладывают результат по-своему.
 */

const sum = (values: number[]): number => values.reduce((a, v) => a + v, 0);

export interface DayRow {
  key: string;
  revenue: number;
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
      row = { key, revenue: 0, cleaners: 0, book: 0 };
      rows.set(key, row);
    }
    return row;
  };
  for (const o of facts.orders) {
    if (!o.inRevenue) continue;
    const row = at(o.closedDay);
    row.revenue += o.price;
    row.cleaners += o.staffPay + o.guestPay;
  }
  for (const e of facts.entries) if (e.kind === 'EXPENSE') at(e.day).book += e.amount;

  return { rows: [...rows.values()].sort((a, b) => a.key.localeCompare(b.key)), byDay };
}

// ── Шапка ──

/** Границы выбранного периода; null — без границы */
export interface PeriodBounds {
  from: string | null;
  to: string | null;
}

export function periodText(p: PeriodBounds): string {
  return p.from || p.to
    ? `${p.from ? ru(p.from) : 'начало'} — ${p.to ? ru(p.to) : 'сегодня'}`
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

// ── Числа по-русски ──

export const NBSP = '\u00a0';
export const MINUS = '\u2212';

/** «1 234 567», минус — настоящий, а не дефис */
export function money(n: number): string {
  const r = Math.round(n);
  const digits = String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return (r < 0 ? MINUS : '') + digits;
}

/** «31,9 %» — из доли единицы */
export function percent(fraction: number, digits = 1): string {
  const v = Math.round(fraction * 100 * 10 ** digits) / 10 ** digits;
  const text = Math.abs(v).toFixed(digits).replace('.', ',');
  return `${v < 0 ? MINUS : ''}${text}${NBSP}%`;
}

export function valueText(m: MetricDef, v: number): string {
  return m.kind === 'percent' ? percent(v) : money(v);
}

// ── Изменение к прошлому периоду ──

export type Tone = 'good' | 'bad' | 'neutral';

export interface Delta {
  /** Для таблицы: «▲ +11 150 (+12,8 %)» */
  text: string;
  /** Для карточки: «▲ +12,8 %» */
  short: string;
  tone: Tone;
}

/**
 * Изменение к прошлому периоду.
 *
 * У процентов — разница в пунктах: «рентабельность выросла на 10 %» при
 * переходе с 30 % на 33 % сбивает с толку. Цвет — по смыслу показателя:
 * рост расходов красный, рост выручки зелёный, зарплата — без цвета.
 */
export function deltaOf(m: MetricDef, now: number, was: number): Delta {
  const diff = m.kind === 'percent' ? Math.round((now - was) * 1000) / 1000 : Math.round(now - was);
  if (diff === 0) return { text: 'без изменений', short: 'без изменений', tone: 'neutral' };
  const arrow = diff > 0 ? '▲' : '▼';
  const sign = diff > 0 ? '+' : MINUS;
  const tone: Tone = m.good === 0 ? 'neutral' : diff * m.good > 0 ? 'good' : 'bad';
  if (m.kind === 'percent') {
    const pts = `${sign}${(Math.abs(diff) * 100).toFixed(1).replace('.', ',')}${NBSP}п.п.`;
    return { text: `${arrow} ${pts}`, short: `${arrow} ${pts}`, tone };
  }
  const rel = was !== 0 ? percent(Math.abs(diff) / Math.abs(was)) : null;
  return {
    text: `${arrow} ${sign}${money(Math.abs(diff))}${rel ? ` (${sign}${rel})` : ''}`,
    short: rel ? `${arrow} ${sign}${rel}` : `${arrow} ${sign}${money(Math.abs(diff))}`,
    tone,
  };
}

// ── Четыре главные карточки ──

export interface KeyCard {
  metric: MetricDef;
  /** Подпись под числом */
  unit: string;
  /** Цвет полоски сверху: деньги — зелёные, работа — синие, как плитки на экране */
  accent: 'money' | 'work';
}

const metric = (label: string): MetricDef => {
  const found = HOME_METRICS.find((m) => m.label === label);
  if (!found) throw new Error(`нет показателя «${label}»`);
  return found;
};

export const KEY_CARDS: KeyCard[] = [
  { metric: metric('Выручка'), unit: 'сомони', accent: 'money' },
  { metric: metric('Чистый доход'), unit: 'сомони', accent: 'money' },
  { metric: metric('Рентабельность'), unit: 'от выручки', accent: 'work' },
  { metric: metric('Оплаченных заказов'), unit: 'за период', accent: 'work' },
];

/** Строка под числом карточки: «▲ +12,8 % к прошлому», «без изменений», «без сравнения» */
export function cardDelta(m: MetricDef, current: PeriodTotals, previous: PeriodTotals | null): { text: string; tone: Tone } {
  if (!previous) return { text: 'без сравнения', tone: 'neutral' };
  const d = deltaOf(m, m.get(current), m.get(previous));
  return { text: d.short === 'без изменений' ? d.short : `${d.short} к прошлому`, tone: d.tone };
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
