// What people see around linked videos (owner request 2026-12-17; the server
// side is server/videoTrust.js). OMARI doesn't check what a linked video
// shows, so every video list says so, reminds people to pay through OMARI,
// and lets them report a video, which hides it until an admin looks.
// Uses window.T at call time rather than importing ui-primitives.js, which
// touches window when it loads, so tests can import the wording helpers.
function T(msg) { if (typeof window !== 'undefined' && typeof window.T === 'function') window.T(msg); }

export const VIDEO_CONSENT_TEXT = 'This is my own video, and everyone in it agreed to be shown.';

// The note under a public list of linked videos. who: 'host' | 'provider'.
export function videoTrustNote(who) {
  return who === 'provider'
    ? 'The provider\u2019s own videos, not checked by OMARI. Book and pay through OMARI so you\u2019re protected.'
    : 'The host\u2019s own videos, not checked by OMARI. Book and pay through OMARI so your deposit is protected.';
}

// Why a video isn't showing, for its owner's dashboard. '' when it shows.
export function videoStatusText(status, { verified = true } = {}) {
  if (status === 'reported') return 'Hidden while OMARI checks a report';
  if (status === 'removed') return 'Removed by OMARI after a report';
  if (status === 'dead') return 'Hidden: the platform says this video is gone';
  if (!verified) return 'Shows once this listing\u2019s ownership is verified';
  return '';
}

export function reportVideoButton(kind, id) {
  return '<button type="button" class="video-report-btn" style="background:none;border:none;color:var(--stone);font-size:11px;text-decoration:underline;cursor:pointer;padding:2px 4px;" onclick="reportVideo(\'' + (kind === 'portfolio' ? 'portfolio' : 'listing') + '\',' + Number(id) + ',this)">Report</button>';
}

export async function reportVideo(kind, id, btn) {
  if (!window.currentUser) { T('Sign in to report a video'); return; }
  const reason = window.prompt('What\u2019s wrong with this video? (optional)\nFor example: not this property, someone else\u2019s video, inappropriate.');
  if (reason === null) return;
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/video-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ kind, video_id: id, reason }),
    });
    const data = await res.json().catch(() => ({}));
    T(data.message || data.error || 'Could not send the report');
    if (res.ok) {
      const row = btn && btn.closest && btn.closest('[data-video-row]');
      if (row) row.remove();
    }
  } catch (err) {
    console.error('Failed to report video:', err);
    T('Unable to send the report \u2014 check your connection');
  }
}
if (typeof window !== 'undefined') window.reportVideo = reportVideo;
