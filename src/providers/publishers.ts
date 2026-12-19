import { env } from '../config.js';
import { ensurePinterestAccessToken } from '../pinterest-auth.js';
import * as fs from 'node:fs';
import { applyFirstImageTextOverlay } from '../services/image-overlay.js';
async function jsonRequest(url:string,init:RequestInit){const r=await fetch(url,init);const j=await r.json() as any;if(!r.ok||j.error)throw new Error(`API ${r.status}: ${JSON.stringify(j)}`);return j;}
export async function pinterest(imageUrl:string,title:string,description:string,link:string){
 imageUrl=(await applyFirstImageTextOverlay([imageUrl]))[0];
 if(!env.pinterestBoard)throw new Error('Pinterest board ID missing. Run npm run pinterest:boards and configure PINTEREST_BOARD_ID.');
 if(env.pinterestEnv==='production'&&!env.pinterestBoardSection)throw new Error('PINTEREST_BOARD_SECTION_ID is required in Production. Run npm run pinterest:sections and select the Images section.');
 const token=await ensurePinterestAccessToken();
 const base=pinterestApiBase();
 const j=await jsonRequest(`${base}/pins`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({board_id:env.pinterestBoard,...(env.pinterestBoardSection?{board_section_id:env.pinterestBoardSection}:{}),title,description,link,media_source:{source_type:'image_url',url:imageUrl}})});
 return String(j.id);
}
async function meta(path:string,body:URLSearchParams){
 const response=await fetch(`https://graph.facebook.com/${env.graphVersion}/${path}`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body});
 const raw=await response.text(); let payload:any={}; try{payload=raw?JSON.parse(raw):{};}catch{payload={raw};}
 if(!response.ok||payload.error)throw new Error(`Meta Graph API ${response.status}: ${payload.error?.message||JSON.stringify(payload)}`);
 return payload;
}
function assertPublicImageUrl(imageUrl:string,platform:string){
 let parsed:URL; try{parsed=new URL(imageUrl);}catch{throw new Error(`${platform} image URL is invalid.`);}
 if(parsed.protocol!=='https:')throw new Error(`${platform} requires a publicly fetchable HTTPS image URL.`);
}
export async function facebook(imageUrls:string[],caption:string){
 imageUrls=await applyFirstImageTextOverlay(imageUrls);
 if(!env.metaToken||!env.fbPage)throw new Error('Meta Page access token or Facebook Page ID missing. Run `npm run meta:auth`.');
 if(imageUrls.length<1||imageUrls.length>10)throw new Error(`Facebook photo posts require 1-10 images; received ${imageUrls.length}.`);
 for(const url of imageUrls)assertPublicImageUrl(url,'Facebook');
 if(imageUrls.length===1){
  const j=await meta(`${env.fbPage}/photos`,new URLSearchParams({url:imageUrls[0],caption,published:'true',access_token:env.metaToken}));
  const id=String(j.post_id||j.id||'');
  if(!id)throw new Error(`Facebook returned no post/photo ID: ${JSON.stringify(j)}`);
  return id;
 }
 // Upload each photo unpublished, then publish one Page feed post containing
 // all uploaded photos as an album. This keeps the caption and CTA on one post.
 const uploaded:string[]=[];
 for(const imageUrl of imageUrls){
  const photo=await meta(`${env.fbPage}/photos`,new URLSearchParams({url:imageUrl,published:'false',access_token:env.metaToken}));
  const photoId=String(photo.id||'');
  if(!photoId)throw new Error(`Facebook album photo upload returned no ID: ${JSON.stringify(photo)}`);
  uploaded.push(photoId);
 }
 const body=new URLSearchParams({message:caption,access_token:env.metaToken});
 uploaded.forEach((mediaId,index)=>body.set(`attached_media[${index}]`,JSON.stringify({media_fbid:mediaId})));
 const post=await meta(`${env.fbPage}/feed`,body);
 const postId=String(post.id||'');
 if(!postId)throw new Error(`Facebook album publish returned no post ID: ${JSON.stringify(post)}`);
 return postId;
}

async function waitForInstagramContainer(id:string):Promise<void>{
 let lastStatus:any={};
 for(let i=0;i<24;i++){
  const q=new URLSearchParams({fields:'status_code,status',access_token:env.metaToken});
  const status=await jsonRequest(`https://graph.facebook.com/${env.graphVersion}/${id}?${q}`,{method:'GET'});
  lastStatus=status;
  if(status.status_code==='FINISHED')return;
  if(status.status_code==='ERROR')throw new Error(`Instagram media processing failed: ${status.status||JSON.stringify(status)}`);
  await new Promise(resolve=>setTimeout(resolve,5000));
 }
 throw new Error(`Instagram media processing timed out after 120 seconds: ${JSON.stringify(lastStatus)}`);
}

