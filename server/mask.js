import { can } from './owner.js';

// Contact details are hidden on every admin screen except for an admin allowed
// to see them (users.contact) and the owner. The Users page already hides them
// until someone presses Show; the money and booking screens now follow the
// same rule instead of printing them in full.
export function maskEmail(email) {
  const [name = '', domain = ''] = String(email || '').split('@');
  if (!domain) return '•••';
  return `${name.slice(0, 1)}•••••@${domain}`;
}
export function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 6) return phone ? '•••' : null;
  return `${digits.slice(0, 2)}•• ••• ${digits.slice(-3)}`;
}

const EMAIL_FIELD = /(^|_)email$/;
const PHONE_FIELD = /(^|_)(phone|msisdn)$/;

// Returns the same rows with every email and phone field masked, unless this
// admin may see contact details. Pass one row or a list.
export function hideContacts(user, rows) {
  if (can(user, 'users.contact')) return rows;
  const one = row => {
    if (!row || typeof row !== 'object') return row;
    const out = { ...row };
    for (const key of Object.keys(out)) {
      if (typeof out[key] !== 'string' || !out[key]) continue;
      if (EMAIL_FIELD.test(key)) out[key] = maskEmail(out[key]);
      else if (PHONE_FIELD.test(key)) out[key] = maskPhone(out[key]);
    }
    return out;
  };
  return Array.isArray(rows) ? rows.map(one) : one(rows);
}
