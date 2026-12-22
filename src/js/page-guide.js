// The short explanation, common questions and "browse by place" links under
// each public page. The words live in shared/site-pages.js and are the same
// ones the server sends to search engines and AI assistants.
import { guideHtml } from '../../shared/site-pages.js';

let places = null; // fetched once, the first time a guide is shown

async function loadPlaces() {
  try {
    const res = await fetch('/api/platform/places');
    if (!res.ok) throw new Error('Places request failed (' + res.status + ')');
    return await res.json();
  } catch (err) {
    console.error('Failed to load places:', err);
    return {}; // the guide still shows, without the place links
  }
}

let shown = 0;
export async function showPageGuide(key, at) {
  const box = document.getElementById('page-guide');
  if (!box) return;
  const mine = ++shown;
  box.hidden = !key;
  if (!key) { box.innerHTML = ''; return; }
  box.innerHTML = guideHtml(key, at);
  places = places || loadPlaces();
  const found = await places;
  if (mine === shown) box.innerHTML = guideHtml(key, at, found);
}
