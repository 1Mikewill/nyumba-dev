// Agents upload a national ID or passport before they can list. Waiting for
// review is enough to list (every listing still goes through its own review
// before it's public); only a missing or rejected document blocks listing.
// Admins review it in Admin -> Moderation -> Agent IDs.

export const AGENT_ID_DOCUMENT_TYPES = ['national_id', 'passport'];
export const AGENT_ID_DOCUMENT_LABEL = { national_id: 'National ID card', passport: 'Passport' };
export const AGENT_ID_REQUIRED_CODE = 'agent_id_required';

// The reason this user can't list yet, or null. Only agents are checked.
export async function agentListingBlock(db, user) {
  if (!user || user.role !== 'agent') return null;
  const doc = await db('agent_id_documents').where({ user_id: user.id }).first('status', 'rejection_reason');
  if (!doc) {
    return 'Upload your national ID or passport before you list. It keeps OMARI safe for buyers and renters, and OMARI reviews it privately.';
  }
  if (doc.status === 'rejected') {
    return `Your ID document wasn't accepted${doc.rejection_reason ? `: ${doc.rejection_reason}` : ''}. Upload a new one before you list.`;
  }
  return null;
}
