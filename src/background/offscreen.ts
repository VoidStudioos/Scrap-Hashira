import { verifyImageBlob, sanitizeSvg, blobToText } from '../engines/images/verify';
import { db } from '../storage/db';
import { errorText } from '../utils/core';
const urls = new Map<string, string>();
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || msg.target !== 'offscreen') return;
  const run = async () => {
    if (msg.op === 'REVOKE') {
      const url = urls.get(msg.id);
      if (url) URL.revokeObjectURL(url);
      urls.delete(msg.id);
      return true;
    }
    const data = await db.blobs.get(String(msg.hash));
    if (!data) throw new Error('Resource bytes are missing from local storage');
    if (msg.op === 'URL') {
      const old = urls.get(msg.id);
      if (old) URL.revokeObjectURL(old);
      const url = URL.createObjectURL(data.blob);
      urls.set(msg.id, url);
      return url;
    }
    if (msg.op === 'VERIFY') {
      let currentBlob = data.blob;
      if (data.mime === 'image/svg+xml') {
        const text = await blobToText(data.blob);
        const sanitized = sanitizeSvg(text);
        if (sanitized.modified) {
          currentBlob = new Blob([sanitized.text], { type: 'image/svg+xml' });
          await db.blobs.put({
            hash: data.hash,
            blob: currentBlob,
            mime: data.mime,
            size: currentBlob.size,
          });
        }
      }
      const verified = await verifyImageBlob(currentBlob, data.mime);
      return { ...verified, size: currentBlob.size };
    }
    throw new Error('Unknown resource processor operation');
  };
  void run()
    .then((data) => respond({ ok: true, data }))
    .catch((error) => respond({ ok: false, error: errorText(error) }));
  return true;
});
