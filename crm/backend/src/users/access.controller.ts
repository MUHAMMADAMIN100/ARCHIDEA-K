import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { IsEnum, IsObject, IsOptional } from 'class-validator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { AccessService } from './access.service';

export class SaveAccessDto {
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  /** { sections: { funnel: 'edit', ... }, special: { acceptsLeads: true, ... } } */
  @IsOptional()
  @IsObject()
  access?: Record<string, unknown>;
}

/**
 * «Роли и доступы» — страница основателя.
 *
 * Пометки @Section здесь нет намеренно: страница не входит в список
 * разделов, её нельзя выдать. Пускает только сам сервис (isOwner).
 */
@UseGuards(JwtAuthGuard)
@Controller('access')
export class AccessController {
  constructor(private service: AccessService) {}

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.service.overview(user);
  }

  @Patch(':userId')
  save(
    @CurrentUser() user: AuthUser,
    @Param('userId') userId: string,
    @Body() dto: SaveAccessDto,
  ) {
    return this.service.save(user, userId, dto);
  }
}
