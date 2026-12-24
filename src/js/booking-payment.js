// ── Booking creation + M-Pesa payment ───────────────────────────────────
// Extracted from src/js/app.js. First of the Phase 4 app.js splits called
// for in docs/IMPLEMENTATION_PLAN.md ("Split app.js into authentication,
// listings, booking/payment, dashboards, marketplace, landlord, routing,
// and UI utility modules"). Same DOM-touching leaf-module shape as the
// admin-*.js modules pulled out of pages/admin-dashboard.js: real state,
// real fetch calls, and real DOM updates live here; app.js imports what it
// still needs and re-exposes anything an inline onclick="" attribute in
// index.html (or a template string built in app.js itself) calls by name,
// since those always run against the global scope.
//
// Covers: opening a free property enquiry modal (buy/rent), opening a stay
// booking modal and submitting real POST /api/bookings calls, the real M-Pesa STK push
// + polling that follows a paid booking (stay total), and the
// "My Bookings" panel's payment-status display, "Pay via M-Pesa" resume
// action, and cancellation flow.
//
// Two close relatives stay behind in app.js on purpose -- not because
// they're unrelated, but because moving them would have meant editing a
// test, which this extraction was told not to do:
//
//  - ORealLand()/submitLandEnquiry() -- the land-enquiry member of this same
//    OBuy/ORent/OS_stay booking-modal family -- stay in app.js because
//    tests/no-unwired-backend-fakes.test.js regex-matches app.js's own
//    source text for `function ORealLand(id){...}` (asserting its body
//    still reads REAL_PROPERTIES_CACHE, never the old PROPS mock) and for
//    `function submitLandEnquiry(`. They still share this module's
//    _activeBooking state -- see getActiveBooking()/setActiveBooking()
//    below, their only way to reach it now that it lives in a different
//    file.
//  - startStkPayment() keeps a two-line pass-through of the same name in
//    app.js for the same reason: tests/no-fake-payment-flow.test.js (a P0
//    regression guard against the old fake M-Pesa PIN-pad modal) asserts
//    `function startStkPayment(` literally exists in app.js's source. The
//    real implementation -- state, the STK request, and every internal
//    caller (pollStkStatus, retryStkQuery, resumeStkPayment) -- lives here;
//    app.js's copy only forwards its arguments through to it, and is what
//    the three other app.js-resident payment call sites (payForServiceRequest
//    and paySvcBooking for the services marketplace, ldpCollectRentMpesa for
//    landlord rent collection) still call.
//
// OM2/CM (generic modal open/close), T (toast) and navigate() (page router,
// wrapping window.SP) are app-wide primitives with nothing booking-specific
// about them -- imported from ui-primitives.js (a zero-dependency leaf
// module, not app.js) rather than duplicated. REAL_PROPERTIES_CACHE (the
// real-listings cache) stays owned and populated by app.js as before, but
// is reached via window.REAL_PROPERTIES_CACHE instead of an ES import from
// app.js: importing it directly here would make app.js and this file
// import from each other (app.js already imports this file's booking
// functions), a real ES-module circular dependency that only stays safe as
// long as neither side ever touches the other's bindings at module top
// level -- an invariant nothing enforces, and a single future top-level
// statement referencing it would break the whole app on page load with a
// TDZ ReferenceError. Safe as a window reference specifically because it's never
// reassigned (only mutated in place), so window's copy and app.js's module
// binding are always the same live object.

import { STAY_CANCELLATION_SUMMARY, UNPAID_STAY_HOLD_MINUTES } from '../../shared/stay-cancellation.js';
import { OM2, CM, T, navigate, crmAuthHeaders, showLoadError } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';
import { facilityThumbHtml, FACILITY_UNIT_LABEL } from './facility-photos.js';
import { stayPriceBreakdown, stayLodging } from '../../shared/stay-pricing.js';
import { formatRatePct, STAY_GUEST_SERVICE_FEE_RATE } from '../../shared/commission-rates.js';
import { stayPaymentState, guestStayMoneyFields, kes } from './stay-payment-state.js';

// ── Shared "which listing is this booking modal open for" state ─────────
// Set by OBuy/ORent/OS_stay below (and by app.js's own ORealLand, via the
// setter) and read by their matching startBuyBooking/startRentBooking/
// startStayBooking (and by app.js's submitLandEnquiry, via the getter).
let _activeBooking = null;
export function getActiveBooking() { return _activeBooking; }
export function setActiveBooking(v) { _activeBooking = v; }

