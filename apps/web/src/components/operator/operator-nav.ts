import {
  ChartColumn,
  Building2,
  CreditCard,
  History,
  Languages,
  LifeBuoy,
  Settings,
  Tags,
  UserPlus,
} from 'lucide-react';
import { normalizePathname, type NavItem } from '@/components/app-shell/nav-config';
import type { TranslationKey } from '@/i18n';
import { routes } from '@/lib/routes';

const item = (
  id: string,
  labelKey: TranslationKey,
  href: string,
  icon: NavItem['icon'],
): NavItem => ({
  id,
  labelKey,
  href,
  icon,
  available: true,
  isActive: (pathname) => normalizePathname(pathname) === normalizePathname(href),
});

/** The sections of the operator console, in the order of the side panel. */
export const OPERATOR_NAV_ITEMS: NavItem[] = [
  item('organisations', 'operator.nav.organisations', routes.operator, Building2),
  // M6-TOPS-01 (ED-78): sign-ups waiting for a second Free organisation, and the funnel
  item('signups', 'operatorPlan.signups.nav', routes.operatorSignups, UserPlus),
  // ED-85: the payment providers and the routing rules
  item('payment-providers', 'operatorPayments.nav', routes.operatorPaymentProviders, CreditCard),
  // 0.8.0 (ED-88): the price list per currency and the currency of each paying country
  item('prices', 'operatorPrices.nav', routes.operatorPrices, Tags),
  // ED-87: the languages customers may choose
  item('languages', 'operatorLanguages.title', routes.operatorLanguages, Languages),
  // M6-TOPS-03 (ED-96): the busiest organisations and each one's usage and errors
  item('usage', 'operatorUsage.nav', routes.operatorUsage(), ChartColumn),
  // ED-83: the Contact support messages of every organisation
  item(
    'support-requests',
    'operatorSupportRequests.nav',
    routes.operatorSupportRequests(),
    LifeBuoy,
  ),
  item('audit', 'operator.nav.audit', routes.operatorAudit(), History),
  // ED-101: the mail account, the logo and the general values of the whole service
  item('settings', 'operatorSettings.nav', routes.operatorSettings, Settings),
];
