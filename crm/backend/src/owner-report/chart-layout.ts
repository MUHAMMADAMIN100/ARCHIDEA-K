/*
 * Геометрия линейного графика: деления шкалы и место для каждого числа.
 *
 * Здесь только расчёт, без рисования: владелец просил точное число у каждой
 * точки трёх линий, и главное — чтобы числа не налезали друг на друга. Это
 * свойство проверяют тесты (chart-layout.spec.ts).
 *
 * Координата y растёт вниз, как на странице PDF.
 */

/** Шаг шкалы «круглым» числом: 1, 2 или 5 на степень десяти, не меньше `raw` */
export function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/** Деления шкалы внутри [min, max]: ноль есть всегда, промежутков — не больше `most` */
export function ticksOf(min: number, max: number, most: number): number[] {
  const step = niceStep((max - min) / most);
  const out: number[] = [];
  for (let n = Math.ceil(min / step); n * step <= max; n++) out.push(n * step);
  return out.map((t) => t || 0); // без «минус нуля»
}

/**
 * Разводит точки одного столбца, которые легли почти в одно место: когда
 * расходов не было, выручка и чистый доход равны, и без этого одна линия
 * целиком спрятала бы другую.
 */
export function spread(ys: number[], gap: number): number[] {
  const order = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b] || a - b);
  const out = [...ys];
  let group: number[] = [];
  const settle = () => {
    if (group.length > 1) {
      const middle = group.reduce((a, i) => a + ys[i], 0) / group.length;
      group.forEach((i, n) => (out[i] = middle + (n - (group.length - 1) / 2) * gap));
    }
    group = [];
  };
  for (const i of order) {
    if (group.length && ys[i] - ys[group[group.length - 1]] >= gap) settle();
    group.push(i);
  }
  settle();
  return out;
}

export interface Label {
  /** Где стоит точка */
  y: number;
  /** Ширина подписи */
  width: number;
}

export interface LabelSpace {
  /** Высота одной подписи вместе с просветом до соседней */
  height: number;
  /** Радиус точки */
  dot: number;
  /** Границы, за которые подписям нельзя */
  top: number;
  bottom: number;
  /** Высота каждой линии на расстоянии dx от столбца; null — линии там нет */
  lines: ((dx: number) => number | null)[];
}

/**
 * Середины подписей одного столбца, по одной на точку.
 *
 * Перебираем места над и под каждой точкой и берём самое чистое сочетание:
 * подписи не касаются друг друга и точек, по возможности не лежат на линиях,
 * стоят рядом со своей точкой и в том же порядке, что точки.
 */
export function placeLabels(labels: Label[], space: LabelSpace): number[] {
  const { height, dot, top, bottom, lines } = space;
  const STEP = 1.5;
  const near = dot + 0.2 + height / 2;

  const options = labels.map((label, i) => {
    const higher = labels.filter((o, j) => j !== i && o.y < label.y).length;
    const lower = labels.filter((o, j) => j !== i && o.y > label.y).length;
    const found: { at: number; cost: number }[] = [];
    for (const side of [-1, 1]) {
      for (let shift = 0; shift <= height * 3; shift += STEP) {
        const at = label.y + side * (near + shift);
        if (at - height / 2 < top || at + height / 2 > bottom) continue;
        // верхней точке число привычнее сверху, нижней — снизу
        let cost = shift + (side < 0 ? higher : lower) * 2;
        for (const other of labels) {
          if (other === label) continue;
          const gap = Math.abs(other.y - at);
          if (gap < height / 2 + dot) cost += 60;
          // число ближе к чужой точке, чем к своей, — его прочтут не там
          if (gap < Math.abs(label.y - at) - 0.5) cost += 6;
          // чужая точка между числом и своей точкой — тем более
          if ((other.y - at) * (other.y - label.y) < 0) cost += 12;
        }
        for (const line of lines) {
          for (const part of [-0.5, -0.25, 0.25, 0.5]) {
            const y = line(part * label.width);
            if (y !== null && Math.abs(y - at) < height / 2) cost += 3;
          }
        }
        found.push({ at, cost });
      }
    }
    // места нет вовсе — ставим у точки; на странице отчёта так не бывает
    return found.length ? found : [{ at: label.y, cost: 1000 }];
  });

  let best = { cost: Infinity, at: labels.map((l) => l.y) };
  const walk = (i: number, at: number[], cost: number): void => {
    if (cost >= best.cost) return;
    if (i === labels.length) {
      best = { cost, at };
      return;
    }
    for (const o of options[i]) {
      let sum = cost + o.cost;
      for (let j = 0; j < i; j++) {
        if (Math.abs(at[j] - o.at) < height) sum += 500;
        // порядок чисел сверху вниз — как у самих точек
        if ((labels[j].y - labels[i].y) * (at[j] - o.at) < 0) sum += 40;
      }
      walk(i + 1, [...at, o.at], sum);
    }
  };
  walk(0, [], 0);
  return best.at;
}
