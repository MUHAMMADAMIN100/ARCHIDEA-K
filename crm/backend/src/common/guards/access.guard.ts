import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Level, meets, sectionLabel } from '../access';
import { AuthUser, rightsOf } from '../decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SECTION_KEY, SectionRule } from '../decorators/section.decorator';

/**
 * Проверка «Ролей и доступов» на каждом запросе.
 *
 * Стоит глобально сразу после JwtAuthGuard, поэтому сотрудник уже известен.
 * Спрятанная на сайте кнопка ничего не защищает — закрывает раздел именно
 * этот страж: закрытый раздел не отдаёт данных даже по прямому запросу.
 *
 * Доступ читается из базы на каждом запросе (jwt.strategy), так что
 * изменение основателя действует сразу, без перезахода сотрудника.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const rule = this.reflector.getAllAndOverride<SectionRule | undefined>(
      SECTION_KEY,
      [context.getHandler(), context.getClass()],
    );
    // запрос не относится ни к одному разделу (вход, уведомления, свой профиль)
    if (!rule || rule.sections.length === 0) return true;

    const req = context.switchToHttp().getRequest<{ user?: AuthUser; method?: string }>();
    const rights = rightsOf(req.user);
    // без сотрудника сюда не попасть: JwtAuthGuard уже ответил бы 401
    if (!rights) throw new ForbiddenException('Требуется авторизация');

    const method = (req.method ?? 'GET').toUpperCase();
    const needed: Level =
      rule.level ?? (method === 'GET' || method === 'HEAD' ? 'view' : 'edit');

    if (rule.sections.some((key) => meets(rights.sections[key] ?? 'none', needed))) {
      return true;
    }

    // в тексте — раздел, который человек видит: так понятнее, что именно
    // открыто ему только для просмотра
    const seen = rule.sections.find((key) => meets(rights.sections[key] ?? 'none', 'view'));
    if (needed === 'edit' && seen) {
      throw new ForbiddenException(
        `Раздел «${sectionLabel(seen)}» открыт вам только для просмотра`,
      );
    }
    throw new ForbiddenException(
      `Нет доступа к разделу «${sectionLabel(rule.sections[0])}». Доступ выдаёт основатель`,
    );
  }
}
