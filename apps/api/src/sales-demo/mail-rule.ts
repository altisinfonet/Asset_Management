/**
 * The mail rule of the sales demo organisation (ED-110, founder 2026-12-24): mail only to the Owner's own address.
 * Without an Owner address nothing is allowed.
 */
export function salesDemoAllows(to: string, ownerEmail: string | null): boolean {
  const address = (value: string) => value.trim().toLowerCase();
  return ownerEmail !== null && address(to) === address(ownerEmail);
}
