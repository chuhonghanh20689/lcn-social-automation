import { env } from './config.js';
import { db, acquireRunLock, releaseRunLock } from './db.js';
import { readListings } from './providers/sheets.js';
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
    GOOGLE_CLIENT_ID: env.googleClientId,
    GOOGLE_CLIENT_SECRET: env.googleClientSecret,
    GOOGLE_REFRESH_TOKEN: env.googleRefreshToken,
    ETSY_API_KEYSTRING: env.etsyKey,
    ETSY_API_SHARED_SECRET: env.etsySecret,
    ETSY_ACCESS_TOKEN: env.etsyAccess,
    ETSY_REFRESH_TOKEN: env.etsyRefresh,
    ACTIVE_SECTION: env.activeSection,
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
  assertPinterestEnvironment();
  requireBase();
  await ensurePinterestAccessToken();

  // Resolve the target Board before doing any listing/content work. Production
  // is strictly read-only here: it will never create a Board implicitly.
  const target = publish ? await requirePublishingTarget() : null;
  if (publish && isProductionPinterest()) {
    const sections = await listPinterestBoardSections(target!.boardId);
    if (!sections.some(section => section.id === target!.sectionId)) {
      throw new Error(`PINTEREST_BOARD_SECTION_ID=${target!.sectionId} does not belong to PINTEREST_BOARD_ID=${target!.boardId}. Run npm run pinterest:sections and select the Images section. No Pin was created.`);
    }
  }

  const imageStart = env.pinterestImageStart;
  const imageEnd = env.pinterestImageEnd;
  if (
    !Number.isInteger(imageStart) ||
    !Number.isInteger(imageEnd) ||
    imageStart < 1 ||
    imageEnd < imageStart
  ) {
    throw new Error(
      'Invalid Pinterest image range. Set PINTEREST_IMAGE_START >= 1 and PINTEREST_IMAGE_END >= PINTEREST_IMAGE_START. The listing image count is checked after Etsy data is loaded.',
    );
  }
  if (imageEnd - imageStart + 1 < 2 || imageEnd - imageStart + 1 > 5) {
    throw new Error(
      'Pinterest multi-image Pins require a range containing 2 to 5 images. Choose an inclusive range such as 1-3 or 2-5.',
    );
  }

  if (!acquireRunLock()) {
    throw new Error('Another LCN automation run is active. Stop it before running Pinterest.');
  }

  try {
    const all = await readListings();
    const sectionRows = all.filter((row) => eq(row.section, env.activeSection));
    if (!sectionRows.length) {
      throw new Error(
        `No listing rows found for ACTIVE_SECTION='${env.activeSection}'. Check exact Section spelling in .env.`,
      );
    }

    const pending = sectionRows.filter((row) => !eq(row.status, 'Posted'));
    if (!pending.length) {
      throw new Error(
        `No unposted listing remains in section '${env.activeSection}'. This Pinterest-only command will not reset the shared Status column.`,
      );
    }

    const alreadyPosted = new Set(
      (
        db
          .prepare(
            "SELECT DISTINCT listing_id FROM pinterest_listing_posts WHERE lower(section)=lower(?) AND status='posted'",
          )
          .all(env.activeSection) as { listing_id: string }[]
      ).map((row) => row.listing_id),
    );
    const eligible = pending.filter((row) => !alreadyPosted.has(row.id));
    if (!eligible.length) {
      throw new Error(
        `All currently unposted listings in '${env.activeSection}' already have a successful Pinterest Pin recorded in SQLite. No duplicate Pin created.`,
      );
    }

    const row = pick(eligible);
    console.log(`Selected listing ${row.id} | ${row.title} | Section: ${row.section}`);

    const listing = await getListing(row.id);
    // Etsy image URLs are normalized to strings by getListing(); keep the
    // explicit type here so strict TypeScript does not infer unknown/any.
    const selectedImages: string[] = (listing.images as string[]).slice(imageStart - 1, imageEnd);
    const shuffledImages = shuffle<{ url: string; sourcePosition: number }>(
      selectedImages.map((url: string, index: number) => ({
        url,
        sourcePosition: imageStart + index,
      })),
    );
    const images = shuffledImages.map((image) => image.url);
    const expectedCount = imageEnd - imageStart + 1;

    if (images.length !== expectedCount) {
      throw new Error(
        `Listing ${row.id} has only ${listing.images.length} accessible images; configured range ${imageStart}-${imageEnd} requires ${expectedCount} images. No Pin created.`,
      );
    }

    const copy = await generateCopy({ ...listing, section: row.section });
    const description = copy.pinterestDescription;
    const validation = validateCopy(copy);
    const chars = Object.fromEntries(
      validation.map((item) => [
        item.field,
        { characters: item.count, maximum: item.max, valid: item.valid },
      ]),
    );

    console.log(`Images selected from Etsy range ${imageStart}-${imageEnd}: ${images.length}`);
    console.log(
      'Randomized Pin image order (source image positions): ' +
        shuffledImages.map((image) => image.sourcePosition).join(', '),
    );
    console.log(`Pinterest title (${copy.pinterestTitle.length}/100): ${copy.pinterestTitle}`);
    console.log(`Pinterest description (${description.length}/350): ${description}`);
    console.log('Exact character validation (spaces, punctuation, hashtags, line breaks and URLs included):');
    console.log(JSON.stringify(chars, null, 2));
    console.log(`Destination: ${listing.url}`);
    console.log(`Pinterest environment: ${isProductionPinterest() ? 'Production' : 'Sandbox'}`);

    if (!publish) {
      console.log('\nPREVIEW ONLY — no Pinterest Pin was created and Google Sheet Status was not changed.');
      console.log(
        JSON.stringify(
          {
            listingId: row.id,
            section: row.section,
            images,
            content: copy,
            characterCounts: chars,
            boardId: env.pinterestBoard || '(not configured — preview only)',
            boardSectionId: env.pinterestBoardSection || '(not configured — preview only)',
          },
          null,
          2,
        ),
      );
      return;
    }

    const { boardId, sectionId } = target!;
    console.log(`Publishing to Pinterest Board ID: ${boardId}`);
    if (sectionId) console.log(`Publishing to Pinterest Section ID: ${sectionId}`);

    const inserted = db
      .prepare(
        'INSERT INTO pinterest_listing_posts(listing_id,section,status,image_urls_json,content_json) VALUES(?,?,?,?,?)',
      )
      .run(row.id, row.section, 'pending', JSON.stringify(images), JSON.stringify(copy));
    const runId = Number(inserted.lastInsertRowid);

    try {
      const pinId = await pinterestMultiImage(images, copy.pinterestTitle, description, listing.url, sectionId);
      db
        .prepare("UPDATE pinterest_listing_posts SET status='posted',pinterest_pin_id=? WHERE id=?")
        .run(pinId, runId);
      console.log(`SUCCESS: Pinterest multi-image Pin created. Pin ID: ${pinId}`);
      console.log(
        'Google Sheet Status remains unchanged because Facebook and Instagram have not been published yet.',
      );
    } catch (error) {
      db
        .prepare("UPDATE pinterest_listing_posts SET status='failed',error=? WHERE id=?")
        .run(String(error), runId);
      throw error;
    }
  } finally {
    releaseRunLock();
  }
}
