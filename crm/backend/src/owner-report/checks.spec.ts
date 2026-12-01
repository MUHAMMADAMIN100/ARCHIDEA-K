import { runChecks } from './checks';
import { Facts, orderEconomics } from './facts';
import {
  audit,
  deleted,
  expense,
  facts,
  lead,
  order,
  payment,
  report,
  visit,
} from './test-facts';

/** Случаи с этим названием */
const found = (f: Partial<Facts>, title: string) =>
  runChecks(facts(f)).filter((x) => x.title === title);

/** Одна-единственная отметка с этим названием */
const one = (f: Partial<Facts>, title: string) => {
  const list = found(f, title);
  expect(list.map((x) => x.details)).toHaveLength(1);
  return list[0];
};

describe('экономика заказа — по правилу плитки «ЗП клинеров»', () => {
  const people = [
    { rate: 330, guest: false },
    { rate: 183, guest: true },
  ];

  it('разовый считается один раз из карточки, сколько бы ни было выездов', () => {
    expect(
      orderEconomics({
        price: 2500,
        visits: [{ people }, { people: [{ rate: 330, guest: false }] }],
        guests: [{ fullName: 'Мичгона', rate: 183 }],
        expenses: 100,
      }),
    ).toEqual({ staffPay: 660, guestPay: 183, guestPayMissed: 0, profit: 1557 });
  });

  it('без выезда выплата разовому показана отдельно, но прибыль уменьшает', () => {
    expect(
      orderEconomics({
        price: 1000,
        visits: [],
        guests: [{ fullName: 'Сабо', rate: 400 }],
        expenses: 0,
      }),
    ).toEqual({ staffPay: 0, guestPay: 0, guestPayMissed: 400, profit: 600 });
  });
});

describe('честная работа не получает отметок', () => {
  it('обычный оплаченный заказ с платежом, выездом, ведомостью и расходом', () => {
    expect(
      runChecks(
        facts({
          orders: [order()],
          payments: [payment()],
          entries: [
            expense(),
            expense({
              id: 'i1',
              kind: 'INCOME',
              category: 'ORDER_PAYMENT',
              amount: 2500,
              title: 'Оплата заказа — наличные',
              manual: false,
              hasAutoKey: true,
              orderId: 'o1',
            }),
          ],
          visits: [visit()],
          reports: [report()],
        }),
      ),
    ).toEqual([]);
  });

  it('новая заявка, с которой работают', () => {
    expect(runChecks(facts({ orders: [lead()] }))).toEqual([]);
  });

  it('пустой период', () => {
    expect(runChecks(facts())).toEqual([]);
  });
});

