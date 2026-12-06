import { safeFilename } from '../security/policy';

/**
 * Triggers a Chrome Save-As download for a local Blob and revokes the temporary
 * Object URL once the download finishes or after a generous fallback timeout.
 */
export async function downloadBlob(blob: Blob, rawFilename: string, saveAs = true) {
  const url = URL.createObjectURL(blob);
  const filename = safeFilename(rawFilename);
  const cleanup = () => URL.revokeObjectURL(url);

  try {
    const id = await chrome.downloads.download({ url, filename, saveAs });
    if (typeof id === 'number' && chrome.downloads.onChanged) {
      const listener = (delta: chrome.downloads.DownloadDelta) => {
        if (delta.id !== id || !delta.state?.current) return;
        if (delta.state.current === 'complete' || delta.state.current === 'interrupted') {
          chrome.downloads.onChanged.removeListener(listener);
          cleanup();
        }
      };
      chrome.downloads.onChanged.addListener(listener);
      setTimeout(() => {
        chrome.downloads.onChanged.removeListener(listener);
        cleanup();
      }, 60_000);
      return;
    }
  } catch {
    // Fall back to deferred revoke if downloads.onChanged isn't mocked in tests
  }
  setTimeout(cleanup, 15_000);
}