export async function submitPropertyEnquiry({
  listingId, type, phone, message, moveInDate, leaseDurationMonths, buttonId, modalId,
}) {
  if (!window.currentUser) {
    T('Please sign in to enquire');
    navigate('signin');
    return false;
  }
  const button = document.getElementById(buttonId);
  const originalText = button?.textContent || 'Send Enquiry';
  if (button) { button.disabled = true; button.textContent = 'Sending…'; }
  try {
    const response = await fetch('/api/enquiries/property', {
      method: 'POST',
      headers: crmAuthHeaders(),
      body: JSON.stringify({
        listing_id: listingId,
        type,
        phone: phone || '',
        message: message || '',
        move_in_date: moveInDate || '',
        lease_duration_months: leaseDurationMonths || '',
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      T(data.error || 'Unable to send enquiry');
      return false;
    }
    CM(modalId);
    T('Enquiry sent. You can follow it in My Enquiries.');
    return true;
  } catch (err) {
    console.error('Failed to send property enquiry:', err);
    T('Unable to submit — check your connection');
    return false;
  } finally {
    if (button) { button.disabled = false; button.textContent = originalText; }
  }
}

// ── Buy: enquire (no payment) ─────────────────────────────────────────────
export function OBuy(id){
  const row=window.REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to enquire'); navigate('signin'); return; }
  _activeBooking={type:'buy',listingId:id};
  document.getElementById('bkb-nm').textContent=row.title;
  document.getElementById('bkb-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county;
  document.getElementById('bkb-ph').value='';
  document.getElementById('bkb-notes').value='';
  OM2('m-book-buy');
}

export async function startBuyBooking(){
  var b=_activeBooking; if(!b||b.type!=='buy') return;
  var phone=(document.getElementById('bkb-ph')||{}).value.trim();
  var notes=(document.getElementById('bkb-notes')||{}).value.trim();
  return submitPropertyEnquiry({
    listingId: b.listingId, type: 'buy', phone, message: notes,
    buttonId: 'bkb-submit-btn', modalId: 'm-book-buy',
  });
}

// ── Rent: send a free enquiry; booking and payment remain separate ────────
export function ORent(id){
  const row=window.REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to enquire'); navigate('signin'); return; }
  _activeBooking={type:'rent',listingId:id};
  document.getElementById('bkr-nm').textContent=row.title;
  document.getElementById('bkr-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county;
  document.getElementById('bkr-movein').value='';
  document.getElementById('bkr-dur').value='';
  document.getElementById('bkr-ph').value='';
  document.getElementById('bkr-notes').value='';
  OM2('m-book-rent');
}

export async function startRentBooking(){
  var b=_activeBooking; if(!b||b.type!=='rent') return;
  var moveIn=(document.getElementById('bkr-movein')||{}).value;
  var phone=(document.getElementById('bkr-ph')||{}).value.trim();
  var leaseDurationMonths=(document.getElementById('bkr-dur')||{}).value;
  var notes=(document.getElementById('bkr-notes')||{}).value.trim();
  return submitPropertyEnquiry({
    listingId: b.listingId, type: 'rent', phone, message: notes,
    moveInDate: moveIn, leaseDurationMonths,
    buttonId: 'bkr-submit-btn', modalId: 'm-book-rent',
  });
}

// ── Stay facilities (Spa, Go-Karting, a Conference Room) -- optional, ────
// priced add-ons fetched fresh per listing, same "never trust the client"
// shape the rest of this file follows for money: the checkboxes here only
// drive which facility_ids get sent, never their price -- POST /api/bookings
// re-fetches and re-prices every selected id itself. See server/db.js's
// listing_facilities comment for why these aren't provider_services items.
let _stayFacilities = [];

async function loadStayFacilities(listingId){
  _stayFacilities = [];
  const wrap = document.getElementById('bks-facilities-wrap');
  const list = document.getElementById('bks-facilities-list');
  if(!wrap || !list) return;
  wrap.style.display = 'none';
  list.innerHTML = '';
  try{
    const res = await fetch('/api/facilities/for-listing/'+listingId);
    // Low severity (OMARI REVIEWER, confirmed): nothing stopped a slower,
    // earlier fetch from overwriting a faster, later one -- open the modal
    // for stay A, close it, open stay B before A's fetch has resolved, and
    // A's facilities would render under B. The guest could then tick an
    // add-on the server will silently drop (it's scoped to A's property/
    // listing, not B's -- see POST /api/bookings' own facility_ids
    // validation), so the price preview shown would be higher than what's
    // actually charged. _activeBooking.listingId is the single source of
    // truth for which stay the modal is currently open for; if it's moved
    // on by the time this resolves, the response is simply stale.
    if(!_activeBooking || _activeBooking.listingId!==listingId) return;
    if(!res.ok){ showStayFacilitiesError(wrap, list); return; }
    _stayFacilities = await res.json();
    if(_activeBooking.listingId!==listingId) return;
    if(!_stayFacilities.length) return;
    // rate_unit is now allowlisted server-side (server/routes/facilities.js),
    // but escaping it here too is defense in depth, not redundant -- the
    // server check is the real fix for the stored-XSS this closed (OMARI
    // REVIEWER finding, High: this exact field reached innerHTML unescaped),
    // this is what stops a future regression there from reopening it here.
    const unitLabel = FACILITY_UNIT_LABEL;
    list.innerHTML = _stayFacilities.map(function(f){
      var safeUnit = escapeHtml(String(f.rate_unit));
      return '<label style="display:flex;align-items:center;gap:8px;padding:8px 0;font-size:13px;cursor:pointer;">'
        +'<input type="checkbox" value="'+f.id+'" data-rate-unit="'+safeUnit+'" data-price="'+Number(f.price)+'" onchange="calcBookStay()">'
        +facilityThumbHtml(f, 36)
        +'<span style="flex:1;">'+escapeHtml(f.name)+'</span>'
        +'<span style="color:var(--stone);">KES '+Number(f.price).toLocaleString()+' '+(unitLabel[f.rate_unit]||safeUnit)+'</span>'
      +'</label>';
    }).join('');
    wrap.style.display = '';
  } catch(err){
    console.error('Failed to load stay facilities:', err);
    if(_activeBooking && _activeBooking.listingId===listingId) showStayFacilitiesError(wrap, list);
  }
}

// The add-ons couldn't load. Say so in the form, so a guest doesn't book
// thinking the stay has no Spa or Pool to add.
function showStayFacilitiesError(wrap, list){
  list.innerHTML = '<div style="font-size:12.5px;color:var(--stone);padding:6px 0;">We couldn\'t load this stay\'s extra facilities. Close this form and open it again to see them.</div>';
  wrap.style.display = '';
}

// The host's deposit setting and OMARI's guest fee for the stay the modal is
// open for (GET /api/stays/ext/booking-terms/:id), used only to price the
// preview -- POST /api/bookings re-reads both itself. Same stale-response
// guard as loadStayFacilities() above: a slower fetch for a stay the guest
// already closed is dropped. Until it arrives the preview assumes full
// payment, which is what every stay charged before deposits existed.
async function loadStayBookingTerms(listingId){
  try{
    const res = await fetch('/api/stays/ext/booking-terms/'+listingId);
    if(!_activeBooking || _activeBooking.listingId!==listingId) return;
    if(!res.ok){ stayTermsUnavailable(); return; }
    const terms = await res.json();
    if(!_activeBooking || _activeBooking.listingId!==listingId) return;
    _activeBooking.terms = terms;
  } catch(err){
    console.error('Failed to load stay booking terms:', err);
    if(_activeBooking && _activeBooking.listingId===listingId) stayTermsUnavailable();
  }
}

// The preview then assumes full payment. Say so, because the host may take
// a deposit and the amount actually charged is worked out when booking.
function stayTermsUnavailable(){
  T('We couldn\u2019t load this stay\u2019s deposit terms, so the price shown assumes you pay in full. The M-Pesa prompt on your phone shows the exact amount before you approve.');
}

// ── Stay: pay the total, or a deposit now and the rest at check-in ────────
export function OS_stay(id){
  const row=window.REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to book'); navigate('signin'); return; }
  _activeBooking={type:'stay',listingId:id,terms:null};
  document.getElementById('bks-nm').textContent=row.title;
  document.getElementById('bks-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county;
  const td=new Date(),td2=new Date(td);td2.setDate(td2.getDate()+3);
  document.getElementById('bks-in').value=td.toISOString().split('T')[0];
  document.getElementById('bks-out').value=td2.toISOString().split('T')[0];
  document.getElementById('bks-guests').value=2;
  document.getElementById('bks-ph').value='';
  var policy=document.getElementById('bks-cancel-policy');
  if(policy) policy.textContent='Pay within '+UNPAID_STAY_HOLD_MINUTES+' minutes to keep these dates. '+STAY_CANCELLATION_SUMMARY;
  Promise.all([loadStayFacilities(id), loadStayBookingTerms(id)]).then(calcBookStay);
  calcBookStay();
  OM2('m-book-stay');
}

export function calcBookStay(){
  var b=_activeBooking; if(!b||b.type!=='stay') return;
  var row=window.REAL_PROPERTIES_CACHE[b.listingId]; if(!row) return;
  var i=document.getElementById('bks-in'), o=document.getElementById('bks-out');
  if(!i.value||!o.value) return;
  var nights=Math.max(1,Math.round((new Date(o.value)-new Date(i.value))/86400000));
  var guests=parseInt((document.getElementById('bks-guests')||{}).value,10)||1;
  var nl=Number(row.nightly_rate||row.price), cl=Number(row.cleaning_fee||0);

  var facTotal=0;
  var checked=document.querySelectorAll('#bks-facilities-list input[type=checkbox]:checked');
  checked.forEach(function(cb){
    var price=Number(cb.dataset.price), unit=cb.dataset.rateUnit;
    var qty = unit==='per_night' ? nights : unit==='per_guest' ? guests : 1;
    facTotal += price*qty;
  });
  var facRow=document.getElementById('bks-fac-row');
  if(facRow) facRow.style.display = facTotal>0 ? '' : 'none';
  var facEl=document.getElementById('bks-fac');
  if(facEl) facEl.textContent='KES '+facTotal.toLocaleString();

  // shared/stay-pricing.js is the same function POST /api/bookings prices
  // the booking with, so this preview is what the guest will be charged.
  var terms=b.terms||{};
  var feeRate=terms.service_fee_rate!=null ? Number(terms.service_fee_rate) : STAY_GUEST_SERVICE_FEE_RATE;
  // The host's seasonal deals price the nights one by one, exactly as
  // POST /api/bookings does (shared/stay-pricing.js's stayLodging()).
  var lodging=stayLodging({ baseRate:nl, checkIn:i.value, nights:nights, deals:Array.isArray(terms.deals)?terms.deals:[] });
  // The host's commission (0 during OMARI's launch free period) sets the
  // smallest deposit, since OMARI's fees are paid when booking. Until the
  // terms load, the standard rate is assumed, as before.
  var price=stayPriceBreakdown({
    nightlyRate:nl, nights:nights, cleaningFee:cl, facilitiesTotal:facTotal, lodgingTotal:lodging.lodging,
    serviceFeeRate:feeRate, depositPercent:terms.deposit_percent,
    ...(terms.commission_rate!=null ? { commissionRate:Number(terms.commission_rate) } : {}),
  });
  var set=function(id,v){ var el=document.getElementById(id); if(el) el.textContent=v; };
  set('bks-l1','KES '+nl.toLocaleString()+' × '+nights+' night'+(nights>1?'s':''));
  set('bks-l1v',kes(lodging.fullLodging));
  var dealRow=document.getElementById('bks-deal-row');
  if(dealRow) dealRow.style.display = lodging.discount>0 ? '' : 'none';
  set('bks-deal-label', lodging.deals.map(function(d){ return d.name; }).join(' + ') || 'Deal');
  set('bks-deal', '−'+kes(lodging.discount));
  set('bks-cl',kes(cl));
  set('bks-sf-label','Service fee ('+formatRatePct(feeRate)+')');
  set('bks-sf',kes(price.serviceFee));
  var withDeposit=price.balance>0;
  set('bks-tot-label', withDeposit ? 'Total' : 'Total Due');
  set('bks-tot',kes(price.total));
  var totEl=document.getElementById('bks-tot');
  if(totEl){ totEl.dataset.amt=price.total; totEl.dataset.due=price.deposit; }
  var box=document.getElementById('bks-dep-box');
  if(box) box.style.display = withDeposit ? '' : 'none';
  // Below OMARI's fees (0% included) the guest pays just the booking fee now.
  set('bks-dep-label', price.feesOnly ? 'Pay now (booking fee)' : 'Pay now ('+price.depositPercent+'% deposit)');
  set('bks-dep',kes(price.deposit));
  set('bks-bal',kes(price.balance));
  var btn=document.getElementById('bks-submit-btn');
  if(btn && !btn.disabled) btn.textContent = !withDeposit ? 'Pay with M-Pesa'
    : price.feesOnly ? 'Pay '+kes(price.deposit)+' Booking Fee with M-Pesa'
    : 'Pay '+kes(price.deposit)+' Deposit with M-Pesa';
}

export async function startStayBooking(){
  if(!window.currentUser){ T('Please sign in to book'); navigate('signin'); return; }
  var b=_activeBooking; if(!b||b.type!=='stay') return;
  var checkIn=(document.getElementById('bks-in')||{}).value;
  var checkOut=(document.getElementById('bks-out')||{}).value;
  var guests=parseInt((document.getElementById('bks-guests')||{}).value,10)||1;
  var phone=(document.getElementById('bks-ph')||{}).value.trim();
  var total=Number((document.getElementById('bks-tot')||{}).dataset.amt||0);
  if(!phone){ T('Please enter your M-Pesa phone number'); return; }
  if(!total){ T('Please select valid check-in/check-out dates'); return; }
  var row=window.REAL_PROPERTIES_CACHE[b.listingId];
  var btn=document.getElementById('bks-submit-btn');
  if(btn){ btn.disabled=true; btn.textContent='Creating booking…'; }
  var facilityIds=Array.prototype.slice.call(document.querySelectorAll('#bks-facilities-list input[type=checkbox]:checked')).map(function(cb){ return Number(cb.value); });
  try{
    var bres=await fetch('/api/bookings',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ listing_id:b.listingId, type:'stay', check_in:checkIn, check_out:checkOut, guests:guests, total_amount:total, facility_ids:facilityIds }),
    });
    var bdata=await bres.json();
    if(!bres.ok){ T(bdata.error||'Unable to create booking'); return; }
    b.bookingId=bdata.id;
    CM('m-book-stay');
    // Charge what the server stored, not the preview: the host may have
    // changed their deposit setting after this modal opened.
    var due=Number(bdata.upfront_amount!=null ? bdata.upfront_amount : bdata.total_amount) || total;
    var withDeposit=Number(bdata.balance_amount)>0;
    startStkPayment({
      bookingId: bdata.id, phone: phone, amount: due,
      description: (row?row.title:'Stay booking')+(withDeposit?' (deposit)':''),
      successMessage: withDeposit
        ? 'Deposit received! Your booking is confirmed. The '+kes(bdata.balance_amount)+' balance is due by check-in.'
        : 'Payment confirmed! Your booking is confirmed.',
    });
  } catch(err){ console.error('Failed to create booking:',err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled=false; } calcBookStay(); }
}

// ── Real M-Pesa STK push + polling (no in-browser PIN -- Safaricom prompts the user's own phone) ──
// Generalized beyond stay bookings (source_table/source_id + a custom
// success message/callback) so the exact same modal + polling UX backs
// rent collection and any other STK-collectible source, instead of forking
// a near-duplicate flow per payment type.
var _stkPollHandle=null, _stkElapsedHandle=null, _stkCurrentCheckoutId=null, _stkCurrentBookingId=null;
var _stkCurrentSource=null, _stkOnSuccess=null, _stkSuccessMessage=null;

function stkShowState(state){
  ['stk-sending','stk-waiting','stk-result'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display = id===state ? 'block' : 'none';
  });
}

export async function startStkPayment(bookingIdOrOpts, phone, amount, description){
  var opts = (bookingIdOrOpts && typeof bookingIdOrOpts === 'object')
    ? bookingIdOrOpts
    : { bookingId: bookingIdOrOpts, phone: phone, amount: amount, description: description };

  _stkCurrentBookingId = opts.bookingId || null;
  _stkCurrentSource = opts.sourceTable ? { source_table: opts.sourceTable, source_id: opts.sourceId } : null;
  _stkOnSuccess = opts.onSuccess || null;
  _stkSuccessMessage = opts.successMessage || 'Payment confirmed! Your booking is confirmed.';

  document.getElementById('stk-phone-1').textContent = opts.phone || 'the number on file';
  document.getElementById('stk-phone-2').textContent = opts.phone || 'the number on file';
  document.getElementById('stk-amount').textContent = 'KES '+Number(opts.amount).toLocaleString();
  document.getElementById('stk-desc').textContent = opts.description;
  stkShowState('stk-sending');
  OM2('m-stk');
  try{
    var body = opts.sourceTable
      ? { phone: opts.phone, description: opts.description, source_table: opts.sourceTable, source_id: opts.sourceId }
      : { phone: opts.phone, amount: opts.amount, description: opts.description, booking_id: opts.bookingId };
    var res=await fetch('/api/mpesa/stk',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify(body),
    });
    var data=await res.json();
    if(!res.ok || !data.success){
      stkFinish(false, data.error||'Unable to send payment request');
      return;
    }
    _stkCurrentCheckoutId=data.checkout_request_id;
    stkShowState('stk-waiting');
    stkStartElapsedCounter();
    pollStkStatus(data.checkout_request_id, opts.bookingId);
  } catch(err){
    console.error('STK push failed:',err);
    stkFinish(false, 'Unable to reach M-Pesa — check your connection');
  }
}

function stkStartElapsedCounter(){
  var start=Date.now();
  if(_stkElapsedHandle) clearInterval(_stkElapsedHandle);
  _stkElapsedHandle=setInterval(function(){
    var el=document.getElementById('stk-elapsed');
    if(el) el.textContent=Math.floor((Date.now()-start)/1000);
  }, 1000);
}

function stkFinish(success, message){
  if(_stkPollHandle){ clearTimeout(_stkPollHandle); _stkPollHandle=null; }
  if(_stkElapsedHandle){ clearInterval(_stkElapsedHandle); _stkElapsedHandle=null; }
  document.getElementById('stk-result-icon').textContent = success ? '✅' : (message==='timeout' ? '⏳' : '❌');
  document.getElementById('stk-result-msg').textContent = success
    ? (_stkSuccessMessage || 'Payment confirmed! Your booking is confirmed.')
    : (message==='timeout'
        ? "We couldn't confirm this payment yet. If you completed it on your phone, it may still be processing."
        : (message || 'Payment was not completed.'));
  var retryBtn=document.getElementById('stk-retry-btn');
  if(retryBtn) retryBtn.style.display = success ? 'none' : 'inline-flex';
  stkShowState('stk-result');
  if(success && !_stkCurrentSource && typeof renderBookings==='function') renderBookings();
  if(success && typeof _stkOnSuccess==='function') _stkOnSuccess();
}

function pollStkStatus(checkoutId, bookingId, attempt){
  attempt = attempt || 0;
  if(attempt >= 45){ stkFinish(false, 'timeout'); return; }
  _stkPollHandle = setTimeout(async function(){
    try{
      var res=await fetch('/api/mpesa/query',{
        method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
        body: JSON.stringify({ checkout_request_id: checkoutId }),
      });
      if(!res.ok){
        // Safaricom's own query endpoint errors while genuinely still pending --
        // that's the expected/common case, just keep polling.
        pollStkStatus(checkoutId, bookingId, attempt+1);
        return;
      }
      var data=await res.json();
      var code=String(data.result_code);
      var desc=String(data.result_desc||'');
      if(code==='0'){ stkFinish(true); return; }
      // Safaricom can report "still processing" as a normal 200 response with a
      // non-zero result code, not only as a thrown/500 error -- either shape
      // means "keep polling," not a real failure.
      if(/process/i.test(desc)){ pollStkStatus(checkoutId, bookingId, attempt+1); return; }
      // Any other definitive result code (cancelled, timeout, insufficient funds, etc.) is terminal.
      stkFinish(false, desc || 'Payment was not completed.');
    } catch(err){
      pollStkStatus(checkoutId, bookingId, attempt+1);
    }
  }, 4000);
}

export async function retryStkQuery(){
  if(!_stkCurrentCheckoutId) return;
  stkShowState('stk-waiting');
  stkStartElapsedCounter();
  pollStkStatus(_stkCurrentCheckoutId, _stkCurrentBookingId);
}

// `onSuccess` is optional and exists so a caller outside the Bookings page can
// refresh its own view once the payment actually confirms. stkFinish() already
// re-renders the Bookings page itself on success, but the buyer dashboard's
// "Your Bookings" panel is a second live surface showing the same rows, and it
// would otherwise keep showing "Amount due" on a booking that just got paid.
export async function resumeStkPayment(bookingId, onSuccess){
  if(!window.currentUser){ T('Please sign in'); navigate('signin'); return; }
  try{
    var res=await fetch('/api/bookings',{headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}});
    var rows=await res.json();
    var row=rows.find(function(r){return r.id===bookingId;});
    if(!row){ T('Booking not found'); return; }
    var phone=prompt('Enter your M-Pesa phone number to complete payment:');
    if(!phone) return;
    // Object form of startStkPayment() -- identical request body to the
    // positional form it replaces (no source_table, so it still posts
    // booking_id/amount), just with somewhere to hang onSuccess.
    // A stay booked with a deposit charges only the deposit here (the
    // server's own figure -- this is just what the modal displays).
    var stay=row.type==='stay' ? stayPaymentState(row) : null;
    startStkPayment({
      bookingId: bookingId,
      phone: phone.trim(),
      amount: stay ? stay.upfront : row.total_amount,
      description: (row.listing_title||'Booking payment')+(stay && stay.hasDeposit ? ' (deposit)' : ''),
      onSuccess: typeof onSuccess==='function' ? onSuccess : null,
    });
  } catch(err){ T('Unable to resume payment — check your connection'); }
}