describe('цены и скидки', () => {
  it('отмечается любая скидка, срочность зависит от процента', () => {
    const withDiscount = (discount: number) =>
      one(
        {
          orders: [
            order({
              discount,
              price: 1000 - discount,
              priceBefore: 1000,
              calcTotal: 1000 - discount,
              paid: 1000 - discount,
              paymentsSum: 1000 - discount,
              bookIncome: 1000 - discount,
              staffPay: 100,
              profit: 900 - discount,
            }),
          ],
        },
        'Скидка',
      );
    expect(withDiscount(1)).toMatchObject({ level: 'LOW', amount: 1, who: 'Муслим' });
    expect(withDiscount(99).level).toBe('LOW');
    expect(withDiscount(100).level).toBe('MEDIUM');
    expect(withDiscount(200).level).toBe('HIGH');
  });

  it('у постоянной скидки клиента это указано', () => {
    const f = one(
      {
        orders: [order({ discount: 100, clientDiscount: 100, priceBefore: 2600, calcTotal: 2500 })],
      },
      'Скидка',
    );
    expect(f.details).toContain('постоянная скидка клиента');
  });

  it('скидка в отказе денег не отняла', () => {
    expect(
      found({ orders: [lead({ stage: 'REJECTED', discount: 500, rejectionReason: 'дорого' })] }, 'Скидка'),
    ).toEqual([]);
  });

  it('скидка заказа из другого периода в этот отчёт не попадает', () => {
    expect(found({ orders: [lead({ discount: 500, inFunnel: false })] }, 'Скидка')).toEqual([]);
  });

  it('ручная цена ниже расчёта', () => {
    const f = one(
      { orders: [order({ isManualPrice: true, calcTotal: 3500 })] },
      'Цена снижена вручную',
    );
    expect(f).toMatchObject({ level: 'HIGH', amount: 1000 });
  });

  it('ручная цена выше расчёта — не потеря', () => {
    expect(
      found({ orders: [order({ isManualPrice: true, calcTotal: 2000 })] }, 'Цена снижена вручную'),
    ).toEqual([]);
  });

  it('если прайс меняли после заказа, отметка мягче и об этом сказано', () => {
    const f = one(
      { orders: [order({ isManualPrice: true, calcTotal: 3500, tariffDay: '2026-11-20' })] },
      'Цена снижена вручную',
    );
    expect(f.level).toBe('LOW');
    expect(f.details).toContain('прайс меняли после заказа');
  });

  it('цена за единицу ниже прайса', () => {
    const f = one({ orders: [order({ unitPrice: 20 })] }, 'Цена за единицу ниже прайса');
    expect(f).toMatchObject({ level: 'HIGH', amount: 500 });
  });

  it('при минимальной цене и ручной сумме цена за единицу ничего не решает', () => {
    const title = 'Цена за единицу ниже прайса';
    expect(found({ orders: [order({ unitPrice: 20, minimumApplied: true })] }, title)).toEqual([]);
    expect(found({ orders: [order({ unitPrice: 20, isManualPrice: true })] }, title)).toEqual([]);
  });

  it('сумму снизили после уборки — видно, кто это сделал', () => {
    const changes = [
      { field: 'finalPrice', label: 'Итоговая сумма', before: '3000', after: '2500' },
      { field: 'discount', label: 'Скидка', before: '0', after: '500' },
    ];
    const f = one(
      { orders: [order()], audit: [audit({ changes, actorName: 'Ибодат' })] },
      'Сумму снизили после уборки',
    );
    expect(f).toMatchObject({ level: 'HIGH', amount: 500, who: 'Ибодат', orderId: 'o1' });
    expect(f.details).toContain('Скидка: 0 → 500');
  });

  it('до уборки и в день уборки цену снижать нормально', () => {
    const changes = [
      { field: 'finalPrice', label: 'Итоговая сумма', before: '3000', after: '2500' },
    ];
    expect(
      found(
        { orders: [order()], audit: [audit({ changes, day: '2026-11-12' })] },
        'Сумму снизили после уборки',
      ),
    ).toEqual([]);
  });

  it('старый заказ внесли после уборки — правки в день внесения нормальны', () => {
    const changes = [
      { field: 'finalPrice', label: 'Итоговая сумма', before: '3000', after: '2500' },
    ];
    const orders = [order({ registeredDay: '2026-11-20' })];
    const title = 'Сумму снизили после уборки';
    expect(found({ orders, audit: [audit({ changes, day: '2026-11-20' })] }, title)).toEqual([]);
    expect(one({ orders, audit: [audit({ changes, day: '2026-11-21' })] }, title).level).toBe(
      'HIGH',
    );
  });

  it('оплаченный заказ без суммы', () => {
    const f = one(
      {
        orders: [
          order({ price: 0, priceBefore: 0, calcTotal: 0, paid: 0, paymentsSum: 0, bookIncome: 0 }),
        ],
      },
      'Заказ без суммы',
    );
    expect(f.level).toBe('HIGH');
  });
});

