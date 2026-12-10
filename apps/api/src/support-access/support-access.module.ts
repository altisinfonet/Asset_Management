import { Module, type OnModuleInit } from '@nestjs/common';
import { JobHandlerRegistry } from '../jobs/index.js';
import { SupportAccessController } from './support-access.controller.js';
import { SupportAccessService } from './support-access.service.js';

/** The job that records expired support grants and sessions (every 5 minutes per organisation, ED-82). */
export const SUPPORT_EXPIRY_JOB = 'support.expiry';

/**
 * The support console, the organisation's side (M6-TOPS-04, ED-82): Settings > Support access (grant, revoke, the
 * sessions and their activity), the organisation's half of the sessions the operator console starts and ends, and
 * the `support.expiry` job. The support session's authentication, limits and request audit live in the auth module
 * (kernel); the operator console's side in src/operator.
 */
@Module({
  controllers: [SupportAccessController],
  providers: [SupportAccessService],
  exports: [SupportAccessService],
})
export class SupportAccessModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly support: SupportAccessService,
  ) {}

  onModuleInit(): void {
    this.registry.registerTenant(SUPPORT_EXPIRY_JOB, async (_payload, ctx) => {
      const recorded = await this.support.recordExpiries(ctx.tx);
      if (recorded.grants > 0 || recorded.sessions > 0) {
        ctx.logger.info(recorded, 'support expiries recorded');
      }
    });
  }
}
