import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  type LanguageInfo,
  normaliseLanguage,
} from '@assettracker/schemas';
import type { ClientInfo } from '../auth/index.js';
import { languageDto, languageStates } from '../languages/index.js';
import { problem } from '../platform/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import type { OperatorLanguageUpdateBody } from './operator.schemas.js';

/**
 * The operator console's languages (ED-87, plan decision 37): which of the six languages are offered to customers
 * (`available`) and which are shown as "beta" (a machine translation not yet reviewed by a native speaker). Switching
 * a language on needs no release: the clients read `GET /v1/languages` and offer a language they carry the texts of.
 * English is the source language: always on, never beta. Every change is in the operator audit log.
 */
@Injectable()
export class OperatorLanguagesService {
  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    private readonly audit: OperatorAuditService,
  ) {}

  private dtoOf(states: Awaited<ReturnType<typeof languageStates>>, info: LanguageInfo) {
    const state = states.get(info.code);
    return {
      ...languageDto(info, state),
      updated_at: state ? state.updated_at.toISOString() : null,
      updated_by: state?.updated_by ?? null,
    };
  }

  /** `GET /v1/operator/languages`. */
  async list() {
    const states = await operatorTx(this.db, (trx) => languageStates(trx));
    return { data: LANGUAGES.map((l) => this.dtoOf(states, l as LanguageInfo)) };
  }

  /** `PATCH /v1/operator/languages/{code}`: switch a language on or off, mark it beta or not. */
  async update(
    code: string,
    body: OperatorLanguageUpdateBody,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    const lang = normaliseLanguage(code);
    const info = LANGUAGES.find((l) => l.code === lang) as LanguageInfo | undefined;
    if (!lang || !info) throw problem.notFound('No such language.');
    if (lang === DEFAULT_LANGUAGE && (body.available === false || body.beta === true)) {
      throw problem.validation([
        {
          pointer: body.available === false ? '/available' : '/beta',
          code: 'source-language',
          message:
            'English is the language every text is written in: it is always on and never beta.',
        },
      ]);
    }
    return operatorTx(this.db, async (trx) => {
      const states = await languageStates(trx);
      const before = states.get(lang);
      const next = {
        available: body.available ?? before?.available ?? false,
        beta: body.beta ?? before?.beta ?? true,
      };
      if (!before || before.available !== next.available || before.beta !== next.beta) {
        await trx.platform_language.update({
          where: { code: lang },
          data: { ...next, updated_at: new Date(), updated_by: operator.email },
        });
        await this.audit.record(
          {
            action: 'operator.language.updated',
            operatorId: operator.operatorId,
            subject: info.english_name,
            tenantId: null,
            client: { ip: client.ip, userAgent: client.userAgent },
            detail: {
              code: lang,
              before: { available: before?.available ?? false, beta: before?.beta ?? true },
              after: next,
            },
          },
          trx,
        );
      }
      return this.dtoOf(await languageStates(trx), info);
    });
  }
}
