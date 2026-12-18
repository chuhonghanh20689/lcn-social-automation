
import { env } from './config.js';
import { db, acquireRunLock, releaseRunLock } from './db.js';
import { readListings } from './providers/sheets.js';
import { getListing } from './providers/etsy.js';
import { generateCopy, validateCopy } from './services/content.js';
import { pinterestMultiImage, listPinterestBoards, ensurePinterestSandboxBoard } from './providers/publishers.js';

const eq=(a:string,b:string)=>a.trim().toLocaleLowerCase()===b.trim().toLocaleLowerCase();
const pick=<T>(items:T[])=>items[Math.floor(Math.random()*items.length)];

// Randomize only the images inside the configured inclusive Etsy image range.
// Fisher-Yates produces a shuffled copy and never mutates the listing's source array.
function shuffle<T>(items:T[]):T[]{
 const result=[...items];
 for(let i=result.length-1;i>0;i--){
  const j=Math.floor(Math.random()*(i+1));
  [result[i],result[j]]=[result[j],result[i]];
 }
 return result;
}

function requireBase(){
 const missing:string[]=[];
 for(const [key,value] of Object.entries({
  GOOGLE_SHEET_ID:env.sheetId,GOOGLE_CLIENT_ID:env.googleClientId,GOOGLE_CLIENT_SECRET:env.googleClientSecret,GOOGLE_REFRESH_TOKEN:env.googleRefreshToken,
  ETSY_API_KEYSTRING:env.etsyKey,ETSY_API_SHARED_SECRET:env.etsySecret,ETSY_ACCESS_TOKEN:env.etsyAccess,ETSY_REFRESH_TOKEN:env.etsyRefresh,
  ACTIVE_SECTION:env.activeSection
 }))if(!value)missing.push(key);
 if(missing.length)throw new Error('Missing required configuration: '+missing.join(', '));
}

export async function showBoards(){
 if(!env.pinterestToken)throw new Error('Add PINTEREST_ACCESS_TOKEN to .env first.');
 const boards=await listPinterestBoards();
 console.log(`Pinterest Sandbox boards found: ${boards.length}`);
 for(const b of boards)console.log(`${b.name} | ID: ${b.id} | privacy: ${b.privacy}`);
 if(!env.pinterestBoard){
  console.log('No PINTEREST_BOARD_ID configured. Creating or reusing the LCN Automation Sandbox board...');
  await ensurePinterestSandboxBoard();
 }
}

export async function runPinterestOnly(publish:boolean){
 requireBase();
 if(!env.pinterestToken)throw new Error('PINTEREST_ACCESS_TOKEN is missing.');
 if(publish&&!env.pinterestBoard){
  console.log('No Sandbox board ID configured. Creating or reusing the LCN Automation Sandbox board...');
  await ensurePinterestSandboxBoard();
 }
 const imageStart=env.pinterestImageStart;
 const imageEnd=env.pinterestImageEnd;
 if(!Number.isInteger(imageStart)||!Number.isInteger(imageEnd)||imageStart<1||imageEnd<imageStart){
  throw new Error('Invalid Pinterest image range. Set PINTEREST_IMAGE_START >= 1, PINTEREST_IMAGE_END >= PINTEREST_IMAGE_START, the listing image count is checked after Etsy data is loaded.');
 }
 if(imageEnd-imageStart+1<2||imageEnd-imageStart+1>5){
  throw new Error('Pinterest multi-image Pins require a range containing 2 to 5 images. Choose an inclusive range such as 1-3 or 2-5.');
 }
 if(!acquireRunLock())throw new Error('Another LCN automation run is active. Stop it before running Pinterest.');
 try{
  const all=await readListings();
  const sectionRows=all.filter(x=>eq(x.section,env.activeSection));
  if(!sectionRows.length)throw new Error(`No listing rows found for ACTIVE_SECTION='${env.activeSection}'. Check exact Section spelling in .env.`);
  const pending=sectionRows.filter(x=>!eq(x.status,'Posted'));
  if(!pending.length)throw new Error(`No unposted listing remains in section '${env.activeSection}'. This Pinterest-only command will not reset the shared Status column.`);
  const alreadyPosted=new Set((db.prepare("SELECT DISTINCT listing_id FROM pinterest_listing_posts WHERE lower(section)=lower(?) AND status='posted'").all(env.activeSection) as {listing_id:string}[]).map(x=>x.listing_id));
  const eligible=pending.filter(x=>!alreadyPosted.has(x.id));
  if(!eligible.length)throw new Error(`All currently unposted listings in '${env.activeSection}' already have a successful Pinterest Pin recorded in SQLite. No duplicate Pin created.`);
  const row=pick(eligible);
  console.log(`Selected listing ${row.id} | ${row.title} | Section: ${row.section}`);
  const listing=await getListing(row.id);
  const selectedImages=listing.images.slice(imageStart-1,imageEnd);
  const shuffledImages=shuffle(selectedImages.map((url,index)=>({url,sourcePosition:imageStart+index})));
  const images=shuffledImages.map(image=>image.url);
  const expectedCount=imageEnd-imageStart+1;
  if(images.length!==expectedCount)throw new Error(`Listing ${row.id} has only ${listing.images.length} accessible images; configured range ${imageStart}-${imageEnd} requires ${expectedCount} images. No Pin created.`);
  const copy=await generateCopy({...listing,section:row.section});
  const description=copy.pinterestDescription;
  const validation=validateCopy(copy);
  const chars=Object.fromEntries(validation.map(x=>[x.field,{characters:x.count,maximum:x.max,valid:x.valid}]));
  console.log(`Images selected from Etsy range ${imageStart}-${imageEnd}: ${images.length}`);
  console.log('Randomized Pin image order (source image positions): '+shuffledImages.map(image=>image.sourcePosition).join(', '));
  console.log(`Pinterest title (${copy.pinterestTitle.length}/100): ${copy.pinterestTitle}`);
  console.log(`Pinterest description (${description.length}/350): ${description}`);
  console.log('Exact character validation (spaces, punctuation, hashtags, line breaks and URLs included):');
  console.log(JSON.stringify(chars,null,2));
  console.log(`Destination: ${listing.url}`);
  if(!publish){
   console.log('\nPREVIEW ONLY — no Pinterest Pin was created and Google Sheet Status was not changed.');
   console.log(JSON.stringify({listingId:row.id,section:row.section,images,content:copy,characterCounts:chars,boardId:env.pinterestBoard||'(not configured)'},null,2));
   return;
  }
  const inserted=db.prepare("INSERT INTO pinterest_listing_posts(listing_id,section,status,image_urls_json,content_json) VALUES(?,?,?,?,?)").run(row.id,row.section,'pending',JSON.stringify(images),JSON.stringify(copy));
  const runId=Number(inserted.lastInsertRowid);
  try{
   const pinId=await pinterestMultiImage(images,copy.pinterestTitle,description,listing.url);
   db.prepare("UPDATE pinterest_listing_posts SET status='posted',pinterest_pin_id=? WHERE id=?").run(pinId,runId);
   console.log(`SUCCESS: Pinterest multi-image Pin created. Pin ID: ${pinId}`);
   console.log('Google Sheet Status remains unchanged because Facebook and Instagram have not been published yet.');
  }catch(e){
   db.prepare("UPDATE pinterest_listing_posts SET status='failed',error=? WHERE id=?").run(String(e),runId);
   throw e;
  }
 }finally{releaseRunLock();}
}
