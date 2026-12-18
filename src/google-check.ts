import { env } from './config.js';
import { readListings, ensureSectionColumn } from './providers/sheets.js';
if (!env.sheetId || !env.googleClientId || !env.googleClientSecret || !env.googleRefreshToken) {
  throw new Error('Missing Google config. Fill GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN and GOOGLE_SHEET_ID in .env.');
}
await ensureSectionColumn();
const rows = await readListings();
console.log(`Google Sheets connection OK. Read ${rows.length} listing row(s).`);
console.log('Detected columns automatically: Listing ID, Title, Status, Section.');
console.log('First 5 rows:', rows.slice(0,5).map(r => ({ row:r.row, id:r.id, title:r.title, status:r.status, section:r.section })));
