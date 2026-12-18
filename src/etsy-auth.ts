import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';

const key = process.env.ETSY_API_KEYSTRING?.trim();
const redirectUri = (process.env.ETSY_REDIRECT_URI || 'http://localhost:3003/oauth/redirect').trim();
const scopes = (process.env.ETSY_OAUTH_SCOPES || 'listings_r shops_r').trim();
if (!key) throw new Error('ETSY_API_KEYSTRING is missing in .env.');
const redirect = new URL(redirectUri);
if (!['localhost', '127.0.0.1'].includes(redirect.hostname)) {
  throw new Error('This local auth helper requires ETSY_REDIRECT_URI host localhost or 127.0.0.1.');
}
const port = Number(redirect.port || (redirect.protocol === 'https:' ? 443 : 80));
if (redirect.protocol !== 'http:') {
  throw new Error('For this local callback helper, use the exact registered Etsy redirect URI http://localhost:3003/oauth/redirect.');
}
const callbackPath = redirect.pathname || '/';
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
const state = crypto.randomBytes(24).toString('hex');
const authUrl = new URL('https://www.etsy.com/oauth/connect');
authUrl.search = new URLSearchParams({
  response_type: 'code',
  client_id: key,
  redirect_uri: redirectUri,
  scope: scopes,
  state,
  code_challenge: challenge,
  code_challenge_method: 'S256',
}).toString();

function updateEnv(values: Record<string,string>) {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) throw new Error('.env file not found in project root.');
  let content = fs.readFileSync(envPath, 'utf8');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(envPath, `${envPath}.backup-${stamp}`);
  for (const [name, value] of Object.entries(values)) {
    const line = `${name}=${value}`;
    const re = new RegExp(`^${name}=.*$`, 'm');
    if (re.test(content)) content = content.replace(re, line);
    else content += `${content.endsWith('\n') ? '' : '\n'}${line}\n`;
  }
  fs.writeFileSync(envPath, content, 'utf8');
}

let completed = false;
const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || '/', `http://localhost:${port}`);
  if (requestUrl.pathname !== callbackPath) {
    res.writeHead(404, {'content-type':'text/plain; charset=utf-8'}); res.end('Not found'); return;
  }
  if (requestUrl.searchParams.get('state') !== state) {
    res.writeHead(400, {'content-type':'text/plain; charset=utf-8'}); res.end('OAuth state mismatch. Close this page and retry.'); return;
  }
  const oauthError = requestUrl.searchParams.get('error');
  if (oauthError) {
    res.writeHead(400, {'content-type':'text/plain; charset=utf-8'});
    res.end(`Etsy authorization failed: ${oauthError}. You can close this tab.`);
    console.error(`Etsy authorization failed: ${oauthError} ${requestUrl.searchParams.get('error_description') || ''}`);
    setTimeout(() => server.close(), 300);
    return;
  }
  const code = requestUrl.searchParams.get('code');
  if (!code) {
    res.writeHead(400, {'content-type':'text/plain; charset=utf-8'}); res.end('No authorization code returned.'); return;
  }
  try {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: key!,
      redirect_uri: redirectUri,
      code,
      code_verifier: verifier,
    });
    const tokenResponse = await fetch('https://api.etsy.com/v3/public/oauth/token', {
      method: 'POST',
      headers: {'content-type':'application/x-www-form-urlencoded', 'accept':'application/json'},
      body,
    });
    const payload = await tokenResponse.json() as any;
    if (!tokenResponse.ok) throw new Error(`Etsy token exchange ${tokenResponse.status}: ${JSON.stringify(payload)}`);
    if (!payload.access_token || !payload.refresh_token) throw new Error('Etsy response did not contain both access_token and refresh_token.');
    updateEnv({
      ETSY_ACCESS_TOKEN: String(payload.access_token),
      ETSY_REFRESH_TOKEN: String(payload.refresh_token),
    });
    completed = true;
    res.writeHead(200, {'content-type':'text/html; charset=utf-8'});
    res.end('<!doctype html><html><body style="font:16px Arial;padding:40px"><h2>Etsy connected successfully</h2><p>Access Token and Refresh Token have been saved to your project .env file. You can close this tab and return to the terminal.</p></body></html>');
    console.log('\nSUCCESS: Etsy Access Token and Refresh Token saved to .env.');
    console.log(`Granted scopes: ${String(payload.scope || '(not returned)')}`);
    console.log(`Access token expires in: ${payload.expires_in || 'unknown'} seconds.`);
    console.log('A timestamped .env backup was created before updating.');
    setTimeout(() => server.close(), 500);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.writeHead(500, {'content-type':'text/plain; charset=utf-8'}); res.end(`Token exchange failed: ${message}`);
    console.error(`\n${message}`);
    setTimeout(() => server.close(), 500);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('LCN Etsy OAuth authorization');
  console.log(`Callback: ${redirectUri}`);
  console.log(`Requested scopes: ${scopes}`);
  console.log('\nA browser window will open. Sign in to Etsy and click Allow.');
  console.log('Waiting for Etsy callback... (Ctrl+C to cancel)');
  try { exec(`start "" "${authUrl.toString().replace(/"/g, '')}"`); }
  catch { console.log('\nOpen this URL manually:\n' + authUrl.toString()); }
});
server.on('error', (e:any) => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Close the other local server or change ETSY_REDIRECT_URI port and register the exact URI in Etsy.`);
  else console.error(e);
  process.exitCode = 1;
});
