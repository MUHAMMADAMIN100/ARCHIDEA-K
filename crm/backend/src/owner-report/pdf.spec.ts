import { runChecks } from './checks';
import { Facts, Finding } from './facts';
import { buildPdf, compact, deltaOf, money, percent } from './pdf';
import { PeriodTotals, ReportInput } from './sheets';
import { HOME_METRICS } from './summary';
import { expense, facts, lead, order, payment } from './test-facts';

const NBSP = '\u00a0';
const MINUS = '\u2212';

const totals = (over: Partial<PeriodTotals> = {}): PeriodTotals => ({
  revenue: 2500,
  cleaners: 330,
  cleanersAccrued: 330,
  staffPay: 0,
  expenses: 100,
  ownerExpenses: 0,
  bookTotal: 100,
  net: 2070,
  paidOrders: 1,
  average: 2500,
  leads: 2,
  conversion: 50,
  rejected: 0,
  discounts: 0,
  extras: 0,
  ...over,
});

function input(f: Partial<Facts> = {}, over: Partial<ReportInput> = {}): ReportInput {
  const data = facts(f);
  return {
    facts: data,
    findings: runChecks(data),
    current: totals(),
    previous: totals({ revenue: 2000, net: 2300 }),
    compared: { from: '2026-10-01', to: '2026-10-31', partial: false },
    categories: [{ label: 'Транспорт', amount: 100, previous: 50 }],
    extras: [],
    crmUrl: 'https://crm.example',
    historyFrom: '2026-10-17',
    createdAt: new Date('2026-12-01T05:00:00.000Z'),
    ...over,
  };
}

/** Число страниц — по словарям страниц, они в pdfkit не сжаты */
const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;

function expectValidPdf(pdf: Buffer) {
  expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect(pdf.subarray(-6).toString('latin1')).toContain('%%EOF');
  // шрифт вшит: файл одинаково выглядит на любом телефоне и при печати
  expect(pdf.toString('latin1')).toContain('/FontFile2');
  expect(pdf.toString('latin1')).toMatch(/\/BaseFont \/[A-Z]{6}\+Inter/);
}

describe('PDF-отчёт', () => {
  const honest: Partial<Facts> = {
    orders: [order({ staffPay: 330, profit: 2170 }), lead()],
    payments: [payment()],
    entries: [expense()],
  };

  it('обычный месяц со сравнением — открывается, шрифт и логотип на месте', async () => {
    const pdf = await buildPdf(input(honest));
    expectValidPdf(pdf);
    expect(pdf.toString('latin1')).toContain('/Subtype /Image');
    expect(pages(pdf)).toBeGreaterThanOrEqual(1);
    expect(pages(pdf)).toBeLessThanOrEqual(3);
  });

  it('за всё время, без сравнения', async () => {
    const pdf = await buildPdf(
      input({ ...honest, from: null, to: null }, { previous: null, compared: null }),
    );
    expectValidPdf(pdf);
  });

  it('пустой период: ни заказов, ни расходов, ни отметок — одна аккуратная страница', async () => {
    const zero = totals({
      revenue: 0,
      cleaners: 0,
      cleanersAccrued: 0,
      expenses: 0,
      bookTotal: 0,
      net: 0,
      paidOrders: 0,
      average: 0,
      leads: 0,
      conversion: 0,
    });
    const pdf = await buildPdf(
      input(
        { from: '2026-12-20', to: '2026-12-22' },
        { findings: [], categories: [], current: zero, previous: zero },
      ),
    );
    expectValidPdf(pdf);
    expect(pages(pdf)).toBe(1);
  });

  it('убыток, миллиарды, сотни отметок и длинные названия — без ошибки, страниц в меру', async () => {
    const many: Finding[] = Array.from({ length: 400 }, (_, i) => ({
      level: (['HIGH', 'MEDIUM', 'LOW'] as const)[i % 3],
      topic: 'Очень длинное название раздела проверки',
      title: `Вид ${i % 60}: очень длинное название, которое не помещается в одну строку таблицы`,
      details: '',
      amount: i % 5 ? i * 1_000_003 : null,
      who: i % 7 ? `Сотрудник с длинным именем и фамилией ${i % 25}` : null,
      day: '2026-11-10',
      subject: null,
      phone: null,
      orderId: null,
      howTo: '',
    }));
    const pdf = await buildPdf(
      input(
        { from: '2022-01-01', to: '2026-12-31' },
        {
          findings: many,
          current: totals({ revenue: 98_765_432_101, net: -12_345_678_901, average: 1_234_567 }),
          previous: totals({ revenue: 0, net: 0 }),
          categories: Array.from({ length: 30 }, (_, i) => ({
            label: `Статья расходов ${i} с очень длинным названием`,
            amount: (30 - i) * 1_000_000,
            previous: i % 2 ? 0 : 500_000,
          })),
        },
      ),
    );
    expectValidPdf(pdf);
    expect(pages(pdf)).toBeGreaterThan(1);
    expect(pages(pdf)).toBeLessThan(12);
  });

  it('незаконченный период и сравнение с неполным прошлым', async () => {
    const pdf = await buildPdf(
      input(
        { ...honest, from: '2026-11-25', to: null },
        { compared: { from: '2026-11-18', to: '2026-11-24', partial: true } },
      ),
    );
    expectValidPdf(pdf);
  });
});

describe('числа в PDF — по-русски', () => {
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

  it('подписи оси — коротко', () => {
    expect(compact(62_400)).toBe(`62,4${NBSP}тыс.`);
    expect(compact(1_200_000)).toBe(`1,2${NBSP}млн`);
    expect(compact(1_234_567_890)).toBe(`1,2${NBSP}млрд`);
    expect(compact(-5000)).toBe(`${MINUS}5${NBSP}тыс.`);
    expect(compact(0)).toBe('0');
  });

  const metric = (label: string) => HOME_METRICS.find((m) => m.label === label)!;

  it('изменение: цвет по смыслу — рост выручки хорошо, рост расходов плохо, зарплата без оценки', () => {
    expect(deltaOf(metric('Выручка'), 98450, 87300)).toEqual({
      text: `▲ +11${NBSP}150 (+12,8${NBSP}%)`,
      short: `▲ +12,8${NBSP}%`,
      tone: 'good',
    });
    expect(deltaOf(metric('Все расходы'), 200, 100).tone).toBe('bad');
    expect(deltaOf(metric('ЗП клинеров'), 200, 100).tone).toBe('neutral');
    expect(deltaOf(metric('Выручка'), 5, 5).text).toBe('без изменений');
  });

  it('проценты меняются в пунктах, а с нуля — без «бесконечных» процентов', () => {
    expect(deltaOf(metric('Рентабельность'), 0.319, 0.2).text).toBe(`▲ +11,9${NBSP}п.п.`);
    expect(deltaOf(metric('Выручка'), 500, 0).text).toBe('▲ +500');
  });
});
