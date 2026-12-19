import { createHash } from 'node:crypto';
import { env } from '../config.js';

// Share one in-flight upload across Pinterest, Facebook and Instagram during
// the same scheduler run. Failed requests are evicted so the next scheduled
// attempt can retry instead of reusing a permanently rejected Promise.
const transformedCache = new Map<string, Promise<string>>();

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildLabelSvg(text: string): string {
  const fontSize = env.cloudinaryOverlayFontSize;
  const font = escapeXml(env.cloudinaryOverlayFont);
  const color = `#${env.cloudinaryOverlayTextColor}`;
  const background = `#${env.cloudinaryOverlayBackgroundColor}`;
  const opacity = (env.cloudinaryOverlayBackgroundOpacity / 100).toFixed(3);
  const weight = env.cloudinaryOverlayBold ? 'bold' : 'normal';
  // Keep every glyph on the same SVG baseline. Request lining figures through
  // OpenType where the selected font supports them; never use `dy` to fake
  // numeral alignment because that visibly lifts digits above the text.
  const runs = text.match(/\d+|\D+/g) || [text];
  const tspans = runs.map((run) => {
    const escaped = escapeXml(run);
    const isDigits = /^\d+$/.test(run);
    return isDigits
      ? `<tspan font-variant-numeric="lining-nums" font-feature-settings="'lnum' 1">${escaped}</tspan>`
      : `<tspan>${escaped}</tspan>`;
  }).join('');

  // Approximate Georgia's natural advance width per glyph so the label hugs
  // the text similarly to the previous Cloudinary text-layer + c_mpad output.
  const glyphWidth: Record<string, number> = {
    ' ': 0.26, '!': 0.33, '"': 0.40, '#': 0.58, '$': 0.56, '%': 0.90,
    '&': 0.78, "'": 0.22, '(': 0.34, ')': 0.34, '*': 0.42, '+': 0.58,
    ',': 0.25, '-': 0.34, '.': 0.25, '/': 0.34, ':': 0.29, ';': 0.29,
    '<': 0.58, '=': 0.58, '>': 0.58, '?': 0.47, '@': 0.95, '[': 0.34,
    '\\': 0.34, ']': 0.34, '^': 0.58, '_': 0.50, '`': 0.30, '|': 0.28,
  };
  const textWidth = Math.ceil([...text].reduce((sum, char) => {
    const width = glyphWidth[char] ?? (/\d/.test(char) ? 0.56 : /[A-Z]/.test(char) ? 0.64 : 0.51);
    return sum + width * fontSize;
  }, 0));
  const padX = Math.ceil(textWidth * (env.cloudinaryOverlayPadding / 100));
  const padY = Math.ceil(fontSize * (env.cloudinaryOverlayPadding / 100) * 2);
  const width = textWidth + padX * 2;
  const height = Math.ceil(fontSize * 1.15) + padY * 2;
  const baseline = padY + Math.ceil(fontSize * 0.92);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${background}" fill-opacity="${opacity}"/>`,
    `<text x="${width / 2}" y="${baseline}" text-anchor="middle" fill="${color}" font-family="${font}" font-size="${fontSize}px" font-weight="${weight}" font-kerning="normal">${tspans}</text>`,
    '</svg>',
  ].join('');
}

interface OverlaySpec {
  top?: { svg: string; gravity: 'north'; y: number };
  bottom?: { svg: string; gravity: 'south'; y: number };
}

function overlaySpec(): OverlaySpec {
  const top = env.cloudinaryOverlayTopText.trim();
  const bottom = env.cloudinaryOverlayBottomText.trim();
  return {
    ...(top ? { top: { svg: buildLabelSvg(top), gravity: 'north' as const, y: env.cloudinaryOverlayTopOffset } } : {}),
    ...(bottom ? { bottom: { svg: buildLabelSvg(bottom), gravity: 'south' as const, y: env.cloudinaryOverlayBottomOffset } } : {}),
  };
}

function svgLayer(publicId: string, gravity: 'north' | 'south', y: number): string {
  // Folder separators in Cloudinary overlay IDs are represented by colons.
  return `l_${publicId.replace(/\//g, ':')}/fl_layer_apply,g_${gravity},y_${y}`;
}

