import { Workbook } from 'exceljs';
import { safeText, writeBook } from './workbook';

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

describe('книга', () => {
  it('сохраняется и открывается заново, с датой создания', async () => {
    const created = new Date('2026-12-23T10:00:00.000Z');
    const file = await writeBook(created, async (book) => {
      const ws = book.addWorksheet('Лист');
      ws.getCell('A1').value = 'Проверка';
      ws.commit();
    });
    const copy = new Workbook();
    await copy.xlsx.load(file as any);
    expect(copy.getWorksheet('Лист')?.getCell('A1').value).toBe('Проверка');
    expect(copy.creator).toBe('Archidea Cleaning CRM');
  });
});
