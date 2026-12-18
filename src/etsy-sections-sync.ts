import { env } from './config.js';
import { readListings, updateSections } from './providers/sheets.js';
import { getListingSection, getShopSections, type EtsyListingSection } from './providers/etsy.js';
import fs from 'node:fs';
import path from 'node:path';

const apply = process.argv.includes('--apply');
const refreshCache = process.argv.includes('--refresh-cache');
const required = ['ETSY_API_KEYSTRING', 'ETSY_API_SHARED_SECRET', 'ETSY_ACCESS_TOKEN', 'ETSY_REFRESH_TOKEN'];
const missing = required.filter(k => !process.env[k]);
if (missing.length) throw new Error(`Missing Etsy configuration: ${missing.join(', ')}`);
if (!env.sheetId) throw new Error('GOOGLE_SHEET_ID is missing.');

const cachePath = path.resolve(process.cwd(), 'data', 'etsy-section-cache.json');
type CacheFile = { version: 1; updatedAt: string; listings: Record<string, EtsyListingSection> };
function readCache(): CacheFile {
  if (refreshCache || !fs.existsSync(cachePath)) return { version: 1, updatedAt: new Date().toISOString(), listings: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as CacheFile;
    if (parsed.version !== 1 || !parsed.listings) throw new Error('Unsupported cache format');
    return parsed;
  } catch (e) {
    const backup = `${cachePath}.corrupt-${Date.now()}`;
    fs.renameSync(cachePath, backup);
    console.warn(`Existing Etsy section cache was invalid and moved to ${path.basename(backup)}. Starting a fresh cache.`);
    return { version: 1, updatedAt: new Date().toISOString(), listings: {} };
  }
}
function writeCache(cache: CacheFile): void {
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  cache.updatedAt = new Date().toISOString();
  const tmp = `${cachePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
  fs.renameSync(tmp, cachePath);
}

console.log('Reading Google Sheet listings...');
const rows = await readListings();
if (!rows.length) throw new Error('No Listing ID rows found in Google Sheet.');
console.log(`Found ${rows.length} listing row(s).`);

const cache = readCache();
const details: Array<{ row: typeof rows[number]; data: EtsyListingSection }> = [];
const pending = rows.filter(row => !cache.listings[row.id]);
for (const row of rows) {
  const cached = cache.listings[row.id];
  if (cached) details.push({ row, data: cached });
}
console.log(`Section cache: ${details.length} cached; ${pending.length} need Etsy lookup.`);
if (refreshCache) console.log('Cache refresh requested: existing cached listing details were ignored.');

let failures = 0;
for (let i = 0; i < pending.length; i++) {
  const row = pending[i];
  console.log(`[${i + 1}/${pending.length}] Etsy lookup row ${row.row}, listing ${row.id}...`);
  try {
    const data = await getListingSection(row.id);
    cache.listings[row.id] = data;
    writeCache(cache); // checkpoint each success so a later interruption can resume.
    details.push({ row, data });
    console.log(`  OK · shop ${data.shopId} · section ${data.sectionId ?? '(none)'} · checkpoint saved`);
  } catch (e) {
    failures += 1;
    console.error(`  FAILED · ${e instanceof Error ? e.message : String(e)}`);
    // Keep successful checkpoints. Stop at the first failed lookup; rerun resumes from here.
    break;
  }
}

if (failures) {
  console.error(`\nStopped after ${details.length} successful/cached listing(s). ${pending.length - (details.length - rows.filter(r => cache.listings[r.id]).length)} listing(s) may remain.`);
  console.error(`No Google Sheet values were changed. Successful lookups are checkpointed in ${path.relative(process.cwd(), cachePath)}.`);
  throw new Error('Section sync paused after a lookup failure. Fix the reported Etsy issue, then rerun preview; successful cached listings will be skipped.');
}

const shopIds = [...new Set(details.map(x => x.data.shopId))];
if (shopIds.length !== 1) throw new Error(`Expected listings from one Etsy shop, but found shop IDs: ${shopIds.join(', ')}. No Sheet changes made.`);
const shopId = shopIds[0];
console.log(`Detected Etsy shop ID: ${shopId}`);
const sections = await getShopSections(shopId);
const names = new Map(sections.map(s => [s.shop_section_id, s.title]));
const unknown = details.filter(x => x.data.sectionId != null && !names.has(x.data.sectionId));
if (unknown.length) throw new Error(`Etsy returned section IDs not present in the shop sections list for ${unknown.length} listing(s). No Sheet changes made.`);

const updates = details.map(x => ({ row: x.row.row, section: x.data.sectionId == null ? '' : (names.get(x.data.sectionId) || '') }));
console.log(`\nEtsy sections found (${sections.length}):`);
for (const s of sections) console.log(`- ${s.title} [${s.shop_section_id}] · ${s.active_listing_count ?? 0} active listings`);
console.log('\nPreview of Google Sheet updates:');
for (const x of details.slice(0, 25)) {
  const section = x.data.sectionId == null ? '(no section)' : names.get(x.data.sectionId) || '(unknown)';
  console.log(`Row ${x.row.row} | ${x.data.listingId} | ${section}`);
}
if (details.length > 25) console.log(`... and ${details.length - 25} more listing(s).`);
const assigned = updates.filter(x => x.section).length;
const unassigned = updates.length - assigned;
console.log(`\nSummary: ${updates.length} listings; ${assigned} assigned to a section; ${unassigned} with no Etsy section.`);
console.log(`Cache file: ${path.relative(process.cwd(), cachePath)} (${Object.keys(cache.listings).length} listing records).`);
if (!apply) {
  console.log('\nDRY RUN ONLY. Google Sheet has NOT been updated.');
  console.log('If the preview is correct, run: npm run etsy:sections:apply');
} else {
  await updateSections(updates);
  console.log(`\nSUCCESS: Updated Section column for ${updates.length} listing(s). Status and other columns were not changed.`);
}
