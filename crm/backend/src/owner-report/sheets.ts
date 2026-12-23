import { Borders, Worksheet } from 'exceljs';
import { formatDate, formatDateTime } from '../common/time/dushanbe';
import { ru } from './facts';
import { ComparedPeriod } from './period';
import {
  cardDelta,
  comparisonText,
  HOME_METRICS,
  KEY_CARDS,
  KEY_METRICS,
  MetricKind,
  PeriodBounds,
  periodText,
  Tone,
} from './summary';
import { COLOR, HOME, safeText, solid, styleHeader, writeBook } from './workbook';

/*
 * Отчёт основателя в Excel — один лист «Главное».
 *
 * Решение владельца (23.12.2026): в файле только итоги — то же, что на
 * первой странице PDF, без заказов, клиентов, проверок и телефонов. Цифры —
 * из тех же расчётов, что PDF и плитки экрана «Аналитика» (summary.ts).
 */

/** Цифры плиток аналитики за один период */
export interface PeriodTotals {
  revenue: number;
  /** Плитка «ЗП клинеров»: начислено по выездам и выплаты из книги */
  cleaners: number;
  staffPay: number;
  expenses: number;
  ownerExpenses: number;
  net: number;
  paidOrders: number;
  average: number;
  leads: number;
  conversion: number;
  rejected: number;
  discounts: number;
  extras: number;
}

export interface ReportInput extends PeriodBounds {
  current: PeriodTotals;
  previous: PeriodTotals | null;
  compared: ComparedPeriod | null;
  createdAt: Date;
}

const MONEY = '#,##0;[Red]-#,##0';
const PCT = '0.0%;[Red]-0.0%';
const INT = '#,##0';
const FORMAT_OF: Record<MetricKind, string> = { money: MONEY, percent: PCT, count: INT };

/*
 * Изменение — со знаком и без автоматического красного: цвет задаёт смысл
 * показателя. Снижение расходов — хорошо, и оно должно быть зелёным, хотя
 * число отрицательное.
 */
const CHANGE_OF: Record<MetricKind, string> = {
  money: '+#,##0;-#,##0;0',
  percent: '+0.0" п.п.";-0.0" п.п.";0.0" п.п."',
  count: '+#,##0;-#,##0;0',
};
const CHANGE_PCT = '+0.0%;-0.0%;0.0%';

const TONE_ARGB: Record<Tone, string> = { good: COLOR.green, bad: COLOR.red, neutral: COLOR.muted };
const ZEBRA = 'FFF6F7F9';
const thin = { style: 'thin' as const, color: { argb: COLOR.line } };

/** Готовый файл отчёта */
export function buildReport(input: ReportInput): Promise<Buffer> {
  return writeBook(input.createdAt, async (wb) => {
    const ws = wb.addWorksheet(HOME, {
      properties: { tabColor: { argb: COLOR.brand } },
      pageSetup: {
        paperSize: 9,
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
      },
      views: [{ state: 'normal', showGridLines: false }],
    });
    [28, 21, 21, 21, 15].forEach((w, i) => (ws.getColumn(i + 1).width = w));

    let row = heading(ws, input);
    row = cards(ws, input, row + 1);
    row = totals(ws, input, row + 1);

    const note = ws.getCell(row + 1, 1);
    note.value = 'Цифры — те же, что на экране «Финансы → Аналитика» за этот период.';
    note.font = { italic: true, color: { argb: COLOR.muted } };

    ws.commit();
  });
}

/** Название, период и пояснения; возвращает номер следующей строки */
function heading(ws: Worksheet, input: ReportInput): number {
  const title = ws.getCell('A1');
  title.value = 'Отчёт основателя — Archidea Cleaning';
  title.font = { bold: true, size: 16, color: { argb: COLOR.brand } };
  ws.getRow(1).height = 26;

  const line = ws.getCell('A2');
  line.value = `Период: ${periodText(input)}`;
  line.font = { bold: true, size: 12 };

  const notes = [
    comparisonText(input.compared),
    `Все суммы — в сомони. Отчёт создан ${formatDateTime(input.createdAt)}. В нём деньги компании — не пересылайте его посторонним.`,
  ];
  notes.forEach((text, i) => {
    const cell = ws.getCell(3 + i, 1);
    cell.value = safeText(text);
    cell.font = { color: { argb: COLOR.muted } };
  });
  return 3 + notes.length;
}

/**
 * Четыре главные цифры — карточками, как в PDF и на экране.
 *
 * Число в карточке настоящее (не текст): его можно скопировать и посчитать.
 */
