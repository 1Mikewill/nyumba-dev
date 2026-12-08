// Inspection requests: a host asking OMARI to inspect a stay for the OMARI
// Verified badge. Shared so the server, the host dashboard and the admin
// dashboard use the same statuses and words.

export const INSPECTION_STATUSES = ['pending', 'scheduled', 'done', 'declined'];
// A request still being worked on. A stay can have only one at a time.
export const OPEN_INSPECTION_STATUSES = ['pending', 'scheduled'];
export const INSPECTION_NOTE_MAX = 500;

export const INSPECTION_STATUS_LABEL = {
  pending: 'Waiting for OMARI',
  scheduled: 'Inspection booked',
  done: 'Inspected',
  declined: 'Declined',
};

// What the host is told when an admin moves their request along.
export function inspectionStatusMessage(status, listingTitle, adminNote) {
  const stay = listingTitle ? `"${listingTitle}"` : 'your stay';
  const note = adminNote ? ` ${adminNote}` : '';
  if (status === 'scheduled') return `Your inspection for ${stay} is booked.${note}`;
  if (status === 'done') return `OMARI has inspected ${stay}.${note}`;
  if (status === 'declined') return `Your inspection request for ${stay} was declined.${note}`;
  return `Your inspection request for ${stay} is waiting for OMARI.${note}`;
}
