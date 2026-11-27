const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/jxl': 'jxl',
  'image/x-icon': 'ico',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/ogg': 'ogv',
};
export const signatureOnly = (mime: string) =>
  mime.startsWith('video/') ||
  ['image/tiff', 'image/heic', 'image/heif', 'image/jxl'].includes(mime);
export const extensionFor = (mime: string) => MIME_EXT[mime] || 'bin';
export function sniffMime(bytes: Uint8Array, header = ''): string | undefined {
  const ascii = (start: number, n: number) => String.fromCharCode(...bytes.slice(start, start + n));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(0, 4) === 'II\x2a\x00' || ascii(0, 4) === 'MM\x00\x2a') return 'image/tiff';
  if (ascii(0, 4) === '\x00\x00\x01\x00') return 'image/x-icon';
  if ((bytes[0] === 0xff && bytes[1] === 0x0a) || ascii(4, 8) === 'JXL \r\n\x87\n')
    return 'image/jxl';
  if (ascii(0, 2) === 'BM') return 'image/bmp';
  if (ascii(4, 4) === 'ftyp' && /avif|avis/.test(ascii(8, 32))) return 'image/avif';
  if (ascii(4, 4) === 'ftyp') {
    const brands = ascii(8, 64);
    if (/heic|heix|hevc|hevx/.test(brands)) return 'image/heic';
    if (/mif1|msf1/.test(brands)) return 'image/heif';
    if (brands.startsWith('qt  ')) return 'video/quicktime';
    if (/isom|iso2|mp41|mp42|avc1|M4V /.test(brands)) return 'video/mp4';
  }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'AVI ') return 'video/x-msvideo';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    if (ascii(0, bytes.length).includes('webm')) return 'video/webm';
    if (ascii(0, bytes.length).includes('matroska')) return 'video/x-matroska';
  }
  if (ascii(0, 4) === 'OggS' && ascii(0, bytes.length).includes('theora')) return 'video/ogg';
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  const text = new TextDecoder().decode(bytes.slice(0, 2048)).trim();
  if ((header.includes('svg') || /<svg[\s>]/i.test(text)) && /<svg[\s>]/i.test(text))
    return 'image/svg+xml';
  return;
}
export async function readBounded(response: Response, maxBytes: number) {
  const length = Number(response.headers.get('content-length'));
  if (length > maxBytes) throw new Error('Resource exceeds configured byte limit');
  if (!response.body) throw new Error('Empty resource body');
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error('Resource exceeds configured byte limit');
      chunks.push(new Uint8Array(value));
    }
  } catch (e) {
    await reader.cancel();
    throw e;
  }
  return new Blob(chunks);
}
export async function blobToText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') {
    return blob.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}
export function sanitizeSvg(text: string): { text: string; modified: boolean } {
  try {
    const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (xml.querySelector('parsererror') || xml.documentElement?.localName !== 'svg') {
      return { text, modified: false };
    }
    let modified = false;
    const dangerousElements = xml.querySelectorAll(
      'script,foreignObject,animate,set,animateTransform,animateMotion',
    );
    if (dangerousElements.length > 0) {
      dangerousElements.forEach((el) => el.remove());
      modified = true;
    }
    for (const el of xml.querySelectorAll('*')) {
      for (const a of [...el.attributes]) {
        if (/^on/i.test(a.name) || /javascript:/i.test(a.value)) {
          el.removeAttribute(a.name);
          modified = true;
        } else if (['href', 'xlink:href'].includes(a.name) && !/^(#|data:image\/)/i.test(a.value)) {
          el.removeAttribute(a.name);
          modified = true;
        } else if (a.name === 'style') {
          if (
            /@import/i.test(a.value) ||
            [...a.value.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].some(
              (m) => !m[1]!.startsWith('#') && !m[1]!.startsWith('data:image/'),
            )
          ) {
            el.removeAttribute(a.name);
            modified = true;
          }
        }
      }
    }
    for (const el of xml.querySelectorAll('style')) {
      if (/@import|url\(\s*["']?(?!#|data:image\/)/i.test(el.textContent || '')) {
        el.remove();
        modified = true;
      }
    }
    if (modified) {
      return { text: new XMLSerializer().serializeToString(xml), modified: true };
    }
    return { text, modified: false };
  } catch {
    return { text, modified: false };
  }
}
export async function verifyImageBlob(
  blob: Blob,
  mime: string,
): Promise<{ width: number; height: number }> {
  if (signatureOnly(mime) || !mime.startsWith('image/')) return { width: 0, height: 0 };
  if (mime === 'image/svg+xml') {
    const text = await blobToText(blob);
    const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (
      xml.querySelector('parsererror') ||
      xml.documentElement.localName !== 'svg' ||
      xml.querySelector('script,foreignObject,animate,set,animateTransform,animateMotion') ||
      [...xml.querySelectorAll('*')].some((el) =>
        [...el.attributes].some(
          (a) =>
            /^on/i.test(a.name) ||
            (a.name === 'style' &&
              (/@import/i.test(a.value) ||
                [...a.value.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].some(
                  (m) => !m[1]!.startsWith('#') && !m[1]!.startsWith('data:image/'),
                ))) ||
            /javascript:/i.test(a.value) ||
            (['href', 'xlink:href'].includes(a.name) && !/^(#|data:image\/)/i.test(a.value)),
        ),
      ) ||
      [...xml.querySelectorAll('style')].some((el) =>
        /@import|url\(\s*["']?(?!#|data:image\/)/i.test(el.textContent || ''),
      )
    )
      throw new Error('Invalid or active SVG is not permitted');
    const root = xml.documentElement;
    const box = (root.getAttribute('viewBox') || '').split(/[ ,]+/).map(Number);
    return {
      width: parseFloat(root.getAttribute('width') || '') || box[2] || 0,
      height: parseFloat(root.getAttribute('height') || '') || box[3] || 0,
    };
  }
  const image = await createImageBitmap(blob);
  const result = { width: image.width, height: image.height };
  image.close();
  if (!result.width || !result.height) throw new Error('Image decode produced no pixels');
  return result;
}
