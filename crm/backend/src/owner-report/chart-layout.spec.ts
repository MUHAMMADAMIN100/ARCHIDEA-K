import { Label, LabelSpace, niceStep, placeLabels, spread, ticksOf } from './chart-layout';

describe('шкала графика', () => {
  it('шаг — круглое число не меньше нужного', () => {
    expect([1, 3, 7, 21_000, 31_009, 100_000, 260_000].map(niceStep)).toEqual([
      1, 5, 10, 50_000, 50_000, 100_000, 500_000,
    ]);
    // доли сомони на шкале не нужны
    expect(niceStep(0.2)).toBe(1);
  });

  it('деления: ноль есть всегда, за края не выходят, их немного', () => {
    expect(ticksOf(0, 155_047, 5)).toEqual([0, 50_000, 100_000, 150_000]);
    expect(ticksOf(-7_400, 66_000, 5)).toEqual([0, 20_000, 40_000, 60_000]);
    expect(ticksOf(-12_000, 12_000, 5)).toEqual([-10_000, -5_000, 0, 5_000, 10_000]);
    expect(ticksOf(-900, 0, 5).some((t) => Object.is(t, -0))).toBe(false);
    for (const [min, max] of [
      [0, 1],
      [0, 999],
      [-3, 7],
      [-98_765_432, 1_234],
      [0, 9_876_543_210],
    ]) {
      const t = ticksOf(min, max, 5);
      expect(t).toContain(0);
      expect(t.length).toBeLessThanOrEqual(6);
      expect(t.every((v) => v >= min && v <= max)).toBe(true);
    }
  });
});

describe('точки, которые легли в одно место', () => {
  it('выручка = чистый доход: разводим поровну, выручка сверху', () => {
    expect(spread([50, 120, 50], 2)).toEqual([49, 120, 51]);
  });

  it('далёкие точки не двигаем', () => {
    expect(spread([10, 60, 30], 2)).toEqual([10, 60, 30]);
  });

  it('все три вместе — в том же порядке', () => {
    expect(spread([80, 80, 80], 2)).toEqual([78, 80, 82]);
  });
});

describe('место для чисел', () => {
  const TOP = 0;
  const BOTTOM = 170;
  const space = (over: Partial<LabelSpace> = {}): LabelSpace => ({
    height: 9,
    dot: 3,
    top: TOP,
    bottom: BOTTOM,
    lines: [],
    ...over,
  });
  const at = (...ys: number[]): Label[] => ys.map((y) => ({ y, width: 34 }));

  it('верхнее число — над точкой, нижнее — под точкой', () => {
    const [revenue, spent, net] = placeLabels(at(40, 80, 130), space());
    expect(revenue).toBeLessThan(40);
    expect(net).toBeGreaterThan(130);
    // среднее — вплотную к своей точке
    expect(Math.abs(spent - 80)).toBeLessThan(9);
  });

  it('число уходит с линии, если рядом есть чистое место', () => {
    // линия круто идёт вниз вправо и вверх влево: одинаково мешает с обеих сторон, кроме верха
    const up = (dx: number) => 80 + Math.abs(dx) * 0.6;
    const [only] = placeLabels(at(80), space({ lines: [up] }));
    expect(only).toBeLessThan(80);
    const down = (dx: number) => 80 - Math.abs(dx) * 0.6;
    const [other] = placeLabels(at(80), space({ lines: [down] }));
    expect(other).toBeGreaterThan(80);
  });

  it('в любых сочетаниях числа не касаются друг друга, чужих точек и краёв', () => {
    // выручка − расходы = чистый доход; перебираем суммы и масштабы, без случайностей
    let checked = 0;
    const bad: unknown[] = [];
    for (const max of [100, 160, 400]) {
      for (const min of [0, -40, -100]) {
        const pad = 15;
        const yOf = (v: number) => TOP + pad + ((max - v) / (max - min)) * (BOTTOM - TOP - pad * 2);
        for (let revenue = 0; revenue <= 100; revenue += 4) {
          for (let spent = 0; spent <= 100 && revenue - spent >= min; spent += 3) {
            const points = spread([revenue, spent, revenue - spent].map(yOf), 2);
            const labels = placeLabels(at(...points), space());
            const clean = labels.every(
              (y, i) =>
                y - 4.5 >= TOP &&
                y + 4.5 <= BOTTOM &&
                points.every((p) => Math.abs(p - y) >= 7.4) &&
                labels.every((o, j) => i === j || Math.abs(o - y) >= 9),
            );
            if (!clean) bad.push({ max, min, revenue, spent, points, labels });
            checked++;
          }
        }
      }
    }
    expect(bad).toEqual([]);
    expect(checked).toBeGreaterThan(4000);
  });
});
