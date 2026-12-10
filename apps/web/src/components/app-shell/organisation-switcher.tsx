'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { useAuth } from '@/lib/auth/auth-context';
import { errorCode, isStatus, tooManyAttemptsMessage } from '@/lib/auth/messages';
import {
  announceSwitch,
  forgetOrganisationData,
  onSwitchedElsewhere,
  reloadAtDashboard,
} from '@/lib/auth/organisation-switch';
import type { OrganisationChoice } from '@/lib/auth/types';

export const ORGANISATIONS_KEY = ['auth', 'organisations'] as const;

/**
 * M4-TOPS-02 (ED-59): the signed-in person's organisations (`GET /v1/auth/organisations`): the current
 * one first, then those a switch can reach. Only their own; one entry means nothing to switch to.
 */
export function useOrganisations(enabled = true) {
  const auth = useAuth();
  return useQuery({
    queryKey: [...ORGANISATIONS_KEY, auth.me?.tenant.id],
    queryFn: ({ signal }) => authApi.listOrganisations(signal),
    // `enabled: false` in a support session (ED-82): it has no organisations of its own
    enabled: enabled && auth.state.status === 'authenticated',
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Reload this tab when another tab of the browser switched organisation (its screen is stale). */
export function useReloadOnSwitchElsewhere(reload: () => void = reloadAtDashboard): void {
  useEffect(() => onSwitchedElsewhere(reload), [reload]);
}

type Step =
  | { kind: 'choose' }
  | { kind: 'code'; target: OrganisationChoice; method: 'totp' | 'recovery_code' };

export interface SwitchOrganisationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organisations: OrganisationChoice[];
  /** After a switch: load the app again (tests pass a spy). */
  reload?: () => void;
}

/**
 * The dialog of Switch organisation: pick one of the person's other organisations; when that login has
 * two-step verification, its own code (authenticator or recovery code). On success the session is the
 * other organisation's: this browser forgets what it kept of the previous one (query cache, recent
 * items, loaner desk pool, stocktake plans), the other tabs are told, and the app loads again at the
 * dashboard. Nothing of the previous organisation stays on screen.
 */
export function SwitchOrganisationDialog({
  open,
  onOpenChange,
  organisations,
  reload = reloadAtDashboard,
}: SwitchOrganisationDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        {open ? <SwitchForm organisations={organisations} reload={reload} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function SwitchForm({
  organisations,
  reload,
}: {
  organisations: OrganisationChoice[];
  reload: () => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const current = organisations.find((o) => o.current);
  const others = organisations.filter((o) => !o.current);
  const [slug, setSlug] = useState(others[0]?.slug ?? '');
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [formError, setFormError] = useState<{ message: string; requestId?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step.kind === 'code') codeRef.current?.focus();
  }, [step]);

  const target = others.find((o) => o.slug === slug);

  const finish = (name: string, slugDone: string) => {
    setSwitchingTo(name);
    forgetOrganisationData();
    queryClient.clear();
    announceSwitch(slugDone);
    reload();
  };

  const send = async (
    to: OrganisationChoice,
    mfa?: { method: 'totp' | 'recovery_code'; code: string },
  ) => {
    setFormError(null);
    setFieldError(undefined);
    setSubmitting(true);
    try {
      const result = await authApi.switchOrganisation({
        tenant_slug: to.slug,
        ...(mfa ? { method: mfa.method, code: mfa.code } : {}),
      });
      if (result.status === 'mfa_required') {
        setCode('');
        setStep({ kind: 'code', target: to, method: 'totp' });
        return;
      }
      finish(result.tenant?.name ?? to.name, to.slug);
    } catch (err) {
      const ui = toUiError(err);
      if (errorCode(err) === 'mfa-invalid-code') {
        setFieldError(t('orgSwitch.codeWrong'));
        codeRef.current?.select();
      } else if (isStatus(err, 404)) {
        setStep({ kind: 'choose' });
        setFormError({ message: t('orgSwitch.gone') });
        await queryClient.invalidateQueries({ queryKey: ORGANISATIONS_KEY });
      } else if (isStatus(err, 409)) {
        setFormError({ message: t('orgSwitch.already') });
      } else if (isStatus(err, 429)) {
        setFormError({ message: tooManyAttemptsMessage(err, t), requestId: ui.requestId });
      } else {
        setFormError({ message: t(ui.messageKey), requestId: ui.requestId });
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (switchingTo) {
    return (
      <DialogHeader>
        <DialogTitle>{t('orgSwitch.title')}</DialogTitle>
        <DialogDescription role="status">
          {t('orgSwitch.switching', { name: switchingTo })}
        </DialogDescription>
      </DialogHeader>
    );
  }

  if (step.kind === 'code') {
    const submitCode = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const cleaned = step.method === 'totp' ? code.replace(/\s+/g, '') : code.trim();
      if (!cleaned) {
        setFieldError(t('orgSwitch.codeRequired'));
        codeRef.current?.focus();
        return;
      }
      void send(step.target, { method: step.method, code: cleaned });
    };
    return (
      <form onSubmit={submitCode} noValidate className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>{t('orgSwitch.codeTitle', { name: step.target.name })}</DialogTitle>
          <DialogDescription>
            {t('orgSwitch.codeDescription', { name: step.target.name })}
          </DialogDescription>
        </DialogHeader>
        <Tabs
          value={step.method}
          onValueChange={(next) => {
            setStep({ ...step, method: next === 'recovery_code' ? 'recovery_code' : 'totp' });
            setCode('');
            setFieldError(undefined);
          }}
        >
          <p className="mb-2 text-base font-medium text-text" id="org-switch-method">
            {t('orgSwitch.methodLabel')}
          </p>
          <TabsList aria-labelledby="org-switch-method">
            <TabsTrigger value="totp">{t('orgSwitch.methodTotp')}</TabsTrigger>
            <TabsTrigger value="recovery_code">{t('orgSwitch.methodRecovery')}</TabsTrigger>
          </TabsList>
        </Tabs>
        <Field
          label={step.method === 'totp' ? t('orgSwitch.totpLabel') : t('orgSwitch.recoveryLabel')}
          required
          error={fieldError}
        >
          {(control) => (
            <Input
              ref={codeRef}
              name="org-switch-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="one-time-code"
              inputMode={step.method === 'totp' ? 'numeric' : 'text'}
              spellCheck={false}
              className="font-tag tracking-widest"
              {...control}
            />
          )}
        </Field>
        <FormError message={formError?.message} requestId={formError?.requestId} />
        <DialogFooter>
          <Button
            type="button"
            onClick={() => {
              setStep({ kind: 'choose' });
              setFieldError(undefined);
              setFormError(null);
            }}
          >
            <ArrowLeft aria-hidden className="size-4" />
            {t('orgSwitch.back')}
          </Button>
          <Button type="submit" variant="primary" loading={submitting}>
            {t('orgSwitch.verifyAndSwitch')}
          </Button>
        </DialogFooter>
      </form>
    );
  }

  const choose = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (target) void send(target);
  };

  return (
    <form onSubmit={choose} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('orgSwitch.title')}</DialogTitle>
        <DialogDescription>
          {t('orgSwitch.description', { name: current?.name ?? '' })}
        </DialogDescription>
      </DialogHeader>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium">{t('orgSwitch.legend')}</legend>
        {others.map((organisation) => (
          <label
            key={organisation.slug}
            className="flex min-h-(--size-control) cursor-pointer items-center gap-3 rounded-md border border-border-strong px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary-subtle"
          >
            <input
              type="radio"
              name="organisation"
              value={organisation.slug}
              checked={slug === organisation.slug}
              onChange={() => setSlug(organisation.slug)}
              className="size-4 accent-(--color-primary)"
            />
            <span className="flex flex-col">
              <span className="text-base">{organisation.name}</span>
              {organisation.mfa_required ? (
                <span className="text-sm text-muted">{t('orgSwitch.asksCode')}</span>
              ) : null}
            </span>
          </label>
        ))}
      </fieldset>
      <FormError message={formError?.message} requestId={formError?.requestId} />
      <DialogFooter>
        <DialogClose asChild>
          <Button>{t('orgSwitch.cancel')}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={submitting} disabled={!target}>
          {t('orgSwitch.switch')}
        </Button>
      </DialogFooter>
    </form>
  );
}
