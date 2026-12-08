// Sends a listing's photos with every share (the share modal in
// ui-utility.js). Which photos, and the link that goes with them, come from
// shared/share-photos.js, so the server's link preview shows the same ones.
//
// Phones (and Chrome/Edge on Windows, Safari on Mac) can hand real image
// files to WhatsApp, Instagram and anything else through the system share
// sheet (the Web Share API). The photos are fetched as soon as the share
// modal opens, because some browsers (Safari especially) only allow the share
// sheet to open straight from a tap: fetching after the tap can use up that
// permission. Where file sharing isn't available, the photos can be saved and
// attached by hand, and the shared link itself previews with the listing's
// photos (server/seo.js).

import { sharePhotoUrls, sizedPhotoUrl } from '../../shared/share-photos.js';

let prepared = { id: null, promise: null, files: null };

export function sharePhotoSources(row) {
  return sharePhotoUrls(row).map(u => sizedPhotoUrl(u, 'c_limit,w_1280,q_auto,f_jpg'));
}

export function canShareFiles() {
  try {
    if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false;
    const probe = new File([new Blob(['x'], { type: 'image/jpeg' })], 'probe.jpg', { type: 'image/jpeg' });
    return navigator.canShare({ files: [probe] });
  } catch (_) { return false; }
}

async function fetchPhotoFile(url, name) {
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error('Photo ' + res.status);
  const blob = await res.blob();
  const type = /^image\//.test(blob.type) ? blob.type : 'image/jpeg';
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  return new File([blob], name + '.' + ext, { type });
}

// Starts (or reuses) the download of this listing's share photos. A photo
// that can't be fetched is dropped rather than failing the whole share.
export function preparePhotoFiles(row) {
  if (!row) return Promise.resolve([]);
  if (prepared.id === row.id && prepared.promise) return prepared.promise;
  const urls = sharePhotoSources(row);
  const promise = Promise.all(urls.map((u, i) => fetchPhotoFile(u, 'omari-listing-' + row.id + '-' + (i + 1)).catch(() => null)))
    .then(files => files.filter(Boolean));
  prepared = { id: row.id, promise, files: null };
  promise.then(files => { if (prepared.id === row.id) prepared.files = files; });
  return promise;
}

// Opens the system share sheet with the photos and the ad text. Resolves to
// what happened, so the caller can fall back: 'shared', 'cancelled',
// 'retry' (the browser wanted a fresh tap), 'no-photos', 'unsupported' or
// 'failed'.
export async function sharePhotosNative(row, text) {
  const files = (prepared.id === row.id && prepared.files) || await preparePhotoFiles(row);
  if (!files.length) return 'no-photos';
  const data = { files, text, title: row.title };
  if (!navigator.canShare || !navigator.canShare(data)) return 'unsupported';
  try {
    await navigator.share(data);
    return 'shared';
  } catch (err) {
    if (err && err.name === 'AbortError') return 'cancelled';
    if (err && err.name === 'NotAllowedError') return 'retry';
    return 'failed';
  }
}

// Saves the share photos to the device, for desktop WhatsApp Web, email or
// anywhere else that takes attachments. Resolves to how many were saved.
export async function downloadSharePhotos(row) {
  const files = await preparePhotoFiles(row);
  files.forEach((file, i) => {
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, i * 350);
  });
  return files.length;
}

// For tests: forget the photos fetched for the last listing.
export function resetPreparedPhotos() { prepared = { id: null, promise: null, files: null }; }