describe('долги и оплаты', () => {
  const debtor = (cleaningEnd: string, over = {}) =>
    lead({
      stage: 'DONE',
      cleaningStart: cleaningEnd,
      cleaningEnd,
      paid: 500,
      paymentsSum: 500,
      debt: 2000,
      ...over,
    });

  it('долг отмечается ровно с седьмого дня после уборки', () => {
    const title = 'Долг после уборки';
    expect(found({ orders: [debtor('2026-11-25')] }, title)).toEqual([]);
    expect(one({ orders: [debtor('2026-11-24')] }, title)).toMatchObject({
      level: 'MEDIUM',
      amount: 2000,
    });
    expect(one({ orders: [debtor('2026-11-01')] }, title).level).toBe('HIGH');
  });

  it('старый долг не теряется, даже если заказ из прошлого периода', () => {
    expect(
      one(
        { orders: [debtor('2026-10-05', { inFunnel: false, day: '2026-10-01' })] },
        'Долг после уборки',
      ).amount,
    ).toBe(2000);
  });

  it('выполненный заказ без даты уборки считается от даты оформления', () => {
    const f = one(
      { orders: [debtor('2026-11-01', { cleaningStart: null, cleaningEnd: null })] },
      'Долг после уборки',
    );
    expect(f.details).toContain('дата уборки не указана');
  });

  it('заказ закрыт, а оплачен не полностью — одна отметка, а не две', () => {
    const orders = [order({ paid: 2000, paymentsSum: 2000, debt: 500 })];
    expect(one({ orders }, 'Закрыт без полной оплаты')).toMatchObject({
      level: 'HIGH',
      amount: 500,
    });
    expect(found({ orders }, 'Долг после уборки')).toEqual([]);
  });

  it('карточка показывает не ту сумму, что платежи', () => {
    expect(
      one({ orders: [order({ paymentsSum: 2000 })] }, 'Оплата не сходится с платежами'),
    ).toMatchObject({ level: 'HIGH', amount: 500 });
  });

  it('клиент заплатил больше цены', () => {
    expect(
      one({ orders: [order({ paid: 2700, paymentsSum: 2700 })] }, 'Клиент переплатил').amount,
    ).toBe(200);
  });

  it('доход в книге меньше цены заказа — срочно, больше — просто проверить', () => {
    const title = 'Доход в книге не сходится с заказом';
    expect(one({ orders: [order({ bookIncome: 2000 })] }, title)).toMatchObject({
      level: 'HIGH',
      amount: 500,
    });
    expect(one({ orders: [order({ bookIncome: 2600 })] }, title).level).toBe('MEDIUM');
  });

  it('деньги внесли в CRM через неделю после получения', () => {
    const title = 'Оплату внесли с опозданием';
    expect(found({ payments: [payment({ createdDay: '2026-11-18' })] }, title)).toEqual([]);
    expect(one({ payments: [payment({ createdDay: '2026-11-19' })] }, title)).toMatchObject({
      level: 'MEDIUM',
      amount: 2500,
      who: 'Муслим',
    });
  });

  it('перенесённые системой старые платежи не считаются опозданием', () => {
    expect(
      found(
        { payments: [payment({ createdDay: '2026-11-30', createdById: null })] },
        'Оплату внесли с опозданием',
      ),
    ).toEqual([]);
  });

  it('если поздно внесли сам заказ, отметка мягче и причина указана', () => {
    const f = one(
      { payments: [payment({ createdDay: '2026-11-25', orderRegisteredDay: '2026-11-25' })] },
      'Оплату внесли с опозданием',
    );
    expect(f.level).toBe('LOW');
    expect(f.details).toContain('Сам заказ внесли в CRM только 25.11.2026');
  });

  it('платёж уменьшили', () => {
    const f = one(
      {
        orders: [order()],
        audit: [
          audit({
            title: 'Заказ — оплата',
            summary: 'Платёж изменён: 2500 → 1500 сомони, наличные',
          }),
        ],
      },
      'Платёж изменили',
    );
    expect(f).toMatchObject({ level: 'HIGH', amount: 1000, subject: 'Фархунда' });
  });

  it('изменение только способа или даты платежа — проверить, без суммы', () => {
    const f = one(
      { audit: [audit({ summary: 'Платёж изменён: 2500 → 2500 сомони, Алиф' })] },
      'Платёж изменили',
    );
    expect(f).toMatchObject({ level: 'MEDIUM', amount: null });
  });
});

