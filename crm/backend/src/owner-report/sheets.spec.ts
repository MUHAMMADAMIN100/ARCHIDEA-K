import { Workbook, Worksheet } from 'exceljs';
import { buildReport, PeriodTotals, ReportInput, reportFileName } from './sheets';
import { NBSP } from './summary';

const totals = (over: Partial<PeriodTotals> = {}): PeriodTotals => ({
  revenue: 96000,
  cleaners: 0,
  staffPay: 3000,
  expenses: 7000,
  ownerExpenses: 1050,
  net: 84950,
  paidOrders: 23,
  average: 4174,
  leads: 25,
  conversion: 88,
  rejected: 3,
  discounts: 2100,
  extras: 0,
  ...over,
});

const LAST_MONTH = totals({
  revenue: 67900,
  expenses: 8850,
  ownerExpenses: 2950,
  net: 53100,
  paidOrders: 20,
  average: 3395,
  leads: 23,
  conversion: 91,
  rejected: 1,
  discounts: 1100,
});

async function build(over: Partial<ReportInput> = {}): Promise<Workbook> {
  const input: ReportInput = {
    from: '2026-11-01',
    to: '2026-11-30',
    current: totals(),
    previous: LAST_MONTH,
    compared: { from: '2026-10-01', to: '2026-10-31', partial: false },
    createdAt: new Date('2026-12-23T10:03:00.000Z'),
    ...over,
  };
  const copy = new Workbook();
  await copy.xlsx.load((await buildReport(input)) as any);
  return copy;
}

const home = (wb: Workbook) => wb.getWorksheet('Главное') as Worksheet;

/** Номер строки, где в первом столбце стоит этот текст */
function rowOf(ws: Worksheet, text: string): number {
  for (let i = 1; i <= ws.rowCount; i++) if (ws.getCell(i, 1).value === text) return i;
  throw new Error(`нет строки «${text}»`);
}

/** Строка таблицы «Итоги»: значения столбцов B…E */
function line(ws: Worksheet, label: string) {
  const r = rowOf(ws, label);
  return [2, 3, 4, 5].map((c) => ws.getCell(r, c));
}

const allText = (ws: Worksheet) => {
  const out: string[] = [];
  ws.eachRow((r) => r.eachCell((c) => out.push(String(c.value))));
  return out.join('\n');
};

