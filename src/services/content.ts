import { env } from '../config.js';

export type ListingInput = { title:string; description:string; tags:string[]; section:string; url:string };
export type Copy = { pinterestTitle:string; pinterestDescription:string; facebookCaption:string; instagramCaption:string; hashtags:string[] };
export const countChars = (s:string) => s.length; // Counts spaces, punctuation, hashtags and line breaks.

const skip = /shipping|delivery|processing time|return policy|refund|exchange|how to order|ordering instructions|sizing|size chart|application instructions|removal instructions|care instructions|disclaimer|please note|policies|contact us|customs|duties|thank you for supporting|shop here|visit our shop/i;

function decodeEntities(s:string){
 return s
  .replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'")
  .replace(/&lt;/gi,'<').replace(/&gt;/gi,'>')
  .replace(/&nbsp;/gi,' ').replace(/&#x([0-9a-f]+);/gi,(_,h)=>String.fromCodePoint(parseInt(h,16)))
  .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)));
}
function normalize(s:string){
 return decodeEntities(String(s||''))
  .replace(/<[^>]*>/g,' ')
  .replace(/\\n|\\r/g,' ')
  .replace(/[\u2018\u2019]/g,"'")
  .replace(/[\u201c\u201d]/g,'"')
  .replace(/&;/g,'&')
  .replace(/\s+/g,' ')
  .trim();
}
function cleanDescription(s:string){
 return normalize(s)
  .split(/(?<=[.!?])\s+/)
  .filter(x=>x && !skip.test(x) && !/^https?:\/\//i.test(x))
  .join(' ')
  .replace(/(?:#[\w]+[\s,]*)+/g,' ')
  .replace(/\s+/g,' ')
  .trim()
  .slice(0,3000);
}
function makeHashtags(tags:string[], section:string, max=7){
 const priority = [
  ...tags,
  section,
  'press on nails',
  section.toLowerCase().includes('bridal') ? 'bridal nails' : 'luxury nails',
  'handmade nails',
  'nail art'
 ];
 const out:string[]=[];
 for(const item of priority){
  const word=normalize(item).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'');
  if(word && !out.includes('#'+word))out.push('#'+word);
  if(out.length>=max)break;
 }
 return out;
}
function clip(s:string,max:number){
 const text=normalize(s);
 if(text.length<=max)return text;
 let v=text.slice(0,max);
 const cut=Math.max(v.lastIndexOf('. '),v.lastIndexOf('! '),v.lastIndexOf('? '),v.lastIndexOf(' '));
 if(cut>max*.65)v=v.slice(0,cut);
 return v.replace(/[ ,;:.-]+$/,'').trim();
}
function stripHashtags(s:string){return normalize(s).replace(/#[\p{L}\p{N}_]+/gu,' ').replace(/\s+/g,' ').trim();}
function uniqueSentences(s:string){
 const seen=new Set<string>();
 return normalize(s).split(/(?<=[.!?])\s+/).map(x=>x.trim()).filter(x=>{
  if(!x||skip.test(x)||/^https?:\/\//i.test(x))return false;
  const key=x.toLowerCase().replace(/[^a-z0-9]+/g,'');
  if(!key||seen.has(key))return false;
  seen.add(key);return true;
 });
}
function fallbackBody(p:ListingInput, maxBody:number){
 const title=normalize(p.title).replace(/\|/g,',');
 const sentences=uniqueSentences(cleanDescription(p.description));
 // Keep only the most useful product details; never copy the Etsy description wholesale.
 const useful=sentences.filter(x=>/press.?on|nail|bridal|wedding|pearl|ivory|chrome|gel|almond|oval|squoval|glitter|shimmer|handmade|reusable|short|medium|long|floral|gold|silver|pink|white|beige|nude|3d|rhinestone|crystal/i.test(x));
 const chosen=(useful.length?useful:sentences).slice(0,2);
 let body=chosen.join(' ');
 if(!body)body=title;
 // Remove repeated title phrases when the listing description starts by echoing the title.
 if(body.toLowerCase().startsWith(title.toLowerCase()))body=body.slice(title.length).replace(/^[\s:,-]+/,'');
 if(!body)body=title;
 return clip(body,maxBody);
}
function makeShortBody(candidate:string,p:ListingInput,maxBody:number){
 const raw=stripHashtags(candidate)
  .replace(/(?:description|features|details|shop here)\s*[:：-]*/gi,'')
  .replace(/https?:\/\/\S+/gi,'')
  .replace(/\b(?:you&;re|you&amp;re)\b/gi,"you're")
  .replace(/\s+/g,' ').trim();
 const sentences=uniqueSentences(raw);
 const useful=sentences.filter(x=>!/^https?:/i.test(x));
 let body=useful.slice(0,2).join(' ');
 if(!body)body=fallbackBody(p,maxBody);
 // Avoid long AI output and repetitive SEO keyword stuffing.
 return clip(body,maxBody);
}
function appendHashtags(body:string, hs:string[], max:number){
 const suffix=hs.join(' ');
 const sep=suffix?'\n\n':'';
 const safeBody=clip(body,Math.max(0,max-suffix.length-sep.length));
 return suffix?`${safeBody}${sep}${suffix}`:safeBody;
}
function makeTitle(title:string){
 let t=normalize(title).replace(/\|/g,' | ').replace(/\s+/g,' ').trim();
 if(t.length<=100)return t;
 return clip(t,100);
}

async function gemini(p:ListingInput, hs:string[]):Promise<Partial<Copy>|null>{
 if(!env.geminiKey)return null;
 const prompt = `Create concise, platform-specific social copy for one Etsy press-on nail listing. Use only factual details in the listing title, tags and description. Never invent product attributes. Do not copy the listing description. Remove repeated keywords, sales filler, shipping, policies, sizing instructions, shop links and headings.
Return JSON only with exactly these string keys: pinterestTitle, pinterestDescription, facebookCaption, instagramCaption.
Rules:
- pinterestTitle: descriptive search title, max 100 characters including spaces.
- pinterestDescription: 1 or 2 natural sentences, target 150-220 characters BEFORE hashtags. Include product type, 1-2 distinctive design details and bridal/occasion use only if supported.
- facebookCaption: 1-2 natural sentences, target 120-220 characters before hashtags.
- instagramCaption: 1-2 natural, engaging sentences, target 100-170 characters before hashtags.
- Do not put any URL in any field.
- Do not include labels such as DESCRIPTION, FEATURES, DETAILS or Shop here.
- Use plain English and correct apostrophes. No escaped literal newline sequences.
- Include no hashtags; the application adds them and validates exact lengths.
Relevant listing tags: ${p.tags.slice(0,13).join(', ')}
Section: ${p.section}
Listing title: ${normalize(p.title)}
Listing description: ${cleanDescription(p.description).slice(0,1800)}`;
 const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${env.geminiModel}:generateContent?key=${env.geminiKey}`,{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{responseMimeType:'application/json',temperature:0.2}})
 });
 const j=await r.json() as any;
 if(!r.ok)throw new Error(`Gemini ${r.status}: ${JSON.stringify(j)}`);
 const text=j.candidates?.[0]?.content?.parts?.[0]?.text;
 return text?JSON.parse(text):null;
}

export async function generateCopy(p:ListingInput):Promise<Copy>{
 const pinterestTags=makeHashtags(p.tags,p.section,5);
 const socialTags=makeHashtags(p.tags,p.section,7);
 const ai=await gemini(p,pinterestTags);
 const title=makeTitle(ai?.pinterestTitle||p.title);
 const pinBody=makeShortBody(ai?.pinterestDescription||'',p,220);
 const fbBody=makeShortBody(ai?.facebookCaption||'',p,260);
 const igBody=makeShortBody(ai?.instagramCaption||'',p,190);

 const pinterestDescription=appendHashtags(pinBody,pinterestTags,Math.min(350,env.pinDescriptionMax));
 // Facebook Page and Instagram do not have a separate destination-link field.
 // Put the product URL first so the CTA is immediately visible; include it in
 // the character budget before appending the platform caption and hashtags.
 const fbUrlPrefix=`Shop here: ${p.url}\n\n`;
 const igUrlPrefix=`Shop here: ${p.url}\n\n`;
 const facebookCaption=fbUrlPrefix+appendHashtags(fbBody,pinterestTags,Math.max(0,Math.min(env.facebookCaptionMax,700)-fbUrlPrefix.length));
 const instagramCaption=igUrlPrefix+appendHashtags(igBody,socialTags,Math.max(0,Math.min(env.instagramCaptionMax,600)-igUrlPrefix.length));

 const result:Copy={pinterestTitle:title,pinterestDescription,facebookCaption,instagramCaption,hashtags:socialTags};
 validateCopy(result);
 return result;
}

export function validateCopy(c:Copy){
 const specs=[
  ['Pinterest title',c.pinterestTitle,100],
  ['Pinterest description incl. hashtags',c.pinterestDescription,350],
  ['Facebook caption incl. hashtags and Share & Save URL',c.facebookCaption,Math.min(env.facebookCaptionMax,700)],
  ['Instagram caption incl. hashtags and Share & Save URL',c.instagramCaption,600],
 ] as const;
 const result=specs.map(([field,value,max])=>({field,count:countChars(value),max,valid:countChars(value)<=max&&!!value.trim()}));
 const invalid=result.filter(x=>!x.valid);
 if(invalid.length)throw new Error('Content validation failed: '+invalid.map(x=>`${x.field} ${x.count}/${x.max}`).join('; '));
 return result;
}
