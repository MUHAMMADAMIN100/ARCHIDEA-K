import { PeriodTotals } from './sheets';
import {
  cardDelta,
  chartSeries,
  MAX_POINTS,
  deltaOf,
  dynamicsOf,
  HOME_METRICS,
  KEY_CARDS,
  MINUS,
  money,
  monthYearOf,
  NBSP,
  netOf,
  percent,
  periodText,
} from './summary';
import { expense, facts, order } from './test-facts';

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

describe('график: выручка, расходы, чистый доход', () => {
  /** Оплаченный заказ: сколько пришло и сколько начислено клинерам */
  const paid = (closedDay: string | null, price: number, staffPay = 0) =>
    order({ id: `${closedDay}-${price}`, closedDay, price, staffPay });
  const labels = (f: Parameters<typeof facts>[0]) =>
    chartSeries(facts(f)).points.map((p) => p.short.join(' ').replace(/\u00a0/g, ' '));

  it('месяц — по неделям, числа месяца подписаны словами', () => {
    const f = { from: '2026-11-01', to: '2026-11-30', today: '2026-12-23' };
    expect(chartSeries(facts(f)).unit).toBe('week');
    expect(labels(f)).toEqual(['1–7 ноя', '8–14 ноя', '15–21 ноя', '22–28 ноя', '29–30 ноя']);
  });

  it('идущий месяц: дней, которые не наступили, нет, неделя помечена как идущая', () => {
    const f = { from: '2026-12-01', to: '2026-12-31', today: '2026-12-23' };
    expect(labels(f)).toEqual(['1–7 дек', '8–14 дек', '15–21 дек', '22–23 дек']);
    expect(chartSeries(facts(f)).points.map((p) => p.running)).toEqual([false, false, false, true]);
  });

  it('до двух недель — по дням, сегодняшний день помечен', () => {
    const f = { from: '2026-11-28', to: '2026-12-11', today: '2026-12-02' };
    const s = chartSeries(facts(f));
    expect(s.unit).toBe('day');
    expect(labels(f)).toEqual(['28 ноя', '29 ноя', '30 ноя', '1 дек', '2 дек']);
    expect(s.points.map((p) => p.running)).toEqual([false, false, false, false, true]);
  });

  it('пятнадцать дней — уже по неделям', () => {
    const f = { from: '2026-10-28', to: '2026-11-11', today: '2026-12-02' };
    expect(labels(f)).toEqual(['28 окт – 3 ноя', '4–10 ноя', '11 ноя']);
  });

  it('год — по месяцам, до текущего', () => {
    const f = { from: '2026-01-01', to: '2026-12-31', today: '2026-06-10' };
    const s = chartSeries(facts(f));
    expect(s.unit).toBe('month');
    expect(labels(f)).toEqual(['янв', 'фев', 'мар', 'апр', 'май', 'июн']);
    expect(s.points[5].running).toBe(true);
    expect(s.points[4].running).toBe(false);
  });

  it('период с середины месяца — подписаны его настоящие дни', () => {
    const f = { from: '2026-08-15', to: '2026-11-20', today: '2026-12-02' };
    expect(labels(f)).toEqual(['15–31 авг', 'сен', 'окт', '1–20 ноя']);
  });

  it('всё время — с первой записи до текущего месяца, пустые месяцы на месте', () => {
    const f = facts({
      from: null,
      to: null,
      today: '2026-12-01',
      orders: [paid('2026-06-10', 1000), paid('2026-09-05', 3000)],
      entries: [expense({ day: '2026-09-07', amount: 500 })],
    });
    const s = chartSeries(f);
    expect(s.unit).toBe('month');
    expect(s.points.map((p) => p.short[0])).toEqual([
      'июн',
      'июл',
      'авг',
      'сен',
      'окт',
      'ноя',
      'дек',
    ]);
    expect(s.points[1]).toMatchObject({ revenue: 0, net: 0 });
    expect(s.points[3]).toMatchObject({ revenue: 3000, net: 2500 });
    expect(s.points.map((p) => p.running)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it('два календарных года — год написан целиком, а не «ноя 25»', () => {
    const f = { from: '2025-11-01', to: '2026-02-28', today: '2026-12-02' };
    expect(labels(f)).toEqual(['ноя 2025', 'дек 2025', 'янв 2026', 'фев 2026']);
  });

  it('полные имена месяцев — в нужном падеже', () => {
    const full = (f: Parameters<typeof facts>[0]) =>
      chartSeries(facts(f)).points.map((p) => p.label.join(' ').replace(/\u00a0/g, ' '));
    const today = '2026-12-23';
    expect(full({ from: '2026-10-28', to: '2026-11-11', today })).toEqual([
      '28 октября – 3 ноября',
      '4–10 ноября',
      '11 ноября',
    ]);
    expect(full({ from: '2026-08-15', to: '2026-12-31', today })).toEqual([
      '15–31 августа',
      'сентябрь',
      'октябрь',
      'ноябрь',
      'декабрь',
    ]);
  });

  it('год, а работа началась в сентябре — пустые месяцы в начале пропущены и названы', () => {
    const f = facts({
      from: '2026-01-01',
      to: '2026-12-31',
      today: '2026-12-23',
      orders: [paid('2026-09-03', 1000), paid('2026-11-05', 2000)],
    });
    const s = chartSeries(f);
    // октябрь пустой, но он внутри — остаётся нулём
    expect(s.points.map((p) => [p.label[0], p.revenue])).toEqual([
      ['сентябрь', 1000],
      ['октябрь', 0],
      ['ноябрь', 2000],
      ['декабрь', 0],
    ]);
    expect(s.emptyBefore).toBe('2026-09-01');
    expect(monthYearOf(s.emptyBefore!)).toBe('сентября 2026');
  });

  it('пустую первую неделю месяца не прячем: это ответ, а не «ещё не работали»', () => {
    const f = facts({
      from: '2026-11-01',
      to: '2026-11-30',
      today: '2026-12-23',
      orders: [paid('2026-11-20', 1000)],
    });
    expect(chartSeries(f).points.map((p) => p.revenue)).toEqual([0, 0, 1000, 0, 0]);
    expect(chartSeries(f).emptyBefore).toBeNull();
  });

  it('несколько лет — кварталы месяцами, дальше годы; столбиков не больше 14', () => {
    const three = { from: '2024-01-01', to: '2026-12-31', today: '2026-12-23' };
    expect(chartSeries(facts(three)).unit).toBe('quarter');
    expect(labels(three)).toHaveLength(12);
    expect(labels(three)[0]).toBe('янв–мар 2024');
    const five = { from: '2022-05-01', to: '2026-12-31', today: '2026-12-23' };
    expect(chartSeries(facts(five)).unit).toBe('year');
    expect(labels(five)).toEqual(['2022 май–дек', '2023', '2024', '2025', '2026']);
  });

  it('любая длина периода: столбиков от 1 до 14, без дыр и наложений, деньги не теряются', () => {
    const start = Date.parse('2022-01-17T00:00:00Z');
    const at = (n: number) => new Date(start + n * 86_400_000).toISOString().slice(0, 10);
    for (let days = 1; days <= 1700; days += days < 130 ? 1 : 13) {
      const to = at(days - 1);
      const f = facts({
        from: at(0),
        to,
        today: '2026-12-23',
        orders: Array.from({ length: days }, (_, i) => paid(at(i), 100 + i, 30)),
      });
      const { points } = chartSeries(f);
      expect(points.length).toBeGreaterThan(0);
      expect(points.length).toBeLessThanOrEqual(MAX_POINTS);
      expect(points[0].from).toBe(at(0));
      expect(points[points.length - 1].to).toBe(to);
      points.slice(1).forEach((p, i) => {
        expect(Date.parse(p.from) - Date.parse(points[i].to)).toBe(86_400_000);
      });
      const want = f.orders.reduce((a, o) => a + o.price, 0);
      expect(points.reduce((a, p) => a + p.revenue, 0)).toBe(want);
      expect(points.reduce((a, p) => a + p.net, 0)).toBe(want - 30 * days);
      expect(points.reduce((a, p) => a + p.spent, 0)).toBe(30 * days);
    }
  });

  it('«осталось» — как карточка «Чистый доход»: минус начисления клинерам и минус вся книга', () => {
    const f = facts({
      from: '2026-11-01',
      to: '2026-11-30',
      orders: [order({ closedDay: '2026-11-10', price: 2500, staffPay: 330, guestPay: 70 })],
      entries: [
        expense({ day: '2026-11-12', amount: 100 }),
        expense({ day: '2026-11-25', amount: 900 }),
      ],
    });
    expect(chartSeries(f).points.map((p) => p.net)).toEqual([0, 2000, 0, -900, 0]);
    // линия расходов: и начисления клинерам, и вся книга; выручка − расходы = чистый доход
    expect(chartSeries(f).points.map((p) => p.spent)).toEqual([0, 500, 0, 900, 0]);
    expect(dynamicsOf(f).reduce((a, r) => a + netOf(r), 0)).toBe(2500 - 330 - 70 - 1000);
  });

  it('расход датой вперёд не теряется — график дотягивается до него', () => {
    const f = facts({
      from: '2026-12-01',
      to: '2026-12-31',
      today: '2026-12-10',
      entries: [expense({ day: '2026-12-25', amount: 700 })],
    });
    const { points } = chartSeries(f);
    expect(points[points.length - 1]).toMatchObject({
      to: '2026-12-25',
      net: -700,
      running: false,
    });
  });

  it('оплаченный заказ без даты оплаты — отдельно, не на оси времени', () => {
    const s = chartSeries(
      facts({
        from: null,
        to: null,
        today: '2026-12-01',
        orders: [paid(null, 999), paid('2026-12-01', 5)],
      }),
    );
    expect(s.points.map((p) => p.revenue)).toEqual([5]);
    expect(s.undated).toEqual({ revenue: 999, net: 999 });
  });

  it('записей нет совсем или период ещё не начался — пустой график, без ошибки', () => {
    expect(chartSeries(facts({ from: null, to: null })).points).toEqual([]);
    expect(
      chartSeries(facts({ from: '2027-01-01', to: '2027-01-31', today: '2026-12-23' })).points,
    ).toEqual([]);
  });

  it('неоплаченный заказ в выручку графика не попадает', () => {
    const f = facts({ orders: [order({ inRevenue: false, price: 9999 })] });
    expect(chartSeries(f).points.every((p) => p.revenue === 0)).toBe(true);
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
    expect(cardDelta(revenue, totals(), totals())).toEqual({
      text: 'без изменений',
      tone: 'neutral',
    });
    expect(cardDelta(revenue, totals({ revenue: 1500 }), totals())).toEqual({
      text: `▲ +50,0${NBSP}% к прошлому`,
      tone: 'good',
    });
    expect(cardDelta(metric('Чистый доход'), totals({ net: -100 }), totals()).tone).toBe('bad');
  });
});
