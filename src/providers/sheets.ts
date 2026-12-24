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


// Campaign Calendar + social batch tracking. This is independent of the listing
// Status column, which remains the publication-completion indicator only.
async function readGrid(spreadsheetId: string, range: string): Promise<string[][]> {
  const r = await api.spreadsheets.values.get({ spreadsheetId, range });
  return (r.data.values || []).map(row => row.map(v => String(v ?? '')));
}
async function ensureAuxTab(spreadsheetId: string, name: string, headers: string[]): Promise<void> {
  const meta = await api.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title' });
  const exists = (meta.data.sheets || []).some(s => s.properties?.title === name);
  if (!exists) await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ addSheet: { properties: { title: name } } }] } });
  const current = await readGrid(spreadsheetId, `'${name.replace(/'/g, "''")}'!A1:${numberToCol(headers.length)}1`);
  if (!current.length || !current[0].some(Boolean)) {
    await api.spreadsheets.values.update({ spreadsheetId, range: `'${name.replace(/'/g, "''")}'!A1`, valueInputOption: 'RAW', requestBody: { values: [headers] } });
  }
}
export async function readCampaignCalendar(): Promise<Map<number,string[]>> {
  if (!env.calendarSheetId) throw new Error('CALENDAR_SPREADSHEET_ID is required.');
  const rows = await readGrid(env.calendarSheetId, `'${env.calendarSheetName.replace(/'/g, "''")}'!A:B`);
  const result = new Map<number,string[]>();
  for (const r of rows.slice(1)) {
    const month = Number(r[0]);
    const sections = String(r[1] || '').split(',').map(x => x.trim()).filter(Boolean);
    if (month >= 1 && month <= 12 && sections.length) result.set(month, sections);
  }
  if (!result.size) throw new Error(`No valid month/section rows found in Calendar tab '${env.calendarSheetName}' columns A:B.`);
  return result;
}
export type SocialBatchRecord = { batch:string; listingId:string; title:string; section:string; status:string; error:string; createdAt:string; };
export async function readSocialTracking(): Promise<string[][]> {
  await ensureAuxTab(env.sheetId, env.socialTrackingTab, ['Batch','Listing ID','Title','Section','Status','Error','Created At','Run ID']);
  return readGrid(env.sheetId, `'${env.socialTrackingTab.replace(/'/g, "''")}'!A:H`);
}
export async function appendSocialTracking(record: SocialBatchRecord): Promise<void> {
  await api.spreadsheets.values.append({ spreadsheetId: env.sheetId, range: `'${env.socialTrackingTab.replace(/'/g, "''")}'!A:H`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: [[record.batch,record.listingId,record.title,record.section,record.status,record.error,record.createdAt, '']] } });
}
export async function readSocialBatchState(): Promise<string> {
  await ensureAuxTab(env.sheetId, env.socialStateTab, ['Key','Value']);
  const rows = await readGrid(env.sheetId, `'${env.socialStateTab.replace(/'/g, "''")}'!A:B`);
  return String(rows.slice(1).find(r => r[0] === 'current_batch')?.[1] || '');
}
export async function writeSocialBatchState(batch: string): Promise<void> {
  await ensureAuxTab(env.sheetId, env.socialStateTab, ['Key','Value']);
  const rows = await readGrid(env.sheetId, `'${env.socialStateTab.replace(/'/g, "''")}'!A:B`);
  const index = rows.findIndex(r => r[0] === 'current_batch');
  if (index >= 0) await api.spreadsheets.values.update({ spreadsheetId: env.sheetId, range: `'${env.socialStateTab.replace(/'/g, "''")}'!B${index+1}`, valueInputOption: 'RAW', requestBody: { values: [[batch]] } });
  else await api.spreadsheets.values.append({ spreadsheetId: env.sheetId, range: `'${env.socialStateTab.replace(/'/g, "''")}'!A:B`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: [['current_batch',batch]] } });
}