describe('заказы', () => {
  it('день уборки прошёл, а этап прежний', () => {
    const title = 'День уборки прошёл, этап не сменили';
    const confirmed = (end: string) =>
      lead({ stage: 'CONFIRMED', cleaningStart: end, cleaningEnd: end });
    expect(found({ orders: [confirmed('2026-11-29')] }, title)).toEqual([]);
    expect(one({ orders: [confirmed('2026-11-28')] }, title).level).toBe('MEDIUM');
    expect(one({ orders: [confirmed('2026-11-24')] }, title).level).toBe('HIGH');
  });

  it('отказ, хотя клиент заплатил', () => {
    expect(
      one(
        { orders: [lead({ stage: 'REJECTED', rejectionReason: 'передумал', paid: 700 })] },
        'Отказ после уборки или оплаты',
      ),
    ).toMatchObject({ level: 'HIGH', amount: 700 });
  });

  it('отказ оформили в день уборки или позже, когда команда уже была назначена', () => {
    const title = 'Отказ после уборки или оплаты';
    const rejected = (updatedDay: string) =>
      lead({
        stage: 'REJECTED',
        rejectionReason: 'передумал',
        team: [{ id: 'c1', name: 'Зарина' }],
        cleaningStart: '2026-11-12',
        cleaningEnd: '2026-11-12',
        updatedDay,
      });
    expect(one({ orders: [rejected('2026-11-12')] }, title).level).toBe('MEDIUM');
    expect(found({ orders: [rejected('2026-11-11')] }, title)).toEqual([]);
  });

  it('оплаченный заказ отнесён к другому месяцу — видно, кто менял дату', () => {
    const f = one(
      {
        orders: [order({ day: '2026-11-30', registeredDay: '2026-12-10' })],
        audit: [
          audit({
            day: '2026-12-10',
            actorName: 'Ибодат',
            changes: [
              {
                field: 'createdAt',
                label: 'Дата оформления',
                before: '2026-12-10T05:00:00.000Z',
                after: '2026-11-30T05:00:00.000Z',
              },
            ],
          }),
        ],
      },
      'Заказ отнесён к другому месяцу',
    );
    expect(f).toMatchObject({ level: 'MEDIUM', who: 'Ибодат', amount: 2500 });
  });

  it('дата в пределах того же месяца ни на что не влияет', () => {
    expect(
      found(
        { orders: [order({ day: '2026-11-01', registeredDay: '2026-11-25' })] },
        'Заказ отнесён к другому месяцу',
      ),
    ).toEqual([]);
  });

  it('два заказа одного клиента на один день уборки', () => {
    const title = 'Похоже на дубль заказа';
    expect(one({ orders: [order(), order({ id: 'o2' })] }, title)).toMatchObject({
      level: 'MEDIUM',
      amount: 2500,
    });
    expect(
      found(
        { orders: [order(), order({ id: 'o2', cleaningStart: '2026-11-20', day: '2026-11-19' })] },
        title,
      ),
    ).toEqual([]);
  });

  it('оплаченный заказ возвращали в работу', () => {
    const f = one(
      {
        orders: [order()],
        audit: [
          audit({
            action: 'STAGE_CHANGE',
            summary: 'Оплачено / Закрыто → В работе',
            actorName: 'Ибодат',
          }),
        ],
      },
      'Оплаченный заказ возвращали в работу',
    );
    expect(f).toMatchObject({ level: 'MEDIUM', who: 'Ибодат', amount: 2500 });
  });

  it('сотрудник назначил чужой заказ на себя', () => {
    const title = 'Сотрудник назначил чужой заказ на себя';
    const moved = (before: string | null, after: string) =>
      audit({
        actorId: 'm1',
        changes: [{ field: 'managerId', label: 'Ответственный менеджер', before, after }],
      });
    expect(one({ orders: [order()], audit: [moved('m2', 'm1')] }, title).who).toBe('Муслим');
    // взял свободную заявку или передал коллеге — обычная работа
    expect(found({ orders: [order()], audit: [moved(null, 'm1')] }, title)).toEqual([]);
    expect(found({ orders: [order()], audit: [moved('m1', 'm2')] }, title)).toEqual([]);
  });

  it('оплаченный заказ без ответственного', () => {
    expect(
      one({ orders: [order({ managerId: null, managerName: null })] }, 'Заказ без ответственного')
        .who,
    ).toBeNull();
  });

  it('убыточный заказ', () => {
    const f = one({ orders: [order({ staffPay: 3000, profit: -500 })] }, 'Убыточный заказ');
    expect(f).toMatchObject({ level: 'HIGH', amount: 500 });
  });

  it('зарплата съела больше половины цены', () => {
    const title = 'Зарплата больше половины цены';
    expect(
      one({ orders: [order({ staffPay: 1300, profit: 1200 })] }, title),
    ).toMatchObject({ level: 'MEDIUM', amount: 1300 });
    expect(found({ orders: [order({ staffPay: 1250, profit: 1250 })] }, title)).toEqual([]);
  });

  it('убыточный заказ не получает вторую отметку про зарплату', () => {
    expect(
      found({ orders: [order({ staffPay: 3000, profit: -500 })] }, 'Зарплата больше половины цены'),
    ).toEqual([]);
  });

  it('заказ оплачен, а зарплаты клинерам нет', () => {
    expect(
      one({ orders: [order({ staffPay: 0, profit: 2500 })] }, 'Нет зарплаты клинеров').level,
    ).toBe('MEDIUM');
  });
});