function cards(ws: Worksheet, input: ReportInput, start: number): number {
  const [bar, label, value, unit, delta] = [0, 1, 2, 3, 4].map((i) => start + i);
  ws.getRow(bar).height = 5;
  ws.getRow(value).height = 28;

  KEY_CARDS.forEach((c, i) => {
    const col = i + 1;
    const m = c.metric;
    const box = (r: number): Partial<Borders> => ({
      left: thin,
      right: thin,
      ...(r === delta ? { bottom: thin } : {}),
    });

    ws.getCell(bar, col).fill = solid(c.accent === 'money' ? COLOR.greenBar : COLOR.brand);

    const l = ws.getCell(label, col);
    l.value = m.label.toUpperCase();
    l.font = { bold: true, size: 9, color: { argb: COLOR.muted } };

    const v = ws.getCell(value, col);
    v.value = m.get(input.current);
    v.numFmt = FORMAT_OF[m.kind];
    v.font = { bold: true, size: 18 };

    const u = ws.getCell(unit, col);
    u.value = c.unit;
    u.font = { size: 9, color: { argb: COLOR.muted } };

    const d = cardDelta(m, input.current, input.previous);
    const dc = ws.getCell(delta, col);
    dc.value = d.text;
    dc.font = { bold: input.previous !== null, size: 9, color: { argb: TONE_ARGB[d.tone] } };

    for (const r of [label, value, unit, delta]) {
      const cell = ws.getCell(r, col);
      cell.border = box(r);
      cell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
    }
  });
  return delta + 1;
}

/** «Итоги за период»: все показатели экрана, со сравнением, если оно есть */
function totals(ws: Worksheet, input: ReportInput, start: number): number {
  const { current, previous } = input;
  const caption = ws.getCell(start, 1);
  caption.value = 'Итоги за период';
  caption.font = { bold: true, size: 13 };

  const head = start + 1;
  const titles = previous
    ? ['Показатель', 'За период', 'Прошлый период', 'Изменение', 'Изменение, %']
    : ['Показатель', 'За период'];
  titles.forEach((t, i) => {
    const cell = ws.getCell(head, i + 1);
    cell.value = t;
    styleHeader(cell);
    if (i > 0) cell.alignment = { ...cell.alignment, horizontal: 'right' };
  });
  ws.getRow(head).height = 20;

  HOME_METRICS.forEach((m, n) => {
    const r = head + 1 + n;
    const now = m.get(current);
    const bold = KEY_METRICS.has(m.label);
    const cells: [number, string | number, string | null][] = [
      [1, m.label, null],
      [2, now, FORMAT_OF[m.kind]],
    ];
    let tone: Tone = 'neutral';
    if (previous) {
      const was = m.get(previous);
      const diff = m.kind === 'percent' ? Math.round((now - was) * 1000) / 1000 : now - was;
      tone = m.good === 0 || diff === 0 ? 'neutral' : diff * m.good > 0 ? 'good' : 'bad';
      cells.push([3, was, FORMAT_OF[m.kind]]);
      // у процентов разница — в пунктах: «процент от процента» сбивает с толку
      cells.push([4, m.kind === 'percent' ? Math.round(diff * 1000) / 10 : diff, CHANGE_OF[m.kind]]);
      cells.push(
        m.kind === 'percent' || was === 0 ? [5, '—', null] : [5, diff / Math.abs(was), CHANGE_PCT],
      );
    }
    for (const [c, value, format] of cells) {
      const cell = ws.getCell(r, c);
      cell.value = value;
      if (format) cell.numFmt = format;
      if (n % 2 === 1) cell.fill = solid(ZEBRA);
      cell.border = { bottom: thin };
      if (c > 1) cell.alignment = { horizontal: 'right' };
      const dash = value === '—';
      const color = dash || c === 3 ? COLOR.muted : c >= 4 ? TONE_ARGB[tone] : undefined;
      cell.font = {
        bold: (bold && c <= 2) || (c >= 4 && !dash && tone !== 'neutral'),
        ...(color ? { color: { argb: color } } : {}),
      };
    }
  });
  return head + HOME_METRICS.length + 1;
}

/** «Отчёт Archidea 01.11.2026-30.11.2026.xlsx» (или .pdf) */
export function reportFileName(
  from: string | null | undefined,
  to: string | null | undefined,
  createdAt: Date,
  ext: 'xlsx' | 'pdf' = 'xlsx',
): string {
  if (!from && !to) return `Отчёт Archidea за всё время (${formatDate(createdAt)}).${ext}`;
  return `Отчёт Archidea ${from ? ru(from) : 'начало'}-${to ? ru(to) : formatDate(createdAt)}.${ext}`;
}
