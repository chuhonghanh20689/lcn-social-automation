import { env } from './config.js';
import { db, acquireRunLock, releaseRunLock } from './db.js';
import { readListings, readCampaignCalendar, readSocialTracking, appendSocialTracking, readSocialBatchState, writeSocialBatchState } from './providers/sheets.js';
import { getListing } from './providers/etsy.js';
import { generateCopy, validateCopy } from './services/content.js';
import {
  pinterestMultiImage,
  listPinterestBoards,
  listPinterestBoardSections,
  ensurePinterestSandboxBoard,
} from './providers/publishers.js';
import { ensurePinterestAccessToken } from './pinterest-auth.js';

const eq = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

const pick = <T>(items: T[]): T => items[Math.floor(Math.random() * items.length)];

// Randomize only the images inside the configured inclusive Etsy image range.
// Fisher-Yates produces a shuffled copy and never mutates the listing's source array.
function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function requireBase() {
  const missing: string[] = [];
  for (const [key, value] of Object.entries({
    GOOGLE_SHEET_ID: env.sheetId,
    CALENDAR_SPREADSHEET_ID: env.calendarSheetId,
    GOOGLE_CLIENT_ID: env.googleClientId,
    GOOGLE_CLIENT_SECRET: env.googleClientSecret,
    GOOGLE_REFRESH_TOKEN: env.googleRefreshToken,
    ETSY_API_KEYSTRING: env.etsyKey,
    ETSY_API_SHARED_SECRET: env.etsySecret,
    ETSY_ACCESS_TOKEN: env.etsyAccess,
    ETSY_REFRESH_TOKEN: env.etsyRefresh,
  })) {
    if (!value) missing.push(key);
  }
  if (missing.length) {
    throw new Error('Missing required configuration: ' + missing.join(', '));
  }
}

function assertPinterestEnvironment(): void {
  if (env.pinterestEnv !== 'production' && env.pinterestEnv !== 'sandbox') {
    throw new Error(
      `Invalid PINTEREST_ENV='${env.pinterestEnv}'. Use exactly 'production' or 'sandbox'.`,
    );
  }
}

function isProductionPinterest(): boolean {
  return env.pinterestEnv === 'production';
}

/**
 * Production must never create a Board automatically. The user should choose
 * an existing Pinterest Board and explicitly set PINTEREST_BOARD_ID.
 * Sandbox retains the previous convenience behavior for test runs.
 */
async function requirePublishingTarget(): Promise<{ boardId: string; sectionId: string }> {
  const configuredBoard = env.pinterestBoard.trim();
  if (configuredBoard) {
    if (isProductionPinterest() && !env.pinterestBoardSection.trim()) {
      throw new Error(
        'PINTEREST_BOARD_SECTION_ID is not configured for Production. Run `npm run pinterest:sections`, copy the ID for the Images section, and add PINTEREST_BOARD_SECTION_ID=<section_id> to .env. No Pin was created.',
      );
    }
    return { boardId: configuredBoard, sectionId: env.pinterestBoardSection.trim() };
  }

  if (isProductionPinterest()) {
    throw new Error(
      'PINTEREST_BOARD_ID is not configured for Production. ' +
        'Run `npm run pinterest:boards`, choose the existing Nail Product Board ID, and add ' +
        'PINTEREST_BOARD_ID=<board_id> to .env. No Board was created.',
    );
  }

  console.log(
    'No PINTEREST_BOARD_ID configured. Sandbox mode will find or create the LCN Automation Sandbox board.',
  );
  return { boardId: await ensurePinterestSandboxBoard(), sectionId: env.pinterestBoardSection.trim() };
}