// Pays the rest of a stay booked with a deposit (source booking_balances on
// /api/mpesa/stk). Open until check-in; the guest can also hand it to the
// host in person, who then marks it received and this stops being offered.
export async function resumeBalancePayment(bookingId, onSuccess){
  if(!window.currentUser){ T('Please sign in'); navigate('signin'); return; }
  try{
    var res=await fetch('/api/bookings',{headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}});
    var rows=await res.json();
    var row=rows.find(function(r){return r.id===bookingId;});
    if(!row){ T('Booking not found'); return; }
    var state=stayPaymentState(row);
    if(state.stage!=='balance_due'){ T('There is no balance due on this booking'); return; }
    var phone=prompt('Enter your M-Pesa phone number to pay the '+kes(state.balance)+' balance:');
    if(!phone) return;
    startStkPayment({
      sourceTable: 'booking_balances',
      sourceId: bookingId,
      phone: phone.trim(),
      amount: state.balance,
      description: (row.listing_title||'Stay')+' (balance)',
      successMessage: 'Balance paid! Your stay is paid in full.',
      onSuccess: function(){ renderBookings(); if(typeof onSuccess==='function') onSuccess(); },
    });
  } catch(err){ T('Unable to start the payment — check your connection'); }
}

// ── "My Bookings" panel: status display, pay/cancel actions ─────────────
var BOOKING_STATUS_PILL = {pending:'spp', confirmed:'spc', completed:'spk', cancelled:'spx'};
var BOOKING_STATUS_LABEL = {pending:'Pending', confirmed:'Confirmed', completed:'Completed', cancelled:'Cancelled'};