function signUploadParams(params: Record<string, string>, apiSecret: string): string {
  const canonical = Object.keys(params)
    .filter((key) => params[key] !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return createHash('sha1').update(canonical + apiSecret, 'utf8').digest('hex');
}

async function downloadSourceImage(sourceUrl: string): Promise<{ bytes: Buffer; contentType: string }> {
  const parsed = new URL(sourceUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('The first selected image must use HTTPS before Cloudinary can process it.');
  }

  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(sourceUrl, {
        headers: {
          accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
          referer: 'https://www.etsy.com/',
        },
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) {
        lastError = `${response.status} ${response.statusText}`;
        if (response.status >= 400 && response.status < 500 && response.status !== 429) break;
      } else {
        const contentType = (response.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
        if (!contentType.toLowerCase().startsWith('image/')) {
          throw new Error(`The selected Etsy URL did not return an image (content-type: ${contentType}).`);
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (!bytes.length) throw new Error('The selected Etsy image downloaded as an empty file.');
        return { bytes, contentType };
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt === 3) break;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1200));
  }
  throw new Error(`Could not download the original Etsy image after retries (${lastError}).`);
}

async function uploadSvgOverlay(svg: string): Promise<string> {
  const key = createHash('sha256').update(svg).digest('hex').slice(0, 32);
  const publicId = `lcn-social-overlays/labels/${key}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signedParams = { public_id: publicId, timestamp, overwrite: 'true' };
  const signature = signUploadParams(signedParams, env.cloudinaryApiSecret);
  const form = new FormData();
  form.append('file', new Blob([svg], { type: 'image/svg+xml' }), `${key}.svg`);
  form.append('api_key', env.cloudinaryApiKey);
  form.append('timestamp', timestamp);
  form.append('public_id', publicId);
  form.append('overwrite', 'true');
  form.append('signature', signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.cloudinaryCloudName)}/image/upload`,
    { method: 'POST', body: form, signal: AbortSignal.timeout(60000) },
  );
  const raw = await response.text();
  let result: any;
  try { result = raw ? JSON.parse(raw) : {}; } catch { result = { raw }; }
  if (!response.ok || !result.public_id) {
    throw new Error(`Cloudinary label upload failed (${response.status}): ${result.error?.message || JSON.stringify(result)}`);
  }
  return String(result.public_id);
}

