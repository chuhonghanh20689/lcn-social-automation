import { env } from '../config.js';
import { db, findIncompleteRun, acquireRunLock, releaseRunLock, RunRow } from '../db.js';
import { readListings, updateStatus, resetSectionStatus } from '../providers/sheets.js';
import { getListing } from '../providers/etsy.js';
import { generateCopy, validateCopy } from './content.js';
import { pinterest, facebook, instagram } from '../providers/publishers.js';
const pick=<T>(items:T[])=>items[Math.floor(Math.random()*items.length)];
const eq=(a:string,b:string)=>a.trim().toLocaleLowerCase()===b.trim().toLocaleLowerCase();

export async function runOne(){
 if(!acquireRunLock()){console.warn('Another scheduler run is active; skipping this tick.');return;}
 try {
  let all=await readListings();
  let sectionRows=all.filter(x=>eq(x.section,env.activeSection));
  if(!sectionRows.length)throw new Error(`No listing found in Section '${env.activeSection}'. Check the Section cells and ACTIVE_SECTION.`);
  // Resume any incomplete publication BEFORE checking/resetting the sheet cycle.
  let incomplete=env.publish ? findIncompleteRun(env.activeSection,sectionRows.map(x=>x.id)) : undefined;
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
  let listing:any, image:string, content:any, runId:number;
  if(incomplete){
   listing=await getListing(row.id); image=incomplete.image_url; content=JSON.parse(incomplete.content_json); runId=incomplete.id;
  } else {
   listing=await getListing(row.id);
   if(!listing.images.length)throw new Error(`Listing ${row.id} has no accessible Etsy images.`);
   let used=(db.prepare('SELECT image_url FROM image_usage WHERE listing_id=?').all(row.id) as {image_url:string}[]).map(x=>x.image_url);
   let candidates=listing.images.filter((x:string)=>!used.includes(x));
   if(!candidates.length){db.prepare('DELETE FROM image_usage WHERE listing_id=?').run(row.id);candidates=listing.images;}
   image=pick(candidates);
   content=await generateCopy({...listing,section:row.section});
   const checks=validateCopy(content); console.log('Exact character counts (spaces/newlines/hashtags/URL included in caption fields):',checks);
   if(!env.publish){
    console.log('PREVIEW ONLY: PUBLISH_ENABLED=false. No social posts sent; Google Sheet Status is unchanged.');
    console.log(JSON.stringify({listingId:row.id,title:listing.title,section:row.section,shareAndSaveUrl:listing.url,image,content,validation:validateCopy(content)},null,2));
    return;
   }
   const inserted=db.prepare('INSERT INTO runs(listing_id,section,image_url,content_json) VALUES(?,?,?,?)').run(row.id,row.section,image,JSON.stringify(content)); runId=Number(inserted.lastInsertRowid);
  }
  const current=db.prepare('SELECT * FROM runs WHERE id=?').get(runId) as RunRow;
  const tasks=[
   {name:'pinterest',status:current.pinterest_status,fn:()=>pinterest(image,content.pinterestTitle,content.pinterestDescription,listing.url)},
   {name:'facebook',status:current.facebook_status,fn:()=>facebook(image,content.facebookCaption)},
   {name:'instagram',status:current.instagram_status,fn:()=>instagram(image,content.instagramCaption)},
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
  if(final.pinterest_status==='posted'&&final.facebook_status==='posted'&&final.instagram_status==='posted'){
   await updateStatus(row.row,'Posted');
   db.prepare('INSERT OR IGNORE INTO image_usage(listing_id,image_url) VALUES(?,?)').run(row.id,image);
   console.log(`All three platforms posted. Sheet row ${row.row} marked Posted.`);
  } else {
   console.error('Listing remains unmarked. Next scheduled run will retry only failed/pending platforms; successful posts will not be duplicated.');
   if(errors.length)throw new Error(errors.join(' | '));
  }
 } finally { releaseRunLock(); }
}