// The money line on a cancelled stay: what is owed back and whether it was sent.
function refundField(row){
  if(row.status!=='cancelled' || row.payment_status!=='paid' || row.refund_amount==null) return [];
  if(!(Number(row.refund_amount)>0)) return [['Refund', 'None']];
  var how={due:'to be sent', processing:'on its way', pending_approval:'being approved', completed:'sent'}[row.refund_status]||'to be sent';
  return [['Refund', kes(row.refund_amount)+' '+how]];
}

function bookingFields(row){
  var loc = (row.listing_town||row.listing_county||'');
  if(row.type==='stay'){
    var money=guestStayMoneyFields(row).concat(refundField(row));
    var day=function(d, withYear){ return d ? new Date(d).toLocaleDateString('en-KE', withYear ? {day:'numeric',month:'short',year:'numeric'} : {day:'numeric',month:'short'}) : '—'; };
    // A deposit booking needs two money fields (deposit and balance), so the
    // dates share one field to keep the card to a single row.
    if(money.length>1){
      return [
        ['Property', row.listing_title||'Listing'],
        ['Dates', row.check_in && row.check_out ? day(row.check_in)+' – '+day(row.check_out, true) : '—'],
      ].concat(money);
    }
    return [
      ['Property', row.listing_title||'Listing'],
      ['Check-in', day(row.check_in, true)],
      ['Check-out', day(row.check_out, true)],
    ].concat(money);
  }
  if(row.type==='rent'){
    return [
      ['Property', row.listing_title||'Listing'],
      ['Move-in', row.check_in ? new Date(row.check_in).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}) : '—'],
      ['Payment Status', row.payment_status==='paid'?'Paid':'Unpaid'],
      [row.payment_status==='paid'?'Deposit Paid':'Deposit Due', row.total_amount ? 'KES '+Number(row.total_amount).toLocaleString() : '—'],
    ];
  }
  // buy
  return [
    ['Property', row.listing_title||'Listing'],
    ['Type', 'Viewing Scheduled'],
    ['Date', row.check_in ? new Date(row.check_in).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}) : '—'],
    ['Notes', row.notes ? row.notes.split('\n')[0] : '—'],
  ];
}

