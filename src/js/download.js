// Shared file-download helper. Originally written once, inline, for the
// Landlord Income Statement's CSV export -- WI-47 needed the exact same
// Blob + throwaway-<a> dance a second and third time (Agent CRM, Provider
// Dashboard), which is the point past which copy-pasting it again stops
// being simpler than sharing it.
export async function downloadCsv(url, filename, headers) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error('Export failed');
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(objectUrl);
}
