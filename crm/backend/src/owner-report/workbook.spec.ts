import { Workbook, Worksheet } from 'exceljs';
import {
  addTable,
  Column,
  orderLink,
  safeText,
  TableSpec,
  writeBook,
} from './workbook';

type Row = { name: string; sum: number; day: string | null; at: Date | null; url: string | null };

const columns: Column<Row>[] = [
  { title: 'Клиент', width: 20, value: (r) => r.name },
  { title: 'Сумма', width: 12, kind: 'money', value: (r) => r.sum, total: true },
  { title: 'День', width: 12, kind: 'day', value: (r) => r.day },
  { title: 'Когда', width: 18, kind: 'moment', value: (r) => r.at },
  { title: 'Заказ', width: 12, kind: 'link', value: (r) => r.url },
];

const row = (over: Partial<Row> = {}): Row => ({
  name: 'Фархунда',
  sum: 100,
  day: '2026-11-30',
  at: new Date('2026-11-30T20:15:00.000Z'),
  url: 'https://crm.example/funnel?order=o1',
  ...over,
});

/** Файл сохраняется и читается заново: проверяем то, что получит человек */
async function reopen(rows: Row[], over: Partial<TableSpec<Row>> = {}): Promise<Worksheet> {
  const file = await writeBook(new Date(), (book) =>
    addTable(book, {
      name: 'Лист',
      title: 'Заголовок',
      notes: ['Пояснение'],
      columns,
      rows,
      ...over,
    }),
  );
  const copy = new Workbook();
  await copy.xlsx.load(file as any);
  return copy.getWorksheet('Лист') as Worksheet;
}

/** Номер строки с названиями столбцов */
function headerRow(ws: Worksheet): number {
  for (let i = 1; i <= ws.rowCount; i++) {
    if (ws.getRow(i).getCell(1).value === 'Клиент' && ws.getRow(i).getCell(2).value === 'Сумма') {
      return i;
    }
  }
  throw new Error('нет строки с названиями столбцов');
}

describe('текст в ячейке', () => {
  it('убирает символы, из-за которых Excel не открывает файл', () => {
    expect(safeText('a\u0000b\u0008c\u001fd\ufffe')).toBe('abcd');
    expect(safeText('половина \ud83d смайла')).toBe('половина  смайла');
  });

  it('сохраняет обычный текст, переносы строк и целые смайлы', () => {
    expect(safeText('Ёлка\nвторая строка 🙂')).toBe('Ёлка\nвторая строка 🙂');
  });

  it('обрезает текст длиннее, чем помещается в ячейку Excel', () => {
    expect(safeText('я'.repeat(40_000))).toHaveLength(32_767);
    // граница прошла по смайлу — половинка тоже убрана
    expect(safeText('я'.repeat(32_766) + '🙂')).toBe('я'.repeat(32_766));
  });
});

describe('ссылка на заказ', () => {
  const url = 'https://crm.example/funnel?order=o1';

  it('обычная, пока не исчерпан предел Excel — 65 530 ссылок на лист', () => {
    expect(orderLink(url, 0)).toEqual({ text: 'Открыть', hyperlink: url });
    expect(orderLink(url, 64_999)).toEqual({ text: 'Открыть', hyperlink: url });
  });

  it('дальше — функцией: иначе Excel посчитает файл повреждённым', () => {
    expect(orderLink(url, 65_000)).toEqual({
      formula: `HYPERLINK("${url}","Открыть")`,
      result: 'Открыть',
    });
  });
});

describe('таблица на листе', () => {
  it('формула в имени клиента остаётся текстом и не выполняется', async () => {
    const evil = '=HYPERLINK("http://evil","Нажми")';
    const ws = await reopen([row({ name: evil }), row({ name: '+992900000001' })]);
    const h = headerRow(ws);
    expect(ws.getRow(h + 1).getCell(1).value).toBe(evil);
    expect(ws.getRow(h + 2).getCell(1).value).toBe('+992900000001');
  });

  it('суммы — настоящие числа, их можно складывать', async () => {
    const ws = await reopen([row({ sum: 1234 })]);
    expect(ws.getRow(headerRow(ws) + 1).getCell(2).value).toBe(1234);
  });

  it('итог пересчитывается по фильтру, а готовое значение видно и без пересчёта', async () => {
    const ws = await reopen([row({ sum: 100 }), row({ sum: 250 })]);
    const h = headerRow(ws);
    expect(ws.getRow(h - 1).getCell(1).value).toBe('Итого по фильтру');
    expect(ws.getRow(h - 1).getCell(2).value).toMatchObject({
      formula: `SUBTOTAL(109,B${h + 1}:B${h + 2})`,
      result: 350,
    });
  });

  it('фильтр стоит на всех строках, а шапка закреплена', async () => {
    const ws = await reopen([row(), row(), row()]);
    const h = headerRow(ws);
    expect(ws.autoFilter).toBe(`A${h}:E${h + 3}`);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: h });
  });

  it('день и время показаны по Душанбе', async () => {
    const ws = await reopen([row()]);
    const cells = ws.getRow(headerRow(ws) + 1);
    // 30.11 20:15 по UTC — это уже 01.12 01:15 в Душанбе
    expect((cells.getCell(3).value as Date).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect((cells.getCell(4).value as Date).toISOString()).toBe('2026-12-01T01:15:00.000Z');
  });

  it('ссылка на заказ открывается, пустая ячейка остаётся пустой', async () => {
    const ws = await reopen([row(), row({ url: null, day: null, at: null })]);
    const h = headerRow(ws);
    expect(ws.getRow(h + 1).getCell(5).value).toMatchObject({
      text: 'Открыть',
      hyperlink: 'https://crm.example/funnel?order=o1',
    });
    for (const n of [3, 4, 5]) expect(ws.getRow(h + 2).getCell(n).value).toBeNull();
  });

  it('с пустого листа понятно, что данных нет', async () => {
    const ws = await reopen([], { emptyText: 'Отметок нет' });
    const h = headerRow(ws);
    expect(ws.getRow(h + 1).getCell(1).value).toBe('Отметок нет');
    expect(ws.autoFilter ?? null).toBeNull();
    expect(ws.getRow(h - 1).getCell(2).value).toBe(0);
  });

  it('пока пишется большой лист, сервер успевает отвечать другим', async () => {
    let answered = 0;
    let writing = true;
    const others = (async () => {
      while (writing) {
        await new Promise((r) => setImmediate(r));
        answered++;
      }
    })();
    await reopen(Array.from({ length: 3000 }, () => row()));
    writing = false;
    await others;
    expect(answered).toBeGreaterThan(5);
  });
});