function bookingActions(row){
  var btns='';
  var id=Number(row.id);
  if(row.type==='stay'){
    var stay=stayPaymentState(row);
    if(stay.stage==='payment_due' || stay.stage==='deposit_due'){
      btns += '<button class="btn bp" onclick="resumeStkPayment('+id+')">'+(stay.stage==='deposit_due'?'Pay Deposit via M-Pesa':'Pay via M-Pesa')+'</button>';
    } else if(stay.stage==='balance_due'){
      btns += '<button class="btn bp" onclick="resumeBalancePayment('+id+')">Pay Balance via M-Pesa</button>';
    }
  } else if(row.type==='rent' && row.payment_status!=='paid' && row.status!=='cancelled'){
    btns += '<button class="btn bp" onclick="resumeStkPayment('+id+')">Pay via M-Pesa</button>';
  }
  if(row.can_request_refund) btns += '<button class="btn bp" onclick="requestStayRefund('+id+')">Get Refund via M-Pesa</button>';
  if(row.status!=='cancelled' && row.status!=='completed' && (!row.cancellation || row.cancellation.can_cancel)){
    var label=(row.listing_title||'this booking').replace(/'/g,"\\'");
    btns += '<button class="btn bda" onclick="openCancelModal('+row.id+',\''+label+'\')">Cancel</button>';
  }
  return btns;
}

let _cancelBookingId = null;

// What cancelling now means for the guest's money, from the server's own
// figures (cancellationQuote in server/stayCancellation.js). Exported for tests.
export function cancellationText(q){
  if(!q || !(q.paid>0)) return 'You haven\u2019t paid for this booking, so there is nothing to refund.';
  var fee=q.service_fee>0 ? ' OMARI\u2019s '+kes(q.service_fee)+' service fee is not refunded.' : '';
  var direct=q.paid_to_host>0 ? ' Ask your host about the '+kes(q.paid_to_host)+' you paid them directly.' : '';
  if(!(q.refund>0)) return 'Check-in is less than 48 hours away, so you won\u2019t get a refund.'+direct;
  return 'You paid '+kes(q.paid)+' and will get '+kes(q.refund)+' back'+(q.percent===100 ? '.' : ', half of the stay price you paid.')+fee
    +' Refunds are sent within 14 working days.'+direct;
}

export async function requestStayRefund(id){
  try{
    var res=await fetch('/api/payouts/refunds',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+localStorage.getItem('omari_token')},body:JSON.stringify({booking_id:id})});
    var data=await res.json();
    T(res.ok ? (data.status==='pending_approval' ? 'Refund requested. OMARI will approve it shortly.' : 'Your refund is on its way to your M-Pesa.') : (data.error||'Unable to request the refund'));
    renderBookings();
  } catch(err){ T('Unable to request the refund — check your connection'); }
}

