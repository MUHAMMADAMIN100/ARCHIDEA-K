import { Workbook, Worksheet } from 'exceljs';
import { runChecks } from './checks';
import { Facts } from './facts';
import { showValue } from './labels';
import { buildReport, PeriodTotals, ReportInput } from './sheets';
import {
  audit,
  deleted,
  expense,
  facts,
  lead,
  order,
  payment,
  report,
  visit,
} from './test-facts';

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

async function build(f: Partial<Facts> = {}, over: Partial<ReportInput> = {}) {
  const data = facts(f);
  const input: ReportInput = {
    facts: data,
    findings: runChecks(data),
    current: totals(),
    previous: totals({ revenue: 2000, net: 2300 }),
    compared: { from: '2026-10-01', to: '2026-10-31', partial: false },
    categories: [{ label: 'Транспорт', amount: 100, previous: 50 }],
    extras: [{ label: 'Мойка окон', count: 2, amount: 600 }],
    crmUrl: 'https://crm.example',
    historyFrom: '2026-10-17',
    createdAt: new Date('2026-12-01T05:00:00.000Z'),
    ...over,
  };
  const copy = new Workbook();
  await copy.xlsx.load((await buildReport(input)) as any);
  return copy;
}

const honest: Partial<Facts> = {
  orders: [order({ staffPay: 330, profit: 2170 }), lead()],
  payments: [payment()],
  entries: [expense()],
  visits: [visit()],
  reports: [
    report({
      workers: [{ name: 'Зарина', role: 'Бригадир', days: 1, rate: 330, fine: 0, extra: 0 }],
    }),
  ],
};

const sheet = (wb: Workbook, name: string) => wb.getWorksheet(name) as Worksheet;

/** Все непустые строки листа простым текстом */
function lines(ws: Worksheet): string[] {
  const result: string[] = [];
  ws.eachRow((row) => {
    const cells: string[] = [];
    row.eachCell((cell) => {
      const v = cell.value as any;
      cells.push(
        v instanceof Date ? v.toISOString().slice(0, 10) : String(v?.text ?? v?.result ?? v),
      );
    });
    result.push(cells.join(' | '));
  });
  return result;
}

describe('листы отчёта', () => {
  it('все листы на месте, и на каждый ведёт ссылка с «Главного»', async () => {
    const wb = await build(honest);
    const names = wb.worksheets.map((w) => w.name);
    expect(names).toEqual([
      'Главное',
      'Проверить',
      'Динамика',
      'Заказы',
      'Долги',
      'Оплаты',
      'Доходы и расходы',
      'Менеджеры',
      'Потерянные заявки',
      'Клинеры',
      'Выезды',
      'Смены',
      'Штрафы и премии',
      'Ведомости',
      'Услуги и источники',
      'Клиенты',
      'Изменения',
      'Удалённое',
    ]);
    const formulas = new Set<string>();
    sheet(wb, 'Главное').eachRow((row) =>
      row.eachCell((cell) => {
        if (cell.formula) formulas.add(cell.formula);
      }),
    );
    for (const name of names.slice(1)) {
      expect([...formulas]).toContain(`HYPERLINK("#'${name}'!A1","${name}")`);
    }
  });

  it('переходы между листами — функцией Excel, а не внешней ссылкой', async () => {
    // внешнюю ссылку на лист библиотека записывает с ошибкой, и Excel её не открывает
    const wb = await build(honest);
    const outside: string[] = [];
    for (const ws of wb.worksheets) {
      ws.eachRow((row) =>
        row.eachCell((cell) => {
          if (cell.hyperlink && !cell.hyperlink.startsWith('https://')) {
            outside.push(`${ws.name}: ${cell.hyperlink}`);
          }
        }),
      );
    }
    expect(outside).toEqual([]);
  });

  it('файл открывается на «Главном»', async () => {
    const wb = await build(honest);
    expect(wb.views[0]).toMatchObject({ activeTab: 0, firstSheet: 0 });
  });

  it('пустой период тоже открывается', async () => {
    const wb = await build(
      {},
      {
        current: totals({ revenue: 0, cleanersAccrued: 0, bookTotal: 0, net: 0 }),
        categories: [],
        extras: [],
      },
    );
    expect(lines(sheet(wb, 'Проверить')).join('\n')).toContain('Проверять нечего');
    expect(lines(sheet(wb, 'Главное')).join('\n')).not.toContain('Не сходится');
  });
});

