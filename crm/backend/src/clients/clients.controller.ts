import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { ClientTag, LeadSource } from '@prisma/client';
import { ClientsService } from './clients.service';
import { CreateClientDto, UpdateClientDto } from './dto/client.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import {
  CurrentUser,
  AuthUser,
} from '../common/decorators/current-user.decorator';
import { Section } from '../common/decorators/section.decorator';
import { CLIENT_READERS } from '../common/section-groups';

@UseGuards(JwtAuthGuard)
@Section(['clients', 'funnel'])
@Controller('clients')
export class ClientsController {
  constructor(private service: ClientsService) {}

  @Section(CLIENT_READERS)
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('search') search?: string,
    @Query('tag') tag?: ClientTag,
    @Query('source') source?: LeadSource,
    @Query('managerId') managerId?: string,
    @Query('sort') sort?: 'recent' | 'name',
    @Query('repeat') repeat?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.list(user, {
      search,
      tag,
      source,
      managerId,
      from,
      to,
      sort,
      // ТЗ 9.4 — фильтр «повторные клиенты»
      repeat: repeat === 'true' || repeat === '1',
    });
  }

  /**
   * Варианты степени заинтересованности: три предустановленных плюс все,
   * что менеджеры вписали сами. Список общий на компанию — иначе одно и то
   * же состояние называлось бы у каждого по-своему.
   */
  @Section(CLIENT_READERS)
  @Get('interest-levels')
  interestLevels() {
    return this.service.interestLevels();
  }

  /** Перезвоны за период — отметки «позвонить» в календаре */
  @Section(['calendar', 'clients', 'dashboard', 'reminders'])
  @Get('callbacks')
  callbacks(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.callbacks(user, from, to);
  }

  @Section('clients')
  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@CurrentUser() user: AuthUser, @Res() res: Response) {
    const csv = await this.service.exportCsv(user);
    res.setHeader('Content-Disposition', 'attachment; filename="clients.csv"');
    // BOM для корректной кириллицы в Excel
    res.send('﻿' + csv);
  }

  @Section(CLIENT_READERS)
  @Get(':id')
  getOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getOne(user, id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateClientDto) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateClientDto,
  ) {
    return this.service.update(user, id, dto);
  }

  /** Удаление переносит клиента и его заказы в корзину (ТЗ 6) */
  // удалить клиента — только «Клиенты» на «Работает»: воронка даёт заводить
  // и править клиентов по ходу заказа, но не удалять базу
  @Section('clients')
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('reason') reason?: string,
  ) {
    return this.service.remove(user, id, reason);
  }

  /** История изменений клиента (ТЗ 2) */
  @Section(['clients', 'funnel', 'history'])
  @Get(':id/history')
  history(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.history(user, id);
  }
}
