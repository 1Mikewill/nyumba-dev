// How a stay's seasonal deal and video links read on listing cards, the
// quick view and the host dashboard. Pure: no DOM, no fetch. The deal itself
// comes from the server (server/stayExtras.js attaches `deal` and `videos`
// to every public stay listing); prices are worked out by
// shared/stay-pricing.js.
import { dealNightlyRate } from '../../shared/stay-pricing.js';

const PLATFORM_LABELS = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };

export function videoPlatformLabel(platform) {
  return PLATFORM_LABELS[platform] || 'Video';
}

function kes(n) {
  return 'KES ' + Math.round(Number(n) || 0).toLocaleString('en-KE');
}

function shortDate(ymd, withYear) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString('en-KE', withYear
    ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
    : { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// "20 Dec – 2 Jan 2027"; a single night reads as one date.
export function dealDates(deal) {
  if (!deal) return '';
  if (deal.starts_on === deal.ends_on) return shortDate(deal.starts_on, true);
  const sameYear = String(deal.starts_on).slice(0, 4) === String(deal.ends_on).slice(0, 4);
  return shortDate(deal.starts_on, !sameYear) + ' – ' + shortDate(deal.ends_on, true);
}

// "20% off" or "KES 6,400 a night".
export function dealOffer(deal) {
  if (!deal) return '';
  return deal.discount_type === 'percent' ? `${Number(deal.percent_off)}% off` : `${kes(deal.deal_price)} a night`;
}

// What a listing card and the quick view show for a stay with a deal:
//   ribbon   -- the badge on the photo
//   now      -- the deal is running today, so the price shown is the deal price
//   base / rate -- the normal and deal nightly price
//   note     -- one line under the price, with the deal's dates
export function dealDisplay(row) {
  const deal = row?.deal;
  if (!deal || row.type !== 'stay') return null;
  const base = Number(deal.base_rate || row.nightly_rate || row.price) || 0;
  const rate = Number.isFinite(Number(deal.deal_rate)) ? Number(deal.deal_rate) : dealNightlyRate(deal, base);
  if (!(rate < base)) return null;
  const pct = Math.round(((base - rate) / base) * 100);
  return {
    now: !!deal.active_now,
    base,
    rate,
    ribbon: `${deal.name} · ${pct}% off`,
    note: deal.active_now
      ? `${deal.name}: ${kes(rate)} a night until ${shortDate(deal.ends_on, true)}`
      : `${deal.name}: ${kes(rate)} a night, ${dealDates(deal)}`,
  };
}
