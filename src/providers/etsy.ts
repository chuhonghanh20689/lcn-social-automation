import { env } from '../config.js';
import fs from 'node:fs';
import path from 'node:path';

let access = env.etsyAccess;
let refresh = env.etsyRefresh;
let refreshInFlight: Promise<void> | null = null;
let lastRequestAt = 0;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function bearerValue(token: string): string {
  return token.trim();
}

function persistTokens(accessToken: string, refreshToken: string): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) throw new Error('Cannot persist Etsy token rotation: .env file not found.');
  let content = fs.readFileSync(envPath, 'utf8');
  const replace = (key: string, value: string) => {
    const line = `${key}=${value}`;
    const re = new RegExp(`^${key}=.*$`, 'm');
    if (re.test(content)) content = content.replace(re, line);
    else content += `${content.endsWith('\n') ? '' : '\n'}${line}\n`;
  };
  replace('ETSY_ACCESS_TOKEN', accessToken);
  replace('ETSY_REFRESH_TOKEN', refreshToken);
  fs.writeFileSync(envPath, content, 'utf8');
}

async function refreshToken(): Promise<void> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    if (!refresh) throw new Error('ETSY_REFRESH_TOKEN is missing. Run npm run etsy:auth.');
    const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: env.etsyKey, refresh_token: refresh });
    const r = await fetch('https://api.etsy.com/v3/public/oauth/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body,
    });
    const raw = await r.text();
    let j: any = {};
    try { j = raw ? JSON.parse(raw) : {}; } catch { j = { raw }; }
    if (!r.ok) throw new Error(`Etsy token refresh ${r.status}: ${JSON.stringify(j)}. If invalid_grant persists, run npm run etsy:auth.`);
    const nextAccess = String(j.access_token || '');
    const nextRefresh = String(j.refresh_token || refresh);
    if (!nextAccess) throw new Error('Etsy refresh response did not contain access_token.');
    // Save before updating memory so a disk error cannot silently lose a rotated refresh token.
    persistTokens(nextAccess, nextRefresh);
    access = nextAccess;
    refresh = nextRefresh;
    console.log('Etsy OAuth token refreshed; latest token pair saved to .env.');
  })();
  try { await refreshInFlight; } finally { refreshInFlight = null; }
}

async function waitForRequestSlot(): Promise<void> {
  // Keep well below the app's displayed 5 QPS limit; a little spacing also absorbs jitter.
  const minIntervalMs = 1250;
  const wait = Math.max(0, minIntervalMs - (Date.now() - lastRequestAt));
  if (wait) await sleep(wait);
  lastRequestAt = Date.now();
}

function retryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

async function api(pathname: string, oauth = true): Promise<any> {
  if (!env.etsyKey || !env.etsySecret) throw new Error('ETSY_API_KEYSTRING and ETSY_API_SHARED_SECRET are required.');
  if (oauth && !access) throw new Error('ETSY_ACCESS_TOKEN is missing. Run npm run etsy:auth.');

  let didRefresh = false;
  let rateRetries = 0;
  while (true) {
    await waitForRequestSlot();
    const headers: Record<string, string> = { 'x-api-key': `${env.etsyKey}:${env.etsySecret}`, accept: 'application/json' };
    if (oauth) headers.authorization = `Bearer ${bearerValue(access)}`;
    const r = await fetch(`https://api.etsy.com/v3/application${pathname}`, { headers });

    if (r.status === 401 && oauth && !didRefresh) {
      await r.text();
      await refreshToken();
      didRefresh = true;
      continue;
    }

    if (r.status === 429) {
      const raw = await r.text();
      rateRetries += 1;
      if (rateRetries > 6) throw new Error(`Etsy API 429 persisted after 6 retries for ${pathname}: ${raw}`);
      const backoff = Math.min(60000, 5000 * (2 ** (rateRetries - 1)));
      const waitMs = Math.max(backoff, retryAfterMs(r.headers.get('retry-after')) || 0);
      console.warn(`Etsy rate limit (429) for ${pathname}. Retry ${rateRetries}/6 in ${(waitMs / 1000).toFixed(1)}s.`);
      await sleep(waitMs);
      continue;
    }

    const raw = await r.text();
    let j: any = {};
    try { j = raw ? JSON.parse(raw) : {}; } catch { j = { raw }; }
    if (!r.ok) throw new Error(`Etsy API ${r.status} for ${pathname}: ${JSON.stringify(j)}`);
    return j;
  }
}

export type EtsyShopSection = { shop_section_id: number; title: string; active_listing_count?: number };
export type EtsyListingSection = { listingId: string; shopId: number; sectionId: number | null };

export async function getListingSection(listingId: string): Promise<EtsyListingSection> {
  const listing = await api(`/listings/${encodeURIComponent(listingId)}`);
  if (!listing.shop_id) throw new Error(`Listing ${listingId}: Etsy response did not include shop_id.`);
  return { listingId, shopId: Number(listing.shop_id), sectionId: listing.shop_section_id == null ? null : Number(listing.shop_section_id) };
}

export async function getShopSections(shopId: number): Promise<EtsyShopSection[]> {
  const result = await api(`/shops/${shopId}/sections`, false);
  return (result.results || []).map((s: any) => ({
    shop_section_id: Number(s.shop_section_id), title: String(s.title || ''), active_listing_count: Number(s.active_listing_count || 0),
  }));
}

export async function getListing(id: string) {
  const listing = await api(`/listings/${encodeURIComponent(id)}?includes=Images`);
  const images = Array.isArray(listing.images) ? listing.images : [];
  const tags = Array.isArray(listing.tags) ? listing.tags : [];
  const title = String(listing.title || '');
  const slug = title.toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return { id, title, description: String(listing.description || ''), tags: tags.map((x: any) => String(typeof x === 'string' ? x : (x.value || x.name || ''))).filter(Boolean), images: images.map((x: any) => String(x.url_fullxfull || x.url_570xN || x.url_170x135 || '')).filter(Boolean), url: `https://lovecoatednail.etsy.com/listing/${id}/${slug}` };
}
