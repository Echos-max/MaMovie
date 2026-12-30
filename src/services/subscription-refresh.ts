import { getDatabase } from './database';
import { localSubscriptionFileName, refreshAllSubscriptions } from './subscriptions';
import type { SubscriptionRecord } from '../types/subscription';

export const subscriptionRefreshModes = [
  ['off', '关闭'], ['launch', '每次启动'], ['daily', '每天'], ['threeDays', '每 3 天'], ['weekly', '每 7 天'],
] as const;

export type SubscriptionRefreshMode = typeof subscriptionRefreshModes[number][0];
const daysByMode = { daily: 1, threeDays: 3, weekly: 7 };
const msPerDay = 24 * 60 * 60 * 1000;

export async function readSubscriptionRefreshMode(): Promise<SubscriptionRefreshMode> {
  const database = await getDatabase();
  const saved = await database.getFirstAsync<{ refresh_mode: string }>('SELECT refresh_mode FROM subscription_preferences WHERE id = 1');
  return subscriptionRefreshModes.find(([mode]) => mode === saved?.refresh_mode)?.[0] ?? 'off';
}

function calendarDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / msPerDay;
}

export function isSubscriptionRefreshDue(
  subscription: SubscriptionRecord, mode: SubscriptionRefreshMode, launch: boolean, now: Date,
) {
  if (mode === 'off' || subscription.enabled !== 1 || localSubscriptionFileName(subscription.url) !== null) return false;
  if (mode === 'launch') return launch;
  const lastRefresh = subscription.last_synced_at && new Date(subscription.last_synced_at);
  if (!lastRefresh || Number.isNaN(lastRefresh.getTime())) return true;
  return calendarDay(now) - calendarDay(lastRefresh) >= daysByMode[mode];
}

let scheduledRefresh: Promise<void> | undefined;

export function refreshDueSubscriptions(launch: boolean) {
  if (scheduledRefresh) return scheduledRefresh;
  scheduledRefresh = (async () => {
    const mode = await readSubscriptionRefreshMode();
    if (mode === 'off' || (mode === 'launch' && !launch)) return;
    const now = new Date();
    await refreshAllSubscriptions(subscription => isSubscriptionRefreshDue(subscription, mode, launch, now));
  })().finally(() => { scheduledRefresh = undefined; });
  return scheduledRefresh;
}
