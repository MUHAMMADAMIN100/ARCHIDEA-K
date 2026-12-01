import { reportChanges } from './report-audit';

const base = {
  clientName: 'Шер',
  address: 'ул. Айни, 1',
  workDate: new Date('2026-11-10T00:00:00.000Z') as Date | null,
  workEndDate: null as Date | null,
  unitsLabel: '100 м² по 25 с',
  extraServices: null as string | null,
  discount: 0,
  totalPrice: 2500,
  arrivedBy: null as string | null,
  brigadierName: 'Зарина' as string | null,
  managerName: 'Муслим' as string | null,
  workers: [
    { cleanerId: 'c1' as string | null, fullName: 'Зарина', days: 1, rate: 330, fine: 0, extra: 0 },
    { cleanerId: 'c2' as string | null, fullName: 'Гулнамо', days: 1, rate: 230, fine: 0, extra: 0 },
  ],
  expenses: [
    { title: 'Такси', amount: 40, initiator: null as string | null, comment: null as string | null },
  ],
};

describe('история ручной правки ведомости', () => {
  it('сохранили без изменений — записи нет, даже если строки пришли в другом порядке', () => {
    expect(reportChanges(base, { ...base, workers: [...base.workers].reverse() })).toEqual([]);
  });

  it('видно, кому и как изменили дни, ставку, штраф и доплату', () => {
    const workers = [
      { ...base.workers[0] },
      { ...base.workers[1], days: 3, rate: 250, fine: 20, extra: 50 },
    ];
    expect(reportChanges(base, { ...base, workers })).toEqual([
      {
        field: 'workers',
        label: 'Работники',
        before: 'Гулнамо: 1 дн. × 230 = 230',
        after: 'Гулнамо: 3 дн. × 250, штраф 20, доплата 50 = 780',
      },
    ]);
  });

  it('видно добавленного и удалённого работника', () => {
    const workers = [
      base.workers[0],
      { cleanerId: null, fullName: 'Сабо', days: 1, rate: 400, fine: 0, extra: 0 },
    ];
    expect(reportChanges(base, { ...base, workers })).toEqual([
      { field: 'workers', label: 'Работники', before: 'Гулнамо: 1 дн. × 230 = 230', after: null },
      { field: 'workers', label: 'Работники', before: null, after: 'Сабо: 1 дн. × 400 = 400' },
    ]);
  });

  it('два разовых с одним именем не склеиваются в одного', () => {
    const guest = { cleanerId: null, fullName: 'Сабо', days: 1, rate: 100, fine: 0, extra: 0 };
    const before = { ...base, workers: [guest, { ...guest, rate: 200 }] };
    expect(reportChanges(before, { ...base, workers: [guest] })).toEqual([
      { field: 'workers', label: 'Работники', before: 'Сабо: 1 дн. × 200 = 200', after: null },
    ]);
  });

  it('видно изменение дополнительных расходов', () => {
    const expenses = [
      { title: 'Такси', amount: 400, initiator: 'Зарина', comment: 'туда-обратно' },
    ];
    expect(reportChanges(base, { ...base, expenses })).toEqual([
      {
        field: 'expenses',
        label: 'Доп. расходы',
        before: 'Такси — 40',
        after: 'Такси — 400 (Зарина; туда-обратно)',
      },
    ]);
  });

  it('видно изменение суммы, скидки и даты', () => {
    const after = {
      ...base,
      totalPrice: 2000,
      discount: 500,
      workDate: new Date('2026-11-12T00:00:00.000Z'),
    };
    expect(reportChanges(base, after)).toEqual([
      { field: 'workDate', label: 'Дата работ', before: '10.11.2026', after: '12.11.2026' },
      { field: 'discount', label: 'Скидка', before: '0', after: '500' },
      { field: 'totalPrice', label: 'Сумма ведомости', before: '2500', after: '2000' },
    ]);
  });
});
