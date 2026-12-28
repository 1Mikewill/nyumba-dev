// Messages an admin sends to many people at once: the rules the server and
// the admin screen share.
export const BROADCAST_CHANNELS = ['app', 'email', 'whatsapp'];
export const BROADCAST_ROLES = ['buyer', 'agent', 'landlord', 'provider', 'host', 'admin'];
// notice: about people's account or how OMARI works, so it goes to everyone.
// news:   news and offers. The Privacy Policy sends these by consent only, so
//         email reaches only people who turned news on.
// WhatsApp needs the person's agreement for either kind (Meta's own rule).
export const BROADCAST_KINDS = ['notice', 'news'];
export const TITLE_MAX = 100;
export const BODY_MAX = 2000;
export const WHATSAPP_BODY_MAX = 900; // one variable of an approved template (Meta allows 1,024 characters in all)

// {message} ready to save, or {error}.
export function checkBroadcast(input = {}) {
  const text = v => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '');
  const pick = (v, allowed) => (Array.isArray(v) ? allowed.filter(x => v.includes(x)) : []);
  const title = text(input.title).replace(/\s+/g, ' ');
  const body = text(input.body);
  const channels = pick(input.channels, BROADCAST_CHANNELS);
  const roles = pick(input.roles, BROADCAST_ROLES);
  if (!BROADCAST_KINDS.includes(input.kind)) return { error: 'Choose what kind of message this is' };
  if (!roles.length) return { error: 'Choose who should get it' };
  if (!channels.length) return { error: 'Choose at least one way to send it' };
  if (!title) return { error: 'Give the message a title' };
  if (title.length > TITLE_MAX) return { error: `Keep the title under ${TITLE_MAX} characters` };
  if (!body) return { error: 'Write the message' };
  if (body.length > BODY_MAX) return { error: `Keep the message under ${BODY_MAX.toLocaleString('en-KE')} characters` };
  if (channels.includes('whatsapp') && body.length > WHATSAPP_BODY_MAX) return { error: `WhatsApp messages can be at most ${WHATSAPP_BODY_MAX} characters` };
  return { message: { kind: input.kind, title, body, channels, roles } };
}
