import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { ROLE_TITLE, canManageAccess } from '../common/permissions';
import { NOT_DELETED } from '../common/soft-delete';
import {
  Access,
  Level,
  ROLE_PRESETS,
  SECTIONS,
  SPECIALS,
  accessChanges,
  computeAccess,
  copyAccess,
  hasExplicitAccess,
} from '../common/access';

const USER_FIELDS = {
  id: true,
  fullName: true,
  login: true,
  position: true,
  role: true,
  isActive: true,
  isOwner: true,
  access: true,
  canManageOps: true,
  canManageTasks: true,
  canSeeTrash: true,
  noFinance: true,
  canSeeReports: true,
  acceptsLeads: true,
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_FIELDS }>;

export interface AccessUserView {
  id: string;
  fullName: string;
  login: string;
  position: string | null;
  role: Role;
  isActive: boolean;
  isOwner: boolean;
  /** Сохранён ли доступ основателем (или пока действуют старые правила роли) */
  explicit: boolean;
  access: Access;
}

function view(u: UserRow): AccessUserView {
  return {
    id: u.id,
    fullName: u.fullName,
    login: u.login,
    position: u.position,
    role: u.role,
    isActive: u.isActive,
    isOwner: u.isOwner,
    explicit: hasExplicitAccess(u),
    access: computeAccess(u),
  };
}

const LEVELS: Level[] = ['none', 'view', 'edit'];

/**
 * Применить к текущему доступу то, что прислала страница.
 *
 * Отсутствующие разделы остаются как были, а не обнуляются: если страница
 * открыта в старой вкладке, а в CRM за это время появился новый раздел,
 * сохранение не должно молча закрыть его человеку.
 */
function merge(current: Access, raw: unknown): Access {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('Не передан доступ');
  }
  const obj = raw as { sections?: unknown; special?: unknown };
  const next = copyAccess(current);

  if (obj.sections !== undefined) {
    if (!obj.sections || typeof obj.sections !== 'object' || Array.isArray(obj.sections)) {
      throw new BadRequestException('Неверный список разделов');
    }
    for (const s of SECTIONS) {
      const v = (obj.sections as Record<string, unknown>)[s.key];
      if (v === undefined) continue;
      if (!LEVELS.includes(v as Level)) {
        throw new BadRequestException(`Неверное положение раздела «${s.label}»`);
      }
      // у раздела только для чтения «Работает» = «Смотрит»
      next.sections[s.key] = s.readOnly && v === 'edit' ? 'view' : (v as Level);
    }
  }

  if (obj.special !== undefined) {
    if (!obj.special || typeof obj.special !== 'object' || Array.isArray(obj.special)) {
      throw new BadRequestException('Неверный список особых прав');
    }
    for (const s of SPECIALS) {
      const v = (obj.special as Record<string, unknown>)[s.key];
      if (v === undefined) continue;
      if (typeof v !== 'boolean') {
        throw new BadRequestException(`Неверное значение права «${s.label}»`);
      }
      next.special[s.key] = v;
    }
  }
  return next;
}

/**
 * «Роли и доступы» — только основатель (решение владельца).
 *
 * Проверка стоит здесь, в сервисе, а не на странице: спрятанный пункт меню
 * ничего не защищает, прямой запрос — тоже должен получить отказ.
 */
@Injectable()
export class AccessService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  private assertOwner(actor: AuthUser) {
    if (!canManageAccess(actor)) {
      throw new ForbiddenException('Роли и доступы меняет только основатель');
    }
  }

  async overview(actor: AuthUser) {
    this.assertOwner(actor);
    const users = await this.prisma.user.findMany({
      where: NOT_DELETED,
      select: USER_FIELDS,
      orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
    });
    return {
      sections: SECTIONS,
      specials: SPECIALS,
      roles: (Object.keys(ROLE_PRESETS) as Role[]).map((role) => ({
        role,
        label: ROLE_TITLE[role],
        access: ROLE_PRESETS[role],
      })),
      users: users.map(view),
    };
  }

  async save(
    actor: AuthUser,
    userId: string,
    dto: { role?: Role; access?: unknown },
  ): Promise<AccessUserView> {
    this.assertOwner(actor);
    const target = await this.prisma.user.findFirst({
      where: { id: userId, ...NOT_DELETED },
      select: USER_FIELDS,
    });
    if (!target) throw new NotFoundException('Сотрудник не найден');
    if (target.isOwner) {
      throw new BadRequestException('У основателя доступ всегда полный — его не меняют');
    }

    const before = computeAccess(target);
    const next = dto.access === undefined ? before : merge(before, dto.access);
    const role = dto.role ?? target.role;

    const changes = [
      ...(role !== target.role
        ? [
            {
              field: 'role',
              label: 'Роль',
              before: ROLE_TITLE[target.role],
              after: ROLE_TITLE[role],
            },
          ]
        : []),
      ...accessChanges(before, next),
    ];
    // ничего не поменялось — и записывать нечего
    if (!changes.length) return view(target);

    const saved = await this.prisma.user.update({
      where: { id: userId },
      data: {
        role,
        access: next as unknown as Prisma.InputJsonValue,
        // старая колонка держится в согласии с доступом — на неё смотрят
        // выгрузки и отчёты, написанные до «Ролей и доступов»
        acceptsLeads: next.special.acceptsLeads,
      },
      select: USER_FIELDS,
    });

    await this.audit.log(this.prisma, {
      user: actor,
      entity: 'USER',
      entityId: saved.id,
      entityTitle: saved.fullName,
      action: AuditAction.UPDATE,
      summary: 'Изменены роль и доступы',
      changes,
    });

    return view(saved);
  }
}
