import { Role } from '@prisma/client';
import {
  Access,
  OWNER_ACCESS,
  ROLE_PRESETS,
  SECTIONS,
  SECTION_KEYS,
  SPECIAL_KEYS,
  accessChanges,
  computeAccess,
  copyAccess,
  hasExplicitAccess,
  legacyAccess,
  normalizeAccess,
  takesSiteLeads,
} from './access';
import { AuthUser, seesAll } from './decorators/current-user.decorator';
import {
  canEdit,
  canManageAccess,
  canView,
  can,
  hasSpecial,
  permissionsOf,
  seesFinance,
  seesReports,
} from './permissions';

/**
 * «Роли и доступы» (решение владельца 21.12.2026).
 *
 * Здесь закреплено главное обещание выката: в день выката ни у кого ничего
 * не меняется. Пока основатель не сохранил человеку доступ, действуют старые
 * правила роли и личных галочек — их проверяет permissions.spec.ts, а здесь
 * — то, что новый доступ сильнее старых правил и что основатель неуязвим.
 */

function user(over: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'u1',
    login: 'test',
    fullName: 'Тест',
    role: Role.MANAGER,
    canManageOps: false,
    canManageTasks: false,
    canSeeTrash: false,
    noFinance: false,
    isOwner: false,
    ...over,
  };
}

/** Доступ «всё закрыто», кроме перечисленного */
function only(
  sections: Partial<Access['sections']>,
  special: Partial<Access['special']> = {},
): { sections: Partial<Access['sections']>; special: Partial<Access['special']> } {
  return { sections, special };
}

describe('Роли и доступы: старые правила, пока доступ не сохранён', () => {
  it('без сохранённого доступа действуют правила роли', () => {
    expect(hasExplicitAccess(user())).toBe(false);
    expect(computeAccess(user())).toEqual(legacyAccess(user()));
  });

  it('у менеджера по-прежнему закрыты деньги, сотрудники, журнал безопасности и корзина', () => {
    const a = computeAccess(user());
    for (const key of ['finance', 'bonuses', 'users', 'security', 'trash'] as const) {
      expect(a.sections[key]).toBe('none');
    }
    expect(a.sections.funnel).toBe('edit');
    expect(a.sections.proposals).toBe('edit');
  });

  it('галочка «принимает заявки» — только у менеджера и управляющего, как раньше', () => {
    expect(computeAccess(user({ role: Role.MANAGER })).special.acceptsLeads).toBe(true);
    expect(computeAccess(user({ role: Role.SUPERVISOR })).special.acceptsLeads).toBe(true);
    expect(computeAccess(user({ role: Role.DIRECTOR })).special.acceptsLeads).toBe(false);
    // снятая галочка (так из раздачи выведена Ибодат) — заявок нет
    expect(
      computeAccess(user({ role: Role.SUPERVISOR, acceptsLeads: false })).special.acceptsLeads,
    ).toBe(false);
  });

  it('бракованный доступ в базе не ломает вход — действуют старые правила', () => {
    for (const junk of [null, 'edit', [], { sections: [] }, { sections: 'x' }, 42]) {
      expect(computeAccess(user({ access: junk }))).toEqual(legacyAccess(user()));
    }
  });
});

describe('Роли и доступы: сохранённый доступ сильнее роли', () => {
  it('менеджеру можно открыть финансы только для просмотра', () => {
    const u = user({ access: only({ finance: 'view', funnel: 'edit' }) });
    expect(seesFinance(u)).toBe(true);
    expect(can(u, 'finance:view')).toBe(true);
    expect(can(u, 'finance:manage')).toBe(false);
    expect(canEdit(u, 'finance')).toBe(false);
  });

  it('руководителю можно закрыть раздел целиком', () => {
    const u = user({ role: Role.DIRECTOR, access: only({ funnel: 'edit' }) });
    expect(canView(u, 'clients')).toBe(false);
    expect(seesFinance(u)).toBe(false);
    expect(seesReports(u)).toBe(false);
    expect(permissionsOf(u)).toEqual([]);
  });

  it('недостающие разделы — «Нет», неизвестные — отбрасываются', () => {
    const a = normalizeAccess({ sections: { funnel: 'edit', hacker: 'edit', clients: 'admin' } })!;
    expect(a.sections.funnel).toBe('edit');
    expect(a.sections.clients).toBe('none');
    expect(Object.keys(a.sections).sort()).toEqual([...SECTION_KEYS].sort());
    expect(Object.keys(a.special).sort()).toEqual([...SPECIAL_KEYS].sort());
  });

  it('у разделов только для чтения «Работает» означает «Смотрит»', () => {
    const readOnly = SECTIONS.filter((s) => s.readOnly).map((s) => s.key);
    expect(readOnly.length).toBeGreaterThan(0);
    const a = normalizeAccess({ sections: Object.fromEntries(readOnly.map((k) => [k, 'edit'])) })!;
    for (const k of readOnly) expect(a.sections[k]).toBe('view');
  });

  it('особые права — только настоящие «да»: строка «true» не считается', () => {
    const a = normalizeAccess({ sections: {}, special: { allData: 'true', allTasks: true } })!;
    expect(a.special.allData).toBe(false);
    expect(a.special.allTasks).toBe(true);
  });

  it('«видит данные всей компании» — отдельное особое право', () => {
    expect(seesAll(user({ access: only({ funnel: 'edit' }) }))).toBe(false);
    expect(seesAll(user({ access: only({ funnel: 'edit' }, { allData: true }) }))).toBe(true);
  });

  it('удалять навсегда нельзя без раздела «Корзина», даже с особым правом', () => {
    const u = user({ access: only({}, { trashPurge: true }) });
    expect(can(u, 'trash:purge')).toBe(false);
    const v = user({ access: only({ trash: 'view' }, { trashPurge: true }) });
    expect(can(v, 'trash:purge')).toBe(true);
  });
});

