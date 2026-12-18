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

## Meta
Configure a Meta app, a Facebook Page access token with Page publishing permissions, Page ID, and Instagram Professional account ID with Content Publishing permissions. The Instagram account must be eligible for API publishing. Meta tokens may expire; reauthorization is required when rejected.

## Character counting
All final caption/title fields are validated using JavaScript string length (UTF-16 code units), including spaces, punctuation, line breaks, hashtags and any URL inside that field. Pinterest destination URL is sent as the Pin `link` field, not counted as part of Pin description. Facebook and Instagram Share & Save URLs are included in caption counts. Instagram caption max is 2,200; Pinterest title 100 and description 800; Facebook uses a configurable operational cap of 2,000 (not a claim about Meta's hard API maximum).

## SQLite
History is stored in `data/social-automation.sqlite`. Keep this directory on persistent storage and back it up. It tracks per-platform statuses and post IDs, selected image, generated copy and errors.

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
- `PINTEREST_IMAGE_START=1` and `PINTEREST_IMAGE_END=3` (inclusive Etsy image positions; e.g. 2-5 selects images 2, 3, 4 and 5)

This stage creates **one multi-image Pin containing the configured Etsy image range** (for example, 1-3) for one randomly selected listing whose Google Sheet Status is not `Posted` and which has not already been successfully published to Pinterest in SQLite. The Pin links to the listing's Etsy Share & Save URL. It does not publish to Facebook/Instagram and does not mark the shared Google Sheet Status as `Posted`, because the other platforms have not yet completed.

Commands:
- `npm run pinterest:boards` — list available Pinterest boards and IDs.
- `npm run pinterest:preview` — select a listing, load the configured inclusive Etsy image range, generate copy and preview; no Pin is created.
- `npm run pinterest:publish` — create one multi-image Pin and store its Pin ID in SQLite.

A successful Pinterest-only post is recorded in `data/social-automation.sqlite`; later runs skip that listing to prevent duplicate Pins. This stage intentionally does not reset Section Status. Once Facebook and Instagram are integrated, the shared Status will be marked `Posted` only after all required platforms succeed.

Pinterest Create Pin requires `pins:write`; board discovery requires `boards:read`. The image URLs must be publicly fetchable by Pinterest. Multi-image Pins use the API media source `multiple_image_urls` with 2-5 image URL items. Configure an inclusive image range using `PINTEREST_IMAGE_START` and `PINTEREST_IMAGE_END`; the selected range must contain 2-5 images and exist on the listing. See the official [Create Pin API](https://developer.pinterest.com/docs/api/v5/pins-create/) and [organic content guide](https://developers.pinterest.com/docs/work-with-organic-content-and-users/create-boards-and-pins/).


### Pinterest Sandbox mode

`PINTEREST_ENV=sandbox` is the safe default. All Pinterest API requests in this module use `https://api-sandbox.pinterest.com/v5`. Do not set `production` until Standard Access has been approved and the production OAuth flow/token has been configured.

Run `npm run pinterest:boards` to list Sandbox boards. If `PINTEREST_BOARD_ID` is blank, the command finds or creates a secret board named `LCN Automation Sandbox` and saves its ID into the local `.env`. The Sandbox board list may return empty pages with a continuation bookmark; the implementation follows bookmarks until exhausted.

The Sandbox API supports creating image Pins and boards but does not support video Pins. Sandbox entities are isolated from Production and visible only to the creator. See Pinterest's [Sandbox documentation](https://developer.pinterest.com/docs/developer-tools/sandbox/).


### Social copy limits (v1.8.1)

Content generation now removes boilerplate and repeated listing copy, normalizes HTML entities and apostrophes, and uses concise platform-specific summaries. Character validation counts spaces, punctuation, line breaks, hashtags and appended Share & Save URLs. Targets enforced by the generator: Pinterest title <=100, Pinterest description including hashtags <=350, Facebook caption including hashtags and URL <=700 (or the configured lower cap), and Instagram caption including hashtags and URL <=600. AI output is post-processed and bounded; a concise listing-derived fallback is used if the AI field is empty.


### Configurable Pinterest image range (v1.8.2)

Set `PINTEREST_IMAGE_START` and `PINTEREST_IMAGE_END` in `.env`. Both positions are 1-based and inclusive. Example: `1` to `3` selects images 1, 2 and 3; `2` to `5` selects images 2, 3, 4 and 5. Pinterest multi-image Pins require 2-5 images. Preview and publish use the same configured range, and the program stops without creating a Pin if the listing does not contain every selected image.
