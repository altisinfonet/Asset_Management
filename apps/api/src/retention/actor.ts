/**
 * Who started a retention action, as recorded in the control-plane operator audit (ED-62): an operator account
 * (the console) or the CLI / the scheduler, named by `subject` (`cli:<os user>`, `scheduler`).
 */
export interface RetentionActor {
  operatorId?: string | null;
  subject: string;
}

/** A retention action refused before anything changed (wrong confirmation, active organisation, last admin...). */
export class RetentionRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetentionRefusedError';
  }
}