describe('доходы и расходы', () => {
  it('один и тот же расход дважды за день', () => {
    const title = 'Похоже на двойной расход';
    expect(
      one({ entries: [expense(), expense({ id: 'e2', title: ' такси ' })] }, title),
    ).toMatchObject({ level: 'MEDIUM', amount: 100 });
    expect(found({ entries: [expense(), expense({ id: 'e2', amount: 90 })] }, title)).toEqual([]);
    expect(
      found({ entries: [expense(), expense({ id: 'e2', day: '2026-11-13' })] }, title),
    ).toEqual([]);
  });

  it('расход втрое больше обычного по своей статье', () => {
    const usual = [1, 2, 3, 4].map((n) =>
      expense({ id: `u${n}`, title: `Такси ${n}`, amount: 200, day: `2026-11-0${n}` }),
    );
    const title = 'Необычно крупный расход';
    expect(
      one({ entries: [...usual, expense({ id: 'big', title: 'Авто', amount: 600 })] }, title),
    ).toMatchObject({ level: 'MEDIUM', amount: 600 });
    // данных мало — судить не по чему
    expect(
      found({ entries: [...usual.slice(1), expense({ id: 'big', title: 'Авто', amount: 600 })] }, title),
    ).toEqual([]);
  });

  it('прочий расход без пояснения', () => {
    const other = { category: 'OTHER_EXPENSE' as const, categoryLabel: 'Прочий расход' };
    const title = 'Прочий расход без пояснения';
    expect(one({ entries: [expense({ ...other, comment: null })] }, title).level).toBe('LOW');
    expect(found({ entries: [expense(other)] }, title)).toEqual([]);
  });

  it('расход внесли через неделю и позже', () => {
    const title = 'Расход внесли с опозданием';
    expect(one({ entries: [expense({ createdDay: '2026-11-19' })] }, title).level).toBe('LOW');
    expect(found({ entries: [expense({ createdDay: '2026-11-18' })] }, title)).toEqual([]);
  });

  it('расход увеличили или доход уменьшили — срочно', () => {
    const changed = (kind: string, before: string, after: string) =>
      audit({
        entity: 'FINANCE',
        entityId: 'e1',
        title: `${kind} — Такси (${after} с.)`,
        changes: [{ field: 'amount', label: 'Сумма', before, after }],
      });
    const title = 'Запись в книге изменили';
    expect(one({ audit: [changed('Расход', '100', '900')] }, title)).toMatchObject({
      level: 'HIGH',
      amount: 800,
    });
    expect(one({ audit: [changed('Доход', '900', '100')] }, title)).toMatchObject({
      level: 'HIGH',
      amount: 800,
    });
    expect(one({ audit: [changed('Расход', '900', '100')] }, title).level).toBe('MEDIUM');
  });

  it('автоматическое обновление книги без правки суммы — не отметка', () => {
    expect(
      found(
        { audit: [audit({ entity: 'FINANCE', summary: 'Оплата по заказу — наличные' })] },
        'Запись в книге изменили',
      ),
    ).toEqual([]);
  });

  it('доход «оплата заказа», не привязанный к заказу', () => {
    const income = expense({
      kind: 'INCOME',
      category: 'ORDER_PAYMENT',
      categoryLabel: 'Оплата заказа',
      amount: 900,
    });
    expect(one({ entries: [income] }, 'Оплата заказа без самого заказа').amount).toBe(900);
  });

  it('ЗП клинеров и по выездам, и в книге', () => {
    const inBook = expense({
      category: 'CLEANERS_SALARY',
      categoryLabel: 'ЗП клинеров',
      amount: 500,
    });
    const title = 'Возможен двойной учёт ЗП клинеров';
    expect(one({ orders: [order()], entries: [inBook] }, title)).toMatchObject({
      level: 'MEDIUM',
      amount: 500,
    });
    expect(found({ entries: [inBook] }, title)).toEqual([]);
  });

  it('премия самому себе', () => {
    const bonus = {
      id: 'b1',
      day: '2026-11-15',
      recipientName: 'Ибодат',
      userId: 's1',
      cleanerId: null,
      amount: 1000,
      reason: 'за месяц',
      createdById: 's1',
      createdByName: 'Ибодат',
      paidDay: null,
    };
    const title = 'Премия самому себе';
    expect(one({ bonuses: [bonus] }, title)).toMatchObject({ level: 'HIGH', amount: 1000 });
    expect(found({ bonuses: [{ ...bonus, createdById: 'a1' }] }, title)).toEqual([]);
  });
});

