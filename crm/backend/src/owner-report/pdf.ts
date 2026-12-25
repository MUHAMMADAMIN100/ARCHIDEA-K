import { join } from 'path';
import PDFDocument from 'pdfkit';
import { formatDateTime } from '../common/time/dushanbe';
import { placeLabels, spread, ticksOf } from './chart-layout';
import { Facts } from './facts';
import { ReportInput } from './sheets';
import {
  cardDelta,
  chartSeries,
  ChartSeries,
  comparisonText,
  deltaOf,
  HOME_METRICS,
  KEY_CARDS,
  KEY_METRICS,
  MINUS,
  money,
  monthYearOf,
  NBSP,
  periodText,
  Tone,
  valueText,
} from './summary';

/*
 * Отчёт основателя в PDF — одна страница итогов, оформленная для чтения и печати.
 *
 * Решения владельца (23.12.2026): шапка с логотипом и периодом, четыре
 * крупные карточки, таблица всех итогов и один график — и больше ничего.
 * График (25.12.2026, по его образцу): три линии с точками на белом фоне —
 * выручка, все расходы и зарплаты, чистый доход; у каждой точки точное число
 * цветом линии, слева небольшая шкала. Цифры — из тех же расчётов, что Excel
 * (summary.ts), поэтому файлы между собой и с экраном «Аналитика» не расходятся.
 */

/** Для PDF нужны ещё заказы и расходы по дням — из них строится график */
export interface PdfInput extends ReportInput {
  facts: Facts;
}

const ASSETS = join(__dirname, '..', '..', 'assets');
const FONT = {
  regular: join(ASSETS, 'fonts', 'Inter-Regular.ttf'),
  semibold: join(ASSETS, 'fonts', 'Inter-SemiBold.ttf'),
  bold: join(ASSETS, 'fonts', 'Inter-Bold.ttf'),
};
const LOGO = join(ASSETS, 'logo-blue.png');

// A4 в пунктах
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 40;
const W = PAGE_W - M * 2;
const FOOTER = 30;
const BOTTOM = PAGE_H - M - FOOTER;

/** Цвета CRM (tailwind.config: brand, ink) — PDF выглядит как сама CRM */
const C = {
  brand: '#0078c9',
  brandDark: '#01528a',
  brandSoft: '#eef6fc',
  ink900: '#171b21',
  ink800: '#242932',
  ink700: '#343a45',
  ink500: '#5c6474',
  ink400: '#858d9d',
  ink300: '#b2b8c4',
  line: '#e4e7ec',
  zebra: '#f6f7f9',
  white: '#ffffff',
  green: '#15803d',
  greenBar: '#10b981',
  red: '#c62828',
};

/**
 * Три линии графика. Цвета линий проверены на различимость, в том числе при
 * нарушениях цветового зрения; числа — на тон темнее, чтобы читались на печати.
 */
const LINES = [
  {
    key: 'revenue',
    name: 'Выручка',
    hint: 'пришло',
    color: '#0078c9',
    ink: '#0069b0',
  },
  {
    // не «Расходы»: в таблице есть строка «Все расходы», и она без зарплат
    key: 'spent',
    name: 'Все расходы и зарплаты',
    hint: 'ушло',
    color: '#e8720c',
    ink: '#b45309',
  },
  {
    key: 'net',
    name: 'Чистый доход',
    hint: 'осталось',
    color: '#0e9f6e',
    ink: '#0a7d52',
  },
] as const;

// ── Числа по-русски ──

/** Короткая сумма, когда целиком она не помещается: «250 тыс.», «1,2 млн» */
export function compact(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? MINUS : '';
  const trim = (v: number) => (Math.round(v * 10) / 10).toString().replace('.', ',');
  if (a >= 1_000_000_000) return `${sign}${trim(a / 1_000_000_000)}${NBSP}млрд`;
  if (a >= 1_000_000) return `${sign}${trim(a / 1_000_000)}${NBSP}млн`;
  if (a >= 1_000) return `${sign}${trim(a / 1_000)}${NBSP}тыс.`;
  return `${sign}${Math.round(a)}`;
}

const TONE_COLOR: Record<Tone, string> = { good: C.green, bad: C.red, neutral: C.ink500 };

// ── Документ ──

type Doc = PDFKit.PDFDocument;

