import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { env } from './config.js';

type MetaTokenPayload = { access_token?: string; token_type?: string; expires_in?: number; error?: { message?: string; type?: string; code?: number } };
type MetaPage = { id: string; name: string; access_token?: string; tasks?: string[]; instagram_business_account?: { id: string; username?: string } };

function graphUrl(pathname: string) { return `https://graph.facebook.com/${env.graphVersion}/${pathname.replace(/^\//, '')}`; }
function updateEnv(values: Record<string, string>) {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) throw new Error('.env file not found. Copy .env.example to .env first.');
  let content = fs.readFileSync(envPath, 'utf8');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(envPath, `${envPath}.backup-${stamp}`);
  for (const [name, value] of Object.entries(values)) {
    const line = `${name}=${value}`;
    const re = new RegExp(`^${name}=.*$`, 'm');
    if (re.test(content)) content = content.replace(re, () => line);
    else content += `${content.endsWith('\n') ? '' : '\n'}${line}\n`;
  }
  fs.writeFileSync(envPath, content, 'utf8');
}

async function graphGet<T>(pathname: string, params: Record<string, string>): Promise<T> {
  const url = new URL(graphUrl(pathname));
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url);
  const payload = await response.json() as T & { error?: { message?: string; type?: string; code?: number } };
  if (!response.ok || payload.error) throw new Error(`Meta Graph API ${response.status}: ${payload.error?.message || JSON.stringify(payload)}`);
  return payload;
}

async function exchangeCode(code: string): Promise<MetaTokenPayload> {
  const url = new URL(graphUrl('oauth/access_token'));
  const params = new URLSearchParams({
    client_id: env.metaAppId,
    client_secret: env.metaAppSecret,
    redirect_uri: env.metaRedirectUri,
    code,
  });
  const response = await fetch(`${url}?${params}`);
  const payload = await response.json() as MetaTokenPayload;
  if (!response.ok || !payload.access_token) throw new Error(`Meta OAuth code exchange failed (${response.status}): ${payload.error?.message || JSON.stringify(payload)}`);
  return payload;
}

async function exchangeLongLived(shortToken: string): Promise<MetaTokenPayload> {
  const url = new URL(graphUrl('oauth/access_token'));
  const params = new URLSearchParams({
    grant_type: 'fb_exchange_token',
    client_id: env.metaAppId,
    client_secret: env.metaAppSecret,
    fb_exchange_token: shortToken,
  });
  const response = await fetch(`${url}?${params}`);
  const payload = await response.json() as MetaTokenPayload;
  if (!response.ok || !payload.access_token) throw new Error(`Meta long-lived token exchange failed (${response.status}): ${payload.error?.message || JSON.stringify(payload)}`);
  return payload;
}

type MetaBusiness = { id: string; name: string };
type MetaPermission = { permission: string; status: string };

async function graphGetRaw<T>(url: URL): Promise<T & { error?: { message?: string; type?: string; code?: number } }> {
  const response = await fetch(url);
  const payload = await response.json() as T & { error?: { message?: string; type?: string; code?: number } };
  if (!response.ok || payload.error) {
    throw new Error(`Meta Graph API ${response.status}: ${payload.error?.message || JSON.stringify(payload)}`);
  }
  return payload;
}