export async function instagram(imageUrls:string[],caption:string){
 imageUrls=await applyFirstImageTextOverlay(imageUrls);
 if(!env.metaToken||!env.igAccount)throw new Error('Meta Page access token or Instagram Professional account ID missing. Run `npm run meta:auth`.');
 if(imageUrls.length<1||imageUrls.length>10)throw new Error(`Instagram posts require 1-10 images; received ${imageUrls.length}.`);
 for(const url of imageUrls)assertPublicImageUrl(url,'Instagram');
 if(imageUrls.length===1){
  const created=await meta(`${env.igAccount}/media`,new URLSearchParams({image_url:imageUrls[0],caption,access_token:env.metaToken}));
  const id=String(created.id||'');
  if(!id)throw new Error(`Instagram returned no media container ID: ${JSON.stringify(created)}`);
  await waitForInstagramContainer(id);
  const published=await meta(`${env.igAccount}/media_publish`,new URLSearchParams({creation_id:id,access_token:env.metaToken}));
  const publishedId=String(published.id||'');
  if(!publishedId)throw new Error(`Instagram returned no published media ID: ${JSON.stringify(published)}`);
  return publishedId;
 }
 // Instagram carousel: create one unpublished child container per image,
 // then create and publish a parent CAROUSEL container with the caption.
 const childIds:string[]=[];
 for(const imageUrl of imageUrls){
  const child=await meta(`${env.igAccount}/media`,new URLSearchParams({image_url:imageUrl,is_carousel_item:'true',access_token:env.metaToken}));
  const childId=String(child.id||'');
  if(!childId)throw new Error(`Instagram carousel child creation returned no ID: ${JSON.stringify(child)}`);
  await waitForInstagramContainer(childId);
  childIds.push(childId);
 }
 const parent=await meta(`${env.igAccount}/media`,new URLSearchParams({media_type:'CAROUSEL',children:childIds.join(','),caption,access_token:env.metaToken}));
 const parentId=String(parent.id||'');
 if(!parentId)throw new Error(`Instagram carousel parent creation returned no ID: ${JSON.stringify(parent)}`);
 await waitForInstagramContainer(parentId);
 const published=await meta(`${env.igAccount}/media_publish`,new URLSearchParams({creation_id:parentId,access_token:env.metaToken}));
 const publishedId=String(published.id||'');
 if(!publishedId)throw new Error(`Instagram carousel publish returned no media ID: ${JSON.stringify(published)}`);
 return publishedId;
}