describe('клинеры и выезды', () => {
  const guestOrder = (fullName: string, rate: number, over = {}) =>
    order({ guests: [{ fullName, rate }], guestPay: rate, ...over });

  it('разовый с именем штатного: на том же заказе — срочно, иначе проверить', () => {
    const title = 'Имя разового совпадает со штатным';
    expect(one({ orders: [guestOrder('зарина ', 200)] }, title)).toMatchObject({
      level: 'HIGH',
      amount: 200,
    });
    expect(one({ orders: [guestOrder('Гулнамо', 200)] }, title).level).toBe('MEDIUM');
    expect(found({ orders: [guestOrder('Сабо', 200)] }, title)).toEqual([]);
  });

  it('клинера удалили из штата и позвали разовым — совпадения нет', () => {
    const cleaners = [
      { id: 'c9', name: 'Мичгона', rate: 230, isActive: false, deletedDay: '2026-11-01', brigade: null },
    ];
    expect(
      found({ orders: [guestOrder('Мичгона', 183)], cleaners }, 'Имя разового совпадает со штатным'),
    ).toEqual([]);
  });

  it('разовому заплатили за день больше, чем самому дорогому штатному', () => {
    const title = 'Разовый получил больше штатного';
    expect(one({ orders: [guestOrder('Сабо', 400)] }, title).amount).toBe(70);
    expect(found({ orders: [guestOrder('Сабо', 330)] }, title)).toEqual([]);
    // 400 за два дня — это 200 в день
    expect(found({ orders: [guestOrder('Сабо', 400, { cleaningDays: 2 })] }, title)).toEqual([]);
  });

  it('разовый работает постоянно', () => {
    const orders = ['o1', 'o2', 'o3'].map((id, i) =>
      guestOrder('Сабо', 200, {
        id,
        clientId: `k${i}`,
      }),
    );
    expect(one({ orders }, 'Разовый работает постоянно')).toMatchObject({
      level: 'LOW',
      amount: 600,
    });
    expect(found({ orders: orders.slice(1) }, 'Разовый работает постоянно')).toEqual([]);
  });

  it('выплата разовым не вошла в прибыль', () => {
    expect(
      one(
        { orders: [guestOrder('Сабо', 200, { guestPay: 0, guestPayMissed: 200 })] },
        'Выплата разовым не вошла в прибыль',
      ).amount,
    ).toBe(200);
  });

  it('разовых добавили позже, чем на следующий день после уборки', () => {
    const title = 'Разовых клинеров добавили после уборки';
    const added = (day: string) =>
      audit({
        day,
        changes: [
          {
            field: 'guestCleaners',
            label: 'Разовые клинеры',
            before: 'Сабо — 200',
            after: 'Сабо — 200; Мичгона 2 — 183',
          },
        ],
      });
    expect(one({ orders: [order()], audit: [added('2026-11-14')] }, title)).toMatchObject({
      level: 'MEDIUM',
      amount: 183,
    });
    expect(found({ orders: [order()], audit: [added('2026-11-13')] }, title)).toEqual([]);
    // заказ внесли позже уборки: команду вписывают тогда же
    expect(
      found(
        { orders: [order({ registeredDay: '2026-11-20' })], audit: [added('2026-11-21')] },
        title,
      ),
    ).toEqual([]);
  });

  it('один человек на двух выездах за день', () => {
    const second = visit({
      id: 'v2',
      orderId: 'o2',
      clientName: 'Шер',
      people: [{ cleanerId: 'c1', name: 'Зарина', role: 'Бригадир', guest: false, rate: 330 }],
    });
    const title = 'Два выезда за один день';
    expect(one({ visits: [visit(), second] }, title)).toMatchObject({
      level: 'MEDIUM',
      amount: 330,
    });
    expect(found({ visits: [visit(), { ...second, day: '2026-11-13' }] }, title)).toEqual([]);
    // запланированный выезд неоплаченного заказа денег ещё не стоил
    expect(
      found({ visits: [visit(), { ...second, status: 'PLANNED', inPay: false }] }, title),
    ).toEqual([]);
  });

  it('ставка на выезде выше, чем в карточке', () => {
    const paid = (rate: number) =>
      visit({ people: [{ cleanerId: 'c2', name: 'Гулнамо', role: 'Клинер', guest: false, rate }] });
    const title = 'Ставка выше, чем в карточке';
    expect(one({ visits: [paid(300)] }, title)).toMatchObject({ level: 'MEDIUM', amount: 70 });
    expect(found({ visits: [paid(230)] }, title)).toEqual([]);
  });

  it('выезд без заказа: зарплата есть, выручки нет', () => {
    expect(
      one({ visits: [visit({ orderId: null, clientName: null, inPay: false })] }, 'Выезд без заказа'),
    ).toMatchObject({ level: 'MEDIUM', amount: 330 });
    // не закрыт — зарплата по нему не начислена
    expect(
      found(
        { visits: [visit({ orderId: null, inPay: false, status: 'PLANNED' })] },
        'Выезд без заказа',
      ),
    ).toEqual([]);
  });

  it('смены вручную, без выезда и без ведомости', () => {
    const shift = {
      id: 's1',
      day: '2026-11-12',
      cleanerId: 'c2',
      cleanerName: 'Гулнамо',
      rate: 230,
      note: null as string | null,
      fromVisit: false,
    };
    const title = 'Смены без выезда';
    expect(
      one({ shifts: [shift, { ...shift, id: 's2', day: '2026-11-13' }] }, title),
    ).toMatchObject({ level: 'MEDIUM', amount: 460, subject: 'Гулнамо' });
    expect(found({ shifts: [{ ...shift, fromVisit: true }] }, title)).toEqual([]);
    expect(found({ shifts: [{ ...shift, note: 'Ведомость: Шер' }] }, title)).toEqual([]);
  });

  it('смену начислили клинеру после его удаления', () => {
    const cleaners = [
      { id: 'c1', name: 'Зарина', rate: 330, isActive: false, deletedDay: '2026-11-10', brigade: null },
    ];
    const title = 'Начисление удалённому клинеру';
    expect(one({ visits: [visit()], cleaners }, title)).toMatchObject({
      level: 'HIGH',
      amount: 330,
    });
    expect(found({ visits: [visit({ day: '2026-11-10' })], cleaners }, title)).toEqual([]);
  });

  it('штраф отменили', () => {
    expect(
      one(
        {
          audit: [
            audit({
              entity: 'CLEANER',
              entityId: 'c1',
              title: 'Зарина',
              summary: 'Штраф 150 сомони отменён',
              actorName: 'Ибодат',
            }),
          ],
        },
        'Штраф отменили',
      ),
    ).toMatchObject({ level: 'MEDIUM', amount: 150, who: 'Ибодат', subject: 'Зарина' });
  });
});

