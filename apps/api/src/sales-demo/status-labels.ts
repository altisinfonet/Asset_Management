/**
 * The status labels every new organisation starts with: the 7 rows `app.provision_tenant` writes (migration 0380). A
 * reset of the sales demo organisation (ED-110) writes them again, so a label a prospect renamed or archived is back.
 */
export const DEFAULT_STATUS_LABELS: ReadonlyArray<{
  name: string;
  state_type: string;
  color: string;
  position: number;
  is_default: boolean;
}> = [
  {
    name: 'Ready to deploy',
    state_type: 'deployable',
    color: '#2e7d32',
    position: 10,
    is_default: true,
  },
  { name: 'Deployed', state_type: 'deployed', color: '#1565c0', position: 20, is_default: false },
  { name: 'Pending', state_type: 'pending', color: '#f9a825', position: 30, is_default: false },
  {
    name: 'In repair',
    state_type: 'undeployable',
    color: '#ef6c00',
    position: 40,
    is_default: false,
  },
  { name: 'Broken', state_type: 'undeployable', color: '#c62828', position: 50, is_default: false },
  { name: 'Retired', state_type: 'archived', color: '#616161', position: 60, is_default: false },
  { name: 'Lost or stolen', state_type: 'lost', color: '#6a1b9a', position: 70, is_default: false },
];
