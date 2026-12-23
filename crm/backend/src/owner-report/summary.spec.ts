import { Finding, Level } from './facts';
import { PeriodTotals } from './sheets';
import {
  chartSeries,
  DayRow,
  dynamicsOf,
  findingGroups,
  findingPeople,
  HOME_METRICS,
  netOf,
  periodText,
} from './summary';
import { expense, facts, order } from './test-facts';

const row = (key: string, revenue: number, over: Partial<DayRow> = {}): DayRow => ({
  key,
  leads: 0,
  paid: 1,
  revenue,
  discounts: 0,
  cleaners: 0,
  book: 0,
  ...over,
});

const finding = (over: Partial<Finding> = {}): Finding => ({
  level: 'MEDIUM' as Level,
  topic: 'Деньги',
  title: 'Оплата не сдана в кассу',
  details: '',
  amount: 100,
  who: 'Муслим',
  day: '2026-11-10',
  subject: null,
  phone: null,
  orderId: null,
  howTo: '',
  ...over,
});

describe('график выручки и чистого дохода', () => {
  it('месяц — по дням, пустые дни есть и равны нулю', () => {
    const f = facts({ from: '2026-11-01', to: '2026-11-30' });
    const s = chartSeries(f, [row('2026-11-03', 500, { cleaners: 100, book: 50 })], true);
    expect(s.unit).toBe('day');
    expect(s.points).toHaveLength(30);
    expect(s.points[0]).toMatchObject({ key: '2026-11-01', label: '01.11', revenue: 0, net: 0 });
    expect(s.points[2]).toMatchObject({ key: '2026-11-03', revenue: 500, net: 350 });
    expect(s.points[29].label).toBe('30.11');
  });

  it('незаконченный период — до сегодняшнего дня', () => {
    const f = facts({ from: '2026-11-25', to: null, today: '2026-12-01' });
    const s = chartSeries(f, [], true);
    expect(s.points.map((p) => p.key)).toEqual([
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
    ]);
  });

  it('больше месяца по дням — по неделям, и ничего не теряется', () => {
    const f = facts({ from: '2026-10-01', to: '2026-11-30' });
    const rows = [row('2026-10-01', 100), row('2026-10-31', 200), row('2026-11-30', 300)];
    const s = chartSeries(f, rows, true);
    expect(s.unit).toBe('week');
    expect(s.points).toHaveLength(9); // 61 день — 9 отрезков по 7 дней, последний короче
    expect(s.points.reduce((a, p) => a + p.revenue, 0)).toBe(600);
    expect(s.points[s.points.length - 1]).toMatchObject({ key: '2026-11-26', revenue: 300 });
  });

  it('всё время — по месяцам с первой записи до текущего, пропуски заполнены', () => {
    const f = facts({ from: null, to: null, today: '2026-12-01' });
    const rows = [row('2026-06', 1000), row('2026-09', 3000, { book: 500 })];
    const s = chartSeries(f, rows, false);
    expect(s.unit).toBe('month');
    expect(s.points.map((p) => p.label)).toEqual(['июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']);
    expect(s.points[1]).toMatchObject({ revenue: 0, net: 0 });
    expect(s.points[3]).toMatchObject({ revenue: 3000, net: 2500 });
  });

  it('несколько лет — у месяца подписан год', () => {
    const f = facts({ from: '2025-11-01', to: '2026-02-28' });
    const s = chartSeries(f, [], false);
    expect(s.points.map((p) => p.label)).toEqual(['ноя 25', 'дек 25', 'янв 26', 'фев 26']);
  });

  it('больше двух лет — по кварталам, суммы сходятся', () => {
    const f = facts({ from: '2023-01-01', to: '2026-12-31' });
    const rows = [row('2023-02', 10), row('2023-03', 20), row('2026-12', 40)];
    const s = chartSeries(f, rows, false);
    expect(s.unit).toBe('quarter');
    expect(s.points).toHaveLength(16);
    expect(s.points[0]).toMatchObject({ key: '2023-Q1', label: 'I кв. 23', revenue: 30 });
    expect(s.points[15]).toMatchObject({ key: '2026-Q4', label: 'IV кв. 26', revenue: 40 });
  });

  it('записи без даты на ось времени не попадают', () => {
    const f = facts({ from: null, to: null, today: '2026-12-01' });
    const s = chartSeries(f, [row('', 999), row('2026-12', 5)], false);
    expect(s.points).toEqual([{ key: '2026-12', label: 'дек', revenue: 5, net: 5 }]);
  });

  it('нет ни одной записи за всё время — пустой график, без ошибки', () => {
    const f = facts({ from: null, to: null });
    const s = chartSeries(f, [], false);
    // текущий месяц всё равно есть — график покажет «нечего показать»
    expect(s.points.every((p) => p.revenue === 0 && p.net === 0)).toBe(true);
  });

  it('чистый доход дня — как на экране: выручка минус клинеры минус книга', () => {
    const f = facts({
      orders: [order({ price: 2500, staffPay: 330, guestPay: 70 })],
      entries: [expense({ amount: 100 })],
    });
    const { rows } = dynamicsOf(f);
    const total = rows.reduce((a, r) => a + netOf(r), 0);
    expect(total).toBe(2500 - 330 - 70 - 100);
  });
});

