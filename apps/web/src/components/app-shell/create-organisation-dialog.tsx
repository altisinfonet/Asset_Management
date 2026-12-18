'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import {
  CreateOrganisationStepView,
  type CreateOrganisationActions,
} from '@/components/signup/create-organisation-step';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import {
  announceSwitch,
  forgetOrganisationData,
  reloadAtDashboard,
} from '@/lib/auth/organisation-switch';
import { newOrganisationApi, type SwitchedResponse } from '@/lib/plan/api';
import { payAndRepeat } from '@/lib/plan/razorpay-checkout';

export const NEW_ORGANISATION_KEY = ['auth', 'new-organisation'] as const;

export interface CreateOrganisationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After creating or joining: load the app again (tests pass a spy). */
  reload?: () => void;
}

/**
 * "Create an organisation" in the user menu (ED-78 amendment of 2026-12-09): the sign-up's second step
 * for the email of this sign-in (`/v1/auth/new-organisation`). The organisations that invited the
 * email come first (Join); then a new organisation's name (one Free organisation per person, decision
 * 30). The new login keeps this sign-in's password. Creating or joining switches this browser to that
 * organisation exactly like Switch organisation (ED-59): what the browser kept of this one is
 * forgotten, the other tabs are told, and the app loads again at the dashboard.
 */
export function CreateOrganisationDialog({
  open,
  onOpenChange,
  reload = reloadAtDashboard,
}: CreateOrganisationDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">{open ? <Body reload={reload} /> : null}</DialogContent>
    </Dialog>
  );
}

function Body({ reload }: { reload: () => void }) {
  const t = useT();
  const queryClient = useQueryClient();
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const step = useQuery({
    queryKey: NEW_ORGANISATION_KEY,
    queryFn: ({ signal }) => newOrganisationApi.step(signal),
    retry: false,
    staleTime: 0,
  });

  const finish = (response: SwitchedResponse, fallbackName: string) => {
    const name = response.tenant?.name ?? fallbackName;
    setSwitchingTo(name);
    forgetOrganisationData();
    queryClient.clear();
    announceSwitch(response.tenant?.slug ?? '');
    reload();
  };

  const actions: CreateOrganisationActions = {
    // acceptTerms (0.8.6, AUDIT B.129): only when the step asked for the Terms box and it is ticked
    create: async (name, acceptTerms) =>
      finish(
        (await newOrganisationApi.create(
          name,
          undefined,
          undefined,
          undefined,
          acceptTerms,
        )) as SwitchedResponse,
        name,
      ),
    checkout: async (name, plan, choice, acceptTerms) => {
      // Razorpay (ED-79): pay first, then the same call creates it; a closed payment page changes nothing
      const done = await payAndRepeat(
        (payment) => newOrganisationApi.create(name, plan, payment, choice, acceptTerms),
        { kind: 'new-organisation', plan, name, ...(acceptTerms ? { acceptTerms } : {}) },
      );
      if (done === 'dismissed') return done;
      finish(done, name);
      return undefined;
    },
    join: async (invitation, acceptTerms) =>
      finish(
        await newOrganisationApi.join(invitation.id, acceptTerms),
        invitation.organisation_name,
      ),
  };

  if (switchingTo) {
    return (
      <DialogHeader>
        <DialogTitle>{t('signup.menu.title')}</DialogTitle>
        <DialogDescription role="status">
          {t('signup.menu.switching', { name: switchingTo })}
        </DialogDescription>
      </DialogHeader>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('signup.menu.title')}</DialogTitle>
        {step.data ? (
          <DialogDescription>
            {t('signup.menu.description', { email: step.data.email })}
          </DialogDescription>
        ) : null}
      </DialogHeader>
      {step.isPending ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-3">
          <Skeleton className="h-9 w-full" />
          <span className="sr-only">{t('signup.menu.loading')}</span>
        </div>
      ) : null}
      {step.isError ? (
        <FormError
          message={
            toUiError(step.error).code === 'signup-disabled'
              ? t('signup.closed')
              : t(toUiError(step.error).messageKey)
          }
          requestId={toUiError(step.error).requestId}
        />
      ) : null}
      {step.data ? (
        <CreateOrganisationStepView step={step.data} actions={actions} headingLevel={3} />
      ) : null}
    </div>
  );
}