export function openCancelModal(id, label){
  _cancelBookingId=id;
  var el=document.getElementById('cx-n'); if(el) el.textContent=label;
  var row=(_lastBookings||[]).find(function(r){ return r.kind!=='service' && Number(r.id)===Number(id); });
  var note=document.getElementById('cx-refund'); if(note) note.textContent=cancellationText(row && row.cancellation);
  OM2('m-cancel');
}

// The kind of booking each card is, so one list can hold them all.
var BOOKING_KIND_LABEL = {stay:'BnB / Stay', rent:'Rental', buy:'Property Viewing', service:'Service'};
var BOOKING_KIND_FILTERS = [['all','All'],['stay','BnBs & Stays'],['property','Properties'],['service','Services']];
var _bookingKindFilter = 'all';

export function bookingKindOf(row){
  if(row.kind==='service') return 'service';
  return row.type==='stay' ? 'stay' : 'property';
}

// Every booking the signed-in user has made, newest first: stays and BnBs,
// rentals and property viewings (GET /api/bookings) and service bookings
// (GET /api/services/market/bookings). Both routes return only the caller's
// own bookings. Exported for tests.
export function mergeUserBookings(propertyRows, serviceRows){
  var all = (propertyRows||[]).map(function(r){ return Object.assign({}, r, {kind:'property'}); })
    .concat((serviceRows||[]).map(function(r){ return Object.assign({}, r, {kind:'service'}); }));
  return all.sort(function(a, b){ return new Date(b.created_at||0) - new Date(a.created_at||0); });
}