describe('ведомости', () => {
  it('сумма ведомости не та, что в заказе', () => {
    expect(
      one(
        { orders: [order()], reports: [report({ totalPrice: 2000 })] },
        'Сумма ведомости не сходится с заказом',
      ),
    ).toMatchObject({ level: 'HIGH', amount: 500 });
  });

  it('зарплата ведомости не та, что по выездам', () => {
    const r = report({
      workers: [{ name: 'Зарина', role: 'Бригадир', days: 2, rate: 330, fine: 0, extra: 0 }],
    });
    expect(
      one({ orders: [order()], reports: [r] }, 'Зарплата в ведомости не сходится с выездами'),
    ).toMatchObject({ level: 'HIGH', amount: 100 });
  });

  it('доплаты работникам не видны в прибыли', () => {
    const workers = report().workers.map((w, i) => (i === 0 ? { ...w, extra: 70 } : w));
    expect(
      one(
        { orders: [order()], reports: [report({ workers })] },
        'Доплаты из ведомости не вошли в прибыль',
      ).amount,
    ).toBe(70);
  });

  it('расходов ведомости нет в книге', () => {
    const r = report({ expenses: [{ title: 'Химия', amount: 300, note: null }] });
    const title = 'Расходов из ведомости нет в книге';
    expect(one({ orders: [order()], reports: [r] }, title).amount).toBe(300);
    expect(one({ orders: [order({ expenses: 100 })], reports: [r] }, title).amount).toBe(200);
    expect(found({ orders: [order({ expenses: 300 })], reports: [r] }, title)).toEqual([]);
    // заказ из другого периода не загружен: его расходов мы просто не видим
    expect(found({ orders: [], reports: [r] }, title)).toEqual([]);
    expect(one({ reports: [{ ...r, orderId: null }] }, title).amount).toBe(300);
  });

  it('две ведомости по одному заказу', () => {
    expect(
      one(
        { orders: [order()], reports: [report(), report({ id: 'r2' })] },
        'Две ведомости по одному заказу',
      ),
    ).toMatchObject({ level: 'HIGH', amount: 560 });
  });

  it('принятая ведомость без заказа', () => {
    expect(
      one({ reports: [report({ orderId: null })] }, 'Ведомость без заказа'),
    ).toMatchObject({ level: 'MEDIUM', amount: 560 });
  });

  it('черновик лежит неделю', () => {
    const draft = (createdDay: string) =>
      report({ status: 'DRAFT', createdDay, acceptedByName: null, acceptedDay: null });
    const title = 'Ведомость не отправлена';
    expect(one({ orders: [order()], reports: [draft('2026-11-24')] }, title).level).toBe('LOW');
    expect(found({ orders: [order()], reports: [draft('2026-11-25')] }, title)).toEqual([]);
  });

  it('у оплаченного заказа нет ведомости', () => {
    expect(one({ orders: [order({ reportsCount: 0 })] }, 'Нет ведомости').level).toBe('LOW');
  });

  it('ведомость правили руками; после принятия — срочно', () => {
    const edited = (summary: string) =>
      audit({ entity: 'REPORT', entityId: 'r1', title: 'Ведомость — Шер', summary });
    expect(
      one({ audit: [edited('Ведомость изменена вручную')] }, 'Ведомость изменили вручную').level,
    ).toBe('MEDIUM');
    expect(
      one(
        {
          audit: [
            edited('Ведомость ПРИНЯТА — приведена к карточке заказа после принятия: добавлены'),
          ],
        },
        'Принятая ведомость изменилась',
      ).level,
    ).toBe('HIGH');
  });
});

