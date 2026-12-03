// Public facade of the operator console (M4-TOPS-01, ED-58). The app module registers OperatorModule; the CLI
// creates, resets, disables and lists operator accounts (over the owner connection: the console's own role
// cannot insert an operator).
export { OperatorModule } from './operator.module.js';
export {
  createOperatorAccount,
  disableOperatorAccount,
  generateOperatorPassword,
  listOperatorAccounts,
  resetOperatorAccount,
  type IssuedOperatorCredentials,
  type OperatorAccountDeps,
} from './operator-accounts.js';
export {
  OPERATOR_COOKIE,
  OPERATOR_COOKIE_INSECURE,
  operatorCookieName,
  operatorTotpContext,
} from './operator-auth.service.js';
