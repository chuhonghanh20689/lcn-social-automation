import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { env } from './config.js';

type PinterestTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  response_type?: string;
  message?: string;
  code?: string;
};

function apiBase() {
  return env.pinterestEnv === 'sandbox'
    ? 'https://api-sandbox.pinterest.com/v5'
    : 'https://api.pinterest.com/v5';
}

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

function tokenEndpoint() { return `${apiBase()}/oauth/token`; }

async function requestToken(body: URLSearchParams): Promise<PinterestTokenResponse> {
  if (!env.pinterestAppId || !env.pinterestAppSecret) {
    throw new Error('Set PINTEREST_APP_ID and PINTEREST_APP_SECRET in .env before connecting Pinterest.');
  }
  const basic = Buffer.from(`${env.pinterestAppId}:${env.pinterestAppSecret}`).toString('base64');
  const response = await fetch(tokenEndpoint(), {
    method: 'POST',
    headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
  });
  const payload = await response.json() as PinterestTokenResponse;
  if (!response.ok || !payload.access_token) {
    throw new Error(`Pinterest OAuth token request failed (${response.status}): ${JSON.stringify(payload)}`);
  }
  return payload;
}

function saveToken(payload: PinterestTokenResponse) {
  const access = String(payload.access_token || '');
  const refresh = String(payload.refresh_token || env.pinterestRefreshToken || '');
  const expiresAt = payload.expires_in ? String(Date.now() + Number(payload.expires_in) * 1000) : '';
  const values: Record<string, string> = { PINTEREST_ACCESS_TOKEN: access };
  if (refresh) values.PINTEREST_REFRESH_TOKEN = refresh;
  if (expiresAt) values.PINTEREST_TOKEN_EXPIRES_AT = expiresAt;
  updateEnv(values);
  env.pinterestToken = access;
  if (refresh) env.pinterestRefreshToken = refresh;
  if (expiresAt) env.pinterestTokenExpiresAt = Number(expiresAt);
}

export async function ensurePinterestAccessToken(): Promise<string> {
  if (!env.pinterestToken) {
    throw new Error('Pinterest is not connected. Run `npm run pinterest:auth` first.');
  }
  const expiresAt = env.pinterestTokenExpiresAt;
  const shouldRefresh = Boolean(env.pinterestRefreshToken && expiresAt && Date.now() >= expiresAt - 5 * 60 * 1000);
  if (!shouldRefresh) return env.pinterestToken;

  console.log('Pinterest access token is expiring; refreshing it...');
  const payload = await requestToken(new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: env.pinterestRefreshToken,
  }));
  saveToken(payload);
  console.log('Pinterest access token refreshed and saved securely in .env.');
  return env.pinterestToken;
}

export async function startPinterestOAuth() {
  if (!env.pinterestAppId || !env.pinterestAppSecret) {
    throw new Error('Missing PINTEREST_APP_ID or PINTEREST_APP_SECRET in .env.');
  }
  const redirectUri = env.pinterestRedirectUri;
  const redirect = new URL(redirectUri);
  if (redirect.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(redirect.hostname)) {
    throw new Error('For local OAuth, PINTEREST_REDIRECT_URI must use http://localhost or http://127.0.0.1.');
  }
  const port = Number(redirect.port || 80);
  const callbackPath = redirect.pathname || '/';
  const state = crypto.randomBytes(24).toString('hex');
  const authUrl = new URL('https://www.pinterest.com/oauth/');
  authUrl.search = new URLSearchParams({
    client_id: env.pinterestAppId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: env.pinterestScopes.join(','),
    state,
  }).toString();

  let finished = false;
  const server = http.createServer(async (req, res) => {
    const callback = new URL(req.url || '/', redirect.origin);
    if (callback.pathname !== callbackPath) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Not found'); return;
    }
    if (callback.searchParams.get('state') !== state) {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); res.end('OAuth state mismatch. Close this tab and run the command again.'); return;
    }
    const oauthError = callback.searchParams.get('error');
    if (oauthError) {
      const detail = callback.searchParams.get('error_description') || '';
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<h2>Pinterest authorization was not completed</h2><p>${oauthError}: ${detail}</p><p>You can close this tab and retry.</p>`);
      console.error(`Pinterest authorization failed: ${oauthError} ${detail}`);
      finished = true; setTimeout(() => server.close(), 300); return;
    }
    const code = callback.searchParams.get('code');
    if (!code) {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Pinterest did not return an authorization code.'); return;
    }
    try {
      const payload = await requestToken(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }));
      if (!payload.refresh_token && !env.pinterestRefreshToken) {
        throw new Error('Pinterest did not return a refresh token. Check the app OAuth configuration and try again.');
      }
      saveToken(payload);
      finished = true;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body style="font:16px Arial,sans-serif;padding:40px"><h2>Pinterest connected successfully</h2><p>Your OAuth access token and refresh token have been saved to the local .env file. You can close this tab and return to the terminal.</p></body></html>');
      console.log('\nSUCCESS: Pinterest OAuth completed. Access token and refresh token saved in .env.');
      console.log(`Environment: ${env.pinterestEnv}`);
      console.log(`Granted scopes: ${payload.scope || env.pinterestScopes.join(', ')}`);
      console.log(`Access token lifetime: ${payload.expires_in || 'not provided'} seconds.`);
      console.log('A timestamped .env backup was created before updating.');
      setTimeout(() => server.close(), 500);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end(`Pinterest token exchange failed: ${message}`);
      console.error(`\n${message}`); finished = true; setTimeout(() => server.close(), 500);
    }
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Close the other local server or change PINTEREST_REDIRECT_URI and register that exact URI in Pinterest.`);
    else console.error(error);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('Love Coated Nail — Pinterest OAuth');
    console.log(`Callback URL: ${redirectUri}`);
    console.log(`Environment: ${env.pinterestEnv}`);
    console.log(`Requested scopes: ${env.pinterestScopes.join(', ')}`);
    console.log('\nOpen this authorization URL in the Chrome profile for earthymade.contact (or the Pinterest account you want to connect):');
    console.log(authUrl.toString());
    console.log('\nThe app will NOT launch the default browser automatically, to avoid authorizing the wrong Chrome profile.');
    console.log('Waiting for the Pinterest callback... (Ctrl+C to cancel)');
  });
  await new Promise<void>((resolve) => server.on('close', () => resolve()));
  if (!finished) throw new Error('Pinterest OAuth server closed before authorization completed.');
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/pinterest-auth.ts')) {
  await startPinterestOAuth();
}
