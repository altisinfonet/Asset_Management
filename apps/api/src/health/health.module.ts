import { Module } from '@nestjs/common';
import { DependencyStatusService } from './dependency-status.js';
import { HealthController } from './health.controller.js';

@Module({
  controllers: [HealthController],
  providers: [DependencyStatusService],
  exports: [DependencyStatusService],
})
export class HealthModule {}
