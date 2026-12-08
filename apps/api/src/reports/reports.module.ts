import { Module } from '@nestjs/common';
import {
  AssetDepreciationController,
  DashboardController,
  ReportsController,
} from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/**
 * Reports and dashboard (M5-RPT-01..04, ED-72): the standard reports (read through the tenant transaction and the
 * `security_invoker` report views), the dashboard widgets and the depreciation of one asset. Report exports are
 * `export.run` jobs of the exports module (resource `report`), which reads the rows through this module's engine.
 */
@Module({
  controllers: [ReportsController, DashboardController, AssetDepreciationController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
