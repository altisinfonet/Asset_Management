import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public, ThrottleService } from '../auth/index.js';
import { ApiProblem, notModified, problem, ZodValidationPipe } from '../platform/index.js';
import { imagePath, ServiceSettings } from '../service-settings/index.js';

/** Images that are not in memory cost a database read: one address may ask for this many in a throttle window. */
const OLD_IMAGES_PER_IP = 60;

const imageParam = z.object({ file: z.string().regex(/^[0-9a-f]{64}\.png$/) }).strict();

/**
 * `GET /v1/public/settings` and `GET /v1/public/images/{file}` (tag System, ED-101): what the web and phone
 * apps show before anybody is signed in, as the operator set it: the support address, the logo and the favicon; and for the
 * web server (ED-102) the addresses signed file links may point to, which its security policy allows. Public,
 * read-only, no private data; answered from memory.
 */
@Controller('public')
export class PublicSettingsController {
  constructor(
    private readonly settings: ServiceSettings,
    private readonly throttle: ThrottleService,
  ) {}

  @Get('settings')
  @Public()
  current(@Res({ passthrough: true }) reply: FastifyReply) {
    const { logo, favicon, touchIcon, supportEmail, fileOrigins } = this.settings;
    void reply.header('Cache-Control', 'public, max-age=60');
    return {
      support_email: supportEmail,
      logo: logo ? { url: imagePath(logo.id), width: logo.width, height: logo.height } : null,
      favicon: favicon
        ? { url: imagePath(favicon.id), width: favicon.width, height: favicon.height }
        : null,
      touch_icon: touchIcon
        ? { url: imagePath(touchIcon.id), width: touchIcon.width, height: touchIcon.height }
        : null,
      file_origins: fileOrigins,
    };
  }

  /** The address names the content (its SHA-256), so a browser may keep it for ever: another image, another address. */
  @Get('images/:file')
  @Public()
  async image(
    @Param(new ZodValidationPipe(imageParam, 'params')) { file }: { file: string },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer | ''> {
    const id = file.slice(0, -'.png'.length);
    if (!this.settings.imageInMemory(id)) {
      const bucket = `public-images:ip:${req.ip || 'unknown'}`;
      const wait = await this.throttle.blockedFor(bucket, OLD_IMAGES_PER_IP);
      if (wait > 0) {
        throw new ApiProblem({
          code: 'too-many-requests',
          detail: 'Too many requests from this address. Try again later.',
          headers: { 'Retry-After': String(wait) },
        });
      }
      await this.throttle.hit(bucket);
    }
    const image = await this.settings.image(id);
    if (!image) throw problem.notFound('No image with this address.');
    void reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    void reply.header('ETag', `"${id}"`);
    void reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
    if (notModified(req.headers['if-none-match'], id)) {
      void reply.status(304);
      return '';
    }
    void reply.type('image/png');
    return Buffer.from(image.bytes);
  }
}
