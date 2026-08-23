// Kenyan phone number normalization/validation -- the single source of truth
// for turning free-typed input (0712 345 678, +254 712 345 678, 254712345678,
// bare 712345678) into the 2547XXXXXXXX/2541XXXXXXXX MSISDN shape M-Pesa and
// wa.me/sms: links need. Previously duplicated inline in mpesa.js and six
// separate spots in the frontend, two of which had silently drifted to skip
// the 0->254 swap entirely, producing broken WhatsApp links for local-format
// numbers -- one canonical implementation per runtime closes that gap.

export function normalizeKenyanPhone(phone) {
  if (!phone) return null;
  let digits = String(phone).replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '254' + digits.slice(1);
  else if (digits.length === 9 && /^[17]/.test(digits)) digits = '254' + digits;
  return digits;
}

export function isValidKenyanPhone(phone) {
  const normalized = normalizeKenyanPhone(phone);
  return !!normalized && /^254[17]\d{8}$/.test(normalized);
}