describe('Excel — один лист итогов', () => {
  it('в книге только лист «Главное»', async () => {
    const wb = await build();
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Главное']);
  });

  it('шапка: название, период, сравнение и дата создания', async () => {
    const ws = home(await build());
    expect(ws.getCell('A1').value).toBe('Отчёт основателя — Archidea Cleaning');
    expect(ws.getCell('A2').value).toBe('Период: 01.11.2026 — 30.11.2026');
    expect(String(ws.getCell('A3').value)).toBe('Сравнение с периодом 01.10.2026 — 31.10.2026.');
    expect(String(ws.getCell('A4').value)).toContain('Отчёт создан 23.12.2026 15:03');
  });

  it('четыре карточки — настоящие числа и изменение к прошлому', async () => {
    const ws = home(await build());
    const r = rowOf(ws, 'ВЫРУЧКА');
    expect([1, 2, 3, 4].map((c) => ws.getCell(r, c).value)).toEqual([
      'ВЫРУЧКА',
      'ЧИСТЫЙ ДОХОД',
      'РЕНТАБЕЛЬНОСТЬ',
      'ОПЛАЧЕННЫХ ЗАКАЗОВ',
    ]);
    expect(ws.getCell(r + 1, 1).value).toBe(96000);
    expect(ws.getCell(r + 1, 2).value).toBe(84950);
    expect(ws.getCell(r + 1, 3).value).toBeCloseTo(84950 / 96000);
    expect(ws.getCell(r + 1, 3).numFmt).toContain('%');
    expect(ws.getCell(r + 1, 4).value).toBe(23);
    expect(ws.getCell(r + 2, 1).value).toBe('сомони');
    expect(ws.getCell(r + 3, 1).value).toBe(`▲ +41,4${NBSP}% к прошлому`);
    expect(ws.getCell(r + 3, 3).value).toBe(`▲ +10,3${NBSP}п.п. к прошлому`);
  });

  it('итоги — все 14 показателей, со сравнением', async () => {
    const ws = home(await build());
    const head = rowOf(ws, 'Показатель');
    expect([1, 2, 3, 4, 5].map((c) => ws.getCell(head, c).value)).toEqual([
      'Показатель',
      'За период',
      'Прошлый период',
      'Изменение',
      'Изменение, %',
    ]);
    const labels = Array.from({ length: 14 }, (_, i) => ws.getCell(head + 1 + i, 1).value);
    expect(labels).toEqual([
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
    const [now, was, diff, pct] = line(ws, 'Выручка');
    expect([now.value, was.value, diff.value]).toEqual([96000, 67900, 28100]);
    expect(pct.value).toBeCloseTo(28100 / 67900);
  });

  it('у процентов изменение — в пунктах, без «процента от процента»', async () => {
    const ws = home(await build());
    const [now, was, diff, pct] = line(ws, 'Конверсия в оплату');
    expect([now.value, was.value]).toEqual([0.88, 0.91]);
    expect(diff.value).toBe(-3);
    expect(diff.numFmt).toContain('п.п.');
    expect(pct.value).toBe('—');
  });

  it('цвет изменения — по смыслу: меньше расходов — зелёный, больше отказов — красный', async () => {
    const ws = home(await build());
    const green = 'FF2E7D32';
    const red = 'FFC62828';
    expect(line(ws, 'Все расходы')[2].font?.color?.argb).toBe(green);
    expect(line(ws, 'Все расходы')[2].value).toBe(-1850);
    expect(line(ws, 'Отказы')[2].font?.color?.argb).toBe(red);
    expect(line(ws, 'Выручка')[2].font?.color?.argb).toBe(green);
    // формат без автоматического красного: иначе снижение расходов покрасилось бы в красный
    expect(line(ws, 'Все расходы')[2].numFmt).not.toContain('[Red]');
  });

  it('за всё время сравнения нет — так и сказано, столбцов сравнения нет', async () => {
    const ws = home(await build({ from: null, to: null, previous: null, compared: null }));
    expect(ws.getCell('A2').value).toBe('Период: всё время');
    expect(String(ws.getCell('A3').value)).toContain('Сравнения нет');
    const head = rowOf(ws, 'Показатель');
    expect(ws.getCell(head, 2).value).toBe('За период');
    expect(ws.getCell(head, 3).value).toBeNull();
    expect(ws.getCell(rowOf(ws, 'ВЫРУЧКА') + 3, 1).value).toBe('без сравнения');
  });

  it('незаконченный период — сказано, что сравниваются одинаковые дни', async () => {
    const ws = home(
      await build({ to: null, compared: { from: '2026-10-01', to: '2026-10-22', partial: true } }),
    );
    expect(String(ws.getCell('A3').value)).toContain('взято столько же дней');
  });

  it('пустой период открывается, нули — нулями', async () => {
    const zero = totals({
      revenue: 0,
      staffPay: 0,
      expenses: 0,
      ownerExpenses: 0,
      net: 0,
      paidOrders: 0,
      average: 0,
      leads: 0,
      conversion: 0,
      rejected: 0,
      discounts: 0,
    });
    const ws = home(await build({ current: zero, previous: zero }));
    expect(line(ws, 'Выручка')[0].value).toBe(0);
    expect(line(ws, 'Рентабельность')[0].value).toBe(0);
    expect(ws.getCell(rowOf(ws, 'ВЫРУЧКА') + 3, 1).value).toBe('без изменений');
  });

  it('убыток — отрицательным числом, красным форматом', async () => {
    const ws = home(await build({ current: totals({ net: -3200 }) }));
    const [net] = line(ws, 'Чистый доход');
    expect(net.value).toBe(-3200);
    expect(net.numFmt).toContain('[Red]');
  });

  it('в файле нет заказов, клиентов и телефонов', async () => {
    const text = allText(home(await build()));
    expect(text).not.toMatch(/\+992|Телефон|Клиент|Проверить/);
  });
});

describe('имя файла', () => {
  const at = new Date('2026-12-23T10:03:00.000Z');
  it('за период и за всё время', () => {
    expect(reportFileName('2026-11-01', '2026-11-30', at)).toBe('Отчёт Archidea 01.11.2026-30.11.2026.xlsx');
    expect(reportFileName(undefined, undefined, at, 'pdf')).toBe('Отчёт Archidea за всё время (23.12.2026).pdf');
    expect(reportFileName('2026-12-01', undefined, at, 'pdf')).toBe('Отчёт Archidea 01.12.2026-23.12.2026.pdf');
  });
});
