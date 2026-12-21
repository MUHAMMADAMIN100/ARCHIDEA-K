import { Role } from '@prisma/client';
import { AuthUser } from './decorators/current-user.decorator';
import { canEditAccount, canExportCompany } from './permissions';

/**
 * Два правила про основателя компании (решение владельца, декабрь 2026):
 *  - полный отчёт компании скачивает только основатель;
 *  - аккаунт основателя меняет только он сам. Без второго правила первое
 *    обходится: сменил основателю пароль, вошёл под ним и скачал.
 */
const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u1',
  login: 'user',
  role: Role.DIRECTOR,
  fullName: 'Тест',
  canManageOps: false,
  canManageTasks: false,
  canSeeTrash: false,
  noFinance: false,
  isOwner: false,
  ...over,
});

describe('отчёт компании в Excel', () => {
  it('доступен основателю', () => {
    expect(canExportCompany(user({ isOwner: true }))).toBe(true);
  });

  it('недоступен руководителю, управляющему и менеджеру', () => {
    expect(canExportCompany(user({ role: Role.DIRECTOR }))).toBe(false);
    expect(canExportCompany(user({ role: Role.SUPERVISOR }))).toBe(false);
    expect(canExportCompany(user({ role: Role.MANAGER }))).toBe(false);
  });

  it('недоступен руководителю со всеми личными галочками', () => {
    expect(
      canExportCompany(
        user({ canManageOps: true, canManageTasks: true, canSeeTrash: true, canSeeReports: true }),
      ),
    ).toBe(false);
  });

  it('недоступен без входа', () => {
    expect(canExportCompany(null)).toBe(false);
    expect(canExportCompany(undefined)).toBe(false);
  });

  /*
   * С «Ролями и доступами» доступ основателя всегда полный (решение владельца
   * 21.12.2026): старая галочка «без доступа к финансам» и сохранённый доступ
   * его не урезают — иначе основатель мог бы случайно закрыть себе CRM, и
   * открыть обратно было бы некому.
   */
  it('основателю финансы не закрыть — ни старой галочкой, ни доступом', () => {
    expect(canExportCompany(user({ isOwner: true, noFinance: true }))).toBe(true);
    expect(
      canExportCompany(
        user({ isOwner: true, access: { sections: { finance: 'none' }, special: {} } }),
      ),
    ).toBe(true);
  });
});

describe('защита аккаунта основателя', () => {
  const owner = { id: 'anisa', isOwner: true };

  it('сам основатель меняет свой аккаунт', () => {
    expect(canEditAccount(user({ id: 'anisa', isOwner: true }), owner)).toBe(true);
  });

  it('другой руководитель — нет', () => {
    expect(canEditAccount(user({ id: 'iroda' }), owner)).toBe(false);
  });

  it('второй основатель чужой аккаунт тоже не меняет', () => {
    expect(canEditAccount(user({ id: 'other', isOwner: true }), owner)).toBe(false);
  });

  it('неизвестный исполнитель — нет', () => {
    expect(canEditAccount(undefined, owner)).toBe(false);
  });

  it('обычные аккаунты правятся как раньше', () => {
    expect(canEditAccount(user(), { id: 'm1', isOwner: false })).toBe(true);
  });
});
