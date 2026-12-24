import 'dotenv/config';
const num = (v: string | undefined, fallback: number) => v && Number.isFinite(Number(v)) ? Number(v) : fallback;
export const env = {
  sheetId: process.env.GOOGLE_SHEET_ID || '', calendarSheetId: process.env.CALENDAR_SPREADSHEET_ID || process.env.GOOGLE_CALENDAR_SHEET_ID || '', calendarSheetName: process.env.CALENDAR_SHEET_NAME || 'Trang tính1', socialTrackingTab: process.env.SOCIAL_TRACKING_TAB || 'SOCIAL_TRACKING', socialStateTab: process.env.SOCIAL_STATE_TAB || 'SOCIAL_STATE', sheetGid: num(process.env.GOOGLE_SHEET_GID, 0),
  googleClientId: process.env.GOOGLE_CLIENT_ID || '', googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '', googleRefreshToken: process.env.GOOGLE_REFRESH_TOKEN || '',
  activeSection: process.env.ACTIVE_SECTION || '', dailyPosts: num(process.env.DAILY_POSTS, 3), timezone: process.env.TIMEZONE || 'Asia/Ho_Chi_Minh',
  times: (process.env.POST_TIMES || '09:15,14:30,21:10').split(',').map(x => x.trim()).filter(Boolean),
  publish: /^true$/i.test(process.env.PUBLISH_ENABLED || 'false'),
  etsyKey: process.env.ETSY_API_KEYSTRING || '', etsySecret: process.env.ETSY_API_SHARED_SECRET || '', etsyAccess: process.env.ETSY_ACCESS_TOKEN || '', etsyRefresh: process.env.ETSY_REFRESH_TOKEN || '',
  geminiKey: process.env.GEMINI_API_KEY || '', geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  pinterestToken: process.env.PINTEREST_ACCESS_TOKEN || '', pinterestRefreshToken: process.env.PINTEREST_REFRESH_TOKEN || '', pinterestTokenExpiresAt: num(process.env.PINTEREST_TOKEN_EXPIRES_AT, 0), pinterestBoard: process.env.PINTEREST_BOARD_ID || '', pinterestBoardSection: process.env.PINTEREST_BOARD_SECTION_ID || '',
  pinterestAppId: process.env.PINTEREST_APP_ID || '', pinterestAppSecret: process.env.PINTEREST_APP_SECRET || '',
  pinterestRedirectUri: process.env.PINTEREST_REDIRECT_URI || 'http://localhost:3004/oauth/pinterest/callback',
  pinterestScopes: (process.env.PINTEREST_OAUTH_SCOPES || 'boards:read,boards:write,pins:read,pins:write,user_accounts:read').split(/[ ,]+/).map(x => x.trim()).filter(Boolean),
  pinterestImageStart: num(process.env.PINTEREST_IMAGE_START, 1),
  pinterestImageEnd: num(process.env.PINTEREST_IMAGE_END, num(process.env.PINTEREST_IMAGES_PER_PIN, 3)),
  pinterestEnv: (process.env.PINTEREST_ENV || 'sandbox').toLowerCase(),
  metaToken: process.env.META_ACCESS_TOKEN || '', metaUserToken: process.env.META_USER_ACCESS_TOKEN || '', metaUserTokenExpiresAt: num(process.env.META_USER_TOKEN_EXPIRES_AT, 0), metaAppId: process.env.META_APP_ID || '', metaAppSecret: process.env.META_APP_SECRET || '', metaRedirectUri: process.env.META_REDIRECT_URI || 'http://localhost:3005/oauth/meta/callback', metaPageName: process.env.META_PAGE_NAME || 'Love Coated Nail', metaScopes: (process.env.META_OAUTH_SCOPES || 'pages_show_list,pages_read_engagement,pages_manage_posts,business_management,instagram_basic,instagram_content_publish').split(/[ ,]+/).map(x => x.trim()).filter(Boolean), fbPage: process.env.FACEBOOK_PAGE_ID || '', igAccount: process.env.INSTAGRAM_ACCOUNT_ID || '', graphVersion: process.env.META_GRAPH_VERSION || 'v27.0',
  // Cloudinary uploads the selected first image and creates a public eager derivative with configurable text overlays.
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME || 'dgv72adr',
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY || '',
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET || '',
  cloudinaryOverlayEnabled: !/^false$/i.test(process.env.CLOUDINARY_TEXT_OVERLAY_ENABLED || 'true'),
  cloudinaryOverlayTopText: process.env.CLOUDINARY_TEXT_TOP || '1 Set: 20% Off | 3 Sets: ???% Off ... Oops!',
  cloudinaryOverlayBottomText: process.env.CLOUDINARY_TEXT_BOTTOM || 'Free Shipping Worldwide · 3 Days Only',
  cloudinaryOverlayFont: process.env.CLOUDINARY_TEXT_FONT || 'Georgia',
  cloudinaryOverlayFontSize: num(process.env.CLOUDINARY_TEXT_FONT_SIZE, 38),
  cloudinaryOverlayBold: /^true$/i.test(process.env.CLOUDINARY_TEXT_BOLD || 'false'),
  cloudinaryOverlayTextColor: (process.env.CLOUDINARY_TEXT_COLOR || '82434A').replace('#', '').toUpperCase(),
  cloudinaryOverlayBackgroundColor: (process.env.CLOUDINARY_TEXT_BACKGROUND || 'F8F1E8').replace('#', '').toUpperCase(),
  cloudinaryOverlayBackgroundOpacity: num(process.env.CLOUDINARY_TEXT_BACKGROUND_OPACITY, 86),
  cloudinaryOverlayPadding: num(process.env.CLOUDINARY_TEXT_PADDING, 10),
  cloudinaryOverlayTopOffset: num(process.env.CLOUDINARY_TEXT_TOP_OFFSET, 22),
  cloudinaryOverlayBottomOffset: num(process.env.CLOUDINARY_TEXT_BOTTOM_OFFSET, 22),
  dbPath: process.env.DATABASE_PATH || './data/social-automation.sqlite',
  pinTitleMax: 100, pinDescriptionMax: 800, facebookCaptionMax: num(process.env.FACEBOOK_CAPTION_MAX, 2000), instagramCaptionMax: 2200,
};
export function assertConfig() {
  const missing: string[] = [];
  if (!env.sheetId) missing.push('GOOGLE_SHEET_ID');
  if (!env.calendarSheetId) missing.push('CALENDAR_SPREADSHEET_ID');
  if (!env.googleClientId) missing.push('GOOGLE_CLIENT_ID');
  if (!env.googleClientSecret) missing.push('GOOGLE_CLIENT_SECRET');
  if (!env.googleRefreshToken) missing.push('GOOGLE_REFRESH_TOKEN');
  if (env.dailyPosts < 1 || env.dailyPosts > 10) throw new Error('DAILY_POSTS must be between 1 and 10.');
  if (env.times.length !== env.dailyPosts) throw new Error(`DAILY_POSTS=${env.dailyPosts} but POST_TIMES contains ${env.times.length} times.`);
  for (const t of env.times) { const m = /^(\d{1,2}):(\d{2})$/.exec(t); if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`Invalid POST_TIMES item: ${t}`); }
  if (missing.length) throw new Error('Missing required configuration: ' + missing.join(', '));
  if (env.publish) {
    const p = ['ETSY_API_KEYSTRING', 'ETSY_API_SHARED_SECRET', 'ETSY_ACCESS_TOKEN', 'PINTEREST_ACCESS_TOKEN', 'PINTEREST_BOARD_ID'];
    const absent = p.filter(k => !process.env[k]); if (absent.length) throw new Error('PUBLISH_ENABLED=true but missing: ' + absent.join(', '));
  }
}