interface Column {
  title: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

interface Cell {
  text: string;
  color?: string;
  font?: 'regular' | 'semibold' | 'bold';
}

class Layout {
  y = M;

  constructor(readonly doc: Doc) {}

  /** Хватит ли места; если нет — новая страница */
  ensure(height: number): void {
    if (this.y + height > BOTTOM) this.newPage();
  }

  newPage(): void {
    this.doc.addPage();
    this.y = M;
  }

  text(
    value: string,
    x: number,
    y: number,
    opts: {
      size: number;
      font?: 'regular' | 'semibold' | 'bold';
      color?: string;
      width?: number;
      align?: 'left' | 'right' | 'center';
      wrap?: boolean;
      /** Цифры одной ширины — суммы встают ровным столбиком */
      tnum?: boolean;
    },
  ): number {
    const { doc } = this;
    doc
      .font(opts.font ?? 'regular')
      .fontSize(opts.size)
      .fillColor(opts.color ?? C.ink800);
    const options: PDFKit.Mixins.TextOptions = {
      width: opts.width,
      align: opts.align ?? 'left',
      lineBreak: opts.wrap ?? false,
      lineGap: 1.5,
    };
    if (opts.tnum) options.features = ['tnum'];
    if (!opts.wrap && opts.width) options.ellipsis = true;
    if (!opts.wrap) options.height = opts.size * 1.6;
    doc.text(value, x, y, options);
    return opts.wrap && opts.width ? doc.heightOfString(value, options) : opts.size * 1.25;
  }

  heightOf(
    value: string,
    size: number,
    width: number,
    font: 'regular' | 'semibold' | 'bold' = 'regular',
  ): number {
    this.doc.font(font).fontSize(size);
    return this.doc.heightOfString(value, { width, lineGap: 1.5 });
  }

  /** Заголовок раздела: синяя черта и название */
  section(title: string, note?: string, keepWith = 60): void {
    const noteH = note ? this.heightOf(note, 8.5, W) + 4 : 0;
    this.ensure(26 + noteH + keepWith);
    const { doc } = this;
    doc
      .save()
      .roundedRect(M, this.y + 2, 3, 13, 1.5)
      .fill(C.brand)
      .restore();
    this.text(title, M + 10, this.y, { size: 12.5, font: 'bold', color: C.ink900 });
    this.y += 21;
    if (note) {
      this.text(note, M, this.y, { size: 8.5, color: C.ink500, width: W, wrap: true });
      this.y += noteH;
    }
    this.y += 4;
  }

  /** Таблица: шапка повторяется на новой странице, строки переносятся целиком */
  table(columns: Column[], rows: Cell[][], opts: { boldRows?: Set<number> } = {}): void {
    const { doc } = this;
    const pad = 7;
    // Шапка растёт, если длинный заголовок не влез в одну строку
    const headerH = Math.max(
      22,
      ...columns.map((c) => this.heightOf(c.title, 8, c.width - pad * 2, 'semibold') + 13),
    );
    const header = () => {
      doc.save().roundedRect(M, this.y, W, headerH, 4).fill(C.brand).restore();
      let x = M;
      for (const c of columns) {
        const th = this.heightOf(c.title, 8, c.width - pad * 2, 'semibold');
        this.text(c.title, x + pad, this.y + (headerH - th) / 2, {
          size: 8,
          font: 'semibold',
          color: C.white,
          width: c.width - pad * 2,
          align: c.align ?? 'left',
          wrap: true,
        });
        x += c.width;
      }
      this.y += headerH;
    };

    const rowHeight = (row: Cell[], bold: boolean) =>
      Math.max(
        18.5,
        ...row.map(
          (cell, i) =>
            this.heightOf(
              cell.text,
              8.6,
              columns[i].width - pad * 2,
              cell.font ?? (bold ? 'semibold' : 'regular'),
            ) + 7,
        ),
      );

    this.ensure(headerH + 20);
    header();
    rows.forEach((row, n) => {
      const bold = opts.boldRows?.has(n) ?? false;
      const h = rowHeight(row, bold);
      if (this.y + h > BOTTOM) {
        this.newPage();
        header();
      }
      if (n % 2 === 1) doc.save().rect(M, this.y, W, h).fill(C.zebra).restore();
      let x = M;
      row.forEach((cell, i) => {
        const col = columns[i];
        this.text(cell.text, x + pad, this.y + 4, {
          size: 8.6,
          font: cell.font ?? (bold ? 'semibold' : 'regular'),
          color: cell.color ?? C.ink800,
          width: col.width - pad * 2,
          align: col.align ?? 'left',
          wrap: true,
          tnum: col.align === 'right',
        });
        x += col.width;
      });
      this.y += h;
    });
    doc
      .save()
      .moveTo(M, this.y)
      .lineTo(M + W, this.y)
      .lineWidth(0.75)
      .strokeColor(C.line)
      .stroke()
      .restore();
    this.y += 8;
  }