/** List the Boards belonging to the account authorized by the current token. */
export async function showBoards(): Promise<void> {
  assertPinterestEnvironment();
  await ensurePinterestAccessToken();

  const environment = isProductionPinterest() ? 'PRODUCTION' : 'SANDBOX';
  console.log(`\nPinterest ${environment} Boards for the currently authorized account:`);

  const boards = await listPinterestBoards();
  console.log(`Found ${boards.length} Board(s).\n`);

  if (boards.length === 0) {
    console.log('No Boards were returned for this account.');
    return;
  }

  for (const board of boards) {
    const selected = env.pinterestBoard && board.id === env.pinterestBoard;
    console.log(`${selected ? '[CURRENTLY CONFIGURED] ' : ''}${board.name}`);
    console.log(`  ID: ${board.id}`);
    console.log(`  Privacy: ${board.privacy || 'not provided'}`);
    if (board.description) console.log(`  Description: ${board.description}`);
    console.log('');
  }

  if (env.pinterestBoard) {
    const configuredExists = boards.some((board) => board.id === env.pinterestBoard);
    if (configuredExists) {
      console.log(`PINTEREST_BOARD_ID is set and matches a Board in ${environment}.`);
    } else {
      console.warn(
        `WARNING: PINTEREST_BOARD_ID=${env.pinterestBoard} was not found in the ${environment} Board list. Check that the token and Board belong to the same account/environment.`,
      );
    }
  } else if (isProductionPinterest()) {
    console.log(
      'Next: copy the ID of the Board you want to publish to into .env as PINTEREST_BOARD_ID=<board_id>.',
    );
    console.log('This command is read-only; it did not create or modify any Board.');
  } else {
    console.log(
      'No PINTEREST_BOARD_ID is configured. Sandbox Board creation remains available when publishing in Sandbox.',
    );
  }
}

export async function showBoardSections(): Promise<void> {
  assertPinterestEnvironment();
  await ensurePinterestAccessToken();
  const boardId = env.pinterestBoard.trim();
  if (!boardId) {
    throw new Error('Set PINTEREST_BOARD_ID to the existing Nail Product Board ID first, then run `npm run pinterest:sections`.');
  }
  const sections = await listPinterestBoardSections(boardId);
  console.log(`\nSections for Pinterest Board ${boardId}:`);
  console.log(`Found ${sections.length} Section(s).\n`);
  for (const section of sections) {
    const selected = env.pinterestBoardSection && section.id === env.pinterestBoardSection;
    console.log(`${selected ? '[CURRENTLY CONFIGURED] ' : ''}${section.name}`);
    console.log(`  ID: ${section.id}\n`);
  }
  if (!sections.length) console.log('This Board has no Sections.');
  else console.log('Copy the ID next to Images into .env as PINTEREST_BOARD_SECTION_ID=<section_id>.');
}

