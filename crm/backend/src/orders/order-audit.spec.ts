import { deletedClientSummary, deletedOrderSummary, orderMoneyChanges } from './order-audit';

const base = {
  discount: 0,
  customExtras: null as unknown,
  additionalServices: null as unknown,
  guestCleaners: null as unknown,
  createdAt: new Date('2026-11-10T06:30:45.000Z'),
};

describe('история заказа: скидка, услуги, разовые клинеры и дата', () => {
  it('ничего не поменяли — записей нет', () => {
    expect(orderMoneyChanges(base, { ...base })).toEqual([]);
  });

  it('видно, какой была скидка и какой стала', () => {
    expect(orderMoneyChanges(base, { ...base, discount: 500 })).toEqual([
      { field: 'discount', label: 'Скидка', before: '0', after: '500' },
    ]);
  });

  it('разовый клинер записывается с именем и суммой', () => {
    const after = { ...base, guestCleaners: [{ fullName: 'Мичгона', rate: 183 }] };
    expect(orderMoneyChanges(base, after)).toEqual([
      {
        field: 'guestCleaners',
        label: 'Разовые клинеры',
        before: null,
        after: 'Мичгона — 183',
      },
    ]);
  });

  it('удалённого разового клинера тоже видно', () => {
    const before = {
      ...base,
      guestCleaners: [
        { fullName: 'Мичгона', rate: 183 },
        { fullName: 'Сабо', rate: 200 },
      ],
    };
    const [change] = orderMoneyChanges(before, {
      ...base,
      guestCleaners: [{ fullName: 'Сабо', rate: 200 }],
    });
    expect(change.before).toBe('Мичгона — 183; Сабо — 200');
    expect(change.after).toBe('Сабо — 200');
  });

  it('у допуслуг видно, вошла ли строка в сумму', () => {
    const [change] = orderMoneyChanges(base, {
      ...base,
      customExtras: [
        { title: 'Мойка окон', price: 300, checked: true },
        { title: 'Вынос мусора', price: 150, checked: false },
      ],
    });
    expect(change.field).toBe('customExtras');
    expect(change.after).toBe('Мойка окон — 300; Вынос мусора — 150 (не в сумме)');
  });

  it('дополнительные основные услуги записываются с суммой', () => {
    const [change] = orderMoneyChanges(base, {
      ...base,
      additionalServices: [{ key: 'X', title: 'После ремонта', total: 1080 }],
    });
    expect(change.field).toBe('additionalServices');
    expect(change.after).toBe('После ремонта — 1080');
  });

  it('перенос даты заказа виден', () => {
    const [change] = orderMoneyChanges(base, {
      ...base,
      createdAt: new Date('2026-10-30T06:30:00.000Z'),
    });
    expect(change).toEqual({
      field: 'createdAt',
      label: 'Дата оформления',
      before: '2026-11-10T06:30:45.000Z',
      after: '2026-10-30T06:30:00.000Z',
    });
  });

  it('форма отбрасывает секунды — это не перенос даты', () => {
    expect(
      orderMoneyChanges(base, { ...base, createdAt: new Date('2026-11-10T06:30:00.000Z') }),
    ).toEqual([]);
  });

  it('null, пустой список и мусор в старых заказах — одно и то же', () => {
    expect(
      orderMoneyChanges(base, {
        ...base,
        customExtras: [],
        additionalServices: [],
        guestCleaners: 'мусор',
      }),
    ).toEqual([]);
  });

  it('у нового заказа записывается только то, что заполнено', () => {
    const created = { ...base, discount: 200 };
    expect(orderMoneyChanges(null, created)).toEqual([
      { field: 'discount', label: 'Скидка', before: '0', after: '200' },
    ]);
    expect(orderMoneyChanges(null, base)).toEqual([]);
  });
});

describe('история удаления заказа', () => {
  it('сумма и оплата идут раньше причины, чтобы длинная причина их не вытеснила', () => {
    const text = deletedOrderSummary(
      { finalPrice: 5000, estimatedPrice: 100, paidAmount: 2000 },
      'дубль',
    );
    expect(text).toBe('Сумма 5000 сомони, оплачено 2000. Перенесён в корзину: дубль');
  });

  it('без причины и итога берётся предварительная сумма', () => {
    expect(
      deletedOrderSummary({ finalPrice: null, estimatedPrice: 900, paidAmount: 0 }),
    ).toBe('Сумма 900 сомони, оплачено 0. Перенесён в корзину');
  });
});

describe('история удаления клиента вместе с заказами', () => {
  it('суммы удалённых заказов складываются', () => {
    expect(
      deletedClientSummary([
        { finalPrice: 5000, estimatedPrice: 1, paidAmount: 2000 },
        { finalPrice: null, estimatedPrice: 900, paidAmount: 0 },
      ]),
    ).toBe('Перенесён в корзину вместе с заказами (2): сумма 5900 сомони, оплачено 2000');
  });

  it('у клиента без заказов о деньгах не пишем', () => {
    expect(deletedClientSummary([])).toBe('Перенесён в корзину вместе с заказами (0)');
  });
});