  /** Пустой раздел — честной строкой, а не пустым местом */
  empty(value: string): void {
    this.ensure(34);
    this.doc.save().roundedRect(M, this.y, W, 28, 6).fill(C.zebra).restore();
    this.text(value, M + 12, this.y + 9, {
      size: 9,
      font: 'semibold',
      color: C.ink500,
      width: W - 24,
    });
    this.y += 36;
  }
}

// ── Части отчёта ──

function header(l: Layout, input: ReportInput): void {
  const { doc } = l;
  const logoH = 42;
  doc.image(LOGO, M, l.y, { height: logoH });
  const tx = M + 48;
  l.text('Отчёт основателя', tx, l.y + 3, { size: 20, font: 'bold', color: C.ink900 });
  l.text('Archidea Cleaning · финансы и работа компании', tx, l.y + 29, {
    size: 9,
    color: C.ink500,
  });

  const rw = 210;
  const rx = M + W - rw;
  l.text('ПЕРИОД', rx, l.y + 2, {
    size: 7,
    font: 'semibold',
    color: C.ink400,
    width: rw,
    align: 'right',
  });
  const period = periodText(input);
  l.text(period === 'всё время' ? 'Всё время' : period, rx, l.y + 13, {
    size: 12,
    font: 'bold',
    color: C.brandDark,
    width: rw,
    align: 'right',
  });
  l.text(`Создан ${formatDateTime(input.createdAt)}`, rx, l.y + 31, {
    size: 8,
    color: C.ink500,
    width: rw,
    align: 'right',
  });
  l.y += logoH + 12;

  doc.save().rect(M, l.y, W, 1).fill(C.line).restore();
  doc.save().rect(M, l.y, 64, 2).fill(C.brand).restore();
  l.y += 10;

  const line = `${comparisonText(input.compared)} Все суммы — в сомони.`;
  l.text(line, M, l.y, { size: 8.5, color: C.ink500, width: W, wrap: true });
  l.y += l.heightOf(line, 8.5, W) + 12;
}

/** Четыре главные карточки — как плитки на экране «Аналитика» */
function cards(l: Layout, input: ReportInput): void {
  const { doc } = l;
  const gap = 10;
  const cw = (W - gap * 3) / 4;
  const ch = 82;
  l.ensure(ch + 10);

  KEY_CARDS.forEach((p, i) => {
    const m = p.metric;
    const now = m.get(input.current);
    const x = M + i * (cw + gap);
    const y = l.y;
    doc.save().roundedRect(x, y, cw, ch, 8).fillAndStroke(C.white, C.line).restore();
    doc
      .save()
      .roundedRect(x, y, cw, 3.5, 1.75)
      .fill(p.accent === 'money' ? C.greenBar : C.brand)
      .restore();

    l.text(m.label.toUpperCase(), x + 11, y + 13, {
      size: 6.8,
      font: 'semibold',
      color: C.ink500,
      width: cw - 22,
    });

    // крупное число; длинное уменьшаем, чтобы влезло в карточку
    // меряем с теми же цифрами одной ширины, что и рисуем; число никогда не обрезаем
    const fits = (v: string, sz: number) =>
      doc
        .font('bold')
        .fontSize(sz)
        .widthOfString(v, { features: ['tnum'] }) <=
      cw - 22;
    let value = valueText(m, now);
    let size = 18;
    while (size > 11 && !fits(value, size)) size -= 0.5;
    if (!fits(value, size)) {
      value = compact(now);
      size = 18;
      while (size > 11 && !fits(value, size)) size -= 0.5;
    }
    const negative = m.kind !== 'count' && now < 0;
    l.text(value, x + 11, y + 27, {
      size,
      tnum: true,
      font: 'bold',
      color: negative ? C.red : C.ink900,
      width: cw - 22,
    });
    l.text(p.unit, x + 11, y + 50, { size: 7.5, color: C.ink500, width: cw - 22 });

    const d = cardDelta(m, input.current, input.previous);
    l.text(d.text, x + 11, y + 64, {
      size: 7.3,
      font: input.previous ? 'semibold' : 'regular',
      color: input.previous ? TONE_COLOR[d.tone] : C.ink400,
      width: cw - 22,
    });
  });
  l.y += ch + 20;
}

function totalsTable(l: Layout, input: ReportInput): void {
  const { current, previous } = input;
  l.section('Итоги за период', undefined, 22 + 19 * 4);
  const columns: Column[] = previous
    ? [
        { title: 'Показатель', width: 172 },
        { title: 'За период', width: 98, align: 'right' },
        { title: 'Прошлый период', width: 98, align: 'right' },
        { title: 'Изменение', width: W - 368, align: 'right' },
      ]
    : [
        { title: 'Показатель', width: 300 },
        { title: 'За период', width: W - 300, align: 'right' },
      ];
  const bold = new Set<number>();
  const rows = HOME_METRICS.map((m, n) => {
    if (KEY_METRICS.has(m.label)) bold.add(n);
    const now = m.get(current);
    const row: Cell[] = [
      { text: m.label },
      {
        text: valueText(m, now),
        color: m.kind !== 'count' && now < 0 ? C.red : undefined,
      },
    ];
    if (previous) {
      const was = m.get(previous);
      const d = deltaOf(m, now, was);
      row.push({ text: valueText(m, was), color: C.ink500 });
      row.push({ text: d.text, color: TONE_COLOR[d.tone], font: 'semibold' });
    }
    return row;
  });
  l.table(columns, rows, { boldRows: bold });
}

const UNIT_TITLE: Record<ChartSeries['unit'], string> = {
  day: 'по дням',
  week: 'по неделям',
  month: 'по месяцам',
  quarter: 'по кварталам',
  year: 'по годам',
};

const RUNNING: Record<ChartSeries['unit'], string> = {
  day: 'сегодня',
  week: 'неделя ещё идёт',
  month: 'месяц ещё идёт',
  quarter: 'квартал ещё идёт',
  year: 'год ещё идёт',
};

/**
 * Линейный график: выручка, все расходы и зарплаты, чистый доход.
 *
 * У каждой точки — точное число: выручка − расходы = чистый доход. Отрезок к
 * месяцу или неделе, которые ещё не закончились, — пунктиром. Минус уходит ниже
 * нуля, его число красное.
 */
function moneyChart(l: Layout, input: PdfInput): void {
  const { doc } = l;
  const { unit, points, undated, emptyBefore } = chartSeries(input.facts);
  const title = `Выручка, расходы и чистый доход ${UNIT_TITLE[unit]}`;
  if (!points.some((p) => p.revenue || p.spent)) {
    l.section(title, undefined, 40);
    l.empty('За период не было оплат и расходов — графику нечего показать');
    return;
  }
  l.section(title, undefined, 150);

  type Font = 'regular' | 'semibold' | 'bold';
  const widthOf = (text: string, font: Font, size: number) =>
    doc.font(font).fontSize(size).widthOfString(text);
  /** Надпись по центру x; ширину не задаём — она уже измерена, обрезать нельзя */
  const centered = (text: string, x: number, y: number, size: number, font: Font, color: string) =>
    l.text(text, x - widthOf(text, font, size) / 2, y, { size, font, color });
  const lineH = (size: number) => size * 1.3;

  // подписи цветов
  let lx = M;
  for (const { name, hint, color } of LINES) {
    const y = l.y + 5.5;
    doc
      .save()
      .moveTo(lx, y)
      .lineTo(lx + 18, y)
      .lineWidth(2)
      .stroke(color)
      .circle(lx + 9, y, 3)
      .fill(color)
      .restore();
    lx += 23;
    l.text(name, lx, l.y, { size: 8.5, font: 'semibold', color: C.ink800 });
    lx += widthOf(name, 'semibold', 8.5);
    const tail = ` — ${hint}`;
    l.text(tail, lx, l.y, { size: 8.5, color: C.ink500 });
    lx += widthOf(tail, 'regular', 8.5) + 20;
  }
  l.y += 19;

  // шкала
  const values = points.flatMap((p) => LINES.map((s) => p[s.key]));
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const ticks = ticksOf(min, max, 5);
  const big = Math.max(max, -min) >= 1_000_000;
  const tickText = (t: number) => (big && t ? compact(t) : money(t));
  const gutter = Math.max(...ticks.map((t) => widthOf(tickText(t), 'regular', 7))) + 8;

  const x0 = M + gutter;
  const slot = (M + W - x0) / points.length;
  const xOf = (i: number) => x0 + slot * (i + 0.5);
  /** Самый крупный размер, при котором каждая надпись входит в свой столбец */
  const fit = (texts: string[], font: Font, from: number, to: number) => {
    for (let size = from; size >= to; size -= 0.25)
      if (texts.every((t) => widthOf(t, font, size) <= slot - 5)) return size;
    return null;
  };

  // суммы — целиком; миллионы сокращаем, только если целиком не входят и мелко
  let sums = points.map((p) => LINES.map((s) => money(p[s.key])));
  let sumSize = fit(sums.flat(), 'bold', 9, 6.25);
  if (!sumSize) {
    const brief = (n: number) => (Math.abs(n) >= 1_000_000 ? compact(n) : money(n));
    sums = points.map((p) => LINES.map((s) => brief(p[s.key])));
    sumSize = fit(sums.flat(), 'bold', 9, 5) ?? 5;
  }

  // «сентябрь», а когда тесно — «сен»
  let labels = points.map((p) => p.label);
  let labelSize = fit(labels.flat(), 'semibold', 8.5, 7.5);
  if (!labelSize) {
    labels = points.map((p) => p.short);
    labelSize = fit(labels.flat(), 'semibold', 8.5, 5.5) ?? 5.5;
  }
  const labelLines = Math.max(...labels.map((lines) => lines.length));
  const running = points.findIndex((p) => p.running);
  let runningText = running < 0 ? '' : RUNNING[unit];
  let runningSize = fit([runningText], 'regular', 7, 6);
  if (!runningSize) {
    runningText = 'ещё идёт';
    runningSize = fit([runningText], 'regular', 7, 5) ?? 5;
  }

  // деньги без даты бывают только «за всё время», пустое начало — только у заданного периода
  const note =
    undated.revenue || undated.net
      ? `Есть оплаченные заказы без даты оплаты: ${money(undated.revenue)} сомони. В итогах они учтены, на графике их нет.`
      : emptyBefore
        ? `До ${monthYearOf(emptyBefore)} оплат и расходов не было.`
        : '';

  // график занимает всё место, что осталось на странице
  const below =
    4 + labelLines * lineH(labelSize) + (running < 0 ? 0 : lineH(runningSize)) + (note ? 14 : 0);
  const top = l.y;
  const bottom = top + Math.min(230, Math.max(100, BOTTOM - top - below - 2));
  const sumH = sumSize;
  const dot = points.length > 9 ? 2.6 : 3.1;
  // над верхней и под нижней точкой — место для числа
  const pad = dot + sumH + 3;
  const yOf = (v: number) => top + pad + ((max - v) / (max - min)) * (bottom - top - pad * 2);

  for (const t of ticks) {
    const y = yOf(t);
    doc
      .save()
      .moveTo(x0, y)
      .lineTo(M + W, y)
      .lineWidth(t ? 0.6 : 1)
      .stroke(t ? C.line : C.ink300)
      .restore();
    const text = tickText(t);
    l.text(text, x0 - 8 - widthOf(text, 'regular', 7), y - 4.3, { size: 7, color: C.ink500 });
  }

  /** Просвет между точками, которые легли в одно место */
  const apart = 2.2;
  /** [столбец][линия] — где стоит точка */
  const ys = points.map((p) =>
    spread(
      LINES.map((s) => yOf(p[s.key])),
      apart,
    ),
  );
  LINES.forEach((s, n) => {
    points.forEach((_, i) => {
      if (!i) return;
      doc
        .save()
        .moveTo(xOf(i - 1), ys[i - 1][n])
        .lineTo(xOf(i), ys[i][n])
        .lineWidth(2)
        .lineCap('round');
      if (running >= 0 && i >= running) doc.lineCap('butt').dash(4, { space: 3 });
      doc.stroke(s.color).restore();
    });
  });

  points.forEach((p, i) => {
    const x = xOf(i);
    // пустой отрезок: вместо трёх нулей — один
    const quiet = !p.revenue && !p.spent;
    const items = quiet
      ? [{ text: '0', y: yOf(0), color: C.ink500 }]
      : LINES.map((s, n) => ({
          text: sums[i][n],
          y: ys[i][n],
          color: p[s.key] < 0 ? C.red : s.ink,
        }));
    const widths = items.map((o) => widthOf(o.text, 'bold', sumSize));
    const middles = placeLabels(
      items.map((o, n) => ({ y: o.y, width: widths[n] })),
      {
        height: sumH,
        // у пустого отрезка число одно на три точки, стоящие стопкой
        dot: quiet ? dot + apart : dot,
        top,
        bottom,
        lines: LINES.map((_, n) => (dx: number) => {
          const next = ys[i + Math.sign(dx)];
          return next ? ys[i][n] + ((next[n] - ys[i][n]) * Math.abs(dx)) / slot : null;
        }),
      },
    );
    // белая подложка: линия или сетка не перечёркивает число
    middles.forEach((y, n) =>
      doc
        .save()
        .fillOpacity(0.88)
        .roundedRect(x - widths[n] / 2 - 1, y - sumSize * 0.44, widths[n] + 2, sumSize * 0.88, 1.5)
        .fill(C.white)
        .restore(),
    );
    LINES.forEach((s, n) => {
      doc.save().circle(x, ys[i][n], dot).lineWidth(0.8).fillAndStroke(s.color, C.white).restore();
    });
    // 0,605 — середина цифр Inter от верха строки
    items.forEach((o, n) =>
      centered(o.text, x, middles[n] - sumSize * 0.605, sumSize, 'bold', o.color),
    );

    let y = bottom + 4;
    for (const text of labels[i]) {
      centered(text, x, y, labelSize, 'semibold', C.ink700);
      y += lineH(labelSize);
    }
    if (i === running) centered(runningText, x, y, runningSize, 'regular', C.ink500);
  });

  if (note) l.text(note, M, bottom + below - 11, { size: 7.5, color: C.ink500 });
  l.y = bottom + below;
}

function footers(doc: Doc, input: ReportInput): void {
  const range = doc.bufferedPageRange();
  const period = periodText(input);
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // подвал стоит в нижнем поле: без этого pdfkit сочтёт его переполнением
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = PAGE_H - M - 12;
    doc
      .save()
      .rect(M, y - 8, W, 0.75)
      .fill(C.line)
      .restore();
    doc
      .font('regular')
      .fontSize(7)
      .fillColor(C.ink400)
      .text(`Отчёт основателя · ${period} · Конфиденциально — не пересылайте посторонним`, M, y, {
        width: W - 80,
        height: 10,
        lineBreak: false,
        ellipsis: true,
      });
    // на одной странице номер «1 из 1» ничего не говорит
    if (range.count > 1) {
      doc
        .font('semibold')
        .fontSize(7)
        .fillColor(C.ink500)
        .text(`Стр. ${i - range.start + 1} из ${range.count}`, M + W - 80, y, {
          width: 80,
          height: 10,
          align: 'right',
          lineBreak: false,
        });
    }
    doc.page.margins.bottom = bottom;
  }
}

/** Готовый PDF: итоги за период и график на одной странице */
export function buildPdf(input: PdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const period = periodText(input);
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: M, bottom: M, left: M, right: M },
      bufferPages: true,
      lang: 'ru-RU',
      displayTitle: true,
      info: {
        Title: `Отчёт основателя — Archidea Cleaning, ${period}`,
        Author: 'Archidea CRM',
        Subject: 'Итоги за период: выручка, чистый доход, рентабельность, заказы',
        CreationDate: input.createdAt,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      doc.registerFont('regular', FONT.regular);
      doc.registerFont('semibold', FONT.semibold);
      doc.registerFont('bold', FONT.bold);

      const l = new Layout(doc);
      header(l, input);
      cards(l, input);
      totalsTable(l, input);
      moneyChart(l, input);
      footers(doc, input);
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}