function propertyBookingCardHtml(row){
  var pill=BOOKING_STATUS_PILL[row.status]||'spp';
  var label=row.cancelled_by==='expired' ? 'Expired' : (BOOKING_STATUS_LABEL[row.status]||row.status);
  var fields=bookingFields(row);
  return '<div class="bkc" data-booking-kind="'+bookingKindOf(row)+'">'
    +'<div class="bkt"><div><div class="bk-kind">'+BOOKING_KIND_LABEL[row.type]+'</div><div class="bkid">'+escapeHtml(row.reference||'')+'</div></div><div class="sp '+pill+'">'+escapeHtml(label||'')+'</div></div>'
    +'<div class="bkg">'+fields.map(function(f){return '<div><div class="bkl">'+escapeHtml(f[0])+'</div><div class="bkv">'+escapeHtml(f[1])+'</div></div>';}).join('')+'</div>'
    +'<div class="bka">'+bookingActions(row)+'</div>'
  +'</div>';
}

function serviceCardHtml(row){
  var card = typeof window!=='undefined' && typeof window.serviceBookingCardHtml==='function' ? window.serviceBookingCardHtml(row) : '';
  return '<div data-booking-kind="service"><div class="bk-kind">'+BOOKING_KIND_LABEL.service+'</div>'+card+'</div>';
}

