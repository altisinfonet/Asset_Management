import { Module } from '@nestjs/common';
import { LifecycleModule } from '../lifecycle/index.js';
import { RegistryModule } from '../registry/index.js';
import { StocktakesController } from './stocktakes.controller.js';
import { StocktakesService } from './stocktakes.service.js';

/**
 * Stocktakes (M3-STK-01, ED-03, ED-51): counting sessions over a location subtree, a saved filter or a
 * category, scanned by the phone and reviewed on the web. Resolutions on completion go through the
 * registry facade (mark lost, mark found, move) and the custody service (check in, ED-54), so history, audit and outbox are the asset's own.
 */
@Module({
  imports: [RegistryModule, LifecycleModule],
  controllers: [StocktakesController],
  providers: [StocktakesService],
  exports: [StocktakesService],
})
export class StocktakesModule {}
