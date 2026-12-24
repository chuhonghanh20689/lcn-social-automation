## v1.9.7 — First-image text overlay across all platforms

- Adds configurable top and bottom ivory text labels to the first image after the shared random image order is selected.
- Applies the same first-image overlay to Pinterest, Facebook Page, and Instagram; Pinterest-only publishing is included.
- Leaves every remaining image unchanged and preserves the original image URLs in retry records.
- Uses signed Cloudinary uploads with credentials stored locally in `.env`; the original Etsy image is never overwritten.

## v1.9.6 — Shared multi-image publishing

- `PINTEREST_IMAGE_START` and `PINTEREST_IMAGE_END` now select the same inclusive Etsy image range for Pinterest, Facebook Page, and Instagram.
- Pinterest publishes a multi-image Pin, Facebook publishes one Page album post, and Instagram publishes one carousel post.
- The selected image URLs and randomized order are saved with each run so retries use the same images and do not duplicate platforms already marked successful.
- Facebook Page and Instagram captions retain the `Shop here: URL` prefix at the beginning.

# LCN Social Automation v1.2 — Google OAuth update

## Google-first setup

The project now uses Google OAuth refresh-token authentication (not a Service Account). Put these values in `.env`:

```env
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REFRESH_TOKEN=
GOOGLE_SHEET_ID=1itIZ6sMA2AyJ7Qvm4o3PSbd6ZZfmNV0XvDRkVcIbStE
GOOGLE_SHEET_GID=0
```

Share the spreadsheet with the Google account that originally authorized this OAuth refresh token, with Editor access. The OAuth grant must include `https://www.googleapis.com/auth/spreadsheets`.

The program reads row 1 headers and detects `Listing ID`, `Title`, and `Status` by header name. It adds `Section` as the next column only if the header is missing. No column-letter or header-row settings are required.

Run `setup.bat` once, then `preview.bat` (or `npm run google:check`) to verify Google access and read listing rows. This Google check does not publish posts, change Status values, or reset any section.

# Love Coated Nail — Social Automation

Standalone automation service. It reads the existing Etsy listing tracker, appends a `Section` column at the first empty header cell if missing, selects one random unposted listing from the configured active section at each of three daily times, generates platform-specific copy, and publishes to Pinterest, Facebook Page and Instagram Professional.

## Confirmed project settings
- Spreadsheet ID: `1itIZ6sMA2AyJ7Qvm4o3PSbd6ZZfmNV0XvDRkVcIbStE`
- Tab: resolved by Google Sheet `gid=0` (no tab name hard-coded)
- Existing columns: A=Listing ID, B=Title, C=Status
- Section: appended to first empty header column; existing data columns are not overwritten
- Active section: only `ACTIVE_SECTION` is processed; no automatic section switching
- Three daily posting slots default to 09:15, 14:30, 21:10 Vietnam time
- Status becomes `Posted` only after all three platforms succeed
- If a platform fails, successful platforms are not duplicated on retry
- When a section has no unposted listings and no incomplete run, only that section's Status cells are reset to blank
- Etsy Share & Save link format: `https://lovecoatednail.etsy.com/listing/{id}/{slug}`

## Install (Windows)
1. Install Node.js 20+ (LTS).
2. Extract this ZIP to a normal folder, e.g. `C:\LCN\lcn-social-automation`.
3. Open Command Prompt in that folder and run `npm install`.
4. Copy `.env.example` to `.env`, then fill Google credentials first. Leave `PUBLISH_ENABLED=false`.
5. Share the Google Sheet with the service-account email as Editor.
6. Run `npm run typecheck`, then `npm run run`. This is preview mode: it reads the sheet and Etsy, creates the Section header if missing, but does not publish or mark listings Posted.
7. Only after preview is verified and all platform credentials are configured, set `PUBLISH_ENABLED=true` and test with a controlled listing.
8. For always-on scheduling run `npm run schedule` on a VPS with persistent disk. Use PM2 or systemd to keep it alive. Run one scheduler instance only.

