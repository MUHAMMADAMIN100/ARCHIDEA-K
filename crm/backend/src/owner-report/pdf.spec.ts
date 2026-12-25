import { Facts } from './facts';
import { buildPdf, compact, PdfInput } from './pdf';
import { PeriodTotals } from './sheets';
import { MINUS, NBSP } from './summary';
import { expense, facts, lead, order, payment } from './test-facts';

const totals = (over: Partial<PeriodTotals> = {}): PeriodTotals => ({
  revenue: 2500,
  cleaners: 330,
  staffPay: 0,
  expenses: 100,
  ownerExpenses: 0,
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

function input(f: Partial<Facts> = {}, over: Partial<PdfInput> = {}): PdfInput {
  const data = facts(f);
  return {
    from: data.from,
    to: data.to,
    facts: data,
    current: totals(),
    previous: totals({ revenue: 2000, net: 2300 }),
    compared: { from: '2026-10-01', to: '2026-10-31', partial: false },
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
  // логотип
  expect(pdf.toString('latin1')).toContain('/Subtype /Image');
}

describe('PDF-отчёт — одна страница итогов', () => {
  const honest: Partial<Facts> = {
    orders: [order({ staffPay: 330, profit: 2170 }), lead()],
    payments: [payment()],
    entries: [expense()],
  };

  it('месяц со сравнением', async () => {
    const pdf = await buildPdf(input(honest));
    expectValidPdf(pdf);
    expect(pages(pdf)).toBe(1);
  });

  it('за всё время, без сравнения', async () => {
    const pdf = await buildPdf(
      input({ ...honest, from: null, to: null }, { previous: null, compared: null }),
    );
    expectValidPdf(pdf);
    expect(pages(pdf)).toBe(1);
  });

  it('пустой период: ни заказов, ни расходов', async () => {
    const zero = totals({
      revenue: 0,
      cleaners: 0,
      expenses: 0,
      net: 0,
      paidOrders: 0,
      average: 0,
      leads: 0,
      conversion: 0,
    });
    const pdf = await buildPdf(
      input({ from: '2026-12-20', to: '2026-12-22' }, { current: zero, previous: zero }),
    );
    expectValidPdf(pdf);
    expect(pages(pdf)).toBe(1);
  });

  it('убыток, миллиарды и пять лет по годам — всё равно одна страница', async () => {
    const orders = Array.from({ length: 60 }, (_, i) => {
      const day = `${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-15`;
      return order({
        id: `o${i}`,
        closedDay: day,
        day,
        price: 1_000_000_000 + i,
        staffPay: 2_000_000_000,
      });
    });
    const pdf = await buildPdf(
      input(
        { from: '2022-01-01', to: '2026-12-31', orders },
        {
          current: totals({ revenue: 98_765_432_101, net: -12_345_678_901, average: 1_234_567 }),
          previous: totals({ revenue: 0, net: 0 }),
        },
      ),
    );
    expectValidPdf(pdf);
    expect(pages(pdf)).toBe(1);
  });

  it('самый тесный график: 14 дней, большие суммы, минусы, заказ без даты', async () => {
    const orders = Array.from({ length: 14 }, (_, i) => {
      const day = `2026-11-${String(i + 1).padStart(2, '0')}`;
      return order({
        id: `d${i}`,
        day,
        closedDay: day,
        price: 1_234_567 * (i + 1),
        staffPay: i % 2 ? 99_999_999 : 0,
      });
    });
    orders.push(order({ id: 'none', closedDay: null }));
    const pdf = await buildPdf(
      input({ from: '2026-11-01', to: '2026-11-14', today: '2026-11-14', orders }),
    );
    expectValidPdf(pdf);
    expect(pages(pdf)).toBe(1);
  });

  it('одна точка, одни расходы, расходов нет совсем — график рисуется, страница одна', async () => {
    const day = '2026-11-10';
    const cases: Partial<Facts>[] = [
      // один день: линий нет, только точки
      { from: day, to: day, today: day, orders: [order({ closedDay: day })] },
      // выручки нет — чистый доход ниже нуля на всём графике
      { from: '2026-11-01', to: '2026-11-30', entries: [expense({ day })] },
      // выручка и чистый доход совпадают
      { from: '2026-11-01', to: '2026-11-30', orders: [order({ closedDay: day, staffPay: 0 })] },
    ];
    for (const f of cases) {
      const pdf = await buildPdf(input({ orders: [], entries: [], ...f }));
      expectValidPdf(pdf);
      expect(pages(pdf)).toBe(1);
    }
  });

  it('незаконченный период и сравнение с неполным прошлым', async () => {
    const pdf = await buildPdf(
      input(
        { ...honest, from: '2026-11-25', to: null },
        { compared: { from: '2026-11-18', to: '2026-11-24', partial: true } },
      ),
    );
    expectValidPdf(pdf);
    expect(pages(pdf)).toBe(1);
  });
});

describe('короткие суммы', () => {
  it('коротко: тыс., млн, млрд', () => {
    expect(compact(62_400)).toBe(`62,4${NBSP}тыс.`);
    expect(compact(1_200_000)).toBe(`1,2${NBSP}млн`);
    expect(compact(1_234_567_890)).toBe(`1,2${NBSP}млрд`);
    expect(compact(-5000)).toBe(`${MINUS}5${NBSP}тыс.`);
    expect(compact(0)).toBe('0');
  });
});
