import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/index.js';
import { AssetTagService } from './asset-tags.js';
import { AssetsController, SearchController } from './assets.controller.js';
import { AssetsFacade } from './assets.facade.js';
import {
  AssetTagTemplateController,
  CategoriesController,
  CategoryRestoreController,
  CustomFieldsController,
  ManufacturersController,
  ModelsController,
  StatusLabelsController,
  VendorsController,
} from './catalog.controller.js';
import {
  CategoriesService,
  CustomFieldsService,
  ManufacturersService,
  ModelsService,
  StatusLabelsService,
  VendorsService,
} from './catalog-services.js';
import { ModelStockController } from './model-stock.controller.js';
import { ModelStockService, ModelStockSubscriber } from './model-stock.js';
import { AssetReceiptsService } from './receipts.js';
import { ScanResolverRegistry } from './scan-resolvers.js';
import { ScanResolveThrottle } from './scan-throttle.js';
import { SearchService } from './search.service.js';

/**
 * Asset registry (M1-REG): categories, manufacturers, models, status labels, vendors, custom fields,
 * assets (CRUD, tag numbering, list/filter/search, clone, bulk, archive/restore) and search.
 * Depends only on kernel facades: tenancy (TenancyService), platform (list/ETag/problem helpers),
 * auth (RequirePermission, CurrentAuth) and the AUDIT_WRITER / OUTBOX_PUBLISHER ports bound by the
 * global PortsModule. `AssetsFacade` is the entry point other modules use in M2.
 */
@Module({
  // ThrottleService (scan-resolve miss limiter)
  imports: [AuthModule],
  controllers: [
    CategoriesController,
    CategoryRestoreController,
    ManufacturersController,
    ModelsController,
    StatusLabelsController,
    VendorsController,
    CustomFieldsController,
    AssetTagTemplateController,
    AssetsController,
    SearchController,
    ModelStockController,
  ],
  providers: [
    ModelStockService,
    ModelStockSubscriber,
    AssetReceiptsService,
    CategoriesService,
    ManufacturersService,
    ModelsService,
    StatusLabelsService,
    VendorsService,
    CustomFieldsService,
    AssetTagService,
    AssetsFacade,
    ScanResolveThrottle,
    ScanResolverRegistry,
    SearchService,
  ],
  exports: [
    AssetsFacade,
    AssetTagService,
    ScanResolverRegistry,
    ScanResolveThrottle,
    // M2-IMP: the importer creates missing reference data through the same services as the API
    CategoriesService,
    ManufacturersService,
    ModelsService,
    VendorsService,
    CustomFieldsService,
    // M5-SNIPE (ED-71): the Snipe-IT importer creates the status labels it does not find
    StatusLabelsService,
  ],
})
export class RegistryModule {}
