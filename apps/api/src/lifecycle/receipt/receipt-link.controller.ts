import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { Client, Public, type ClientInfo } from '../../auth/index.js';
import { ZodValidationPipe } from '../../platform/index.js';
import { ReceiptService } from './receipt.service.js';
import {
  receiptLinkAnswerSchema,
  receiptLinkToken,
  type ReceiptLinkAnswerBody,
} from './receipt.schemas.js';

const NoStore = () => Header('Cache-Control', 'no-store');

/**
 * The receiver's e-mailed link (tag Custody, V1.1-6, ED-109): no login, the token is the only credential. The page
 * (`GET`) only shows the hand-over: a mail scanner opening the link answers nothing. The answer is a `POST` from the
 * page's buttons. Throttled per client address on failed lookups; never cached.
 */
@Controller('receipt-links')
export class ReceiptLinkController {
  constructor(private readonly receipts: ReceiptService) {}

  @Get(':token')
  @Public()
  @NoStore()
  getReceiptLink(
    @Param('token', new ZodValidationPipe(receiptLinkToken, 'params')) token: string,
    @Client() client: ClientInfo,
  ) {
    return this.receipts.linkPage(token, client);
  }

  @Post('answer')
  @Public()
  @HttpCode(200)
  @NoStore()
  answerReceiptLink(
    @Body(new ZodValidationPipe(receiptLinkAnswerSchema)) body: ReceiptLinkAnswerBody,
    @Client() client: ClientInfo,
  ) {
    return this.receipts.answerLink(body, client);
  }
}
