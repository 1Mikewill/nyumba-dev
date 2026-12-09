// Where a CRM lead came from, shared by the server (which records it) and the
// Agent CRM (which shows it as a badge and a "Came from" line).
//
// The first five are the automatic sources the Meta and WhatsApp integration
// adds; the rest are the sources agents and OMARI's own enquiry flows have
// always used, kept so older leads still read sensibly.

export const LEAD_SOURCE_LABELS = {
  facebook_form: 'Facebook form',
  instagram_form: 'Instagram form',
  whatsapp_ad: 'WhatsApp ad',
  whatsapp: 'WhatsApp',
  omari_share: 'OMARI share link',
  enquiry: 'OMARI enquiry',
  listing: 'Listing',
  direct: 'Direct',
  referral: 'Referral',
  social: 'Social media',
  property_alert: 'Saved alert',
  property_request: 'Property request',
};

// Sources the CRM shows with their own colour, so an agent can tell at a
// glance which leads arrived on their own from ads and chats.
export const AUTOMATIC_LEAD_SOURCES = ['facebook_form', 'instagram_form', 'whatsapp_ad', 'whatsapp', 'omari_share'];

export function leadSourceLabel(source) {
  if (!source) return 'Direct';
  if (LEAD_SOURCE_LABELS[source]) return LEAD_SOURCE_LABELS[source];
  const words = String(source).replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// One plain sentence for the lead detail: the form, ad or campaign a lead
// came from, as far as OMARI knows it.
export function leadOriginText(lead) {
  if (!lead) return '';
  const label = leadSourceLabel(lead.source);
  const parts = [];
  if (lead.source_detail) parts.push(`"${lead.source_detail}"`);
  if (lead.campaign) parts.push(`campaign "${lead.campaign}"`);
  if (!parts.length && lead.ad_id) parts.push(`ad ${lead.ad_id}`);
  return parts.length ? `${label}: ${parts.join(', ')}` : label;
}

// WhatsApp links from a listing to its agent pre-fill this reference, so when
// the agent's number is connected to OMARI the chat is matched to the
// listing (server/whatsappLeads.js reads it back with LISTING_REF_PATTERN).
export const LISTING_REF_PATTERN = /OMARI listing #(\d{1,10})/i;

export function listingWhatsAppText(listing) {
  const title = listing && listing.title ? `"${String(listing.title).trim()}"` : 'your listing';
  const id = listing && listing.id != null ? ` (OMARI listing #${listing.id})` : '';
  return `Hi, I'm interested in ${title} on OMARI${id}. Is it still available?`;
}

export function listingIdFromWhatsAppText(text) {
  const m = LISTING_REF_PATTERN.exec(String(text || ''));
  return m ? Number(m[1]) : null;
}
