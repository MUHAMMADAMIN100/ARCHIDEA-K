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

/** Деньги одного дня; день '' — у записи нет даты */
export interface DayRow {
  day: string;
  revenue: number;
  /** Начислено клинерам по выездам оплаченных заказов */
  cleaners: number;
  /** Все расходы из книги */
  book: number;
}

/**
 * Чистый доход дня — по тому же правилу, что карточка «Чистый доход»
 * (AnalyticsService.full): выручка минус начисления клинерам минус вся книга
 * расходов. Поэтому числа графика в сумме дают число в карточке.
 */
export const netOf = (r: DayRow): number => r.revenue - r.cleaners - r.book;

/** Выручка и расходы по дням, по порядку */
export function dynamicsOf(facts: Facts): DayRow[] {
  const rows = new Map<string, DayRow>();
  const at = (day: string | null): DayRow => {
    const key = day ?? '';
    let row = rows.get(key);
    if (!row) {
      row = { day: key, revenue: 0, cleaners: 0, book: 0 };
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
  return [...rows.values()].sort((a, b) => a.day.localeCompare(b.day));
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
export function cardDelta(
  m: MetricDef,
  current: PeriodTotals,
  previous: PeriodTotals | null,
): { text: string; tone: Tone } {
  if (!previous) return { text: 'без сравнения', tone: 'neutral' };
  const d = deltaOf(m, m.get(current), m.get(previous));
  return { text: d.short === 'без изменений' ? d.short : `${d.short} к прошлому`, tone: d.tone };
}

// ── График: выручка, расходы, чистый доход ──

export type ChartUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface ChartPoint {
  /** Дни, которые вошли в точку, — оба включительно */
  from: string;
  to: string;
  /** Подпись под точкой, по строкам: «ноябрь», «2025» */
  label: string[];
  /** Она же короче — когда точек много и полная не помещается: «ноя» */
  short: string[];
  revenue: number;
  /**
   * Все траты: начисления клинерам и вся книга расходов вместе с зарплатами.
   * Это больше строки «Все расходы» в таблице — там зарплаты и расходы Анисы отдельно.
   */
  spent: number;
  /** revenue − spent */
  net: number;
  /** Отрезок ещё не закончился: числа изменятся */
  running: boolean;
}

export interface ChartSeries {
  unit: ChartUnit;
  points: ChartPoint[];
  /** Деньги без даты: в итогах они есть, а на графике им нет места */
  undated: { revenue: number; net: number };
  /** Начало периода пустое и на графике пропущено; здесь — первый день после него */
  emptyBefore: string | null;
}

/** Больше точек с числами на странице A4 не прочитать — дальше крупнее шаг */
export const MAX_POINTS = 14;
/** До двух месяцев — по неделям, дальше — по месяцам */
const WEEKS_UP_TO_DAYS = 62;

/** Имена месяцев: `in` — «сентябрь», `of` — «5 сентября» */
interface MonthNames {
  in: string[];
  of: string[];
}
const list = (text: string): string[] => text.split(' ');
const MONTH_SHORT = list('янв фев мар апр май июн июл авг сен окт ноя дек');
const SHORT: MonthNames = { in: MONTH_SHORT, of: MONTH_SHORT };
const FULL: MonthNames = {
  in: list('январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'),
  of: list('января февраля марта апреля мая июня июля августа сентября октября ноября декабря'),
};

const nameIn = (names: string[], day: string): string => names[Number(day.slice(5, 7)) - 1];
const minDay = (a: string, b: string): string => (a < b ? a : b);
const maxDay = (a: string, b: string): string => (a > b ? a : b);

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Последний день отрезка в `size` месяцев (1, 3 или 12), в который попал день */
function endOfMonths(day: string, size: number): string {
  const [y, m] = day.split('-').map(Number);
  const last = Math.floor((m - 1) / size) * size + size;
  return new Date(Date.UTC(y, last, 0)).toISOString().slice(0, 10);
}

/** «5 декабря», «1–7 декабря», «29 октября – 4 ноября» */
function daysLabel(from: string, to: string, names: MonthNames): string {
  const d = (day: string) => Number(day.slice(8, 10));
  const m = (day: string) => nameIn(names.of, day);
  if (from === to) return `${d(from)}${NBSP}${m(from)}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${d(from)}–${d(to)}${NBSP}${m(to)}`;
  return `${d(from)}${NBSP}${m(from)} – ${d(to)}${NBSP}${m(to)}`;
}

/** «май», «апрель–июнь» */
function monthsLabel(from: string, to: string, names: MonthNames): string {
  const [a, b] = [nameIn(names.in, from), nameIn(names.in, to)];
  return from.slice(0, 7) === to.slice(0, 7) ? a : `${a}–${b}`;
}

/** «сентября 2026» — для фразы «До сентября 2026 …» */
export function monthYearOf(day: string): string {
  return `${nameIn(FULL.of, day)} ${day.slice(0, 4)}`;
}

/**
 * Точки графика: их немного, чтобы его понял любой человек
 * (решение владельца, 23.12.2026).
 *
 * Шаг выбирается по длине периода: до двух недель — по дням, до двух месяцев —
 * по неделям, дальше — по месяцам, кварталам и годам. Дней, которые ещё не
 * наступили, на графике нет. Пустые отрезки внутри периода остаются: ноль
 * продаж за неделю — это тоже ответ. Но пустые месяцы в начале (работа ещё не
 * началась) пропускаем: восемь нулей подряд только мешают, о них говорит строка.
 */
export function chartSeries(facts: Facts): ChartSeries {
  const rows = dynamicsOf(facts);
  const dated = rows.filter((r) => r.day);
  const total = (part: DayRow[]) => ({
    revenue: sum(part.map((r) => r.revenue)),
    net: sum(part.map(netOf)),
  });
  const undated = total(rows.filter((r) => !r.day));

  const start = facts.from ?? dated[0]?.day;
  if (!start) return { unit: 'month', points: [], undated, emptyBefore: null };

  // запись с датой вперёд (расход оплачен заранее) терять нельзя: в итогах она есть
  const known = maxDay(facts.today, dated[dated.length - 1]?.day ?? '');
  const periodEnd = facts.to ?? known;
  const last = minDay(periodEnd, known);

  const days = daysBetween(start, periodEnd) + 1;
  const months =
    (Number(periodEnd.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
    Number(periodEnd.slice(5, 7)) -
    Number(start.slice(5, 7)) +
    1;
  const unit: ChartUnit =
    days <= MAX_POINTS
      ? 'day'
      : days <= WEEKS_UP_TO_DAYS
        ? 'week'
        : months <= MAX_POINTS
          ? 'month'
          : Math.ceil((months + 2) / 3) <= MAX_POINTS
            ? 'quarter'
            : 'year';

  const MONTHS_IN = { month: 1, quarter: 3, year: 12 };
  const naturalEnd = (day: string): string =>
    unit === 'day' ? day : unit === 'week' ? addDays(day, 6) : endOfMonths(day, MONTHS_IN[unit]);

  const manyYears = start.slice(0, 4) !== last.slice(0, 4);
  const label = (from: string, end: string, names: MonthNames): string[] => {
    const year = from.slice(0, 4);
    if (unit === 'day' || unit === 'week') return [daysLabel(from, end, names)];
    if (unit === 'month') {
      // период начался или кончился посреди месяца — так и пишем: «15–30 сентября»
      const whole = (from.endsWith('-01') || !facts.from) && end === endOfMonths(from, 1);
      return [
        whole ? nameIn(names.in, from) : daysLabel(from, end, names),
        ...(manyYears ? [year] : []),
      ];
    }
    if (unit === 'quarter') return [monthsLabel(from, end, names), year];
    const cut = (facts.from && from.slice(5, 7) !== '01') || end.slice(5, 7) !== '12';
    return [year, ...(cut ? [monthsLabel(from, end, names)] : [])];
  };

  const points: ChartPoint[] = [];
  for (let from = start; from <= last;) {
    const natural = naturalEnd(from);
    const end = minDay(natural, periodEnd);
    const to = minDay(end, last);
    const inside = dated.filter((r) => r.day >= from && r.day <= to);
    const cash = total(inside);
    // идущий месяц подписан целиком («декабрь»), а идущая неделя — прошедшими днями («22–23 декабря»)
    const shown = unit === 'week' ? to : facts.to ? end : natural;
    points.push({
      from,
      to,
      label: label(from, shown, FULL),
      short: label(from, shown, SHORT),
      ...cash,
      spent: cash.revenue - cash.net,
      running:
        from <= facts.today &&
        (unit === 'day'
          ? from === facts.today
          : end > facts.today || (!facts.to && natural > facts.today)),
    });
    from = addDays(natural, 1);
  }

  const firstDay = dated[0]?.day;
  const skip =
    unit === 'day' || unit === 'week' || !firstDay ? 0 : points.findIndex((p) => p.to >= firstDay);
  return {
    unit,
    points: points.slice(Math.max(skip, 0)),
    undated,
    emptyBefore: skip > 0 ? points[skip].from : null,
  };
}