async function discoverPages(userToken: string): Promise<MetaPage[]> {
  const pages = new Map<string, MetaPage>();
  const pageFields = 'id,name,access_token,tasks';

  // First use the standard Page list endpoint with minimal fields. Keeping the
  // Instagram edge out of this request avoids losing the entire Page response
  // when the linked Instagram asset is not visible to the app.
  const accountsUrl = new URL(graphUrl('me/accounts'));
  accountsUrl.searchParams.set('fields', pageFields);
  accountsUrl.searchParams.set('limit', '100');
  accountsUrl.searchParams.set('access_token', userToken);
  const accounts = await graphGetRaw<{ data?: MetaPage[]; paging?: { next?: string } }>(accountsUrl);
  for (const page of accounts.data || []) if (page.id) pages.set(page.id, page);

  // Some Pages are assigned to a person through a Business Portfolio. In that
  // case /me/accounts may be empty; inspect businesses and their Page assets.
  let businesses: MetaBusiness[] = [];
  let businessLookupError = '';
  try {
    const businessesUrl = new URL(graphUrl('me/businesses'));
    businessesUrl.searchParams.set('fields', 'id,name');
    businessesUrl.searchParams.set('limit', '100');
    businessesUrl.searchParams.set('access_token', userToken);
    const result = await graphGetRaw<{ data?: MetaBusiness[] }>(businessesUrl);
    businesses = result.data || [];
  } catch (error) {
    businessLookupError = error instanceof Error ? error.message : String(error);
  }

  const assetErrors: string[] = [];
  for (const business of businesses) {
    for (const edge of ['owned_pages', 'client_pages', 'assigned_pages']) {
      try {
        const assetsUrl = new URL(graphUrl(`${business.id}/${edge}`));
        assetsUrl.searchParams.set('fields', pageFields);
        assetsUrl.searchParams.set('limit', '100');
        assetsUrl.searchParams.set('access_token', userToken);
        const result = await graphGetRaw<{ data?: MetaPage[] }>(assetsUrl);
        for (const page of result.data || []) if (page.id) pages.set(page.id, page);
      } catch (error) {
        assetErrors.push(`${business.name || business.id}/${edge}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  if (pages.size === 0) {
    let me = 'unknown Facebook user';
    let granted: string[] = [];
    let permissionError = '';
    try {
      const meUrl = new URL(graphUrl('me'));
      meUrl.searchParams.set('fields', 'id,name');
      meUrl.searchParams.set('access_token', userToken);
      const who = await graphGetRaw<{ id?: string; name?: string }>(meUrl);
      me = `${who.name || 'unnamed'} (ID ${who.id || 'unknown'})`;
    } catch (error) { permissionError = error instanceof Error ? error.message : String(error); }
    try {
      const permissionsUrl = new URL(graphUrl('me/permissions'));
      permissionsUrl.searchParams.set('access_token', userToken);
      const result = await graphGetRaw<{ data?: MetaPermission[] }>(permissionsUrl);
      granted = (result.data || []).filter(x => x.status === 'granted').map(x => x.permission);
    } catch (error) { permissionError += `; permissions lookup: ${error instanceof Error ? error.message : String(error)}`; }
    const details = [
      `Facebook user: ${me}`,
      `Granted permissions: ${granted.join(', ') || '(Meta did not return granted permissions)'}`,
      `Business Portfolios visible: ${businesses.map(b => `${b.name} (${b.id})`).join('; ') || '(none)'}`,
      businessLookupError ? `Business lookup: ${businessLookupError}` : '',
      assetErrors.length ? `Business Page lookup errors: ${assetErrors.join(' | ')}` : '',
      permissionError ? `Diagnostics: ${permissionError}` : '',
    ].filter(Boolean).join('\n');
    throw new Error(`Meta returned no Facebook Pages after checking /me/accounts and Business Portfolio assets.\n${details}\nCheck that the Facebook profile is assigned to the Love Coated Nail Page in Business Settings, and that pages_show_list and business_management are granted to this app.`);
  }

  return [...pages.values()];
}
async function getLinkedInstagram(page: MetaPage): Promise<{ id: string; username?: string } | undefined> {
  if (page.instagram_business_account?.id) return page.instagram_business_account;
  if (!page.access_token) return undefined;
  const result = await graphGet<{ instagram_business_account?: { id: string; username?: string } }>(page.id, {
    fields: 'instagram_business_account{id,username}',
    access_token: page.access_token,
  });
  return result.instagram_business_account;
}

export async function startMetaOAuth() {
  if (!env.metaAppId || !env.metaAppSecret) throw new Error('Set META_APP_ID and META_APP_SECRET in .env before connecting Meta.');
  const redirect = new URL(env.metaRedirectUri);
  if (redirect.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(redirect.hostname)) {
    throw new Error('For local OAuth, META_REDIRECT_URI must use http://localhost or http://127.0.0.1.');
  }
  const state = crypto.randomBytes(24).toString('hex');
  const authUrl = new URL(`https://www.facebook.com/${env.graphVersion}/dialog/oauth`);
  authUrl.search = new URLSearchParams({
    client_id: env.metaAppId,
    redirect_uri: env.metaRedirectUri,
    response_type: 'code',
    scope: env.metaScopes.join(','),
    auth_type: 'rerequest',
    state,
  }).toString();
  const port = Number(redirect.port || 80);
  const callbackPath = redirect.pathname || '/';
  let finished = false;
  const server = http.createServer(async (req, res) => {
    const callback = new URL(req.url || '/', redirect.origin);
    if (callback.pathname !== callbackPath) { res.writeHead(404); res.end('Not found'); return; }
    if (callback.searchParams.get('state') !== state) { res.writeHead(400); res.end('OAuth state mismatch. Close this tab and retry.'); return; }
    const oauthError = callback.searchParams.get('error');
    if (oauthError) {
      const detail = callback.searchParams.get('error_description') || '';
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<h2>Meta authorization was not completed</h2><p>${oauthError}: ${detail}</p><p>You can close this tab and retry.</p>`);
      console.error(`Meta authorization failed: ${oauthError} ${detail}`);
      finished = true; setTimeout(() => server.close(), 300); return;
    }
    const code = callback.searchParams.get('code');
    if (!code) { res.writeHead(400); res.end('Meta did not return an authorization code.'); return; }
    try {
      const shortToken = await exchangeCode(code);
      const longToken = await exchangeLongLived(String(shortToken.access_token));
      const userToken = String(longToken.access_token);
      const pages = await discoverPages(userToken);
      if (!pages.length) throw new Error('Meta returned no Pages. Confirm the Facebook profile has Page access and approve pages_show_list.');
      const desiredName = env.metaPageName.trim().toLowerCase();
      const page = desiredName ? pages.find(p => p.name.trim().toLowerCase() === desiredName) : (pages.length === 1 ? pages[0] : undefined);
      if (!page) {
        const names = pages.map(p => `${p.name} (ID ${p.id})`).join('\n');
        throw new Error(`Could not select the target Page. Set META_PAGE_NAME to an exact Page name in .env. Pages returned:\n${names}`);
      }
      if (!page.access_token) throw new Error(`Meta did not return a Page access token for '${page.name}'. Check Page permissions and CREATE_CONTENT access.`);
      const linkedInstagram = await getLinkedInstagram(page);
      const igId = linkedInstagram?.id || '';
      if (!igId) throw new Error(`Page '${page.name}' has no linked Instagram Professional account visible to this app. Confirm the Instagram account is Professional (Business or Creator), linked to this Facebook Page, and approve instagram_basic.`);
      const expiresAt = longToken.expires_in ? String(Date.now() + Number(longToken.expires_in) * 1000) : '';
      const values: Record<string, string> = {
        META_USER_ACCESS_TOKEN: userToken,
        META_ACCESS_TOKEN: page.access_token,
        FACEBOOK_PAGE_ID: page.id,
        INSTAGRAM_ACCOUNT_ID: igId,
        META_CONNECTED_PAGE_NAME: page.name,
      };
      if (expiresAt) values.META_USER_TOKEN_EXPIRES_AT = expiresAt;
      updateEnv(values);
      finished = true;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body style="font:16px Arial,sans-serif;padding:40px"><h2>Love Coated Nail — Meta connected</h2><p>Facebook Page and linked Instagram Professional account were detected. Credentials were saved to your local .env file. You can close this tab and return to the terminal.</p></body></html>');
      console.log('\nSUCCESS: Meta OAuth completed.');
      console.log(`Facebook Page: ${page.name} (${page.id})`);
      console.log(`Instagram account ID: ${igId}`);
      console.log(`Instagram username: ${linkedInstagram?.username || '(not returned)'}`);
      console.log(`Granted scopes requested: ${env.metaScopes.join(', ')}`);
      console.log(`Long-lived user token lifetime: ${longToken.expires_in || 'not provided'} seconds.`);
      console.log('Page token and account IDs saved to .env. A timestamped .env backup was created.');
      setTimeout(() => server.close(), 500);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end(`Meta connection failed: ${message}`);
      console.error(`\n${message}`); finished = true; setTimeout(() => server.close(), 500);
    }
  });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Close the other local server or change META_REDIRECT_URI.`);
    else console.error(error);
    finished = true;
  });
  // Bind to localhost (not all network interfaces) so the temporary OAuth listener
  // remains local while matching the localhost callback URL used by Meta.
  server.listen(port, 'localhost', () => {
    console.log('Love Coated Nail — Meta OAuth');
    console.log(`Callback URL: ${env.metaRedirectUri}`);
    console.log(`Target Facebook Page: ${env.metaPageName || '(set META_PAGE_NAME if multiple Pages are returned)'}`);
    console.log(`Requested permissions: ${env.metaScopes.join(', ')}`);
    console.log('\nOpen this authorization URL in the Chrome profile that manages the Love Coated Nail Facebook Page:');
    console.log(authUrl.toString());
    console.log('\nThe app will NOT launch the default browser automatically, to avoid authorizing the wrong Facebook profile.');
    console.log('Waiting for the Meta callback... (Ctrl+C to cancel)');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('close', () => resolve());
    server.once('error', reject);
  });
  if (!finished) throw new Error('Meta OAuth server closed before authorization completed.');
}

export async function showMetaAccount() {
  if (!env.metaToken || !env.fbPage || !env.igAccount) throw new Error('Meta is not connected. Run `npm run meta:auth` first.');
  const page = await graphGet<{ id: string; name: string; instagram_business_account?: { id: string; username?: string } }>(env.fbPage, {
    fields: 'id,name,instagram_business_account{id,username}', access_token: env.metaToken,
  });
  console.log('Meta account connected to this project:');
  console.log(JSON.stringify({
    facebookPage: { id: page.id, name: page.name },
    instagram: page.instagram_business_account ? { id: page.instagram_business_account.id, username: page.instagram_business_account.username } : { id: env.igAccount },
    tokenConfigured: Boolean(env.metaToken),
    userTokenExpiresAt: env.metaUserTokenExpiresAt ? new Date(env.metaUserTokenExpiresAt).toISOString() : 'not recorded',
  }, null, 2));
}
