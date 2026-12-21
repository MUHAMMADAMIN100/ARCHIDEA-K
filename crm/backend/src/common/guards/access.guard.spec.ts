import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { AccessGuard } from './access.guard';
import { AuthUser } from '../decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SECTION_KEY, SectionRule } from '../decorators/section.decorator';
import { SectionKey, Level } from '../access';

/**
 * Страж разделов: закрытый раздел не отдаёт данных даже по прямому запросу,
 * а раздел «Смотрит» не даёт ничего менять.
 */

function user(sections: Partial<Record<SectionKey, Level>>, over: Partial<AuthUser> = {}): AuthUser {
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
    access: { sections, special: {} },
    ...over,
  };
}

function run(opts: {
  user?: AuthUser;
  method?: string;
  rule?: SectionRule;
  isPublic?: boolean;
  type?: string;
}): boolean {
  const meta: Record<string, unknown> = {
    [SECTION_KEY]: opts.rule,
    [IS_PUBLIC_KEY]: opts.isPublic,
  };
  const reflector = {
    getAllAndOverride: (key: string) => meta[key],
  } as unknown as Reflector;
  const ctx = {
    getType: () => opts.type ?? 'http',
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({
      getRequest: () => ({ user: opts.user, method: opts.method ?? 'GET' }),
    }),
  } as unknown as ExecutionContext;
  return new AccessGuard(reflector).canActivate(ctx);
}

const rule = (sections: SectionKey[], level?: SectionRule['level']): SectionRule => ({
  sections,
  level,
});

describe('AccessGuard', () => {
  it('«Смотрит» пускает читать', () => {
    expect(run({ user: user({ finance: 'view' }), rule: rule(['finance']) })).toBe(true);
  });

  it('«Смотрит» не пускает менять — с понятным текстом', () => {
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      expect(() =>
        run({ user: user({ finance: 'view' }), rule: rule(['finance']), method }),
      ).toThrow('Раздел «Финансы» открыт вам только для просмотра');
    }
  });

  it('«Работает» пускает и читать, и менять', () => {
    expect(run({ user: user({ finance: 'edit' }), rule: rule(['finance']), method: 'POST' })).toBe(true);
    expect(run({ user: user({ finance: 'edit' }), rule: rule(['finance']) })).toBe(true);
  });

  it('«Нет» закрывает раздел и для чтения', () => {
    expect(() => run({ user: user({}), rule: rule(['finance']) })).toThrow(
      'Нет доступа к разделу «Финансы». Доступ выдаёт основатель',
    );
  });

  it('справочник читается из любого раздела, где он нужен', () => {
    // список клинеров нужен и в «Команде», и в «Сменах»
    expect(run({ user: user({ shifts: 'view' }), rule: rule(['team', 'shifts']) })).toBe(true);
    expect(() => run({ user: user({ calendar: 'view' }), rule: rule(['team', 'shifts']) })).toThrow(
      ForbiddenException,
    );
  });

  it('явный уровень правила сильнее метода запроса', () => {
    // очистка корзины — DELETE, но пускает уже «Смотрит» (дальше — особое право)
    expect(run({ user: user({ trash: 'view' }), rule: rule(['trash'], 'view'), method: 'DELETE' })).toBe(
      true,
    );
  });

  it('основателя пускает всегда — даже с сохранённым «Нет»', () => {
    expect(
      run({ user: user({}, { isOwner: true }), rule: rule(['finance']), method: 'POST' }),
    ).toBe(true);
  });

  it('запросы вне разделов и публичные — не трогает', () => {
    expect(run({ user: user({}) })).toBe(true);
    expect(run({ user: undefined, rule: rule(['finance']), isPublic: true })).toBe(true);
    expect(run({ user: user({}), rule: rule(['finance']), type: 'ws' })).toBe(true);
  });

  it('без сотрудника — отказ, а не пропуск', () => {
    expect(() => run({ user: undefined, rule: rule(['finance']) })).toThrow(ForbiddenException);
  });

  it('пока доступ не сохранён — старые правила роли', () => {
    const legacyManager = user({}, { access: null });
    expect(run({ user: legacyManager, rule: rule(['funnel']), method: 'POST' })).toBe(true);
    expect(() => run({ user: legacyManager, rule: rule(['finance']) })).toThrow(ForbiddenException);
  });
});
