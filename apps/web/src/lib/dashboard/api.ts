import type { components } from '@assettracker/api-client';
import { getApi } from '@/lib/api';

/**
 * The fixed dashboard widgets (M5-RPT-03, ED-72): one request per widget (`asset:read`), so the page
 * loads each on its own and a slow one never holds up the others.
 */
type S = components['schemas'];
export type DashboardCounts = S['DashboardCounts'];
export type DashboardExpiring = S['DashboardExpiring'];
export type DashboardOverdue = S['DashboardOverdue'];
export type DashboardActivity = S['DashboardActivity'];
export type DashboardLowStock = S['DashboardLowStock'];

/** The expiring widget's window (the API's default). */
export const EXPIRING_DAYS = 30;

const http = () => getApi().http;

export const dashboardApi = {
  async counts(): Promise<DashboardCounts> {
    const { data } = await http().GET('/v1/dashboard/counts');
    return data as DashboardCounts;
  },
  async expiring(days = EXPIRING_DAYS): Promise<DashboardExpiring> {
    const { data } = await http().GET('/v1/dashboard/expiring', {
      params: { query: { days } },
    });
    return data as DashboardExpiring;
  },
  async overdue(): Promise<DashboardOverdue> {
    const { data } = await http().GET('/v1/dashboard/overdue');
    return data as DashboardOverdue;
  },
  async activity(): Promise<DashboardActivity> {
    const { data } = await http().GET('/v1/dashboard/activity');
    return data as DashboardActivity;
  },
  async lowStock(): Promise<DashboardLowStock> {
    const { data } = await http().GET('/v1/dashboard/low-stock');
    return data as DashboardLowStock;
  },
};
