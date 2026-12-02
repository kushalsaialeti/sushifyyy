import { toByteArray } from 'base64-js';
import * as SecureStore from 'expo-secure-store';

import type { StudioFeatures } from './studioFeatures';

export type DeviceGrant = {
  creator: { id: string; email: string; name: string };
  features: StudioFeatures;
  sessionId: string;
  authenticatedAt: number;
  checkedAt: number;
  blocked?: boolean;
};

const backend = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'unset').replace(/[^a-z0-9.-]/gi, '_');
const key = `sushify.creator.grant.v1.${backend}`;
const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
export const offlineWindow = 14 * 24 * 60 * 60 * 1000;

export function validGrant(grant: DeviceGrant | null, now = Date.now()) {
  return !grant?.blocked && !!grant?.creator?.id && !!grant.sessionId && !!grant.features && Object.values(grant.features).every((v) => typeof v === 'boolean') &&
    Number.isFinite(grant.authenticatedAt) && Number.isFinite(grant.checkedAt) &&
    grant.authenticatedAt <= grant.checkedAt && now >= grant.checkedAt && now < grant.authenticatedAt + offlineWindow;
}

// Supabase preserves AMR authentication times across access-token refreshes.
export function sessionIdentity(token: string) {
  const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const claims = JSON.parse(new TextDecoder().decode(toByteArray(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')))) as { session_id?: string; iat?: number; amr?: { timestamp: number }[] };
  const times = claims.amr?.map((entry) => entry.timestamp).filter((t) => Number.isFinite(t) && t > 0) ?? [];
  return { issuedAt: (claims.iat ?? 0) * 1000, sessionId: claims.session_id ?? '', authenticatedAt: times.length ? Math.min(...times) * 1000 : 0 };
}

// Order invalidations after any previously queued write, including during account changes.
let pending: Promise<unknown> = Promise.resolve();
export function storeGrant(grant: DeviceGrant | null) {
  const operation = pending.then(() => grant ? SecureStore.setItemAsync(key, JSON.stringify(grant), options)
    : SecureStore.deleteItemAsync(key, options));
  pending = operation.catch(() => undefined);
  return operation;
}

export async function readGrant(): Promise<DeviceGrant | null> {
  await pending;
  const value = await SecureStore.getItemAsync(key, options);
  if (!value) return null;
  try { return JSON.parse(value) as DeviceGrant; } catch { return null; }
}
