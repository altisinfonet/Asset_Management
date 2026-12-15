import { Body, Controller, Get, Header, HttpCode, Param, Patch } from '@nestjs/common';
import { Client, type ClientInfo, OperatorOnly } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { CurrentOperator, type OperatorContext } from './operator-context.js';
import { OperatorLanguagesService } from './operator-languages.service.js';
import {
  languageCodeParam,
  type OperatorLanguageUpdateBody,
  operatorLanguageUpdateSchema,
} from './operator.schemas.js';

/**
 * `/v1/operator/languages` (tag Operator, ED-87): the operator switches the product's languages on and off and marks
 * them beta. Operator cookie only (`@OperatorOnly()`).
 */
@Controller('operator/languages')
export class OperatorLanguagesController {
  constructor(private readonly languages: OperatorLanguagesService) {}

  @Get()
  @OperatorOnly()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.languages.list();
  }

  @Patch(':code')
  @OperatorOnly()
  @HttpCode(200)
  update(
    @Param(new ZodValidationPipe(languageCodeParam, 'params')) params: { code: string },
    @Body(new ZodValidationPipe(operatorLanguageUpdateSchema)) body: OperatorLanguageUpdateBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.languages.update(params.code, body, operator, client);
  }
}