describe('главный лист', () => {
  it('видно изменение к прошлому периоду', async () => {
    const all = lines(sheet(await build(honest), 'Главное'));
    expect(all).toContain('Выручка | 2500 | 2000 | 500 | 0.25');
    expect(all).toContain('Чистый доход | 2070 | 2300 | -230 | -0.1');
    expect(all.join('\n')).toContain('01.10.2026 — 31.10.2026');
  });

  it('у процентов разница показана в процентных пунктах', async () => {
    const ws = sheet(
      await build(honest, { previous: totals({ conversion: 40 }) }),
      'Главное',
    );
    let checked = false;
    ws.eachRow((row) => {
      if (row.getCell(1).value !== 'Конверсия в оплату') return;
      checked = true;
      expect(row.getCell(4).value).toBeCloseTo(10);
      expect(row.getCell(4).numFmt).toContain('п.п.');
      expect(row.getCell(2).numFmt).toContain('%');
    });
    expect(checked).toBe(true);
  });

  it('для всего времени сравнения нет, и об этом сказано', async () => {
    const wb = await build(
      { ...honest, from: null, to: null },
      { previous: null, compared: null },
    );
    const all = lines(sheet(wb, 'Главное'));
    expect(all.join('\n')).toContain('Сравнения нет');
    expect(all).toContain('Выручка | 2500');
  });

  it('про незаконченный период сказано, что сравниваются одинаковые дни', async () => {
    const wb = await build(honest, {
      compared: { from: '2026-11-01', to: '2026-11-01', partial: true },
    });
    expect(lines(sheet(wb, 'Главное')).join('\n')).toContain('период ещё не закончился');
  });

  it('итоги листов сверяются с экраном', async () => {
    const ok = lines(sheet(await build(honest), 'Главное'));
    expect(ok.filter((l) => l.endsWith('Сходится'))).toHaveLength(4);

    const bad = lines(
      sheet(await build(honest, { current: totals({ revenue: 9999 }) }), 'Главное'),
    );
    expect(bad.filter((l) => l.includes('Не сходится'))).toEqual([
      'Выручка: лист «Заказы» | 9999 | 2500 | Не сходится: -7499',
    ]);
  });

  it('случаи сложены по названию, с числом и суммой', async () => {
    const wb = await build({
      orders: [
        order({ discount: 100, priceBefore: 2600 }),
        order({ id: 'o2', clientId: 'k2', discount: 300, priceBefore: 2800 }),
      ],
    });
    expect(lines(sheet(wb, 'Главное'))).toContain('Скидка | 2 | 400 | Проверить | Цены и скидки');
  });
});