## Google authentication
Create a Google Cloud project, enable Google Sheets API, create a Service Account and JSON key. Copy `client_email` to `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `private_key` to `GOOGLE_PRIVATE_KEY` in `.env`. Share the spreadsheet with the service-account email as **Editor**. Never commit `.env` or the JSON key. `GOOGLE_SHEET_GID=0` selects the tab from the supplied URL; no tab name is needed.

## Etsy authentication
Use an Etsy Open API app keystring, shared secret and OAuth access/refresh tokens with permission to read shop listings. If Etsy returns 401, the app attempts one refresh. If Etsy rotates the refresh token, update `.env` with the new token printed/returned during the refresh flow (the current implementation keeps the rotated value in memory only).

## Gemini (optional)
`GEMINI_API_KEY` is optional. Without it, the app creates deterministic concise copy from listing title, description and tags. With it, Gemini summarizes the listing and removes boilerplate. Final fields are clipped and validated after hashtags and Share & Save URL are added.

## Pinterest OAuth authentication

The app uses Pinterest OAuth Authorization Code flow. Keep `PINTEREST_ENV=sandbox` while testing; the authorization page is Pinterest's official OAuth page and the token exchange/API calls use the matching Sandbox API host.

1. In Pinterest Developers, open **My apps → Love Coated Nail Content Automation → Manage → Configure**.
2. Copy the app's **App ID** and **App Secret** into `PINTEREST_APP_ID` and `PINTEREST_APP_SECRET` in your local `.env` file. Never commit or share the secret.
3. Under **Redirect URIs**, add this exact value and save it: `http://localhost:3004/oauth/pinterest/callback`.
4. Set `PINTEREST_REDIRECT_URI` to the same exact value in `.env`. Keep `PINTEREST_ENV=sandbox` for the current Sandbox testing app.
5. In the project folder, run `npm run pinterest:auth`. The terminal prints the Pinterest authorization URL. Copy it and open it in the Chrome profile for the Pinterest account you intend to connect, then click **Give access**. The app deliberately does not launch the default browser automatically, to avoid selecting the wrong Chrome profile.
6. Pinterest redirects to the local callback. The app exchanges the one-time code for an access token and refresh token and saves them in `.env`; it creates a timestamped `.env` backup first.
7. Run `npm run pinterest:boards` to verify the connection and list/create the Sandbox board, then run `npm run pinterest:preview` before publishing.

Requested scopes are `boards:read`, `boards:write`, `pins:write`, and `user_accounts:read`. These cover listing/creating the destination board, publishing Pins, and showing the authorized account. The app refreshes the access token when it approaches expiry and saves the refreshed token pair to `.env`.

Commands:
- `npm run pinterest:auth` — connect/re-authorize Pinterest through OAuth.
- `npm run pinterest:account` — show which Pinterest account the current token authorizes.
- `npm run pinterest:boards` — verify access and list available boards.
- `npm run pinterest:preview` — preview a multi-image Pin without publishing.
- `npm run pinterest:publish` — publish one multi-image Pin.

The callback listener runs only on your local computer at `127.0.0.1:3004`; it is not a public web server. Keep `.env` private and do not show App Secret or tokens in the Pinterest review video. The callback URI must match the Pinterest Developer configuration exactly.

## Meta — Facebook Page + Instagram Professional OAuth

This project supports the Facebook Login flow for an Instagram Professional account linked to the target Facebook Page. Configure a Meta app with Facebook Login and the required Instagram Graph API product/use case. The local callback must be registered exactly as `http://localhost:3005/oauth/meta/callback`.

Set these values in `.env` before connecting. Copy the App ID and App Secret from Meta Developer → App settings → Basic; do not put the App Secret in source code or share it.

```env
META_APP_ID=your_meta_app_id
META_APP_SECRET=your_meta_app_secret
META_REDIRECT_URI=http://localhost:3005/oauth/meta/callback
META_PAGE_NAME=Love Coated Nail
META_OAUTH_SCOPES=pages_show_list,pages_read_engagement,pages_manage_posts,business_management,instagram_basic,instagram_content_publish
META_GRAPH_VERSION=v27.0
```

The app must be in Development mode for this initial test, and the Facebook profile authorizing the app must have a role on the Meta app and access to the target Page. For a localhost callback in Development mode, Meta automatically allows localhost redirects; the `Valid OAuth redirect URIs` field may remain empty if Meta displays that notice. Keep the callback URL in `.env` exactly as shown.

