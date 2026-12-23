import { PassThrough } from 'stream';
import { Cell, stream } from 'exceljs';

/**
 * Оформление книги Excel.
 *
 * Книга пишется потоком: готовая строка сразу уходит в файл, а не копится в
 * памяти. Сейчас в отчёте один небольшой лист, но поток ничего не стоит и
 * не даст серверу захлебнуться, если лист снова станет большим.
 */
export type Book = stream.xlsx.WorkbookWriter;

/** Имя единственного листа отчёта */
export const HOME = 'Главное';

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
  book.views = [
    { x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: 'visible' },
  ];
  await fill(book);
  await book.commit();
  return Buffer.concat(parts);
}

/** Больше в одну ячейку Excel не помещается */
const MAX_TEXT = 32_767;

export const COLOR = {
  brand: 'FF0074C8',
  greenBar: 'FF10B981',
  line: 'FFD5DEE8',
  muted: 'FF5B6B7E',
  red: 'FFC62828',
  green: 'FF2E7D32',
} as const;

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

/** Шапка таблицы: белым по фирменному синему */
export function styleHeader(cell: Cell): void {
  cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  cell.fill = solid(COLOR.brand);
  cell.alignment = { vertical: 'middle', wrapText: true };
}
