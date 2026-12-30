import { subscriptionImportRoute } from '../services/subscription-url';

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return subscriptionImportRoute(path);
}
