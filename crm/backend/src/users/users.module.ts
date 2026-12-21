import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { AccessController } from './access.controller';
import { AccessService } from './access.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  providers: [UsersService, AccessService],
  controllers: [UsersController, AccessController],
  exports: [UsersService],
})
export class UsersModule {}
