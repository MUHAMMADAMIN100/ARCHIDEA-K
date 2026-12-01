import { PassThrough } from 'stream';
import { Cell, CellValue, stream, Worksheet } from 'exceljs';
import { Level } from './facts';

/**
 * Оформление листов отчёта.
 *
 * Здесь нет ничего про компанию — только то, как таблица ложится на лист:
 * настоящие числа и даты, закреплённая шапка, фильтр и итог, который
 * пересчитывается вместе с фильтром.
 *
 * Книга пишется построчно. Обычный режим библиотеки держит в памяти все
 * ячейки сразу: на десяти тысячах заказов серверу не хватило памяти, и он
 * упал — вместе с CRM у всех сотрудников. Здесь готовая строка сразу уходит
 * в файл, а сервер между порциями отвечает другим.
 */
export type Book = stream.xlsx.WorkbookWriter;

/** Через сколько строк дать серверу ответить на другие запросы */
const ROWS_AT_ONCE = 200;

export const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Собирает книгу и возвращает готовый файл */
export async function writeBook(
  created: Date,
  fill: (book: Book) => Promise<void>,
): Promise<Buffer> {
  const out = new PassThrough();
  const parts: Buffer[] = [];
  out.on('data', (part: Buffer) => parts.push(part));

  const book = new stream.xlsx.WorkbookWriter({
    stream: out,
    useStyles: true,
    useSharedStrings: true,
  });
  book.creator = 'Archidea Cleaning CRM';
  book.lastModifiedBy = 'Archidea Cleaning CRM';
  book.created = created;
  book.modified = created;
  // файл всегда открывается на первом листе
  book.views = [
    { x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: 'visible' },
  ];
  await fill(book);
  await book.commit();
  return Buffer.concat(parts);
}

/** Сдвиг Душанбе: Excel хранит время без пояса, поэтому пишем местное */
const OFFSET_MS = 5 * 60 * 60 * 1000;

/** Больше в одну ячейку Excel не помещается */
const MAX_TEXT = 32_767;

export const COLOR = {
  brand: 'FF0074C8',
  brandSoft: 'FFE5F1FB',
  line: 'FFD5DEE8',
  muted: 'FF5B6B7E',
  red: 'FFC62828',
  green: 'FF2E7D32',
  HIGH: 'FFFAD4D4',
  MEDIUM: 'FFFFE3B8',
  LOW: 'FFFFF7CC',
  good: 'FFDDF3DF',
} as const;

export const LEVEL_LABEL: Record<Level, string> = {
  HIGH: 'Срочно',
  MEDIUM: 'Проверить',
  LOW: 'Обратить внимание',
};

export const MONEY = '#,##0;[Red]-#,##0';
const FORMAT: Partial<Record<Kind, string>> = {
  money: MONEY,
  number: '#,##0',
  percent: '0.0%;[Red]-0.0%',
  day: 'dd.mm.yyyy',
  moment: 'dd.mm.yyyy hh:mm',
};

type Kind = 'text' | 'money' | 'number' | 'percent' | 'day' | 'moment' | 'link';

export interface Column<T> {
  title: string;
  width: number;
  kind?: Kind;
  value: (row: T) => string | number | Date | null | undefined;
  /** Сумма по видимым строкам над шапкой */
  total?: boolean;
  /** Цвет ячейки */
  fill?: (row: T) => string | undefined;
}

export interface TableSpec<T> {
  name: string;
  title: string;
  notes?: string[];
  columns: Column<T>[];
  rows: T[];
  emptyText?: string;
  /** Цвет ярлыка листа */
  tab?: string;
  /** Сколько первых столбцов не уезжает при прокрутке вправо */
  freeze?: number;
}

/**
 * Текст, с которым файл точно откроется.
 *
 * Управляющие символы и половинки смайлов попадают в базу при копировании из
 * мессенджеров. В файле Excel они запрещены: одна такая ячейка — и вместо
 * отчёта человек видит «файл повреждён».
 */
export function safeText(value: string): string {
  return (
    value
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
      // сначала обрезаем: граница могла разрезать смайл пополам
      .slice(0, MAX_TEXT)
      .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  );
}

export function solid(argb: string) {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } } as const;
}

/** Предел Excel — 65 530 обычных ссылок на лист; берём с запасом */
const MAX_LINKS = 65_000;

const quoted = (value: string) => `"${value.replace(/"/g, '""')}"`;

/**
 * Ссылка на карточку заказа. used — сколько ссылок на листе уже есть.
 *
 * Сверх предела Excel сообщает, что файл повреждён, и выбрасывает ссылки.
 * На функцию HYPERLINK предел не действует.
 */
export function orderLink(url: string, used: number): CellValue {
  if (used < MAX_LINKS) return { text: 'Открыть', hyperlink: url };
  return { formula: `HYPERLINK(${quoted(url)},${quoted('Открыть')})`, result: 'Открыть' };
}

/**
 * Переход на другой лист этого же файла — функцией Excel.
 *
 * Обычную ссылку на лист библиотека записывает сразу и внешней, и внутренней,
 * с лишней решёткой. Такой переход Excel может не открыть, а функция
 * HYPERLINK работает и на компьютере, и на телефоне.
 */
