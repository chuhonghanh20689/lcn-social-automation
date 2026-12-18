import { env } from '../config.js';
import { ensurePinterestAccessToken } from '../pinterest-auth.js';
import * as fs from 'node:fs';
async function jsonRequest(url:string,init:RequestInit){const r=await fetch(url,init);const j=await r.json() as any;if(!r.ok||j.error)throw new Error(`API ${r.status}: ${JSON.stringify(j)}`);return j;}
export async function pinterest(imageUrl:string,title:string,description:string,link:string){
 if(!env.pinterestBoard)throw new Error('Pinterest board ID missing. Run npm run pinterest:boards to verify/create a board for the currently authorized account.');
 const token=await ensurePinterestAccessToken();
 const base=pinterestApiBase();
 const j=await jsonRequest(`${base}/pins`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({board_id:env.pinterestBoard,title,description,link,media_source:{source_type:'image_url',url:imageUrl}})});
 return String(j.id);
}
async function meta(path:string,body:URLSearchParams){return jsonRequest(`https://graph.facebook.com/${env.graphVersion}/${path}`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body});}
export async function facebook(imageUrl:string,caption:string){
 if(!env.metaToken||!env.fbPage)throw new Error('Meta token or Facebook Page ID missing.');
 const j=await meta(`${env.fbPage}/photos`,new URLSearchParams({url:imageUrl,caption,access_token:env.metaToken}));
 return String(j.post_id||j.id);
}
export async function instagram(imageUrl:string,caption:string){
 if(!env.metaToken||!env.igAccount)throw new Error('Meta token or Instagram account ID missing.');
 const created=await meta(`${env.igAccount}/media`,new URLSearchParams({image_url:imageUrl,caption,access_token:env.metaToken}));
 const id=String(created.id); let ready=false;
 for(let i=0;i<18;i++){
  const q=new URLSearchParams({fields:'status_code',access_token:env.metaToken});
  const status=await jsonRequest(`https://graph.facebook.com/${env.graphVersion}/${id}?${q}`,{method:'GET'});
  if(status.status_code==='FINISHED'){ready=true;break;}
  if(status.status_code==='ERROR')throw new Error(`Instagram media processing failed: ${JSON.stringify(status)}`);
  await new Promise(resolve=>setTimeout(resolve,5000));
 }
 if(!ready)throw new Error('Instagram media processing timed out after 90 seconds.');
 const published=await meta(`${env.igAccount}/media_publish`,new URLSearchParams({creation_id:id,access_token:env.metaToken}));
 return String(published.id);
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
export async function pinterestMultiImage(imageUrls:string[],title:string,description:string,link:string){
 if(!env.pinterestBoard)throw new Error('PINTEREST_BOARD_ID is missing. Run npm run pinterest:boards to create/find the Sandbox board.');
 if(imageUrls.length < 2 || imageUrls.length > 5)throw new Error(`Pinterest multi-image Pin requires 2-5 images; received ${imageUrls.length}.`);
 const j=await pinterestRequest('/pins',{method:'POST',body:JSON.stringify({
  board_id:env.pinterestBoard,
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
