import { join } from 'path';
import PDFDocument from 'pdfkit';
import { formatDateTime } from '../common/time/dushanbe';
import { Facts } from './facts';
import { ReportInput } from './sheets';
import {
  cardDelta,
  chartSeries,
  ChartPoint,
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
 * крупные карточки, таблица всех итогов и график выручки — и больше ничего.
 * График обязан быть понятен любому человеку: мало крупных столбиков, сумма
 * написана над каждым, шкалы и столбиков вниз нет. Цифры — из тех же расчётов,
 * что Excel (summary.ts), поэтому файлы между собой и с экраном «Аналитика»
 * не расходятся.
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
 * График выручки: столбик, над ним — сколько пришло и сколько осталось.
 *
 * Шкалы нет — суммы написаны целиком. Минус показан красным числом, а не
 * столбиком вниз: он означает лишь, что в эти дни оплатили большой расход.
 */
function revenueChart(l: Layout, input: PdfInput): void {
  const { doc } = l;
  const { unit, points, undated, emptyBefore } = chartSeries(input.facts);
  const title = `Выручка ${UNIT_TITLE[unit]}`;
  if (!points.some((p) => p.revenue !== 0 || p.net !== 0)) {
    l.section(title, undefined, 40);
    l.empty('За период не было оплат и расходов — графику нечего показать');
    return;
  }

  const minus = points.some((p) => p.net < 0);
  l.section(
    title,
    'Чёрное число — пришло денег (выручка). Зелёное — осталось после всех расходов (чистый доход).' +
      (minus ? ' Красное — расходов было больше, чем пришло.' : ''),
    120,
  );

  const slot = W / points.length;
  const room = slot - 5;
  const widest = (texts: string[], font: 'regular' | 'semibold' | 'bold', size: number) => {
    doc.font(font).fontSize(size);
    return Math.max(0, ...texts.map((t) => doc.widthOfString(t)));
  };
  /** Самый крупный размер, при котором все подписи ряда входят; null — не входят и мелкими */
  const fit = (
    texts: string[],
    font: 'regular' | 'semibold' | 'bold',
    from: number,
    to: number,
  ) => {
    for (let size = from; size >= to; size -= 0.25)
      if (widest(texts, font, size) <= room) return size;
    return null;
  };

  // суммы: целиком, а если такие длинные, что не входят и мелко, — «1,2 млн»
  let revenue = points.map((p) => money(p.revenue));
  let revenueSize = fit(revenue, 'bold', 11, 6.5);
  if (!revenueSize) {
    revenue = points.map((p) => compact(p.revenue));
    revenueSize = fit(revenue, 'bold', 11, 5) ?? 5;
  }

  // «осталось 41 200»; когда столбиков много — просто цветное число
  const quiet = (p: ChartPoint) => p.revenue === 0 && p.net === 0;
  let net = points.map((p) =>
    quiet(p) ? '' : p.net < 0 ? `в минусе ${money(-p.net)}` : `осталось ${money(p.net)}`,
  );
  let netSize = fit(net, 'semibold', 8.5, 6.5);
  if (!netSize) {
    net = points.map((p) => (quiet(p) ? '' : money(p.net)));
    netSize = fit(net, 'semibold', 8.5, 6);
  }
  if (!netSize) {
    net = points.map((p) => (quiet(p) ? '' : compact(p.net)));
    netSize = fit(net, 'semibold', 8.5, 5) ?? 5;
  }

  // «сентябрь», а когда тесно — «сен»
  let labels = points.map((p) => p.label);
  let labelSize = fit(labels.flat(), 'semibold', 8.5, 7.5);
  if (!labelSize) {
    labels = points.map((p) => p.short);
    labelSize = fit(labels.flat(), 'semibold', 8.5, 5.5) ?? 5.5;
  }
  const labelLines = Math.max(...labels.map((lines) => lines.length));
  const running = points.find((p) => p.running);
  let runningText = running ? RUNNING[unit] : '';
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

  const lineH = (size: number) => size * 1.3;
  const above = lineH(revenueSize) + lineH(netSize) + 3;
  const below =
    5 + labelLines * lineH(labelSize) + (running ? lineH(runningSize) : 0) + (note ? 14 : 0);
  // столбики занимают всё место, что осталось на странице
  const barsH = Math.min(130, Math.max(50, BOTTOM - l.y - above - below - 2));
  const zero = l.y + above + barsH;
  const max = Math.max(1, ...points.map((p) => p.revenue));
  const barW = Math.min(64, slot * 0.62);

  points.forEach((p, i) => {
    const x = M + slot * i;
    const h = p.revenue > 0 ? Math.max((p.revenue / max) * barsH, 2) : 0;
    const line = (
      text: string,
      y: number,
      size: number,
      font: 'regular' | 'semibold' | 'bold',
      color: string,
    ) => {
      if (!text) return;
      // ширину не задаём: подпись уже измерена, обрезать её нельзя
      doc.font(font).fontSize(size);
      l.text(text, x + (slot - doc.widthOfString(text)) / 2, y, { size, font, color });
    };
    if (h) {
      const r = Math.min(3, h / 2);
      const bx = x + (slot - barW) / 2;
      doc
        .save()
        .moveTo(bx, zero)
        .lineTo(bx, zero - h + r)
        .quadraticCurveTo(bx, zero - h, bx + r, zero - h)
        .lineTo(bx + barW - r, zero - h)
        .quadraticCurveTo(bx + barW, zero - h, bx + barW, zero - h + r)
        .lineTo(bx + barW, zero)
        .fill(C.brand)
        .restore();
    }
    // у пустого отрезка второй строки нет — ноль стоит прямо на линии
    const top = zero - h - above + (net[i] ? 0 : lineH(netSize));
    line(revenue[i], top, revenueSize, 'bold', p.revenue ? C.ink900 : C.ink400);
    line(net[i], top + lineH(revenueSize), netSize, 'semibold', p.net < 0 ? C.red : C.green);

    let y = zero + 5;
    for (const text of labels[i]) {
      line(text, y, labelSize, 'semibold', C.ink700);
      y += lineH(labelSize);
    }
    if (p === running) line(runningText, y, runningSize, 'regular', C.ink500);
  });

  doc
    .save()
    .moveTo(M, zero)
    .lineTo(M + W, zero)
    .lineWidth(1)
    .strokeColor(C.ink300)
    .stroke()
    .restore();
  if (note) l.text(note, M, zero + below - 11, { size: 7.5, color: C.ink500 });
  l.y = zero + below;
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

/** Готовый PDF: итоги за период на одной странице */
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
      revenueChart(l, input);
      footers(doc, input);
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}
