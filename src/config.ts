import 'dotenv/config';
const num = (v: string | undefined, fallback: number) => v && Number.isFinite(Number(v)) ? Number(v) : fallback;
export const env = {
  sheetId: process.env.GOOGLE_SHEET_ID || '', sheetGid: num(process.env.GOOGLE_SHEET_GID, 0),
  googleClientId: process.env.GOOGLE_CLIENT_ID || '', googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '', googleRefreshToken: process.env.GOOGLE_REFRESH_TOKEN || '',
  activeSection: process.env.ACTIVE_SECTION || '', dailyPosts: num(process.env.DAILY_POSTS, 3), timezone: process.env.TIMEZONE || 'Asia/Ho_Chi_Minh',
  times: (process.env.POST_TIMES || '09:15,14:30,21:10').split(',').map(x => x.trim()).filter(Boolean),
  publish: /^true$/i.test(process.env.PUBLISH_ENABLED || 'false'),
  etsyKey: process.env.ETSY_API_KEYSTRING || '', etsySecret: process.env.ETSY_API_SHARED_SECRET || '', etsyAccess: process.env.ETSY_ACCESS_TOKEN || '', etsyRefresh: process.env.ETSY_REFRESH_TOKEN || '',
  geminiKey: process.env.GEMINI_API_KEY || '', geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  pinterestToken: process.env.PINTEREST_ACCESS_TOKEN || '', pinterestRefreshToken: process.env.PINTEREST_REFRESH_TOKEN || '', pinterestTokenExpiresAt: num(process.env.PINTEREST_TOKEN_EXPIRES_AT, 0), pinterestBoard: process.env.PINTEREST_BOARD_ID || '',
  pinterestAppId: process.env.PINTEREST_APP_ID || '', pinterestAppSecret: process.env.PINTEREST_APP_SECRET || '',
  pinterestRedirectUri: process.env.PINTEREST_REDIRECT_URI || 'http://localhost:3004/oauth/pinterest/callback',
  pinterestScopes: (process.env.PINTEREST_OAUTH_SCOPES || 'boards:read,boards:write,pins:read,pins:write,user_accounts:read').split(/[ ,]+/).map(x => x.trim()).filter(Boolean),
  pinterestImageStart: num(process.env.PINTEREST_IMAGE_START, 1),
  pinterestImageEnd: num(process.env.PINTEREST_IMAGE_END, num(process.env.PINTEREST_IMAGES_PER_PIN, 3)),
  pinterestEnv: (process.env.PINTEREST_ENV || 'sandbox').toLowerCase(),
  metaToken: process.env.META_ACCESS_TOKEN || '', fbPage: process.env.FACEBOOK_PAGE_ID || '', igAccount: process.env.INSTAGRAM_ACCOUNT_ID || '', graphVersion: process.env.META_GRAPH_VERSION || 'v23.0',
  dbPath: process.env.DATABASE_PATH || './data/social-automation.sqlite',
  pinTitleMax: 100, pinDescriptionMax: 800, facebookCaptionMax: num(process.env.FACEBOOK_CAPTION_MAX, 2000), instagramCaptionMax: 2200,
};
export function assertConfig() {
  const missing: string[] = [];
  if (!env.sheetId) missing.push('GOOGLE_SHEET_ID');
  if (!env.googleClientId) missing.push('GOOGLE_CLIENT_ID');
  if (!env.googleClientSecret) missing.push('GOOGLE_CLIENT_SECRET');
  if (!env.googleRefreshToken) missing.push('GOOGLE_REFRESH_TOKEN');
  if (env.dailyPosts < 1 || env.dailyPosts > 10) throw new Error('DAILY_POSTS must be between 1 and 10.');
  if (env.times.length !== env.dailyPosts) throw new Error(`DAILY_POSTS=${env.dailyPosts} but POST_TIMES contains ${env.times.length} times.`);
  for (const t of env.times) { const m = /^(\d{1,2}):(\d{2})$/.exec(t); if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`Invalid POST_TIMES item: ${t}`); }
  if (missing.length) throw new Error('Missing required configuration: ' + missing.join(', '));
  if (env.publish) {
    const p = ['ETSY_API_KEYSTRING', 'ETSY_API_SHARED_SECRET', 'ETSY_ACCESS_TOKEN', 'PINTEREST_ACCESS_TOKEN', 'PINTEREST_BOARD_ID', 'META_ACCESS_TOKEN', 'FACEBOOK_PAGE_ID', 'INSTAGRAM_ACCOUNT_ID'];
    const absent = p.filter(k => !process.env[k]); if (absent.length) throw new Error('PUBLISH_ENABLED=true but missing: ' + absent.join(', '));
  }
}
