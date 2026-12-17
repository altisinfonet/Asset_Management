import { Module, type OnModuleInit } from '@nestjs/common';
import { JobHandlerRegistry } from '../jobs/index.js';
import { STORAGE_CLEANUP_JOB, StorageCleanup } from './storage-cleanup.js';

/**
 * The storage clean-up after 12 months over the plan (M6-TOPS-05, ED-94): the daily per-tenant
 * `plan.storage-cleanup` job, OFF unless `STORAGE_CLEANUP_ENABLED` (the Terms of Service must state the rule first).
 */
@Module({
  providers: [StorageCleanup],
  exports: [StorageCleanup],
})
export class StorageCleanupModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly cleanup: StorageCleanup,
  ) {}

  onModuleInit(): void {
    this.registry.registerTenantSteps(STORAGE_CLEANUP_JOB, async (_payload, ctx) => {
      await this.cleanup.run(ctx);
    });
  }
}
