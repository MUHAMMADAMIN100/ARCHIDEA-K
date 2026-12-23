import { PeriodTotals } from './sheets';
import {
  cardDelta,
  chartSeries,
  DayRow,
  deltaOf,
  dynamicsOf,
  HOME_METRICS,
  KEY_CARDS,
  MINUS,
  money,
  NBSP,
  netOf,
  percent,
  periodText,
} from './summary';
import { expense, facts, order } from './test-facts';

const row = (key: string, revenue: number, over: Partial<DayRow> = {}): DayRow => ({
  key,
  revenue,
  cleaners: 0,
  book: 0,
  ...over,
});

const totals = (over: Partial<PeriodTotals> = {}): PeriodTotals => ({
  revenue: 1000,
  cleaners: 300,
  staffPay: 0,
  expenses: 100,
  ownerExpenses: 0,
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

const metric = (label: string) => HOME_METRICS.find((m) => m.label === label)!;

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
    expect(s.points.every((p) => p.revenue === 0 && p.net === 0)).toBe(true);
  });

  it('чистый доход — как на экране: выручка минус клинеры минус книга расходов', () => {
    const f = facts({
      orders: [order({ price: 2500, staffPay: 330, guestPay: 70 })],
      entries: [expense({ amount: 100 })],
    });
    const { rows } = dynamicsOf(f);
    expect(rows.reduce((a, r) => a + netOf(r), 0)).toBe(2500 - 330 - 70 - 100);
  });

  it('неоплаченный заказ в выручку графика не попадает', () => {
    const f = facts({ orders: [order({ inRevenue: false, price: 9999 })] });
    const { rows } = dynamicsOf(f);
    expect(rows.reduce((a, r) => a + r.revenue, 0)).toBe(0);
  });
});

describe('итоги', () => {
  const get = (label: string, t: PeriodTotals) => metric(label).get(t);

  it('14 строк, как плитки на экране', () => {
    expect(HOME_METRICS.map((m) => m.label)).toEqual([
      'Выручка',
      'ЗП клинеров',
      'ЗП и премии сотрудников',
      'Все расходы',
      'Расходы Анисы',
      'Чистый доход',
      'Рентабельность',
      'Оплаченных заказов',
      'Средний чек',
      'Всего обращений',
      'Конверсия в оплату',
      'Отказы',
      'Скидки',
      'Доп. услуги',
    ]);
  });

  it('рентабельность — чистый доход к выручке; без выручки — ноль, а не деление на ноль', () => {
    expect(get('Рентабельность', totals())).toBeCloseTo(0.319);
    expect(get('Рентабельность', totals({ revenue: 0, net: -100 }))).toBe(0);
  });

  it('конверсия — долей единицы', () => {
    expect(get('Конверсия в оплату', totals())).toBe(0.25);
  });

  it('четыре карточки — выручка, чистый доход, рентабельность, оплаченные заказы', () => {
    expect(KEY_CARDS.map((c) => [c.metric.label, c.unit])).toEqual([
      ['Выручка', 'сомони'],
      ['Чистый доход', 'сомони'],
      ['Рентабельность', 'от выручки'],
      ['Оплаченных заказов', 'за период'],
    ]);
  });

  it('период в шапке', () => {
    expect(periodText({ from: null, to: null })).toBe('всё время');
    expect(periodText({ from: '2026-11-01', to: '2026-11-30' })).toBe('01.11.2026 — 30.11.2026');
    expect(periodText({ from: '2026-11-01', to: null })).toBe('01.11.2026 — сегодня');
    expect(periodText({ from: null, to: '2026-11-30' })).toBe('начало — 30.11.2026');
  });
});

describe('числа — по-русски', () => {
  it('деньги: пробел между разрядами, настоящий минус', () => {
    expect(money(1234567)).toBe(`1${NBSP}234${NBSP}567`);
    expect(money(-3200)).toBe(`${MINUS}3${NBSP}200`);
    expect(money(0)).toBe('0');
    expect(money(99.6)).toBe('100');
  });

  it('проценты — с запятой', () => {
    expect(percent(0.319)).toBe(`31,9${NBSP}%`);
    expect(percent(-0.033)).toBe(`${MINUS}3,3${NBSP}%`);
  });
});

describe('изменение к прошлому периоду', () => {
  it('цвет по смыслу: рост выручки хорошо, рост расходов плохо, зарплата без оценки', () => {
    expect(deltaOf(metric('Выручка'), 98450, 87300)).toEqual({
      text: `▲ +11${NBSP}150 (+12,8${NBSP}%)`,
      short: `▲ +12,8${NBSP}%`,
      tone: 'good',
    });
    expect(deltaOf(metric('Все расходы'), 200, 100).tone).toBe('bad');
    expect(deltaOf(metric('Все расходы'), 100, 200).tone).toBe('good');
    expect(deltaOf(metric('ЗП клинеров'), 200, 100).tone).toBe('neutral');
    expect(deltaOf(metric('Выручка'), 5, 5).text).toBe('без изменений');
  });

  it('проценты меняются в пунктах, а с нуля — без «бесконечных» процентов', () => {
    expect(deltaOf(metric('Рентабельность'), 0.319, 0.2).text).toBe(`▲ +11,9${NBSP}п.п.`);
    expect(deltaOf(metric('Выручка'), 500, 0).text).toBe('▲ +500');
  });

  it('подпись в карточке', () => {
    const revenue = metric('Выручка');
    expect(cardDelta(revenue, totals(), null)).toEqual({ text: 'без сравнения', tone: 'neutral' });
    expect(cardDelta(revenue, totals(), totals())).toEqual({ text: 'без изменений', tone: 'neutral' });
    expect(cardDelta(revenue, totals({ revenue: 1500 }), totals())).toEqual({
      text: `▲ +50,0${NBSP}% к прошлому`,
      tone: 'good',
    });
    expect(cardDelta(metric('Чистый доход'), totals({ net: -100 }), totals()).tone).toBe('bad');
  });
});