function pinterestApiBase(){
 return (process.env.PINTEREST_ENV || 'sandbox').trim().toLowerCase()==='sandbox'
  ? 'https://api-sandbox.pinterest.com/v5'
  : 'https://api.pinterest.com/v5';
}
async function pinterestRequest(path:string,init:RequestInit={}){
 const accessToken=await ensurePinterestAccessToken();
 const url=path.startsWith('http')?path:`${pinterestApiBase()}${path}`;
 const headers={authorization:`Bearer ${accessToken}`,accept:'application/json','content-type':'application/json',...(init.headers||{})};
 let attempt=0;
 while(true){
  const r=await fetch(url,{...init,headers});
  const raw=await r.text(); let j:any={}; try{j=raw?JSON.parse(raw):{};}catch{j={raw};}
  if(r.ok&&!j.error)return j;
  if(r.status===429&&attempt<4){
   const retryHeader=Number(r.headers.get('retry-after')||0);
   const delay=retryHeader>0?retryHeader*1000:[5000,10000,20000,40000][attempt];
   console.warn(`Pinterest rate limited (429). Retry ${attempt+1}/4 after ${delay}ms.`);
   await new Promise(resolve=>setTimeout(resolve,delay)); attempt++; continue;
  }
  throw new Error(`Pinterest API ${r.status}: ${JSON.stringify(j)}`);
 }
}
export async function pinterestMultiImage(imageUrls:string[],title:string,description:string,link:string,boardSectionId:string=''){
 imageUrls=await applyFirstImageTextOverlay(imageUrls);
 if(!env.pinterestBoard)throw new Error('PINTEREST_BOARD_ID is missing. Run npm run pinterest:boards and configure the target Board.');
 if(env.pinterestEnv==='production'&&!boardSectionId)throw new Error('PINTEREST_BOARD_SECTION_ID is required in Production. Run npm run pinterest:sections and select the Images section.');
 if(imageUrls.length < 2 || imageUrls.length > 5)throw new Error(`Pinterest multi-image Pin requires 2-5 images; received ${imageUrls.length}.`);
 const j=await pinterestRequest('/pins',{method:'POST',body:JSON.stringify({
  board_id:env.pinterestBoard,
  ...(boardSectionId?{board_section_id:boardSectionId}:{}),
  title:title.slice(0,100),
  description:description.slice(0,800),
  link,
  media_source:{source_type:'multiple_image_urls',items:imageUrls.map(url=>({url}))}
 })});
 return String(j.id);
}
export async function getPinterestAccount(){
 return pinterestRequest('/user_account',{method:'GET'});
}
export async function listPinterestBoards(){
 const all:any[]=[]; let bookmark:string|undefined; const seen=new Set<string>(); let page=0;
 do {
  const url=new URL(`${pinterestApiBase()}/boards`);
  url.searchParams.set('page_size','250');
  if(bookmark)url.searchParams.set('bookmark',bookmark);
  const j=await pinterestRequest(url.toString(),{method:'GET'});
  all.push(...(j.items||[]));
  const next=String(j.bookmark||'');
  if(!next||seen.has(next))break;
  seen.add(next); bookmark=next; page++;
  if(page>=100)throw new Error('Pinterest board pagination exceeded 100 pages; stopping to avoid an infinite loop.');
 } while(bookmark);
 return all.map(b=>({id:String(b.id),name:String(b.name||''),privacy:String(b.privacy||''),description:String(b.description||'')}));
}

export type PinterestBoardSection = { id: string; name: string };
export async function listPinterestBoardSections(boardId: string): Promise<PinterestBoardSection[]> {
 if(!/^\d+$/.test(boardId)) throw new Error(`Invalid Pinterest Board ID: ${boardId}`);
 const all:any[]=[]; let bookmark:string|undefined; const seen=new Set<string>(); let page=0;
 do {
  const url=new URL(`${pinterestApiBase()}/boards/${encodeURIComponent(boardId)}/sections`);
  url.searchParams.set('page_size','250');
  if(bookmark)url.searchParams.set('bookmark',bookmark);
  const j=await pinterestRequest(url.toString(),{method:'GET'});
  all.push(...(j.items||[]));
  const next=String(j.bookmark||'');
  if(!next||seen.has(next))break;
  seen.add(next); bookmark=next; page++;
  if(page>=100)throw new Error('Pinterest section pagination exceeded 100 pages; stopping to avoid an infinite loop.');
 } while(bookmark);
 return all.map(section=>({id:String(section.id),name:String(section.name||'')}));
}

function persistEnvValue(key:string,value:string){
 const path='.env';
 let content=fs.existsSync(path)?fs.readFileSync(path,'utf8'):'';
 const line=new RegExp(`^${key}=.*$`,'m');
 if(line.test(content))content=content.replace(line,`${key}=${value}`);
 else content+=(content.endsWith('\n')||!content? '' : '\n')+`${key}=${value}\n`;
 fs.writeFileSync(path,content,{encoding:'utf8'});
}
export async function ensurePinterestSandboxBoard(){
 const configured=env.pinterestBoard.trim();
 if(configured){
  console.log(`Using configured Pinterest board ID: ${configured}`);
  return configured;
 }
 const boardName='LCN Automation Sandbox';
 const boards=await listPinterestBoards();
 const existing=boards.find(b=>b.name.toLowerCase()===boardName.toLowerCase());
 if(existing){
  persistEnvValue('PINTEREST_BOARD_ID',existing.id);
  env.pinterestBoard=existing.id;
  console.log(`Found existing Sandbox board "${existing.name}". Saved its ID to .env.`);
  return existing.id;
 }
 const created=await pinterestRequest('/boards',{method:'POST',body:JSON.stringify({
  name:boardName,
  description:'Private testing board for Love Coated Nail social automation.',
  privacy:'SECRET'
 })});
 const id=String(created.id||'');
 if(!id)throw new Error(`Pinterest created a board but returned no ID: ${JSON.stringify(created)}`);
 persistEnvValue('PINTEREST_BOARD_ID',id);
 env.pinterestBoard=id;
 console.log(`Created Sandbox board "${boardName}" and saved its ID to .env.`);
 return id;
}
