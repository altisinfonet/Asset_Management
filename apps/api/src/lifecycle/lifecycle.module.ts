import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/index.js';
import { FilesModule } from '../files/index.js';
import { CustodyController } from './custody.controller.js';
import { CustodySettingsController, CustodySettingsService } from './custody-settings.js';
import { CustodyService } from './custody.service.js';
import {
  ReceiptController,
  ReceiptLinkController,
  ReceiptMailer,
  ReceiptService,
} from './receipt/index.js';

/**
 * Lifecycle (M2-LIFE): custody of assets (check-out, check-in, transfer), their assignment lists and
 * the chain-of-custody history per person, plus the organisation's custody settings (LIFE-09). Builds
 * on the registry facade (asset locking, state rules, history writer), the files facade (check-in
 * photos) and the audit / outbox ports. The receiver's confirmation (V1.1-6) mails a one-time link and resolves it
 * on a public page: the auth module's throttle and security log.
 */
@Module({
  imports: [AuthModule, FilesModule],
  controllers: [
    CustodyController,
    CustodySettingsController,
    ReceiptController,
    ReceiptLinkController,
  ],
  providers: [CustodyService, CustodySettingsService, ReceiptService, ReceiptMailer],
  exports: [CustodyService, CustodySettingsService, ReceiptService],
})
export class LifecycleModule {}
