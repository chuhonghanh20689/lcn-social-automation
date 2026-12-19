import { env } from '../config.js';
import { db, findIncompleteRun, acquireRunLock, releaseRunLock, RunRow } from '../db.js';
import { readListings, updateStatus, resetSectionStatus } from '../providers/sheets.js';
import { getListing } from '../providers/etsy.js';
import { generateCopy, validateCopy } from './content.js';
import { applyFirstImageTextOverlay } from './image-overlay.js';
import { pinterest, pinterestMultiImage, facebook, instagram } from '../providers/publishers.js';
const pick=<T>(items:T[])=>items[Math.floor(Math.random()*items.length)];
const eq=(a:string,b:string)=>a.trim().toLocaleLowerCase()===b.trim().toLocaleLowerCase();
const shuffle=<T>(items:T[]):T[]=>{const out=[...items];for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;};

export async function runOne(){
 if(!acquireRunLock()){console.warn('Another scheduler run is active; skipping this tick.');return;}
 try {
  const metaExpired = env.metaUserTokenExpiresAt > 0 && env.metaUserTokenExpiresAt <= Date.now();
  if (metaExpired) console.warn('META USER TOKEN EXPIRED: Facebook and Instagram are paused; Pinterest will continue.');
  let all=await readListings();
  let sectionRows=all.filter(x=>eq(x.section,env.activeSection));
  if(!sectionRows.length)throw new Error(`No listing found in Section '${env.activeSection}'. Check the Section cells and ACTIVE_SECTION.`);
  // Resume any incomplete publication BEFORE checking/resetting the sheet cycle.
  let incomplete=env.publish ? findIncompleteRun(env.activeSection,sectionRows.map(x=>x.id),!metaExpired) : undefined;
  let row= incomplete ? sectionRows.find(x=>x.id===incomplete!.listing_id) : undefined;
  if(!row){
   let pending=sectionRows.filter(x=>!eq(x.status,'Posted'));
   if(!pending.length){
    console.log(`Section '${env.activeSection}' is exhausted. Resetting Status for this section only.`);
    await resetSectionStatus(env.activeSection);
    all=await readListings(); sectionRows=all.filter(x=>eq(x.section,env.activeSection));
    pending=sectionRows.filter(x=>!eq(x.status,'Posted'));
   }
   if(!pending.length)throw new Error(`No eligible listing remains in '${env.activeSection}'.`);
   row=pick(pending);
  }
  console.log(`${incomplete?'Resuming':'Selected'} listing ${row.id}: ${row.title} [${env.activeSection}]`);
  let listing:any, image:string, imageUrls:string[], content:any, runId:number;
  if(incomplete){
   listing=await getListing(row.id);
   const saved=JSON.parse(incomplete.content_json);
   imageUrls=Array.isArray(saved._selectedImageUrls)&&saved._selectedImageUrls.length?saved._selectedImageUrls:[incomplete.image_url];
   content=saved; delete content._selectedImageUrls;
   image=incomplete.image_url; runId=incomplete.id;
   if(imageUrls.length===1)console.warn('Resuming a legacy one-image run; it will finish with its originally saved image to avoid changing an in-progress post.');
  } else {
   listing=await getListing(row.id);
   const start=env.pinterestImageStart, end=env.pinterestImageEnd;
   if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start||end-start+1<2||end-start+1>5)
    throw new Error('Invalid shared image range. Set PINTEREST_IMAGE_START and PINTEREST_IMAGE_END to an inclusive range of 2-5 images, e.g. 1 and 4.');
   const selected=(listing.images as string[]).slice(start-1,end);
   if(selected.length!==end-start+1)throw new Error(`Listing ${row.id} has ${listing.images.length} image(s), but the shared image range ${start}-${end} requires ${end-start+1}. No posts were sent.`);
   imageUrls=shuffle(selected);
   image=imageUrls[0];
   content=await generateCopy({...listing,section:row.section});
   const checks=validateCopy(content); console.log('Exact character counts (spaces/newlines/hashtags/URL included in caption fields):',checks);
   if(!env.publish){
    console.log('PREVIEW ONLY: PUBLISH_ENABLED=false. Preparing the first-image text overlay for visual verification; no social posts sent and Google Sheet Status is unchanged.');
    const previewImageUrls = await applyFirstImageTextOverlay(imageUrls);
    console.log(JSON.stringify({listingId:row.id,title:listing.title,section:row.section,shareAndSaveUrl:listing.url,imageUrls:previewImageUrls,originalImageUrls:imageUrls,content,validation:validateCopy(content)},null,2));
    return;
   }
   const inserted=db.prepare('INSERT INTO runs(listing_id,section,image_url,content_json) VALUES(?,?,?,?)').run(row.id,row.section,image,JSON.stringify({...content,_selectedImageUrls:imageUrls})); runId=Number(inserted.lastInsertRowid);
  }
  const current=db.prepare('SELECT * FROM runs WHERE id=?').get(runId) as RunRow;
  const tasks=[
   {name:'pinterest',status:current.pinterest_status,fn:()=>imageUrls.length===1?pinterest(imageUrls[0],content.pinterestTitle,content.pinterestDescription,listing.url):pinterestMultiImage(imageUrls,content.pinterestTitle,content.pinterestDescription,listing.url,env.pinterestBoardSection)},
   ...(!metaExpired ? [
    {name:'facebook' as const,status:current.facebook_status,fn:()=>facebook(imageUrls,content.facebookCaption)},
    {name:'instagram' as const,status:current.instagram_status,fn:()=>instagram(imageUrls,content.instagramCaption)},
   ] : []),
  ] as const;
  const errors:string[]=[];
  for(const task of tasks){
   if(task.status==='posted'){console.log(`${task.name}: already posted; skipping duplicate.`);continue;}
   try{
    db.prepare(`UPDATE runs SET ${task.name}_status='pending' WHERE id=?`).run(runId);
    const postId=await task.fn();
    db.prepare(`UPDATE runs SET ${task.name}_status='posted',${task.name}_post_id=? WHERE id=?`).run(postId,runId);
    console.log(`${task.name} posted: ${postId}`);
   }catch(e){const message=String(e);errors.push(`${task.name}: ${message}`);db.prepare(`UPDATE runs SET ${task.name}_status='failed',error=COALESCE(error,'') || ? WHERE id=?`).run(`\n${task.name}: ${message}`,runId);console.error(`${task.name} failed: ${message}`);}
  }
  const final=db.prepare('SELECT pinterest_status,facebook_status,instagram_status FROM runs WHERE id=?').get(runId) as any;
  if(final.pinterest_status==='posted'&&(metaExpired||(final.facebook_status==='posted'&&final.instagram_status==='posted'))){
   await updateStatus(row.row,'Posted');
   const markUsed=db.prepare('INSERT OR IGNORE INTO image_usage(listing_id,image_url) VALUES(?,?)');
   for(const usedImage of imageUrls)markUsed.run(row.id,usedImage);
   console.log(metaExpired ? `Pinterest posted; Meta paused because its recorded user token expired. Sheet row ${row.row} marked Posted; pending Meta posts remain recoverable after re-authorization.` : `All three platforms posted. Sheet row ${row.row} marked Posted.`);
  } else {
   console.error('Listing remains unmarked. Next scheduled run will retry only failed/pending platforms; successful posts will not be duplicated.');
   if(errors.length)throw new Error(errors.join(' | '));
  }
 } finally { releaseRunLock(); }
}
