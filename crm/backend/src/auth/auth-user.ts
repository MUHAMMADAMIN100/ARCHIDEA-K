import { User } from '@prisma/client';
import { Access, computeAccess } from '../common/access';
import { AuthUser, rightsOf } from '../common/decorators/current-user.decorator';

/** Сотрудник из базы → пользователь запроса с уже посчитанным доступом */
export function toAuthUser(u: User): AuthUser {
  const base: AuthUser = {
    id: u.id,
    login: u.login,
    role: u.role,
    fullName: u.fullName,
    canManageOps: u.canManageOps,
    canManageTasks: u.canManageTasks,
    canSeeTrash: u.canSeeTrash,
    noFinance: u.noFinance,
    canSeeReports: u.canSeeReports,
    isOwner: u.isOwner,
    acceptsLeads: u.acceptsLeads,
    access: u.access,
  };
  return { ...base, rights: computeAccess(base) };
}

export interface PublicUser {
  id: string;
  login: string;
  fullName: string;
  role: User['role'];
  isOwner: boolean;
  /** Действующий доступ: по нему сайт рисует меню и прячет кнопки */
  access: Access;
}

/**
 * Что о себе узнаёт сам сотрудник (/auth/me и ответ на вход).
 *
 * Отдаём уже посчитанный доступ, а не галочки, из которых он выводится:
 * сайт не должен повторять правила сервера — иначе они однажды разойдутся.
 */
export function publicUser(u: AuthUser): PublicUser {
  return {
    id: u.id,
    login: u.login,
    fullName: u.fullName,
    role: u.role,
    isOwner: u.isOwner,
    access: rightsOf(u)!,
  };
}
