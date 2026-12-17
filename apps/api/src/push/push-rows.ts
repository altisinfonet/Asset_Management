import type { Tx } from '../tenancy/index.js';

// A leaf of the push module (only a type import): the retention module's person erasure imports it, and must not
// pull in the module's services (their imports lead back to the retention module through the job runtime).

/**
 * The erasure of one person (ED-62, src/retention/person-erasure.ts; the retention role): their push messages, tickets
 * and devices. Returns the rows deleted per table.
 */
export async function erasePushRows(trx: Tx, userId: string): Promise<Record<string, number>> {
  const messages =
    await trx.$executeRaw`delete from app.push_message where user_id = ${userId}::uuid`;
  // the tickets go with their devices (on delete cascade)
  const tickets = await trx.$executeRaw`
    delete from app.push_ticket where device_id in (select id from app.push_device where user_id = ${userId}::uuid)`;
  const devices =
    await trx.$executeRaw`delete from app.push_device where user_id = ${userId}::uuid`;
  return {
    'app.push_message': messages,
    'app.push_ticket': tickets,
    'app.push_device': devices,
  };
}
