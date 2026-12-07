import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import {
  IdempotencyRequired,
  type IfMatch,
  RequiredIfMatch,
  ZodValidationPipe,
  setEtag,
} from '../platform/index.js';
import { ExpiryAlertSettingsService } from './expiry-alerts.js';
import { LicensesService } from './licenses.service.js';
import {
  expiryAlertSettingsSchema,
  licenseCreateSchema,
  licenseListSchema,
  licenseUpdateSchema,
  seatAssignSchema,
  seatListSchema,
  seatUnassignSchema,
  uuidParam,
  type ExpiryAlertSettingsInput,
  type LicenseCreate,
  type LicenseListQuery,
  type LicenseUpdate,
  type SeatAssignBody,
  type SeatListQuery,
  type SeatUnassignBody,
} from './schemas.js';

const idParam = () => new ZodValidationPipe(uuidParam, 'params');

/** `/v1/licenses` (tag Licenses; M5-LIC, ED-66). */
@Controller('licenses')
export class LicensesController {
  constructor(private readonly licenses: LicensesService) {}

  @Get()
  @RequirePermission('license:read')
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(licenseListSchema, 'query')) query: LicenseListQuery,
  ) {
    return this.licenses.list(auth, query);
  }

  @Post()
  @RequirePermission('license:manage')
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(licenseCreateSchema)) body: LicenseCreate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.licenses.create(auth, body);
    setEtag(reply, version);
    void reply.header('location', `/v1/licenses/${data.id}`);
    return data;
  }

  @Get(':id')
  @RequirePermission('license:read')
  async get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.licenses.get(auth, id);
    setEtag(reply, version);
    return data;
  }

  @Patch(':id')
  @RequirePermission('license:manage')
  async update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @RequiredIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(licenseUpdateSchema)) body: LicenseUpdate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.licenses.update(auth, id, ifMatch, body);
    setEtag(reply, version);
    return data;
  }

  @Delete(':id')
  @RequirePermission('license:manage')
  @HttpCode(204)
  async archive(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @RequiredIfMatch() ifMatch: IfMatch,
  ): Promise<void> {
    await this.licenses.archive(auth, id, ifMatch);
  }

  @Post(':id/reveal-key')
  @RequirePermission('license:reveal')
  @HttpCode(200)
  async revealKey(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    void reply.header('cache-control', 'no-store');
    return this.licenses.revealKey(auth, id);
  }

  @Get(':id/seats')
  @RequirePermission('license:read')
  seats(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Query(new ZodValidationPipe(seatListSchema, 'query')) query: SeatListQuery,
  ) {
    return this.licenses.seats(auth, id, query);
  }

  @Post(':id/seats')
  @RequirePermission('license:manage')
  @IdempotencyRequired()
  @HttpCode(201)
  async assign(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Body(new ZodValidationPipe(seatAssignSchema)) body: SeatAssignBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const seat = await this.licenses.assign(auth, id, body);
    void reply.header('location', `/v1/licenses/${id}/seats`);
    return seat;
  }

  @Post(':id/seats/:seat_id/unassign')
  @RequirePermission('license:manage')
  @HttpCode(200)
  unassign(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Param('seat_id', idParam()) seatId: string,
    @Body(new ZodValidationPipe(seatUnassignSchema)) body: SeatUnassignBody,
  ) {
    return this.licenses.unassign(auth, id, seatId, body);
  }

  @Post(':id/seats/:seat_id/reassign')
  @RequirePermission('license:manage')
  @IdempotencyRequired()
  @HttpCode(201)
  async reassign(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Param('seat_id', idParam()) seatId: string,
    @Body(new ZodValidationPipe(seatAssignSchema)) body: SeatAssignBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const seat = await this.licenses.reassign(auth, id, seatId, body);
    void reply.header('location', `/v1/licenses/${id}/seats`);
    return seat;
  }
}

/** `GET /v1/people/{id}/license-seats`. */
@Controller('people')
export class PersonLicensesController {
  constructor(private readonly licenses: LicensesService) {}

  @Get(':id/license-seats')
  @RequirePermission('license:read')
  seats(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Query(new ZodValidationPipe(seatListSchema, 'query')) query: SeatListQuery,
  ) {
    return this.licenses.personSeats(auth, id, query);
  }
}

/** `GET /v1/assets/{id}/license-seats`. */
@Controller('assets')
export class AssetLicensesController {
  constructor(private readonly licenses: LicensesService) {}

  @Get(':id/license-seats')
  @RequirePermission('license:read')
  seats(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Query(new ZodValidationPipe(seatListSchema, 'query')) query: SeatListQuery,
  ) {
    return this.licenses.assetSeats(auth, id, query);
  }
}

/** `GET/PUT /v1/settings/expiry-alerts`. */
@Controller('settings')
export class ExpiryAlertSettingsController {
  constructor(private readonly settings: ExpiryAlertSettingsService) {}

  @Get('expiry-alerts')
  @RequirePermission('catalog:read')
  async get(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const { data, version } = await this.settings.get(auth);
    setEtag(reply, version);
    return data;
  }

  @Put('expiry-alerts')
  @RequirePermission('catalog:manage')
  async put(
    @CurrentAuth() auth: AuthContext,
    @RequiredIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(expiryAlertSettingsSchema)) body: ExpiryAlertSettingsInput,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.settings.put(auth, ifMatch, body);
    setEtag(reply, version);
    return data;
  }
}