async function uploadTransformedImage(sourceUrl: string, spec: OverlaySpec): Promise<string> {
  if (!env.cloudinaryCloudName || !env.cloudinaryApiKey || !env.cloudinaryApiSecret) {
    throw new Error(
      'Cloudinary text overlay needs CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in the local .env. Add them from Cloudinary Settings > API Keys; do not send the Secret in chat.',
    );
  }

  const { bytes, contentType } = await downloadSourceImage(sourceUrl);
  const transformations: string[] = [];
  if (spec.top) {
    const publicId = await uploadSvgOverlay(spec.top.svg);
    transformations.push(svgLayer(publicId, spec.top.gravity, spec.top.y));
  }
  if (spec.bottom) {
    const publicId = await uploadSvgOverlay(spec.bottom.svg);
    transformations.push(svgLayer(publicId, spec.bottom.gravity, spec.bottom.y));
  }
  const transformation = transformations.join('/');
  const key = createHash('sha256')
    .update(sourceUrl)
    .update('\n')
    .update(JSON.stringify(spec))
    .digest('hex')
    .slice(0, 32);
  const publicId = `lcn-social-overlays/${key}`;
  const timestamp = String(Math.floor(Date.now() / 1000));

  // Use Cloudinary's eager transformation rather than image/fetch or an
  // incoming transformation. The API returns the exact derived secure_url;
  // this URL is then publicly fetchable by all three social platforms.
  const signedParams = {
    eager: transformation,
    public_id: publicId,
    timestamp,
    overwrite: 'true',
  };
  const signature = signUploadParams(signedParams, env.cloudinaryApiSecret);

  const form = new FormData();
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  const extension = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
  form.append('file', new Blob([blobBytes.buffer], { type: contentType }), `lcn-overlay-${key}.${extension}`);
  form.append('api_key', env.cloudinaryApiKey);
  form.append('timestamp', timestamp);
  form.append('public_id', publicId);
  form.append('overwrite', 'true');
  form.append('eager', transformation);
  form.append('signature', signature);

  const uploadResponse = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.cloudinaryCloudName)}/image/upload`,
    { method: 'POST', body: form, signal: AbortSignal.timeout(90000) },
  );
  const raw = await uploadResponse.text();
  let result: any;
  try { result = raw ? JSON.parse(raw) : {}; } catch { result = { raw }; }
  if (!uploadResponse.ok || !result.secure_url) {
    throw new Error(
      `Cloudinary upload failed (${uploadResponse.status}): ${result.error?.message || JSON.stringify(result)}`,
    );
  }

  const transformedUrl = String(result.eager?.[0]?.secure_url || '');
  if (!transformedUrl) {
    throw new Error('Cloudinary uploaded the source image but did not return the eager text-overlay image URL. Check the transformation settings in .env.');
  }

  // Verify the derived URL is public and returns image bytes before handing it
  // to Pinterest/Meta. This catches Cloudinary delivery restrictions early.
  const verify = await fetch(transformedUrl, {
    method: 'GET',
    headers: { accept: 'image/*', 'user-agent': 'Mozilla/5.0 LoveCoatedNailSocialAutomation/1.9.9' },
    signal: AbortSignal.timeout(30000),
  });
  const verifyType = (verify.headers.get('content-type') || '').toLowerCase();
  if (!verify.ok || !verifyType.startsWith('image/')) {
    const detail = await verify.text().catch(() => '');
    throw new Error(`Cloudinary overlay URL is not publicly fetchable (${verify.status}, ${verifyType || 'no content-type'}): ${detail.slice(0, 300)}`);
  }
  // Drain the small verification response so the connection can be reused.
  await verify.arrayBuffer();
  return transformedUrl;
}

/**
 * Adds the configured promotional text to only the first image in the already
 * randomized shared image array. The transformed asset is uploaded to the
 * user's Cloudinary account and returned as a stable public HTTPS URL.
 */
export async function applyFirstImageTextOverlay(imageUrls: string[]): Promise<string[]> {
  if (!imageUrls.length || !env.cloudinaryOverlayEnabled) return [...imageUrls];

  const top = env.cloudinaryOverlayTopText.trim();
  const bottom = env.cloudinaryOverlayBottomText.trim();
  if (!top && !bottom) return [...imageUrls];

  if (!/^[A-Za-z0-9_-]+$/.test(env.cloudinaryCloudName)) {
    throw new Error('CLOUDINARY_CLOUD_NAME contains unsupported characters.');
  }
  if (!/^[0-9A-F]{6}$/.test(env.cloudinaryOverlayTextColor) ||
      !/^[0-9A-F]{6}$/.test(env.cloudinaryOverlayBackgroundColor)) {
    throw new Error('Cloudinary overlay colors must be six-digit hex values, for example 82434A or F8F1E8.');
  }
  if (env.cloudinaryOverlayFontSize < 8 || env.cloudinaryOverlayFontSize > 160) {
    throw new Error('CLOUDINARY_TEXT_FONT_SIZE must be between 8 and 160.');
  }
  if (env.cloudinaryOverlayBackgroundOpacity < 0 || env.cloudinaryOverlayBackgroundOpacity > 100) {
    throw new Error('CLOUDINARY_TEXT_BACKGROUND_OPACITY must be between 0 and 100.');
  }
  if (env.cloudinaryOverlayPadding < 0 || env.cloudinaryOverlayPadding > 100) {
    throw new Error('CLOUDINARY_TEXT_PADDING must be between 0 and 100.');
  }

  const spec = overlaySpec();
  const sourceUrl = imageUrls[0];
  const cacheKey = `${sourceUrl}\n${JSON.stringify(spec)}`;
  let transformed = transformedCache.get(cacheKey);
  if (!transformed) {
    transformed = uploadTransformedImage(sourceUrl, spec);
    transformedCache.set(cacheKey, transformed);
    transformed.catch(() => transformedCache.delete(cacheKey));
  }
  const transformedUrl = await transformed;
  console.log(`Cloudinary text overlay ready for first image: ${transformedUrl}`);
  return [transformedUrl, ...imageUrls.slice(1)];
}