export async function runPinterestOnly(publish: boolean): Promise<void> {
  // This entry point is deliberately Pinterest-only. It does not read Meta
  // tokens, call Meta Graph API, or change the shared Google Sheet Status.
  assertPinterestEnvironment();
  requireBase();
  await ensurePinterestAccessToken();

  const target = publish ? await requirePublishingTarget() : null;
  if (publish && isProductionPinterest()) {
    const sections = await listPinterestBoardSections(target!.boardId);
    if (!sections.some(section => section.id === target!.sectionId)) {
      throw new Error(`PINTEREST_BOARD_SECTION_ID=${target!.sectionId} does not belong to PINTEREST_BOARD_ID=${target!.boardId}. Run npm run pinterest:sections and select the Images section. No Pin was created.`);
    }
  }

  const imageStart = env.pinterestImageStart;
  const imageEnd = env.pinterestImageEnd;
  if (!Number.isInteger(imageStart) || !Number.isInteger(imageEnd) || imageStart < 1 || imageEnd < imageStart) {
    throw new Error('Invalid Pinterest image range. Set PINTEREST_IMAGE_START >= 1 and PINTEREST_IMAGE_END >= PINTEREST_IMAGE_START.');
  }
  if (imageEnd - imageStart + 1 < 2 || imageEnd - imageStart + 1 > 5) {
    throw new Error('Pinterest multi-image Pins require a range containing 2 to 5 images. Choose an inclusive range such as 1-3 or 2-5.');
  }

  if (!acquireRunLock()) throw new Error('Another LCN automation run is active. Stop it before running Pinterest-only.');

  try {
    const all = await readListings();
    const calendar = await readCampaignCalendar();
    const tracking = await readSocialTracking();
    const monthNow = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Ho_Chi_Minh', month: 'numeric' }).format(new Date()));
    let batch = await readSocialBatchState();
    if (!/^\\d{4}-\\d{2}$/.test(batch)) {
      const year = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric' }).format(new Date()));
      batch = `${year}-${String(monthNow).padStart(2, '0')}`;
      if (publish) await writeSocialBatchState(batch);
    }
    const getProcessed = (value: string) => new Set(tracking.slice(1)
      .filter(r => r[0] === value && ['POSTED', 'ERROR'].includes(String(r[4] || '').toUpperCase()))
      .map(r => String(r[1])));
    let sectionOrder = calendar.get(Number(batch.slice(5, 7))) || calendar.get(monthNow);
    if (!sectionOrder) throw new Error(`Campaign Calendar has no section plan for batch ${batch}.`);
    let chosenSection = '';
    let eligible: typeof all = [];
    const chooseSection = (sections: string[], processed: Set<string>) => {
      for (const section of sections) {
        const candidates = all.filter(row => eq(row.section, section) && !processed.has(row.id));
        if (candidates.length) return { section, candidates };
      }
      return { section: '', candidates: [] as typeof all };
    };
    let selection = chooseSection(sectionOrder, getProcessed(batch));
    if (!selection.section) {
      const [year, month] = batch.split('-').map(Number);
      const nextBatch = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
      const nextSections = calendar.get(Number(nextBatch.slice(5, 7)));
      if (!nextSections) throw new Error(`Batch ${batch} is complete, but Calendar has no plan for ${nextBatch}.`);
      console.log(`Pinterest campaign batch ${batch} completed. Advancing to ${nextBatch}.`);
      batch = nextBatch;
      if (publish) await writeSocialBatchState(batch);
      sectionOrder = nextSections;
      selection = chooseSection(sectionOrder, getProcessed(batch));
    }
    chosenSection = selection.section;
    eligible = selection.candidates;
    if (!chosenSection || !eligible.length) throw new Error(`No eligible Pinterest listing remains in batch ${batch}.`);
    const row = pick(eligible);
    console.log(`Campaign batch ${batch} | Priority section ${chosenSection} | Selected listing ${row.id} | ${row.title}`);

    // Reuse the saved media/copy for a known failed run. If a previous process
    // stopped while the request was pending, do not risk creating a duplicate.
    const existingRun = db.prepare(
      "SELECT * FROM runs WHERE lower(section)=lower(?) AND listing_id=? AND pinterest_status!='posted' ORDER BY id DESC LIMIT 1",
    ).get(chosenSection, row.id) as any;
    if (existingRun?.pinterest_status === 'pending') {
      throw new Error(`Listing ${row.id} has a Pinterest run left in 'pending' state. The previous request may have reached Pinterest before the process stopped. Check Pinterest manually before retrying to avoid a duplicate Pin.`);
    }

    const listing = await getListing(row.id);
    let images: string[];
    let copy: any;
    let runId: number | undefined;

    if (existingRun?.pinterest_status === 'failed') {
      const saved = JSON.parse(existingRun.content_json);
      images = Array.isArray(saved._selectedImageUrls) && saved._selectedImageUrls.length
        ? saved._selectedImageUrls
        : [existingRun.image_url];
      copy = { ...saved };
      delete copy._selectedImageUrls;
      runId = Number(existingRun.id);
      console.log(`Resuming failed Pinterest attempt from run ${runId} with its originally saved images and copy.`);
    } else {
      const selectedImages: string[] = (listing.images as string[]).slice(imageStart - 1, imageEnd);
      const shuffledImages = shuffle<{ url: string; sourcePosition: number }>(
        selectedImages.map((url: string, index: number) => ({ url, sourcePosition: imageStart + index })),
      );
      images = shuffledImages.map(image => image.url);
      const expectedCount = imageEnd - imageStart + 1;
      if (images.length !== expectedCount) {
        throw new Error(`Listing ${row.id} has only ${listing.images.length} accessible images; configured range ${imageStart}-${imageEnd} requires ${expectedCount} images. No Pin created.`);
      }
      copy = await generateCopy({ ...listing, section: row.section });
      console.log('Randomized Pin image order (source image positions): ' + shuffledImages.map(image => image.sourcePosition).join(', '));
    }

    const description = copy.pinterestDescription;
    const validation = validateCopy(copy);
    const chars = Object.fromEntries(validation.map(item => [
      item.field,
      { characters: item.count, maximum: item.max, valid: item.valid },
    ]));

    console.log(`Images selected: ${images.length}`);
    console.log(`Pinterest title (${copy.pinterestTitle.length}/100): ${copy.pinterestTitle}`);
    console.log(`Pinterest description (${description.length}/350): ${description}`);
    console.log('Exact character validation (spaces, punctuation, hashtags, line breaks and URLs included):');
    console.log(JSON.stringify(chars, null, 2));
    console.log(`Destination: ${listing.url}`);
    console.log(`Pinterest environment: ${isProductionPinterest() ? 'Production' : 'Sandbox'}`);

    if (!publish) {
      console.log('\nPREVIEW ONLY — no Pinterest Pin was created and Google Sheet Status was not changed.');
      console.log(JSON.stringify({
        listingId: row.id,
        section: row.section,
        images,
        content: copy,
        characterCounts: chars,
        boardId: env.pinterestBoard || '(not configured — preview only)',
        boardSectionId: env.pinterestBoardSection || '(not configured — preview only)',
      }, null, 2));
      return;
    }

    const { boardId, sectionId } = target!;
    console.log(`Publishing to Pinterest Board ID: ${boardId}`);
    if (sectionId) console.log(`Publishing to Pinterest Section ID: ${sectionId}`);

    if (runId === undefined) {
      const insertedRun = db.prepare(
        'INSERT INTO runs(listing_id,section,image_url,content_json) VALUES(?,?,?,?)',
      ).run(row.id, row.section, images[0], JSON.stringify({ ...copy, _selectedImageUrls: images }));
      runId = Number(insertedRun.lastInsertRowid);
    } else {
      db.prepare("UPDATE runs SET pinterest_status='pending' WHERE id=?").run(runId);
    }

    const inserted = db.prepare(
      'INSERT INTO pinterest_listing_posts(listing_id,section,status,image_urls_json,content_json) VALUES(?,?,?,?,?)',
    ).run(row.id, row.section, 'pending', JSON.stringify(images), JSON.stringify(copy));
    const pinterestOnlyId = Number(inserted.lastInsertRowid);

    try {
      const pinId = await pinterestMultiImage(images, copy.pinterestTitle, description, listing.url, sectionId);
      db.prepare("UPDATE runs SET pinterest_status='posted',pinterest_post_id=? WHERE id=?").run(pinId, runId);
      db.prepare("UPDATE pinterest_listing_posts SET status='posted',pinterest_pin_id=? WHERE id=?").run(pinId, pinterestOnlyId);
      const markUsed = db.prepare('INSERT OR IGNORE INTO image_usage(listing_id,image_url) VALUES(?,?)');
      for (const usedImage of images) markUsed.run(row.id, usedImage);
      await appendSocialTracking({ batch, listingId: row.id, title: row.title, section: row.section, status: 'POSTED', error: '', createdAt: new Date().toISOString() });
      console.log(`SUCCESS: Pinterest multi-image Pin created. Pin ID: ${pinId}`);
      console.log(`Recorded ${row.id} as POSTED in SOCIAL_TRACKING for batch ${batch}.`);
      console.log('Facebook and Instagram were not called. Google Sheet Status remains unchanged.');
      console.log('The saved run allows Facebook/Instagram to resume later without reposting this Pinterest Pin.');
    } catch (error) {
      db.prepare("UPDATE runs SET pinterest_status='failed',error=COALESCE(error,'') || ? WHERE id=?").run(`\nPinterest-only: ${String(error)}`, runId);
      db.prepare("UPDATE pinterest_listing_posts SET status='failed',error=? WHERE id=?").run(String(error), pinterestOnlyId);
      throw error;
    }
  } finally {
    releaseRunLock();
  }
}
