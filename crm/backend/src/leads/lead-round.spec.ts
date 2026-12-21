import { LeadSeat, chooseLeadManager } from './lead-round';

/**
 * Раздача заявок с сайта — «случайно, но поровну» (решение владельца
 * 21.12.2026): жребий, но вторую заявку никто не получит, пока у коллеги
 * нет ни одной в текущем круге.
 */

const first = () => 0;
const seats = (rounds: Record<string, number>): LeadSeat[] =>
  Object.entries(rounds).map(([id, round]) => ({ id, round }));

/** Раздать n заявок, как это делает сервер: выбрать и записать круг */
function deal(pool: LeadSeat[], n: number): string[] {
  const byId = new Map(pool.map((s) => [s.id, { ...s }]));
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const got = chooseLeadManager([...byId.values()])!;
    byId.get(got.id)!.round = got.round;
    out.push(got.id);
  }
  return out;
}

describe('chooseLeadManager', () => {
  it('никого в раздаче — заявка без менеджера', () => {
    expect(chooseLeadManager([])).toBeNull();
  });

  it('первая заявка после выкладки — жребий среди всех, круг 1', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const got = chooseLeadManager(seats({ a: 0, b: 0, c: 0 }))!;
      expect(got.round).toBe(1);
      seen.add(got.id);
    }
    expect([...seen].sort()).toEqual(['a', 'b', 'c']);
  });

  it('жребий только среди тех, кто ещё не получал заявку в круге', () => {
    expect(chooseLeadManager(seats({ a: 3, b: 3, c: 2 }), first)).toEqual({ id: 'c', round: 3 });
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) seen.add(chooseLeadManager(seats({ a: 3, b: 2, c: 2 }))!.id);
    expect([...seen].sort()).toEqual(['b', 'c']);
  });

  it('все получили по заявке — новый круг среди всех', () => {
    expect(chooseLeadManager(seats({ a: 4, b: 4 }), first)).toEqual({ id: 'a', round: 5 });
  });

  it('новичок получает одну заявку в текущем круге, а не догоняет остальных', () => {
    const got = deal(seats({ a: 7, b: 7, c: 7, n: 0 }), 5);
    // сначала новичок (все остальные круг 7 уже прошли), дальше — новый круг на всех
    expect(got[0]).toBe('n');
    expect(new Set(got.slice(1)).size).toBe(4);
  });

  it('кто вне раздачи, того и нет в жребии — сервер передаёт только раздачу', () => {
    for (let i = 0; i < 100; i++) {
      expect(['a', 'b']).toContain(chooseLeadManager(seats({ a: 1, b: 0 }))!.id);
    }
  });

  it('за много заявок у всех поровну, а порядок каждый раз разный', () => {
    const pool = seats({ m1: 0, m2: 0, m3: 0, m4: 0 });
    const got = deal(pool, 400);
    const count = new Map<string, number>();
    for (const id of got) count.set(id, (count.get(id) ?? 0) + 1);
    for (const s of pool) expect(count.get(s.id)).toBe(100);

    // каждые четыре заявки подряд — по одной каждому
    const rounds: string[] = [];
    for (let i = 0; i < got.length; i += 4) {
      const round = got.slice(i, i + 4);
      expect(new Set(round).size).toBe(4);
      rounds.push(round.join(','));
    }
    // порядок внутри круга — жребий, а не одна и та же очередь
    expect(new Set(rounds).size).toBeGreaterThan(5);
  });

  it('в любой момент разница между сотрудниками не больше одной заявки', () => {
    const pool = seats({ a: 0, b: 0, c: 0 });
    const got = deal(pool, 61);
    const count = new Map<string, number>();
    for (const id of got) {
      count.set(id, (count.get(id) ?? 0) + 1);
      const values = pool.map((s) => count.get(s.id) ?? 0);
      expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
    }
  });
});