describe('удаления и доступ', () => {
  it('удалённый заказ: с деньгами или после уборки — срочно', () => {
    const title = 'Удалён заказ';
    expect(one({ deleted: [deleted()] }, title).level).toBe('LOW');
    expect(one({ deleted: [deleted({ paid: 500 })] }, title).level).toBe('HIGH');
    expect(one({ deleted: [deleted({ stage: 'DONE' })] }, title)).toMatchObject({
      level: 'HIGH',
      amount: 2500,
      who: 'Муслим',
    });
  });

  it('удалённый платёж и доход — срочно, расход — проверить', () => {
    expect(one({ deleted: [deleted({ type: 'PAYMENT' })] }, 'Удалён платёж').level).toBe('HIGH');
    expect(
      one({ deleted: [deleted({ type: 'FINANCE', title: 'Доход — Аренда' })] }, 'Удалена запись книги')
        .level,
    ).toBe('HIGH');
    expect(
      one({ deleted: [deleted({ type: 'FINANCE', title: 'Расход — Такси' })] }, 'Удалена запись книги')
        .level,
    ).toBe('MEDIUM');
  });

  it('удалённая принятая ведомость — срочно', () => {
    expect(
      one(
        { deleted: [deleted({ type: 'REPORT', reportStatus: 'ACCEPTED' })] },
        'Удалена ведомость',
      ).level,
    ).toBe('HIGH');
  });

  it('то, что ушло в корзину вместе с заказом, второй раз не отмечается', () => {
    expect(
      runChecks(
        facts({
          deleted: [
            deleted({ type: 'REPORT', automatic: true }),
            deleted({ type: 'FINANCE', title: 'Доход — x', automatic: true }),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('человек удалил навсегда — срочно; ночная очистка — нет', () => {
    const purge = audit({ action: 'PURGE', summary: 'Заказ удалён(а) безвозвратно' });
    expect(one({ audit: [purge] }, 'Удалено навсегда').level).toBe('HIGH');
    expect(
      found({ audit: [{ ...purge, actorId: null, actorName: 'Система' }] }, 'Удалено навсегда'),
    ).toEqual([]);
  });

  it('изменили права или чужой пароль', () => {
    const userChange = (field: string, entityId: string) =>
      audit({
        entity: 'USER',
        entityId,
        title: 'Муслим',
        actorId: 's1',
        actorName: 'Ибодат',
        changes: [{ field, label: 'Роль', before: 'MANAGER', after: 'DIRECTOR' }],
      });
    const title = 'Изменили права или пароль';
    expect(one({ audit: [userChange('role', 'm1')] }, title)).toMatchObject({
      level: 'MEDIUM',
      who: 'Ибодат',
      subject: 'Муслим',
      details: 'Роль: Менеджер → Руководитель',
    });
    expect(one({ audit: [userChange('passwordHash', 'm1')] }, title).level).toBe('MEDIUM');
    // свой пароль меняют все, а телефон и должность прав не дают
    expect(found({ audit: [userChange('passwordHash', 's1')] }, title)).toEqual([]);
    expect(found({ audit: [userChange('phone', 'm1')] }, title)).toEqual([]);
  });
});

describe('работа менеджеров', () => {
  it('заявки без движения складываются в одну строку по менеджеру', () => {
    const title = 'Заявки без движения';
    const stale = (id: string, lastTouchDay: string, over = {}) =>
      lead({ id, clientId: id, day: `2026-11-0${id}`, lastTouchDay, ...over });
    const f = one(
      { orders: [stale('1', '2026-11-24'), stale('2', '2026-11-20'), stale('3', '2026-11-25')] },
      title,
    );
    expect(f).toMatchObject({ level: 'MEDIUM', amount: 5000, who: 'Муслим' });
    expect(f.details).toContain('2');
    // следующий шаг назначен — заявка не потеряна
    expect(
      found({ orders: [stale('1', '2026-11-01', { nextStepDay: '2026-12-05' })] }, title),
    ).toEqual([]);
  });

  it('отказы без причины', () => {
    expect(
      one({ orders: [lead({ stage: 'REJECTED' })] }, 'Отказы без причины').level,
    ).toBe('LOW');
  });

  it('конверсия вдвое ниже общей', () => {
    const many = (managerId: string, paid: number, total: number) =>
      Array.from({ length: total }, (_, i) =>
        (i < paid ? order : lead)({
          id: `${managerId}-${i}`,
          clientId: `${managerId}-${i}`,
          managerId,
          managerName: managerId,
        }),
      );
    const title = 'Низкая конверсия';
    expect(one({ orders: [...many('A', 5, 5), ...many('B', 1, 5)] }, title).who).toBe('B');
    // меньше пяти заявок — рано судить
    expect(found({ orders: [...many('A', 5, 5), ...many('B', 0, 4)] }, title)).toEqual([]);
  });

  it('скидок вдвое больше, чем у остальных', () => {
    const sold = (managerId: string, discount: number) =>
      [1, 2, 3].map((n) =>
        order({
          id: `${managerId}${n}`,
          clientId: `${managerId}${n}`,
          managerId,
          managerName: managerId,
          discount,
          price: 1000 - discount,
          priceBefore: 1000,
        }),
      );
    const title = 'Скидок больше, чем у других';
    expect(one({ orders: [...sold('A', 20), ...sold('B', 100)] }, title)).toMatchObject({
      who: 'B',
      amount: 300,
    });
    expect(found({ orders: [...sold('A', 60), ...sold('B', 100)] }, title)).toEqual([]);
  });
});

describe('порядок на листе', () => {
  it('сначала срочное, внутри уровня — самые большие суммы', () => {
    const list = runChecks(
      facts({
        deleted: [
          deleted({ id: 'd1', amount: 100 }),
          deleted({ id: 'd2', amount: 900, paid: 1 }),
          deleted({ id: 'd3', amount: 5000 }),
          deleted({ id: 'd4', amount: 7000, paid: 1 }),
        ],
      }),
    );
    expect(list.map((f) => f.amount)).toEqual([7000, 900, 5000, 100]);
  });

  it('у каждой отметки сказано, как её проверить', () => {
    const list = runChecks(
      facts({
        orders: [order({ discount: 300, staffPay: 3000, profit: -500, reportsCount: 0 })],
        visits: [visit({ orderId: null })],
        deleted: [deleted()],
      }),
    );
    expect(list.length).toBeGreaterThan(3);
    for (const f of list) {
      expect(f.howTo.length).toBeGreaterThan(15);
      expect(f.topic).not.toBe('');
    }
  });
});
