import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CleanersService } from './cleaners.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import {
  CurrentUser,
  AuthUser,
} from '../common/decorators/current-user.decorator';
import { hasSpecial, managesOps, seesFinance } from '../common/permissions';
import {
  CreateBrigadeDto,
  CreateCleanerDto,
  UpdateBrigadeDto,
  UpdateCleanerDto,
} from './dto/cleaner.dto';
import { Section } from '../common/decorators/section.decorator';
import { BRIGADE_READERS, CLEANER_READERS } from '../common/section-groups';

/**
 * Клинеры и бригады.
 *
 * Состав команды ведут все сотрудники (право `ops:manage`): бригада — общая
 * сущность компании, «своих» клинеров у менеджера не бывает.
 *
 * Ставку сотрудник ВИДИТ (решение владельца): без неё нельзя составить
 * платёжную ведомость — она вся и состоит из «кому сколько заплатить».
 * А вот МЕНЯТЬ ставку по-прежнему вправе только руководитель: смотреть
 * зарплату и назначать её — разные вещи.
 */
@UseGuards(JwtAuthGuard)
@Section('team')
@Controller('cleaners')
export class CleanersController {
  constructor(private service: CleanersService) {}

  private assertManages(user: AuthUser) {
    if (!managesOps(user)) {
      throw new ForbiddenException('Управление командой доступно сотрудникам компании');
    }
  }

  private assertRateAllowed(user: AuthUser, rate?: number) {
    if (rate === undefined) return;
    /*
     * Ставку меняет тот, кому основатель дал особое право «Меняет ставки
     * клинеров и назначает бригадиров» (раньше — руководитель и управляющий).
     */
    if (!hasSpecial(user, 'cleanerRates')) {
      throw new ForbiddenException(
        'Ставку выплаты меняет сотрудник с правом «Меняет ставки клинеров»',
      );
    }
  }

  /** activeOnly=true — для формы назначения на заказ (уволенных там быть не должно) */
  @Section(CLEANER_READERS)
  @Get()
  list(@CurrentUser() user: AuthUser, @Query('activeOnly') activeOnly?: string) {
    return this.service.list(user, activeOnly === 'true' || activeOnly === '1');
  }

  @Get('team-tasks')
  teamTasks(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.service.teamTasksForDay(user, date);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCleanerDto) {
    this.assertManages(user);
    this.assertRateAllowed(user, dto.rate);
    return this.service.create(user, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCleanerDto,
  ) {
    this.assertManages(user);
    this.assertRateAllowed(user, dto.rate);
    return this.service.update(user, id, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('reason') reason?: string,
  ) {
    this.assertManages(user);
    return this.service.remove(user, id, reason);
  }
}

@UseGuards(JwtAuthGuard)
@Section('team')
@Controller('brigades')
export class BrigadesController {
  constructor(private service: CleanersService) {}

  private assertManages(user: AuthUser) {
    if (!managesOps(user)) {
      throw new ForbiddenException('Управление бригадами доступно сотрудникам компании');
    }
  }

  /**
   * Назначить бригадира могут руководитель и управляющий (решение владельца).
   *
   * Право `ops:manage` шире: по нему менеджер ведёт состав бригад и выезды, и
   * этого у него никто не отнимал. Бригадир — вопрос старшинства в команде, а
   * не ежедневная работа с составом, поэтому проверка отдельная и узкая.
   */
  private assertCanSetLeader(user: AuthUser) {
    if (!hasSpecial(user, 'cleanerRates')) {
      throw new ForbiddenException(
        'Назначать бригадира может сотрудник с правом «Меняет ставки клинеров и назначает бригадиров»',
      );
    }
  }

  @Section(BRIGADE_READERS)
  @Get()
  list() {
    return this.service.listBrigades();
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateBrigadeDto) {
    this.assertManages(user);
    return this.service.createBrigade(dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateBrigadeDto,
  ) {
    this.assertManages(user);
    if (dto.leaderId !== undefined) this.assertCanSetLeader(user);
    return this.service.updateBrigade(id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    this.assertManages(user);
    return this.service.removeBrigade(id);
  }
}