var _lastBookings = null;
var _serviceBookingsFailed = false;

export function setBookingKindFilter(kind){
  _bookingKindFilter = kind;
  paintBookings();
}

function paintBookings(){
  var list=document.getElementById('bk-list'), emp=document.getElementById('bk-emp');
  if(!list || !_lastBookings) return;
  var rows=_lastBookings.filter(function(r){ return _bookingKindFilter==='all' || bookingKindOf(r)===_bookingKindFilter; });
  var chips='<div class="fb bk-filters" role="group" aria-label="Show bookings">'+BOOKING_KIND_FILTERS.map(function(f){
    var n=f[0]==='all' ? _lastBookings.length : _lastBookings.filter(function(r){ return bookingKindOf(r)===f[0]; }).length;
    return '<button type="button" class="fc'+(_bookingKindFilter===f[0]?' on':'')+'" aria-pressed="'+(_bookingKindFilter===f[0])+'" onclick="setBookingKindFilter(\''+f[0]+'\')">'+f[1]+' ('+n+')</button>';
  }).join('')+'</div>';
  var warn=_serviceBookingsFailed ? '<div class="form-error" role="alert" style="margin-bottom:14px;">Your service bookings couldn\u2019t be loaded just now. Refresh to try again.</div>' : '';
  if(_lastBookings.length===0 && !_serviceBookingsFailed){
    list.innerHTML='';
    if(emp) emp.style.display='block';
    return;
  }
  if(emp) emp.style.display='none';
  list.innerHTML=chips+warn+(rows.length
    ? rows.map(function(r){ return r.kind==='service' ? serviceCardHtml(r) : propertyBookingCardHtml(r); }).join('')
    : '<div style="text-align:center;padding:32px;color:var(--stone);">No bookings of this kind yet.</div>');
}

export async function renderBookings(){
  var list=document.getElementById('bk-list'), emp=document.getElementById('bk-emp');
  if(!list) return;
  var token=localStorage.getItem('omari_token');
  if(!token){
    list.innerHTML='';
    if(emp){ emp.style.display='block'; emp.querySelector('div:nth-child(2)').textContent='Sign in to view your bookings'; }
    return;
  }
  var headers={Authorization:'Bearer '+token};
  var getJson=function(url){ return fetch(url,{headers:headers}).then(function(r){ return r.ok ? r.json() : null; }).catch(function(err){ console.error('Failed to load '+url+':',err); return null; }); };
  var results=await Promise.all([getJson('/api/bookings'), getJson('/api/services/market/bookings')]);
  var propertyRows=results[0], serviceRows=results[1];
  // Not "no bookings yet": they couldn't be fetched.
  if(!propertyRows){
    if(emp) emp.style.display='none';
    _lastBookings=null;
    showLoadError(list, 'your bookings', renderBookings);
    return;
  }
  _serviceBookingsFailed=!serviceRows;
  _lastBookings=mergeUserBookings(propertyRows, serviceRows||[]);
  paintBookings();
}

export async function confirmCancelBooking(){
  var id=_cancelBookingId; if(!id) return;
  try{
    var res=await fetch('/api/bookings/'+id+'/cancel',{method:'PATCH',headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}});
    var data=await res.json();
    CM('m-cancel');
    if(!res.ok){ T(data.error||'Unable to cancel booking'); return; }
    T(Number(data.refund_amount)>0 ? 'Booking cancelled. '+kes(data.refund_amount)+' is owed back to you.' : 'Booking cancelled');
    renderBookings();
  } catch(err){ CM('m-cancel'); T('Unable to cancel — check your connection'); }
}