describe('содержимое листов', () => {
  /** Итог столбца над шапкой */
  function total(ws: Worksheet, title: string): number {
    for (let r = 1; r <= ws.rowCount; r++) {
      for (let c = 1; c <= ws.columnCount; c++) {
        if (ws.getCell(r, c).value === title && r > 1) {
          const v = ws.getCell(r - 1, c).value as any;
          // готовый ноль библиотека не записывает — Excel посчитает его сам
          return typeof v === 'number' ? v : (v?.result ?? 0);
        }
      }
    }
    throw new Error(`нет столбца «${title}»`);
  }

  it('итоги листов равны цифрам экрана', async () => {
    const wb = await build(honest);
    expect(total(sheet(wb, 'Заказы'), 'Выручка')).toBe(2500);
    expect(total(sheet(wb, 'Выезды'), 'Вошло в ЗП клинеров')).toBe(330);
    expect(total(sheet(wb, 'Доходы и расходы'), 'Расход')).toBe(100);
    expect(total(sheet(wb, 'Динамика'), 'Чистый доход')).toBe(2070);
    expect(total(sheet(wb, 'Менеджеры'), 'Выручка')).toBe(2500);
    expect(total(sheet(wb, 'Клиенты'), 'Выручка')).toBe(2500);
  });

  it('в «Заказах» только выбранный период, а старый долг — на листе «Долги»', async () => {
    const old = lead({
      id: 'old',
      clientName: 'Старый должник',
      stage: 'DONE',
      day: '2026-10-01',
      cleaningStart: '2026-10-05',
      cleaningEnd: '2026-10-05',
      inFunnel: false,
      debt: 700,
    });
    const wb = await build({ ...honest, orders: [...(honest.orders ?? []), old] });
    expect(lines(sheet(wb, 'Заказы')).join('\n')).not.toContain('Старый должник');
    expect(lines(sheet(wb, 'Долги')).join('\n')).toContain('Старый должник');
    expect(total(sheet(wb, 'Долги'), 'Долг')).toBe(700);
  });

  it('у неоплаченного заказа нет выручки и прибыли', async () => {
    const ws = sheet(await build({ orders: [lead()] }), 'Заказы');
    expect(total(ws, 'Выручка')).toBe(0);
    expect(total(ws, 'Прибыль')).toBe(0);
    expect(total(ws, 'Осталось оплатить')).toBe(2500);
  });

  it('потерянные заявки — это отказы и заявки без движения', async () => {
    const wb = await build({
      orders: [
        lead({ id: 'a', clientName: 'Отказ', stage: 'REJECTED', rejectionReason: 'дорого' }),
        lead({ id: 'b', clientName: 'Забытый', lastTouchDay: '2026-11-01' }),
        lead({ id: 'c', clientName: 'В работе' }),
      ],
    });
    const text = lines(sheet(wb, 'Потерянные заявки')).join('\n');
    expect(text).toContain('дорого');
    expect(text).toContain('Забытый');
    expect(text).not.toContain('В работе |');
  });

  it('с отметки открывается карточка заказа', async () => {
    const ws = sheet(
      await build({ orders: [order({ discount: 600, priceBefore: 3100 })] }),
      'Проверить',
    );
    const links: string[] = [];
    ws.eachRow((row) =>
      row.eachCell((cell) => {
        const link = (cell.value as any)?.hyperlink;
        if (link) links.push(link);
      }),
    );
    expect(links).toContain('https://crm.example/funnel?order=o1');
  });

  it('история показана словами, а о сроке хранения сказано', async () => {
    const wb = await build({
      audit: [
        audit({
          changes: [
            { field: 'managerId', label: 'Ответственный менеджер', before: 'm1', after: 's1' },
            { field: 'discount', label: 'Скидка', before: '0', after: '500' },
          ],
        }),
      ],
    });
    const text = lines(sheet(wb, 'Изменения')).join('\n');
    expect(text).toContain('Муслим | Ибодат');
    expect(text).toContain('Скидка | 0 | 500');
    expect(text).toContain('с 17.10.2026');
  });

  it('если часть периода старше истории, об этом предупреждают', async () => {
    const text = lines(sheet(await build({ from: '2026-01-01' }), 'Изменения')).join('\n');
    expect(text).toContain('Более ранние изменения уже удалены');
  });

  it('удалённое показано с суммой и причиной', async () => {
    const text = lines(sheet(await build({ deleted: [deleted()] }), 'Удалённое')).join('\n');
    expect(text).toContain('дубль');
    expect(text).toContain('2500');
  });
});

describe('значения из истории', () => {
  it('коды, даты и идентификаторы заменяются словами', () => {
    expect(showValue('role', 'DIRECTOR')).toBe('Руководитель');
    expect(showValue('stage', 'DONE')).toBe('К оплате');
    expect(showValue('managerId', 'm1', new Map([['m1', 'Муслим']]))).toBe('Муслим');
    expect(showValue('createdAt', '2026-11-30T20:15:00.000Z')).toBe('01.12.2026 01:15');
    expect(showValue('passwordHash', '***')).toBe('скрыто');
    expect(showValue('discount', null)).toBe('—');
    expect(showValue('discount', '500')).toBe('500');
  });
});