Run `npm run meta:auth`. The helper prints an authorization URL instead of opening the default browser, so open it in the Chrome profile that manages the Love Coated Nail Page. Approve the requested Page and Instagram permissions. The helper exchanges the authorization code for a long-lived user token, follows Page-list pagination, identifies the target Page and its linked Instagram Professional account, then saves the Page token and IDs to `.env` (with a timestamped backup). The local callback listener binds only to `localhost` on port 3005.

Run `npm run meta:account` to verify the Page and linked Instagram account. `npm run meta:auth` is required again if Meta revokes the grant or the user token expires. Keep `.env` private. Do not set `PUBLISH_ENABLED=true` until Facebook and Instagram have each been tested deliberately; the scheduler can publish live posts when that flag is enabled.

The current publishers create a Facebook Page photo album and an Instagram carousel using the shared Etsy image range configured by `PINTEREST_IMAGE_START` and `PINTEREST_IMAGE_END`. Instagram requires publicly fetchable image URLs. Reels publishing is not included. Facebook Page photo publishing requires `pages_show_list`, `pages_read_engagement`, and `pages_manage_posts`; Instagram publishing uses `instagram_basic` and `instagram_content_publish` with the linked Professional account. See the official [Page Photos API](https://developers.facebook.com/docs/graph-api/reference/page/photos/) and [Instagram API changelog](https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/).

## Character counting
All final caption/title fields are validated using JavaScript string length (UTF-16 code units), including spaces, punctuation, line breaks, hashtags and any URL inside that field. Pinterest destination URL is sent as the Pin `link` field, not counted as part of Pin description. Facebook and Instagram Share & Save URLs are included in caption counts. Instagram caption max is 2,200; Pinterest title 100 and description 800; Facebook uses a configurable operational cap of 2,000 (not a claim about Meta's hard API maximum).

## SQLite
History is stored in `data/social-automation.sqlite`. Keep this directory on persistent storage and back it up. It tracks per-platform statuses and post IDs, the selected image set, generated copy and errors.

## Safety notes
- Keep `PUBLISH_ENABLED=false` until all preview data is checked.
- Reset is performed only after no pending/incomplete platform publication exists for the active section.
- One VPS/process only; do not run duplicate schedulers against the same sheet/database.
- This version is a backend scheduler, not yet a web dashboard.


### Etsy OAuth refresh-token handling (v1.3.1)

Etsy refresh tokens rotate. This version shares a single in-flight refresh across concurrent listing requests and writes a newly rotated `ETSY_REFRESH_TOKEN` back to the local `.env`. Keep `.env` private and out of Git. If Etsy returns `invalid_grant`, re-authorize the same Etsy app and replace the access and refresh token pair together; the token must have `listings_r`.


## Etsy OAuth re-authorization (Windows)

1. Keep the existing `ETSY_API_KEYSTRING` and `ETSY_API_SHARED_SECRET`.
2. In Etsy Developer Portal, edit this app and register the exact callback URL:
   `http://localhost:3003/oauth/redirect`
   If your app already has a different local callback registered, set `ETSY_REDIRECT_URI` to that exact value instead.
3. In `.env`, set `ETSY_REDIRECT_URI` and ensure `ETSY_API_KEYSTRING` is present.
4. Run `npm run etsy:auth`.
5. A browser opens. Sign in to the Etsy account that owns Love Coated Nail and approve `listings_r shops_r`.
6. The helper exchanges the one-time authorization code using PKCE and writes the new `ETSY_ACCESS_TOKEN` and `ETSY_REFRESH_TOKEN` to `.env`. It makes a timestamped backup of `.env` first.
7. Run `npm run etsy:sections:preview` to test the Etsy connection. Do not run apply until the preview is correct.

The callback URL must match the URL registered in Etsy exactly. Never share the `.env` file, OAuth tokens, API shared secret, or PKCE verifier.


## Etsy Section Sync (v1.5)

The Section sync is deliberately sequential to stay well below Etsy's displayed 5 QPS app limit. Each listing lookup is spaced by at least 1.25 seconds. HTTP 429 responses are retried with exponential backoff (5, 10, 20, 40, 60 seconds, respecting `Retry-After`).

Successful listing lookups are checkpointed immediately to `data/etsy-section-cache.json`. If the process stops or a listing fails, rerun `npm run etsy:sections:preview`; completed listing lookups are reused and only uncached listings are requested. Google Sheets is not changed by preview.

Commands:

- `npm run etsy:sections:preview` — resume from cache and preview changes only.
- `npm run etsy:sections:apply` — resume from cache and write Section values to the Sheet.
- `npm run etsy:sections:refresh` — ignore the existing cache, re-fetch all listings, preview only.
- `npm run etsy:sections:refresh:apply` — re-fetch all listings and write the results.

The cache contains listing IDs and Etsy shop/section IDs only; it does not contain OAuth credentials. Delete `data/etsy-section-cache.json` or use the refresh command when you intentionally want a full re-sync.


## Pinterest-only first-stage publishing (v1.6)

Configure:
- `ACTIVE_SECTION=Bridal` (must match the Section cell in Google Sheets)
- `PINTEREST_ACCESS_TOKEN` with `boards:read`, `pins:write` (Pinterest recommends `boards:read`, `boards:write`, `pins:read`, `pins:write` for organic Pins)
- `PINTEREST_BOARD_ID` (get IDs using `npm run pinterest:boards`)
- `PINTEREST_IMAGE_START=1` and `PINTEREST_IMAGE_END=4` (shared inclusive Etsy image range for Pinterest, Facebook Page albums, and Instagram carousels; e.g. 1-4 selects images 1, 2, 3 and 4)

This stage creates **one multi-image Pin containing the configured Etsy image range** (for example, 1-3) for one randomly selected listing whose Google Sheet Status is not `Posted` and which has not already been successfully published to Pinterest in SQLite. The Pin links to the listing's Etsy Share & Save URL. It does not publish to Facebook/Instagram and does not mark the shared Google Sheet Status as `Posted`, because the other platforms have not yet completed.

Commands:
- `npm run pinterest:boards` — list available Pinterest boards and IDs.
- `npm run pinterest:preview` — select a listing, load the configured inclusive Etsy image range, generate copy and preview; no Pin is created.
- `npm run pinterest:publish` — create one multi-image Pin and store its Pin ID in SQLite.

A successful Pinterest-only post is recorded in `data/social-automation.sqlite`; later runs skip that listing to prevent duplicate Pins. This stage intentionally does not reset Section Status. Once Facebook and Instagram are integrated, the shared Status will be marked `Posted` only after all required platforms succeed.

Pinterest Create Pin requires `pins:write`; board discovery requires `boards:read`. The image URLs must be publicly fetchable by Pinterest. Multi-image Pins use the API media source `multiple_image_urls` with 2-5 image URL items. Configure the shared inclusive image range using `PINTEREST_IMAGE_START` and `PINTEREST_IMAGE_END`; the selected range must contain 2-5 images and exist on the listing. The same selected images (shuffled once and saved with the run for safe retries) are published as a multi-image Pin, a Facebook Page photo album, and an Instagram carousel. Facebook album publishing uploads each image as unpublished before creating one feed post with all photos attached; Instagram publishing creates carousel child containers and one parent carousel. See the official [Create Pin API](https://developer.pinterest.com/docs/api/v5/pins-create/) and [organic content guide](https://developers.pinterest.com/docs/work-with-organic-content-and-users/create-boards-and-pins/).


### Pinterest Sandbox mode

`PINTEREST_ENV=sandbox` is the safe default. All Pinterest API requests in this module use `https://api-sandbox.pinterest.com/v5`. Do not set `production` until Standard Access has been approved and the production OAuth flow/token has been configured.

Run `npm run pinterest:boards` to list Sandbox boards. If `PINTEREST_BOARD_ID` is blank, the command finds or creates a secret board named `LCN Automation Sandbox` and saves its ID into the local `.env`. The Sandbox board list may return empty pages with a continuation bookmark; the implementation follows bookmarks until exhausted.

The Sandbox API supports creating image Pins and boards but does not support video Pins. Sandbox entities are isolated from Production and visible only to the creator. See Pinterest's [Sandbox documentation](https://developer.pinterest.com/docs/developer-tools/sandbox/).


### Social copy limits (v1.8.1)

Content generation now removes boilerplate and repeated listing copy, normalizes HTML entities and apostrophes, and uses concise platform-specific summaries. Character validation counts spaces, punctuation, line breaks, hashtags and appended Share & Save URLs. Targets enforced by the generator: Pinterest title <=100, Pinterest description including hashtags <=350, Facebook caption including hashtags and URL <=700 (or the configured lower cap), and Instagram caption including hashtags and URL <=600. AI output is post-processed and bounded; a concise listing-derived fallback is used if the AI field is empty.


### Configurable Pinterest image range (v1.8.2)

Set `PINTEREST_IMAGE_START` and `PINTEREST_IMAGE_END` in `.env`. Both positions are 1-based and inclusive. Example: `1` to `3` selects images 1, 2 and 3; `2` to `5` selects images 2, 3, 4 and 5. The shared range is used by Pinterest multi-image Pins, Facebook Page photo albums, and Instagram carousels. Pinterest supports 2-5 images; Facebook and Instagram support up to 10. Keep the shared range at 2-5 so the same image set works across all three. Preview and publish use the same configured range, and the program stops before publishing if the listing does not contain every selected image.



### First-image promotional text overlay (v1.9.7)

The shared publisher adds the configurable top and bottom promotional labels to **the first image in the already-shuffled image order only**. This applies consistently to Pinterest (including Pinterest-only publishing), Facebook Page albums, and Instagram carousels. Remaining images are passed through unchanged. The selected source URLs saved for retry are not modified; Cloudinary generates the transformed delivery URL when publishing.

The source image and label overlays are uploaded as separate Cloudinary assets using the API Key and API Secret configured locally. The original Etsy asset is not overwritten. The Cloudinary cloud name defaults to the account shown in the setup screenshots (`dgv72adr`).

Add or adjust these optional settings in `.env`:

```env
CLOUDINARY_CLOUD_NAME=dgv72adr
CLOUDINARY_TEXT_OVERLAY_ENABLED=true
CLOUDINARY_TEXT_TOP=1 Set: 20% Off | 3 Sets: ???% Off ... Oops!
CLOUDINARY_TEXT_BOTTOM=Free Shipping Worldwide · 3 Days Only
CLOUDINARY_TEXT_FONT=Georgia
CLOUDINARY_TEXT_FONT_SIZE=38
CLOUDINARY_TEXT_BOLD=false
CLOUDINARY_TEXT_COLOR=82434A
CLOUDINARY_TEXT_BACKGROUND=F8F1E8
CLOUDINARY_TEXT_BACKGROUND_OPACITY=86
CLOUDINARY_TEXT_PADDING=10
CLOUDINARY_TEXT_TOP_OFFSET=22
CLOUDINARY_TEXT_BOTTOM_OFFSET=22
```

Set `CLOUDINARY_TEXT_OVERLAY_ENABLED=false` to disable the overlay without removing the other settings. The text background is a lightly translucent ivory label behind the lettering; no border or frame is added.


### Pinterest Production Board + Section

For Production, configure both `PINTEREST_BOARD_ID` and `PINTEREST_BOARD_SECTION_ID`. Pinterest Sections (for example, `Images` and `Videos`) are nested inside a Board; they are not separate Boards. Set `PINTEREST_BOARD_ID` to the parent Board, run `npm run pinterest:sections`, then copy the ID for the desired Section (for LCN image Pins, select `Images`) into `PINTEREST_BOARD_SECTION_ID`. The Production publisher validates that the Section belongs to the configured Board and includes `board_section_id` when creating Pins.


## Cloudinary first-image text overlay (v1.9.8)

The first image in the already-randomized image selection receives the two promotional text lines. This applies consistently to Pinterest, Facebook Page, and Instagram; the remaining images are unchanged. The original Etsy image is downloaded and uploaded as a separate Cloudinary asset. The original Etsy asset is not overwritten. Version 1.9.9 uses a synchronous eager derivative and verifies the resulting public image URL before passing it to a social platform.

Add these values to your local `.env` (do not share or commit the API Secret):

```env
CLOUDINARY_CLOUD_NAME=dgv72adr
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

Find the key pair in Cloudinary Console → Settings → API Keys. The Cloudinary API Secret is used locally to sign uploads; it is never printed to logs. The app no longer uses Cloudinary `image/fetch` delivery URLs, which returned HTTP 401 in the previous version. The API Secret stays in the local `.env` and is never printed to logs.


## Cloudinary overlay reliability and label styling (v1.9.10)

- Cloudinary now creates a synchronous eager derivative from a signed upload and the app verifies that the resulting image URL is publicly fetchable before any social platform receives it.
- The top and bottom labels are uploaded as lightweight SVG overlays, centered by north/south gravity, with a translucent ivory background and fully opaque burgundy Georgia text. No border or frame is drawn.
- Only digit runs are raised to the cap-height to correct Georgia's old-style numeral appearance; the wording, font family, color, font size, background opacity, padding and offsets remain configurable through the same `.env` settings. The app retries temporary Etsy image-download failures and clears failed in-memory cache entries so the next scheduler run can retry.
- The overlay is applied only to the first image after the shared 1–4 image selection has been shuffled. The other three images remain unchanged. Pinterest, Facebook Page and Instagram use the same resulting image array.
- Keep `PUBLISH_ENABLED=false` for the preview run. Preview must print `Cloudinary text overlay ready for first image` and return a Cloudinary `res.cloudinary.com/.../image/upload/...` URL in `imageUrls[0]` before live publishing is enabled.


## Numeral baseline correction (v1.9.11)
- Removed the manual vertical `dy` shift that lifted digits above the text baseline.
- All characters now share the same SVG baseline; lining numerals are requested using OpenType features when supported by the selected font.
- No changes to overlay text, font size, colors, background, padding, placement, image selection, or publishing behavior.


## Pinterest-only publishing (v1.9.13)

Use this mode while Meta Developer access is unavailable. It calls Pinterest only; it does not call Facebook/Instagram or change the shared Google Sheet Status.

- `npm run pinterest:only:preview` — preview one eligible listing; no Pin is created.
- `npm run pinterest:only` — publish one multi-image Pin to the configured Pinterest Board/Section.
- `run-pinterest-only.bat` — Windows launcher for the live Pinterest-only command.

The selector ignores the shared Google Sheet Status and instead checks SQLite Pinterest history (`runs` and `pinterest_listing_posts`) to avoid reposting listings that already have a successful Pin. A successful Pinterest-only run is also recorded in `runs`, so the regular all-platform scheduler can later resume Facebook/Instagram without reposting Pinterest. The shared Sheet Status is intentionally unchanged. A leftover `pending` Pinterest attempt stops for manual verification rather than risking a duplicate.


## Campaign Calendar batches (LCN Site-aligned)

Social now reads its monthly section order from a separate Google Spreadsheet using
`CALENDAR_SPREADSHEET_ID` and `CALENDAR_SHEET_NAME` (default `Trang tính1`).
It tracks completed listings independently of the Listing Management `Status` column
in `SOCIAL_TRACKING` (default tab) and stores the active batch in `SOCIAL_STATE`.
The two tabs are created automatically in the Listing Management spreadsheet when
publishing is enabled. A listing is selected randomly from the first calendar section
with unprocessed listings. The next month batch begins immediately when every listing
in all sections for the current batch has a `POSTED` or `ERROR` tracking entry.
Partial platform failures remain in the local SQLite run table and are retried without
duplicating platforms that already succeeded.


## Updated Windows launchers

- `preview-pinterest-only.bat`: preview the Calendar-selected listing; does not publish.
- `run-pinterest-only.bat`: publish Pinterest only; does not call Facebook or Instagram. Successful Pins are recorded in `SOCIAL_TRACKING` for the active batch.
- `run-lcn-social.bat`: one full social run (Pinterest, Facebook, Instagram).
- `start-scheduler.bat`: keep the automatic daily scheduler running.
All publishing entry points now use Campaign Calendar batch selection; `ACTIVE_SECTION` is no longer required for Pinterest-only selection.
