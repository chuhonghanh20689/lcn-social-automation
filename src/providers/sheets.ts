import { google, sheets_v4 } from 'googleapis';
import { env } from '../config.js';

const auth = new google.auth.OAuth2(env.googleClientId, env.googleClientSecret);
auth.setCredentials({ refresh_token: env.googleRefreshToken });
const api = google.sheets({ version: 'v4', auth });
let resolvedTab: string | undefined;
let sectionColumn = '';
let columnMap: { id: string; title: string; status: string; section: string } | undefined;
const normalizeHeader = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/[ _-]+/g, ' ');
function colIndexToLetter(index: number): string { return numberToCol(index + 1); }

function colToNumber(col: string): number { let n = 0; for (const c of col.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64; return n; }
function numberToCol(n: number): string { let out = ''; while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); } return out; }

async function tabName(): Promise<string> {
  if (resolvedTab) return resolvedTab;
  const r = await api.spreadsheets.get({ spreadsheetId: env.sheetId, fields: 'sheets.properties(sheetId,title)' });
  const tabs = (r.data.sheets || []).map(s => s.properties).filter(Boolean) as sheets_v4.Schema$SheetProperties[];
  const found = tabs.find(s => Number(s.sheetId) === env.sheetGid);
  if (!found?.title) throw new Error(`Google Sheet tab gid=${env.sheetGid} was not found. Check GOOGLE_SHEET_GID.`);
  resolvedTab = found.title;
  return resolvedTab;
}
const cell = (tab: string, col: string, row: number) => `'${tab.replace(/'/g, "''")}'!${col}${row}`;

export type SheetListing = { row: number; id: string; title: string; status: string; section: string };

export async function ensureSectionColumn(): Promise<void> {
  const tab = await tabName();
  const headerRange = `'${tab.replace(/'/g, "''")}'!1:1`;
  const header = await api.spreadsheets.values.get({ spreadsheetId: env.sheetId, range: headerRange });
  const values = header.data.values?.[0] || [];
  const normalized = values.map(normalizeHeader);
  const find = (names: string[]) => normalized.findIndex(v => names.includes(v));
  const idIndex = find(['listing id', 'listingid', 'id']);
  const titleIndex = find(['title', 'listing title']);
  const statusIndex = find(['status', 'posting status']);
  if (idIndex < 0 || titleIndex < 0 || statusIndex < 0) {
    throw new Error(`Google Sheet headers not recognized. Found: ${values.map(String).join(' | ')}. Required headers: Listing ID, Title, Status.`);
  }
  let sectionIndex = find(['section', 'etsy section', 'shop section']);
  if (sectionIndex < 0) {
    sectionIndex = values.length;
    sectionColumn = colIndexToLetter(sectionIndex);
    await api.spreadsheets.values.update({ spreadsheetId: env.sheetId, range: cell(tab, sectionColumn, 1), valueInputOption: 'RAW', requestBody: { values: [['Section']] } });
    console.log(`Added Section header in column ${sectionColumn}.`);
  } else sectionColumn = colIndexToLetter(sectionIndex);
  columnMap = { id: colIndexToLetter(idIndex), title: colIndexToLetter(titleIndex), status: colIndexToLetter(statusIndex), section: sectionColumn };
}

export async function readListings(): Promise<SheetListing[]> {
  const tab = await tabName();
  await ensureSectionColumn();
  const end = 5000;
  const cols = [columnMap!.id, columnMap!.title, columnMap!.status, columnMap!.section];
  const results = await Promise.all(cols.map(c => api.spreadsheets.values.get({ spreadsheetId: env.sheetId, range: `'${tab.replace(/'/g, "''")}'!${c}2:${c}${end}` })));
  const arrays = results.map(x => x.data.values || []);
  const count = Math.max(0, ...arrays.map(a => a.length));
  const rows: SheetListing[] = [];
  for (let i = 0; i < count; i++) {
    const id = String(arrays[0][i]?.[0] ?? '').trim();
    if (!id) continue;
    rows.push({ row: i + 2, id, title: String(arrays[1][i]?.[0] ?? '').trim(), status: String(arrays[2][i]?.[0] ?? '').trim(), section: String(arrays[3][i]?.[0] ?? '').trim() });
  }
  return rows;
}

export async function updateStatus(row: number, status: string): Promise<void> {
  const tab = await tabName();
  await api.spreadsheets.values.update({ spreadsheetId: env.sheetId, range: cell(tab, columnMap!.status, row), valueInputOption: 'RAW', requestBody: { values: [[status]] } });
}

export async function resetSectionStatus(section: string): Promise<number> {
  const tab = await tabName();
  const rows = (await readListings()).filter(x => x.section.trim().toLowerCase() === section.trim().toLowerCase());
  if (!rows.length) throw new Error(`No rows found for section '${section}'. Refusing to reset.`);
  const data = rows.map(x => ({ range: cell(tab, columnMap!.status, x.row), values: [['']] }));
  await api.spreadsheets.values.batchUpdate({ spreadsheetId: env.sheetId, requestBody: { valueInputOption: 'RAW', data } });
  console.log(`Reset Status for ${rows.length} listing(s) in section '${section}' only.`);
  return rows.length;
}

export async function updateSections(updates: Array<{ row: number; section: string }>): Promise<void> {
  if (!updates.length) return;
  const tab = await tabName();
  await ensureSectionColumn();
  const data = updates.map(x => ({ range: cell(tab, columnMap!.section, x.row), values: [[x.section]] }));
  await api.spreadsheets.values.batchUpdate({ spreadsheetId: env.sheetId, requestBody: { valueInputOption: 'RAW', data } });
}
