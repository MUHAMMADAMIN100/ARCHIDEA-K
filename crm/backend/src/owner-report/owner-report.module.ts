import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { OwnerReportController } from './owner-report.controller';
import { OwnerReportService } from './owner-report.service';

@Module({
  imports: [AnalyticsModule],
  controllers: [OwnerReportController],
  providers: [OwnerReportService],
})
export class OwnerReportModule {}
