import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, FunnelStage, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import {
  AuthUser,
  seesAll,
} from '../common/decorators/current-user.decorator';
import { NOT_DELETED, softDeleteData } from '../common/soft-delete';
import { ROLE_TITLE, canEditAccount, canManageAccess, canView } from '../common/permissions';
import {
  Access,
  ROLE_PRESETS,
  computeAccess,
  copyAccess,
  meets,
  SECTION_KEYS,
  SPECIAL_KEYS,
} from '../common/access';
import { momentRange } from '../common/time/dushanbe';
import { CreateUserDto } from './dto/create-user.dto';

/**
 * Незакрытые задачи сотрудника: учитываются и мульти-исполнители
 * (строки assignments), и старые задачи без них (по assigneeId).
 */
const openTasksOf = (id: string) => ({
  OR: [
    { assignments: { some: { userId: id, status: { not: 'DONE' as const } } } },
    {
      assignments: { none: {} },
      assigneeId: id,
      status: { not: 'DONE' as const },
    },
  ],
});

const SAFE_SELECT = {
  id: true,
  login: true,
  fullName: true,
  role: true,
  phone: true,
  position: true,
  duties: true,
  mainTask: true,
  canManageOps: true,
  /** ТЗ 1.2 — полный доступ к модулю задач */
  canManageTasks: true,
  canSeeTrash: true,
  noFinance: true,
  canSeeReports: true,
  /** ТЗ 10 — личные уведомления в Telegram */
  telegramChatId: true,
  telegramEnabled: true,
  acceptsLeads: true,
  /** Владелец компании — только он удаляет сотрудников */
  isOwner: true,
  isActive: true,
  createdAt: true,
};

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  /**
   * Чужой профиль видит тот, кому основатель открыл «Сотрудников» или дал
   * особое право «Видит работу всех сотрудников». Свой — каждый.
   */
  private seesProfile(requester: AuthUser, id: string): boolean {
    return requester.id === id || seesAll(requester) || canView(requester, 'users');
  }

  findAll() {
    return this.prisma.user.findMany({
      where: NOT_DELETED,
      select: SAFE_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  findManagers() {
    return this.prisma.user.findMany({
      // управляющий ведёт заказы наравне с менеджерами и должен оставаться
      // в списке ответственных — иначе его заказы теряют владельца в формах
      where: { ...NOT_DELETED, role: { in: [Role.MANAGER, Role.SUPERVISOR] } },
      select: SAFE_SELECT,
      orderBy: { fullName: 'asc' },
    });
  }

  /**
   * Сотрудники, которым можно ставить задачи.
   *
   * Кто ведёт задачи компании (руководитель, операционный управляющий, Ирода) —
   * получает весь список. Остальные заводят задачи только себе, поэтому им
   * возвращается ровно одна строка — они сами. Отвечать 403 нельзя: форма
   * задачи в календаре открыта всем, и без списка она бы просто не работала.
   */
  /**
   * Все действующие сотрудники — для выбора ОТВЕТСТВЕННОГО за клиента и заказ.
   *
   * Отличается от assignable() тем, что открыт каждому и всегда возвращает
   * весь штат. Списки разные по смыслу: задачу рядовой сотрудник ставит
   * только себе, а вот передать заявку коллеге он должен уметь — иначе
   * приходится заводить клиента на себя и просить руководителя переназначить.
   *
   * Отдаём только имя, должность и роль: ни телефонов, ни логинов, ни прав.
   */
  staff() {
    return this.prisma.user.findMany({
      where: { ...NOT_DELETED, isActive: true },
      select: { id: true, fullName: true, position: true, role: true, isActive: true },
      orderBy: { fullName: 'asc' },
    });
  }

  /*
   * Кого можно назначить исполнителем задачи — весь действующий штат.
   *
   * Раньше сотруднику без права «вести все задачи» возвращался он один, и
   * в окне новой задачи стояла единственная строка с его же именем:
   * управляющий отделом продаж не мог поручить обзвон никому, кроме себя.
   * Решение владельца — список тот же, что у поля «Ответственный»: имя и
   * должность коллеги секретом не являются, а работу распределяет тот, кто
   * её ведёт. Кто какие задачи потом ВИДИТ, определяется отдельно (см.
   * tasks.service.list): свои и те, что поставил сам.
   */
  assignable(_user: AuthUser) {
    return this.prisma.user.findMany({
      where: { ...NOT_DELETED, isActive: true },
      // isActive отдаём осознанно: клиент фильтрует список по этому полю, а без
      // него значение приходило undefined и выпадающий список оставался пустым
      select: {
        id: true,
        fullName: true,
        position: true,
        role: true,
        isActive: true,
      },
      orderBy: { fullName: 'asc' },
    });
  }

  /**
   * Новый сотрудник.
   *
   * Роль выбирает только основатель (решение владельца). Любой другой, кому
   * открыт раздел «Сотрудники», добавляет человека набором менеджера: иначе
   * можно было бы завести себе вторую учётку руководителя и войти под ней.
   *
   * Доступ сохраняется сразу явным набором роли — без приёма заявок с сайта:
   * его включает основатель, когда человек готов их брать.
   */
  async create(dto: CreateUserDto, actor?: AuthUser) {
    const login = dto.login.trim().toLowerCase();
    const exists = await this.prisma.user.findUnique({ where: { login } });
    if (exists) throw new BadRequestException('Логин уже занят');

    const role = canManageAccess(actor) ? (dto.role ?? Role.MANAGER) : Role.MANAGER;
    const access = copyAccess(ROLE_PRESETS[role]);

    const passwordHash = await AuthService.hashPassword(dto.password);
    const created = await this.prisma.user.create({
      data: {
        login,
        passwordHash,
        fullName: dto.fullName,
        role,
        phone: dto.phone,
        acceptsLeads: false,
        access: access as unknown as object,
      },
      select: SAFE_SELECT,
    });

    await this.audit.log(this.prisma, {
      user: actor ?? null,
      entity: 'USER',
      entityId: created.id,
      entityTitle: created.fullName,
      action: AuditAction.CREATE,
      summary: `Добавлен сотрудник: ${created.login}, роль «${ROLE_TITLE[role]}»`,
    });
    return created;
  }

  /**
   * Не сильнее ли этот сотрудник того, кто его правит.
   *
   * Сменить пароль или логин — значит суметь войти под человеком. Поэтому
   * делать это (и отключать) можно только тем, у кого доступа не больше,
   * чем у правящего: иначе руководитель без денег сменил бы пароль коллеге
   * с деньгами и вошёл бы под ним. Основателя это не касается.
   */
  private assertNotStronger(actor: AuthUser | undefined, target: Parameters<typeof computeAccess>[0]) {
    if (canManageAccess(actor)) return;
    const mine: Access | null = actor ? computeAccess(actor) : null;
    const theirs = computeAccess(target);
    const weaker =
      !!mine &&
      SECTION_KEYS.every((k) => meets(mine.sections[k], theirs.sections[k])) &&
      SPECIAL_KEYS.every((k) => k === 'acceptsLeads' || !theirs.special[k] || mine.special[k]);
    if (!weaker) {
      throw new ForbiddenException(
        'У этого сотрудника доступа больше, чем у вас: сменить ему пароль, логин или отключить его может только основатель',
      );
    }
  }

  /** Карточка сотрудника + статистика. Доступ: руководитель или сам сотрудник. */
  async getOne(requester: AuthUser, id: string) {
    if (!this.seesProfile(requester, id)) {
      throw new ForbiddenException('Нет доступа к этому профилю');
    }
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: SAFE_SELECT,
    });
    if (!user) throw new NotFoundException('Сотрудник не найден');

    const activeStages: FunnelStage[] = [
      FunnelStage.NEW,
      FunnelStage.PROCESSING,
      FunnelStage.INSPECTION,
      FunnelStage.OFFER,
      FunnelStage.CONFIRMED,
      FunnelStage.IN_PROGRESS,
      FunnelStage.DONE,
    ];
    const [clients, ordersActive, ordersPaid, cleaners, tasksOpen] =
      await Promise.all([
        this.prisma.client.count({ where: { managerId: id } }),
        this.prisma.order.count({
          where: { managerId: id, stage: { in: activeStages } },
        }),
        this.prisma.order.count({
          where: { managerId: id, stage: FunnelStage.PAID },
        }),
        this.prisma.cleaner.count({ where: { managerId: id } }),
        this.prisma.task.count({ where: openTasksOf(id) }),
      ]);

    return {
      ...user,
      stats: { clients, ordersActive, ordersPaid, cleaners, tasksOpen },
    };
  }

  /** Список элементов для боксов профиля (клиенты/заказы/клинеры/задачи). */
  async getList(
    requester: AuthUser,
    id: string,
    type: string,
  ): Promise<{ id: string; primary: string; secondary: string }[]> {
    if (!this.seesProfile(requester, id)) {
      throw new ForbiddenException('Нет доступа');
    }
    const activeStages: FunnelStage[] = [
      FunnelStage.NEW,
      FunnelStage.PROCESSING,
      FunnelStage.INSPECTION,
      FunnelStage.OFFER,
      FunnelStage.CONFIRMED,
      FunnelStage.IN_PROGRESS,
      FunnelStage.DONE,
    ];

    if (type === 'clients') {
      const rows = await this.prisma.client.findMany({
        where: { managerId: id },
        orderBy: { lastContactAt: 'desc' },
      });
      return rows.map((c) => ({ id: c.id, primary: c.fullName, secondary: c.phone }));
    }
    if (type === 'active' || type === 'paid') {
      const rows = await this.prisma.order.findMany({
        where: {
          managerId: id,
          stage: type === 'paid' ? FunnelStage.PAID : { in: activeStages },
        },
        include: { client: { select: { fullName: true } } },
        orderBy: { updatedAt: 'desc' },
      });
      return rows.map((o) => ({
        id: o.id,
        primary: o.client?.fullName ?? '—',
        secondary: `${o.area} м² · ${o.finalPrice ?? o.estimatedPrice} сомони`,
      }));
    }
    if (type === 'cleaners') {
      const rows = await this.prisma.cleaner.findMany({
        where: { managerId: id },
        orderBy: { fullName: 'asc' },
      });
      return rows.map((c) => ({
        id: c.id,
        primary: c.fullName,
        secondary: c.phone ?? '—',
      }));
    }
    if (type === 'tasks') {
      const rows = await this.prisma.task.findMany({
        where: openTasksOf(id),
        orderBy: { deadline: 'asc' },
      });
      return rows.map((t) => ({
        id: t.id,
        primary: t.title,
        secondary: t.deadline
          ? `до ${t.deadline.toLocaleDateString('ru-RU')}`
          : 'без срока',
      }));
    }
    return [];
  }

  /**
   * Показатели сотрудника за период — основа для расчёта зарплаты.
   *
   * Считаем по когорте обращений: заказы, СОЗДАННЫЕ в периоде и закреплённые
   * за сотрудником. «Оплачено» — сколько из них дошло до оплаты: так видна
   * личная конверсия, а не смешение чужих месяцев. Плюс выполненные задачи
   * и отработанные напоминания — для ролей, где продажи не главное.
   */
  async periodAnalytics(
    requester: AuthUser,
    id: string,
    from?: string,
    to?: string,
  ) {
    if (!this.seesProfile(requester, id)) {
      throw new ForbiddenException('Нет доступа к этому профилю');
    }
    const range = momentRange(from, to);
    const hasRange = range.gte !== undefined || range.lte !== undefined;
    const orderScope = {
      ...NOT_DELETED,
      managerId: id,
      ...(hasRange ? { createdAt: range } : {}),
    };

    const [orders, tasksDone, remindersDone] = await Promise.all([
      this.prisma.order.findMany({
        where: orderScope,
        select: {
          id: true,
          stage: true,
          createdAt: true,
          cleaningType: true,
          area: true,
          seats: true,
          discount: true,
          estimatedPrice: true,
          finalPrice: true,
          client: { select: { id: true, fullName: true, phone: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
      }),
      // отметка выполнения фиксируется временем правки строки исполнителя
      this.prisma.taskAssignment.count({
        where: {
          userId: id,
          status: 'DONE',
          ...(hasRange ? { updatedAt: range } : {}),
          task: { deletedAt: null },
        },
      }),
      this.prisma.reminder.count({
        where: {
          assigneeId: id,
          status: 'DONE',
          deletedAt: null,
          ...(hasRange ? { doneAt: range } : {}),
        },
      }),
    ]);

    const price = (o: { finalPrice: number | null; estimatedPrice: number }) =>
      o.finalPrice ?? o.estimatedPrice ?? 0;
    const paid = orders.filter((o) => o.stage === FunnelStage.PAID);
    const rejected = orders.filter((o) => o.stage === FunnelStage.REJECTED);
    const revenue = paid.reduce((sum, o) => sum + price(o), 0);
    const discounts = paid.reduce((sum, o) => sum + (o.discount ?? 0), 0);

    return {
      total: orders.length,
      paid: paid.length,
      rejected: rejected.length,
      conversion: orders.length
        ? Math.round((paid.length / orders.length) * 100)
        : 0,
      revenue,
      average: paid.length ? Math.round(revenue / paid.length) : 0,
      discounts,
      tasksDone,
      remindersDone,
      orders: orders.map((o) => ({ ...o, price: price(o) })),
    };
  }

  /**
   * Аккаунт основателя — логин, пароль, роль, доступы, отключение — меняет
   * только он сам. Проверка на сервере: кнопку можно спрятать, а прямой
   * запрос — нет.
   */
  private assertCanEditAccount(
    actor: AuthUser | undefined,
    target: { id: string; isOwner: boolean },
  ): void {
    if (!canEditAccount(actor, target)) {
      throw new ForbiddenException('Аккаунт основателя может менять только сам основатель');
    }
  }

  /** Полное редактирование сотрудника руководителем. */
  async update(
    id: string,
    dto: {
      fullName?: string;
      login?: string;
      phone?: string;
      position?: string;
      duties?: string;
      mainTask?: string;
      role?: Role;
      canManageOps?: boolean;
      canManageTasks?: boolean;
      canSeeTrash?: boolean;
      noFinance?: boolean;
      canSeeReports?: boolean;
      acceptsLeads?: boolean;
      isActive?: boolean;
      password?: string;
      telegramChatId?: string | null;
      telegramEnabled?: boolean;
    },
    actor?: AuthUser,
  ) {
    const exists = await this.prisma.user.findFirst({
      where: { id, ...NOT_DELETED },
    });
    if (!exists) throw new NotFoundException('Сотрудник не найден');
    this.assertCanEditAccount(actor, exists);

    /*
     * Роль и доступы меняются только на странице «Роли и доступы» и только
     * основателем. Здесь их больше не принимаем: старые галочки при
     * сохранённом доступе ничего бы не меняли и только сбивали с толку.
     * Совпадающее значение (форма прислала как было) просто пропускаем.
     */
    const accessFields = [
      'role',
      'canManageOps',
      'canManageTasks',
      'canSeeTrash',
      'noFinance',
      'canSeeReports',
      'acceptsLeads',
    ] as const;
    for (const f of accessFields) {
      if (dto[f] !== undefined && dto[f] !== exists[f]) {
        throw new ForbiddenException(
          'Роль и доступы меняет основатель на странице «Роли и доступы»',
        );
      }
      delete dto[f];
    }
    if (dto.login !== undefined || dto.password || dto.isActive !== undefined) {
      const changesLogin =
        dto.login !== undefined && dto.login.trim().toLowerCase() !== exists.login;
      const changesActive = dto.isActive !== undefined && dto.isActive !== exists.isActive;
      if (changesLogin || dto.password || changesActive) {
        this.assertNotStronger(actor, exists);
      }
    }

    const data: any = {};
    if (dto.fullName !== undefined) data.fullName = dto.fullName;
    if (dto.phone !== undefined) data.phone = dto.phone || null;
    if (dto.position !== undefined) data.position = dto.position || null;
    if (dto.duties !== undefined) data.duties = dto.duties || null;
    if (dto.mainTask !== undefined) data.mainTask = dto.mainTask || null;
    if (dto.canManageOps !== undefined) data.canManageOps = dto.canManageOps;
    if (dto.canSeeTrash !== undefined) {
      data.canSeeTrash = dto.canSeeTrash;
    }
    /*
     * Персональный запрет на финансы. Гасит и активные сессии: иначе
     * сотрудник с открытой вкладкой продолжал бы видеть деньги до
     * следующего входа, а флаг ставят именно чтобы закрыть доступ СЕЙЧАС.
     */
    if (
      dto.canSeeReports !== undefined &&
      dto.canSeeReports !== exists.canSeeReports
    ) {
      data.canSeeReports = dto.canSeeReports;
    }
    if (dto.noFinance !== undefined && dto.noFinance !== exists.noFinance) {
      data.noFinance = dto.noFinance;
      data.sessionEpoch = { increment: 1 };
    }
    if (dto.canManageTasks !== undefined) {
      data.canManageTasks = dto.canManageTasks;
    }
    if (dto.acceptsLeads !== undefined) data.acceptsLeads = dto.acceptsLeads;
    if (dto.telegramChatId !== undefined) {
      data.telegramChatId = dto.telegramChatId?.trim() || null;
    }
    if (dto.telegramEnabled !== undefined) {
      data.telegramEnabled = dto.telegramEnabled;
    }
    if (dto.role !== undefined) data.role = dto.role;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.login) {
      const login = dto.login.trim().toLowerCase();
      const taken = await this.prisma.user.findUnique({ where: { login } });
      if (taken && taken.id !== id) {
        throw new BadRequestException('Логин уже занят');
      }
      data.login = login;
    }
    if (dto.password) {
      if (dto.password.length < 8) {
        throw new BadRequestException('Пароль должен быть не короче 8 символов');
      }
      data.passwordHash = await AuthService.hashPassword(dto.password);
      // смена пароля гасит все ранее выданные токены (в т.ч. украденные)
      data.sessionEpoch = { increment: 1 };
    }

    const after = await this.prisma.user.update({
      where: { id },
      data,
      select: SAFE_SELECT,
    });

    await this.audit.log(this.prisma, {
      user: actor ?? null,
      entity: 'USER',
      entityId: id,
      entityTitle: after.fullName,
      action: AuditAction.UPDATE,
      // значения паролей и служебных полей сессии маскируются самим журналом
      changes: this.audit.diff(exists as any, { ...exists, ...data } as any, [
        'fullName',
        'login',
        'phone',
        'position',
        'duties',
        'mainTask',
        'role',
        'canManageOps',
        'canManageTasks',
        'canSeeTrash',
        'noFinance',
        'canSeeReports',
        'acceptsLeads',
        'isActive',
        'passwordHash',
        'telegramEnabled',
      ]),
    });
    return after;
  }

  async setActive(id: string, isActive: boolean, actor?: AuthUser) {
    const user = await this.prisma.user.findFirst({
      where: { id, ...NOT_DELETED },
    });
    if (!user) throw new NotFoundException('Пользователь не найден');
    this.assertCanEditAccount(actor, user);
    if (user.isActive !== isActive) this.assertNotStronger(actor, user);
    const after = await this.prisma.user.update({
      where: { id },
      data: { isActive },
      select: SAFE_SELECT,
    });
    await this.audit.log(this.prisma, {
      user: actor ?? null,
      entity: 'USER',
      entityId: id,
      entityTitle: user.fullName,
      action: AuditAction.UPDATE,
      summary: isActive ? 'Доступ включён' : 'Доступ отключён',
    });
    return after;
  }

  /** Удаление сотрудника (директор). Нельзя удалить свой аккаунт. */
  async remove(requester: AuthUser, id: string) {
    /*
     * Удалять сотрудников может только владелец компании (решение владельца).
     *
     * Раньше это мог любой руководитель, а их несколько. Запрет по должности
     * не годится — он задел бы и самого владельца, поэтому право именное:
     * флаг isOwner в карточке. Отключить сотрудника (снять доступ, оставив
     * историю) по-прежнему может любой руководитель — это не удаление.
     */
    const me = await this.prisma.user.findUnique({
      where: { id: requester.id },
      select: { isOwner: true },
    });
    if (!me?.isOwner) {
      throw new ForbiddenException(
        'Удалять сотрудников может только владелец. Вы можете отключить сотрудника — доступ пропадёт, а история останется',
      );
    }
    if (requester.id === id) {
      throw new BadRequestException('Нельзя удалить свой аккаунт');
    }
    const user = await this.prisma.user.findFirst({
      where: { id, ...NOT_DELETED },
    });
    if (!user) throw new NotFoundException('Сотрудник не найден');
    this.assertCanEditAccount(requester, user);

    // Задача каскадом привязана к основному исполнителю и к постановщику.
    // С мульти-исполнителями это опасно: удаление одного сотрудника снесло бы
    // общую задачу у ВСЕХ остальных. Поэтому сначала переводим такие задачи
    // на другого участника, а поставленные им задачи — на того, кто удаляет.
    const shared = await this.prisma.task.findMany({
      where: { assigneeId: id, assignments: { some: { userId: { not: id } } } },
      select: {
        id: true,
        assignments: {
          where: { userId: { not: id } },
          select: { userId: true },
          take: 1,
        },
      },
    });
    for (const t of shared) {
      await this.prisma.task.update({
        where: { id: t.id },
        data: { assigneeId: t.assignments[0].userId },
      });
    }
    await this.prisma.task.updateMany({
      where: { creatorId: id },
      data: { creatorId: requester.id },
    });

    /*
     * Сотрудник уходит в корзину, а не стирается: физическое удаление сносило
     * каскадом его платёжные ведомости, включая уже принятые — то есть
     * финансовый архив, по которому выплачены деньги.
     * Заодно снимаем доступ и гасим все его сессии.
     */
    await this.prisma.user.update({
      where: { id },
      data: {
        ...softDeleteData(requester),
        isActive: false,
        sessionEpoch: { increment: 1 },
      },
    });

    await this.audit.log(this.prisma, {
      user: requester,
      entity: 'USER',
      entityId: id,
      entityTitle: user.fullName,
      action: AuditAction.DELETE,
      summary: 'Сотрудник перенесён в корзину, доступ отключён',
    });
    return { ok: true };
  }

  /** История изменений по сотруднику (ТЗ 2) */
  history(id: string) {
    return this.audit.forEntity('USER', id);
  }

  /** Что этот сотрудник менял в системе (ТЗ 2) */
  activity(id: string) {
    return this.audit.byActor(id);
  }
}
