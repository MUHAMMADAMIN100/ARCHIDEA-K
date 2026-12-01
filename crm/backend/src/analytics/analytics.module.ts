import { Module } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';

@Module({
  providers: [AnalyticsService],
  controllers: [AnalyticsController],
  // отчёт основателя берёт итоги отсюда же — чтобы они сошлись с экраном
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
