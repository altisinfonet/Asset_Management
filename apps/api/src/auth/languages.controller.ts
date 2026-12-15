import { Controller, Get, Header } from '@nestjs/common';
import { languageList } from '../languages/index.js';
import { TenancyService } from '../tenancy/index.js';
import { Public } from './access.js';

/**
 * `GET /v1/languages` (tag Auth, ED-86): the languages of the product and whether each is switched on, for the
 * clients' pickers, the sign-in and sign-up pages included (no sign-in needed: nothing in it is about an
 * organisation). A client offers only the languages that are `available` AND whose texts it carries; switching a
 * language on is the operator's (`PATCH /v1/operator/languages/{code}`), without a client release.
 */
@Controller('languages')
export class LanguagesController {
  constructor(private readonly tenancy: TenancyService) {}

  @Get()
  @Public()
  @Header('Cache-Control', 'public, max-age=300')
  async list() {
    return { data: await this.tenancy.withPreTenantTx((trx) => languageList(trx)) };
  }
}
