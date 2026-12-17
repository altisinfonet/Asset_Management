import { Body, Controller, Delete, Get, HttpCode, Put } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, SelfService, type AuthContext } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { PushDevices } from './push-devices.js';

const registrationSchema = z.strictObject({
  token: z.string().min(10).max(250),
  platform: z.enum(['ios', 'android']),
});

/**
 * Push notifications of THIS phone (M6-MOBL-03, ED-95; tag Auth): self-service with a phone access token only (a
 * browser session or an API key is `403`). `PUT` registers the Expo push token of the phone's sign-in, `DELETE` removes
 * it, `GET` says whether the server sends push notifications at all and whether this sign-in is registered.
 */
@Controller('auth/push-device')
export class PushDeviceController {
  constructor(private readonly devices: PushDevices) {}

  @Get()
  @SelfService()
  status(@CurrentAuth() auth: AuthContext) {
    return this.devices.status(auth);
  }

  @Put()
  @SelfService()
  register(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(registrationSchema)) body: z.output<typeof registrationSchema>,
  ) {
    return this.devices.register(auth, body);
  }

  @Delete()
  @SelfService()
  @HttpCode(204)
  async unregister(@CurrentAuth() auth: AuthContext): Promise<void> {
    await this.devices.unregister(auth);
  }
}