describe('Роли и доступы: основатель', () => {
  it('доступ основателя всегда полный — ни галочки, ни сохранённый доступ его не урезают', () => {
    const owner = user({
      role: Role.MANAGER,
      isOwner: true,
      noFinance: true,
      access: only({}),
    });
    const a = computeAccess(owner);
    for (const key of SECTION_KEYS) expect(canView(owner, key)).toBe(true);
    expect(a.special.allData).toBe(true);
    expect(hasSpecial(owner, 'editSentProposals')).toBe(true);
  });

  it('основатель не получает заявки с сайта — его нет в раздаче', () => {
    expect(OWNER_ACCESS.special.acceptsLeads).toBe(false);
  });

  it('страницу «Роли и доступы» открывает только основатель', () => {
    expect(canManageAccess(user({ isOwner: true }))).toBe(true);
    expect(canManageAccess(user({ role: Role.DIRECTOR }))).toBe(false);
    // даже раздел «Сотрудники» на «Работает» не открывает раздачу доступов
    expect(canManageAccess(user({ access: only({ users: 'edit' }) }))).toBe(false);
    expect(canManageAccess(null)).toBe(false);
  });
});

describe('Роли и доступы: готовые наборы ролей', () => {
  it('новый набор роли не даёт заявок с сайта — их включает основатель', () => {
    for (const role of Object.values(Role)) {
      expect(ROLE_PRESETS[role].special.acceptsLeads).toBe(false);
    }
  });

  it('корзина в наборах закрыта — её выдают лично', () => {
    for (const role of Object.values(Role)) {
      expect(ROLE_PRESETS[role].sections.trash).toBe('none');
    }
  });

  it('копия набора не меняет сам набор', () => {
    const a = copyAccess(ROLE_PRESETS[Role.MANAGER]);
    a.sections.finance = 'edit';
    expect(ROLE_PRESETS[Role.MANAGER].sections.finance).toBe('none');
  });
});

describe('Роли и доступы: журнал изменений', () => {
  it('пишет изменения человеческими словами', () => {
    const before = copyAccess(ROLE_PRESETS[Role.MANAGER]);
    const after = copyAccess(before);
    after.sections.finance = 'view';
    after.special.acceptsLeads = true;
    expect(accessChanges(before, after)).toEqual([
      { field: 'access.finance', label: expect.any(String), before: 'Нет', after: 'Смотрит' },
      {
        field: 'access.acceptsLeads',
        label: expect.any(String),
        before: 'Нет',
        after: 'Да',
      },
    ]);
  });

  it('без изменений — пусто', () => {
    expect(accessChanges(OWNER_ACCESS, copyAccess(OWNER_ACCESS))).toEqual([]);
  });
});

describe('Роли и доступы: кому уходят заявки с сайта', () => {
  const acc = (raw: ReturnType<typeof only>) => computeAccess({ role: Role.MANAGER, access: raw });

  it('галочка и воронка «Работает» — заявки уходят', () => {
    expect(takesSiteLeads(acc(only({ funnel: 'edit' }, { acceptsLeads: true })))).toBe(true);
  });

  it('без галочки — не уходят', () => {
    expect(takesSiteLeads(acc(only({ funnel: 'edit' }, { acceptsLeads: false })))).toBe(false);
  });

  it('воронка закрыта или только «Смотрит» — не уходят, даже с галочкой', () => {
    expect(takesSiteLeads(acc(only({ funnel: 'none' }, { acceptsLeads: true })))).toBe(false);
    expect(takesSiteLeads(acc(only({ funnel: 'view' }, { acceptsLeads: true })))).toBe(false);
  });

  it('основателю заявки не раздаются', () => {
    expect(takesSiteLeads(computeAccess({ role: Role.DIRECTOR, isOwner: true }))).toBe(false);
  });

  it('старые правила: менеджер с галочкой получает, руководитель — нет', () => {
    expect(takesSiteLeads(computeAccess({ role: Role.MANAGER, acceptsLeads: true }))).toBe(true);
    expect(takesSiteLeads(computeAccess({ role: Role.DIRECTOR, acceptsLeads: true }))).toBe(false);
  });
});
