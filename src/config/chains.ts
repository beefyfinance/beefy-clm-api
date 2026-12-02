import { Type } from '@sinclair/typebox';
import { getLoggerFor } from '../utils/log';
import { BEEFY_CHAINS_API_URL, CHAINS_REFRESH_INTERVAL_MS } from './env';

const logger = getLoggerFor('chains');

export type ChainId = string;

type ApiChain = {
  id: string;
  status: 'active' | 'eol' | string;
  features?: { clmApi?: boolean };
};

// chain list is dynamic, validated at runtime by getSdksForChain
export const chainIdSchema = Type.String();
export const chainIdAsKeySchema = Type.String();

type ActiveChains = { ids: ReadonlyArray<ChainId>; set: ReadonlySet<ChainId>; fetchedAt: number };

let activeChains: ActiveChains | null = null;
let pendingFetch: Promise<ActiveChains> | null = null;

async function fetchActiveChainIds(): Promise<ChainId[]> {
  const res = await fetch(BEEFY_CHAINS_API_URL, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) {
    throw new Error(`Failed to fetch chains: ${res.status} ${res.statusText}`);
  }
  const chains = (await res.json()) as Record<string, ApiChain>;
  const ids = Object.values(chains)
    .filter(chain => chain.status !== 'eol' && chain.features?.clmApi === true)
    .map(chain => chain.id)
    .sort();
  if (ids.length === 0) {
    throw new Error('Chains API returned no active CLM chain');
  }
  return ids;
}

function refreshActiveChains(): Promise<ActiveChains> {
  pendingFetch ??= fetchActiveChainIds()
    .then(ids => {
      logger.info(`Active chains: ${ids.join(', ')}`);
      activeChains = { ids, set: new Set(ids), fetchedAt: Date.now() };
      return activeChains;
    })
    .finally(() => {
      pendingFetch = null;
    });
  return pendingFetch;
}

/**
 * Lazily loads the active chains from the Beefy API.
 * Once loaded, an expired list keeps being served while it is refreshed in the background.
 */
async function getActiveChains(): Promise<ActiveChains> {
  if (!activeChains) {
    return refreshActiveChains();
  }
  if (Date.now() - activeChains.fetchedAt > CHAINS_REFRESH_INTERVAL_MS) {
    refreshActiveChains().catch(e => logger.warn(`Failed to refresh chains: ${e}`));
  }
  return activeChains;
}

export const getActiveChainIds = async (): Promise<ReadonlyArray<ChainId>> =>
  (await getActiveChains()).ids;

export const isActiveChainId = async (chain: string): Promise<boolean> =>
  (await getActiveChains()).set.has(chain);