describe('сводки по проверкам', () => {
  it('один вид — одной строкой; срочные выше, внутри — по сумме', () => {
    const groups = findingGroups([
      finding({ title: 'A', level: 'LOW', amount: 9000 }),
      finding({ title: 'B', level: 'MEDIUM', amount: 100 }),
      finding({ title: 'B', level: 'HIGH', amount: 50 }),
      finding({ title: 'C', level: 'HIGH', amount: 500 }),
      finding({ title: 'D', level: 'MEDIUM', amount: null }),
    ]);
    expect(groups.map((g) => [g.title, g.level, g.count, g.amount])).toEqual([
      ['C', 'HIGH', 1, 500],
      ['B', 'HIGH', 2, 150],
      ['D', 'MEDIUM', 1, 0],
      ['A', 'LOW', 1, 9000],
    ]);
  });

  it('с кем поговорить: больше срочных — выше; без имени не считаем', () => {
    const people = findingPeople([
      finding({ who: 'Шукрона', level: 'MEDIUM' }),
      finding({ who: 'Шукрона', level: 'LOW' }),
      finding({ who: 'Шукрона', level: 'LOW' }),
      finding({ who: 'Ибодат', level: 'HIGH' }),
      finding({ who: null, level: 'HIGH' }),
    ]);
    expect(people).toEqual([
      { who: 'Ибодат', levels: [1, 0, 0], total: 1 },
      { who: 'Шукрона', levels: [0, 1, 2], total: 3 },
    ]);
  });
});

describe('итоги', () => {
  const t = (over: Partial<PeriodTotals> = {}): PeriodTotals => ({
    revenue: 1000,
    cleaners: 300,
    cleanersAccrued: 300,
    staffPay: 0,
    expenses: 100,
    ownerExpenses: 0,
    bookTotal: 100,
    net: 319,
    paidOrders: 1,
    average: 1000,
    leads: 4,
    conversion: 25,
    rejected: 0,
    discounts: 0,
    extras: 0,
    ...over,
  });
  const get = (label: string, totals: PeriodTotals) =>
    HOME_METRICS.find((m) => m.label === label)!.get(totals);

  it('14 строк, как плитки на экране', () => {
    expect(HOME_METRICS).toHaveLength(14);
  });

  it('рентабельность — чистый доход к выручке; без выручки — ноль, а не деление на ноль', () => {
    expect(get('Рентабельность', t())).toBeCloseTo(0.319);
    expect(get('Рентабельность', t({ revenue: 0, net: -100 }))).toBe(0);
  });

  it('конверсия — долей единицы', () => {
    expect(get('Конверсия в оплату', t())).toBe(0.25);
  });

  it('период в шапке', () => {
    expect(periodText(facts({ from: null, to: null }))).toBe('всё время');
    expect(periodText(facts({ from: '2026-11-01', to: '2026-11-30' }))).toBe('01.11.2026 — 30.11.2026');
    expect(periodText(facts({ from: '2026-11-01', to: null }))).toBe('01.11.2026 — сегодня');
  });
});