export function sheetLink(text: string, sheet: string): CellValue {
  return {
    formula: `HYPERLINK(${quoted(`#'${sheet}'!A1`)},${quoted(text)})`,
    result: text,
  };
}

export function linkFont(cell: Cell): void {
  cell.font = { ...cell.font, color: { argb: COLOR.brand }, underline: true };
}

/** 1 → A, 27 → AA */
export function letter(n: number): string {
  let name = '';
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) {
    name = String.fromCharCode(65 + ((i - 1) % 26)) + name;
  }
  return name;
}

/** Строка с названиями столбцов */
export function styleHeader(cell: Cell): void {
  cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  cell.fill = solid(COLOR.brand);
  cell.alignment = { vertical: 'middle', wrapText: true };
}

/** Заголовок листа и пояснения; возвращает номер следующей свободной строки */
export function addHeading(
  ws: Worksheet,
  title: string,
  notes: string[] = [],
  back?: string,
): number {
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { bold: true, size: 16, color: { argb: COLOR.brand } };
  ws.getRow(1).height = 26;
  let next = 2;
  if (back) {
    ws.getCell('A2').value = sheetLink(`← На лист «${back}»`, back);
    linkFont(ws.getCell('A2'));
    next = 3;
  }
  for (const note of notes) {
    ws.getCell(next, 1).value = safeText(note);
    ws.getCell(next, 1).font = { color: { argb: COLOR.muted } };
    next++;
  }
  return next;
}

function cellValue(
  kind: Kind,
  raw: string | number | Date | null | undefined,
  links: number,
): CellValue {
  if (raw === null || raw === undefined || raw === '') return null;
  if (kind === 'day') return new Date(`${raw as string}T00:00:00.000Z`);
  if (kind === 'moment') return new Date((raw as Date).getTime() + OFFSET_MS);
  if (kind === 'link') return orderLink(raw as string, links);
  return typeof raw === 'number' ? raw : safeText(String(raw));
}

export const HOME = 'Главное';

export async function addTable<T>(book: Book, spec: TableSpec<T>): Promise<void> {
  const { columns, rows } = spec;
  // заголовок, переход на «Главное», пояснения, строка итогов — и шапка
  const header = 2 + (spec.notes?.length ?? 0) + 2;
  const ws = book.addWorksheet(spec.name, {
    // вид листа записывается в самом начале файла, поэтому нужен сразу
    views: [{ state: 'frozen', xSplit: spec.freeze ?? 0, ySplit: header }],
    properties: spec.tab ? { tabColor: { argb: spec.tab } } : {},
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  // вид столбца задаётся один раз, а не каждой ячейке: файл меньше и быстрее
  columns.forEach((c, i) => {
    const column = ws.getColumn(i + 1);
    const kind = c.kind ?? 'text';
    column.width = c.width;
    column.alignment = { vertical: 'top', wrapText: kind === 'text' };
    const format = FORMAT[kind];
    if (format) column.numFmt = format;
  });

  const totals = addHeading(ws, spec.title, spec.notes, HOME);
  for (let r = 1; r < totals; r++) ws.getCell(r, 1).alignment = { wrapText: false };

  const first = header + 1;
  const last = header + rows.length;

  const hasTotals = columns.some((c) => c.total);
  columns.forEach((c, i) => {
    const total = ws.getCell(totals, i + 1);
    if (hasTotals) {
      total.font = { bold: true };
      total.fill = solid(COLOR.brandSoft);
      total.alignment = { wrapText: false };
      if (i === 0) total.value = 'Итого по фильтру';
      if (c.total) {
        const result = rows.reduce((s, row) => s + (Number(c.value(row)) || 0), 0);
        const name = letter(i + 1);
        // готовый ноль библиотека в формулу не записывает — пишем его числом
        total.value = rows.some((row) => Number(c.value(row)))
          ? { formula: `SUBTOTAL(109,${name}${first}:${name}${last})`, result }
          : 0;
      }
    }
    const head = ws.getCell(header, i + 1);
    head.value = c.title;
    styleHeader(head);
  });
  ws.getRow(header).height = 32;
  ws.getRow(header).commit();

  let links = 0;
  for (let n = 0; n < rows.length; n++) {
    const row = rows[n];
    const line = ws.getRow(first + n);
    columns.forEach((c, i) => {
      const kind = c.kind ?? 'text';
      const value = cellValue(kind, c.value(row), links);
      const fill = c.fill?.(row);
      if (value === null && !fill) return;
      const cell = line.getCell(i + 1);
      cell.value = value;
      if (kind === 'link' && value !== null) {
        linkFont(cell);
        links++;
      }
      if (fill) cell.fill = solid(fill);
    });
    line.commit();
    if (n % ROWS_AT_ONCE === ROWS_AT_ONCE - 1) await pause();
  }

  if (rows.length) {
    ws.autoFilter = `A${header}:${letter(columns.length)}${last}`;
  } else {
    const empty = ws.getCell(first, 1);
    empty.value = spec.emptyText ?? 'За этот период данных нет';
    empty.alignment = { wrapText: false };
    empty.font = { italic: true, color: { argb: COLOR.muted } };
  }
  ws.pageSetup.printTitlesRow = `${header}:${header}`;
  ws.commit();
  await pause();
}
