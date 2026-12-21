import { Role } from '@prisma/client';
import { Level, SectionKey, SpecialKey, meets } from './access';
import { AuthUser, rightsOf } from './decorators/current-user.decorator';

/**
 * Права доступа CRM.
 *
 * С 21.12.2026 доступ выдаёт основатель лично каждому сотруднику на странице
 * «Роли и доступы» (см. common/access.ts): у каждого раздела положения «Нет»,
 * «Смотрит», «Работает» и несколько особых прав. Функции ниже — прежние
 * имена, через которые остальной код спрашивает о правах; теперь все они
 * отвечают по одному источнику — действующему доступу сотрудника.
 *
 * ВАЖНО про два разных понятия, которые легко перепутать:
 *  - РАЗДЕЛ (sectionLevel/canView/canEdit) — пускать ли человека в раздел и
 *    можно ли в нём что-то менять. Проверяет AccessGuard по пометке @Section
 *    на контроллере.
 *  - ОБЛАСТЬ ДАННЫХ (seesAll — особое право «Видит работу всех сотрудников») —
 *    чьи данные человек видит внутри раздела.
 */

/** Как роль называется по-русски — для писем, журналов и корзины */
export const ROLE_TITLE: Record<Role, string> = {
  [Role.DIRECTOR]: 'Руководитель',
  [Role.SUPERVISOR]: 'Управляющий',
  [Role.MANAGER]: 'Менеджер',
};

export type Permission =
  // Задачи
  | 'tasks:all' // видеть и вести ВСЕ задачи компании (ТЗ 1.2)
  // Операционное управление: команда, бригады, выезды, учёт смен (ТЗ 2, 4)
  | 'ops:manage'
  // Услуги
  | 'services:manage' // создавать, править и удалять услуги (ТЗ 1.1)
  // Корзина
  | 'trash:view' // смотреть (ТЗ 1.3)
  | 'trash:purge' // очищать безвозвратно (ТЗ 1.3)
  // Журнал изменений
  | 'audit:view' // история изменений (ТЗ 2)
  // Финансы
  | 'finance:view' // доходы, расходы, выплаты, премии (ТЗ 7)
  | 'finance:manage'
  // Сотрудники
  | 'users:manage'
  // Чек-листы и КП
  | 'checklists:manage' // править шаблоны чек-листов (ТЗ 8)
  | 'proposals:templates'; // править шаблоны КП (ТЗ 9.1)

/** Положение раздела у сотрудника: «Нет», «Смотрит» или «Работает» */
export function sectionLevel(
  user: AuthUser | null | undefined,
  key: SectionKey,
): Level {
  return rightsOf(user)?.sections[key] ?? 'none';
}

export function canView(user: AuthUser | null | undefined, key: SectionKey): boolean {
  return meets(sectionLevel(user, key), 'view');
}

export function canEdit(user: AuthUser | null | undefined, key: SectionKey): boolean {
  return meets(sectionLevel(user, key), 'edit');
}

export function hasSpecial(user: AuthUser | null | undefined, key: SpecialKey): boolean {
  return rightsOf(user)?.special[key] === true;
}

/**
 * Именованные права — прежний словарь, теперь выведенный из разделов.
 * Сохранён ради мест, которые проверяют право по имени.
 */
export function permissionsOf(user: AuthUser | null | undefined): Permission[] {
  const r = rightsOf(user);
  if (!r) return [];
  const list: Permission[] = [];
  if (r.special.allTasks) list.push('tasks:all');
  if (meets(r.sections.team, 'edit') || meets(r.sections.shifts, 'edit')) {
    list.push('ops:manage');
  }
  if (meets(r.sections.services, 'edit')) list.push('services:manage');
  if (meets(r.sections.trash, 'view')) list.push('trash:view');
  if (r.special.trashPurge && meets(r.sections.trash, 'view')) list.push('trash:purge');
  if (meets(r.sections.history, 'view')) list.push('audit:view');
  if (meets(r.sections.finance, 'view')) list.push('finance:view');
  if (meets(r.sections.finance, 'edit')) list.push('finance:manage');
  if (meets(r.sections.users, 'edit')) list.push('users:manage');
  if (meets(r.sections.checklists, 'edit')) list.push('checklists:manage');
  if (meets(r.sections.proposals, 'edit')) list.push('proposals:templates');
  return list;
}

export function can(
  user: AuthUser | null | undefined,
  permission: Permission,
): boolean {
  return permissionsOf(user).includes(permission);
}

/** Видит ли пользователь ВСЕ задачи компании, а не только свои (ТЗ 1.2) */
export function seesAllTasks(user: AuthUser | null | undefined): boolean {
  return hasSpecial(user, 'allTasks');
}

/**
 * Деньги компании: выручка, прибыль, книга доходов и расходов, выплаты.
 * Раздел «Доходы, расходы и деньги компании» на положении «Смотрит» и выше.
 */
export function seesFinance(user: AuthUser | null | undefined): boolean {
  return canView(user, 'finance');
}

/** Доступ к платёжным ведомостям */
export function seesReports(user: AuthUser | null | undefined): boolean {
  return canView(user, 'reports');
}

/** Управление командой, бригадами, выездами и учётом смен (ТЗ 2, 4) */
export function managesOps(user: AuthUser | null | undefined): boolean {
  return can(user, 'ops:manage');
}

/**
 * Полный отчёт компании в Excel — только основатель (решение владельца).
 *
 * Роль здесь ничего не решает: руководителей несколько, а файл содержит все
 * деньги, клиентов и действия сотрудников сразу. Право именное — флаг isOwner,
 * который через сайт не выдаётся.
 */
export function canExportCompany(user: AuthUser | null | undefined): boolean {
  return user?.isOwner === true && seesFinance(user);
}

/**
 * Страница «Роли и доступы» — только основатель (решение владельца).
 * Передать её нельзя: тот, кому её дали, открыл бы себе всё.
 */
export function canManageAccess(user: AuthUser | null | undefined): boolean {
  return user?.isOwner === true;
}

/**
 * Аккаунт основателя меняет только сам основатель (решение владельца).
 *
 * Иначе именное право обходится: другой руководитель ставит основателю новый
 * пароль, входит под ним и скачивает отчёт.
 */
export function canEditAccount(
  actor: { id: string } | null | undefined,
  target: { id: string; isOwner: boolean },
): boolean {
  return !target.isOwner || actor?.id === target.id;
}
