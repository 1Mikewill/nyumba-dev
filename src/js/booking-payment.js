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
// Covers: opening a booking modal for a real listing (buy/rent/stay),
// submitting it as a real POST /api/bookings call, the real M-Pesa STK push
// + polling that follows a paid booking (rent deposit, stay total), and the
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

import { OM2, CM, T, navigate } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';

// ── Shared "which listing is this booking modal open for" state ─────────
// Set by OBuy/ORent/OS_stay below (and by app.js's own ORealLand, via the
// setter) and read by their matching startBuyBooking/startRentBooking/
// startStayBooking (and by app.js's submitLandEnquiry, via the getter).
let _activeBooking = null;
export function getActiveBooking() { return _activeBooking; }
export function setActiveBooking(v) { _activeBooking = v; }

// ── Buy: schedule a viewing (no payment) ──────────────────────────────────
export function OBuy(id){
  const row=window.REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to schedule a viewing'); navigate('signin'); return; }
  _activeBooking={type:'buy',listingId:id};
  document.getElementById('bkb-nm').textContent=row.title;
  document.getElementById('bkb-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county+' · KES '+Number(row.price).toLocaleString();
  document.getElementById('bkb-date').value=new Date().toISOString().split('T')[0];
  document.getElementById('bkb-time').selectedIndex=0;
  document.getElementById('bkb-ph').value='';
  document.getElementById('bkb-notes').value='';
  OM2('m-book-buy');
}

export async function startBuyBooking(){
  if(!window.currentUser){ T('Please sign in to schedule a viewing'); navigate('signin'); return; }
  var b=_activeBooking; if(!b||b.type!=='buy') return;
  var date=(document.getElementById('bkb-date')||{}).value;
  var time=(document.getElementById('bkb-time')||{}).value;
  var phone=(document.getElementById('bkb-ph')||{}).value.trim();
  var notes=(document.getElementById('bkb-notes')||{}).value.trim();
  if(!date||!phone){ T('Please fill in a preferred date and phone number'); return; }
  var btn=document.getElementById('bkb-submit-btn');
  if(btn){ btn.disabled=true; btn.textContent='Submitting…'; }
  try{
    var res=await fetch('/api/bookings',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ listing_id:b.listingId, type:'buy', check_in:date,
        notes:'Preferred time: '+time+' · Phone: '+phone+(notes?'\n'+notes:'') }),
    });
    var data=await res.json();
    if(!res.ok){ T(data.error||'Unable to schedule viewing'); return; }
    CM('m-book-buy');
    T('Viewing requested! An agent will confirm shortly ✓');
    if(typeof renderBookings==='function') renderBookings();
  } catch(err){ console.error('Failed to schedule viewing:',err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled=false; btn.textContent='Request Viewing'; } }
}

// ── Rent: pay a deposit (+ agency fee where applicable) via M-Pesa ───────
export function ORent(id){
  const row=window.REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to enquire'); navigate('signin'); return; }
  _activeBooking={type:'rent',listingId:id};
  document.getElementById('bkr-nm').textContent=row.title;
  document.getElementById('bkr-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county+' · KES '+Number(row.price).toLocaleString()+'/mo';
  document.getElementById('bkr-movein').value=new Date().toISOString().split('T')[0];
  document.getElementById('bkr-dur').selectedIndex=1;
  document.getElementById('bkr-ph').value='';
  calcBookRent();
  OM2('m-book-rent');
}

export function calcBookRent(){
  var b=_activeBooking; if(!b||b.type!=='rent') return;
  var row=window.REAL_PROPERTIES_CACHE[b.listingId]; if(!row) return;
  var rent=Number(row.price);
  // Mirrors the server's own re-derivation in POST /api/bookings exactly
  // (which is what actually gets charged) -- this is a live preview, not the
  // source of truth: a landlord's own deposit_amount, or a 2x-rent estimate
  // for a listing that hasn't set one; the agency fee only applies when the
  // listing's owner is a real agent, never a self-listing landlord.
  var dep = row.deposit_amount!=null ? Number(row.deposit_amount) : rent*2;
  var hasAgent = row.agent_role === 'agent';
  var af = hasAgent ? rent : 0;
  var due = dep + af;
  document.getElementById('bkr-l1').textContent='Monthly rent';
  document.getElementById('bkr-l1v').textContent='KES '+rent.toLocaleString();
  document.getElementById('bkr-dep-label').textContent = row.deposit_amount!=null ? 'Deposit' : 'Deposit (est. 2 months)';
  document.getElementById('bkr-dep').textContent='KES '+dep.toLocaleString();
  document.getElementById('bkr-af-row').style.display = hasAgent ? '' : 'none';
  document.getElementById('bkr-af').textContent='KES '+af.toLocaleString();
  document.getElementById('bkr-note').textContent = 'Full lease total is billed monthly after move-in — only the deposit'+(hasAgent?' and agency fee are':' is')+' due now.';
  document.getElementById('bkr-tot').textContent='KES '+due.toLocaleString();
  document.getElementById('bkr-tot').dataset.amt=due;
}

export async function startRentBooking(){
  if(!window.currentUser){ T('Please sign in to enquire'); navigate('signin'); return; }
  var b=_activeBooking; if(!b||b.type!=='rent') return;
  var moveIn=(document.getElementById('bkr-movein')||{}).value;
  var phone=(document.getElementById('bkr-ph')||{}).value.trim();
  var total=Number((document.getElementById('bkr-tot')||{}).dataset.amt||0);
  if(!phone){ T('Please enter your M-Pesa phone number'); return; }
  if(!total){ T('Unable to compute deposit amount'); return; }
  var row=window.REAL_PROPERTIES_CACHE[b.listingId];
  var btn=document.getElementById('bkr-submit-btn');
  if(btn){ btn.disabled=true; btn.textContent='Creating booking…'; }
  try{
    var bres=await fetch('/api/bookings',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ listing_id:b.listingId, type:'rent', check_in:moveIn, total_amount:total }),
    });
    var bdata=await bres.json();
    if(!bres.ok){ T(bdata.error||'Unable to create booking'); return; }
    b.bookingId=bdata.id;
    CM('m-book-rent');
    startStkPayment(bdata.id, phone, total, (row?row.title+' Deposit':'Rental Deposit'));
  } catch(err){ console.error('Failed to create booking:',err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled=false; btn.textContent='Pay with M-Pesa'; } }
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
    if(!res.ok) return;
    _stayFacilities = await res.json();
    if(_activeBooking.listingId!==listingId) return;
    if(!_stayFacilities.length) return;
    // rate_unit is now allowlisted server-side (server/routes/facilities.js),
    // but escaping it here too is defense in depth, not redundant -- the
    // server check is the real fix for the stored-XSS this closed (OMARI
    // REVIEWER finding, High: this exact field reached innerHTML unescaped),
    // this is what stops a future regression there from reopening it here.
    const unitLabel = { per_booking:'per booking', per_night:'per night', per_guest:'per guest', per_session:'per session' };
    list.innerHTML = _stayFacilities.map(function(f){
      var safeUnit = escapeHtml(String(f.rate_unit));
      return '<label style="display:flex;align-items:center;gap:8px;padding:8px 0;font-size:13px;cursor:pointer;">'
        +'<input type="checkbox" value="'+f.id+'" data-rate-unit="'+safeUnit+'" data-price="'+Number(f.price)+'" onchange="calcBookStay()">'
        +'<span style="flex:1;">'+escapeHtml(f.name)+'</span>'
        +'<span style="color:var(--stone);">KES '+Number(f.price).toLocaleString()+' '+(unitLabel[f.rate_unit]||safeUnit)+'</span>'
      +'</label>';
    }).join('');
    wrap.style.display = '';
  } catch(err){ console.error('Failed to load stay facilities:', err); }
}

// ── Stay: pay the full total via M-Pesa ───────────────────────────────────
export function OS_stay(id){
  const row=window.REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to book'); navigate('signin'); return; }
  _activeBooking={type:'stay',listingId:id};
  document.getElementById('bks-nm').textContent=row.title;
  document.getElementById('bks-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county;
  const td=new Date(),td2=new Date(td);td2.setDate(td2.getDate()+3);
  document.getElementById('bks-in').value=td.toISOString().split('T')[0];
  document.getElementById('bks-out').value=td2.toISOString().split('T')[0];
  document.getElementById('bks-guests').value=2;
  document.getElementById('bks-ph').value='';
  loadStayFacilities(id).then(calcBookStay);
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

  var sf=Math.round((nl*nights+cl+facTotal)*.08), tot=nl*nights+cl+facTotal+sf;
  document.getElementById('bks-l1').textContent='KES '+nl.toLocaleString()+' × '+nights+' night'+(nights>1?'s':'');
  document.getElementById('bks-l1v').textContent='KES '+(nl*nights).toLocaleString();
  document.getElementById('bks-cl').textContent='KES '+cl.toLocaleString();
  document.getElementById('bks-sf').textContent='KES '+sf.toLocaleString();
  document.getElementById('bks-tot').textContent='KES '+tot.toLocaleString();
  document.getElementById('bks-tot').dataset.amt=tot;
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
    startStkPayment(bdata.id, phone, total, (row?row.title:'Stay booking'));
  } catch(err){ console.error('Failed to create booking:',err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled=false; btn.textContent='Pay with M-Pesa'; } }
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
    startStkPayment({
      bookingId: bookingId,
      phone: phone.trim(),
      amount: row.total_amount,
      description: row.listing_title||'Booking payment',
      onSuccess: typeof onSuccess==='function' ? onSuccess : null,
    });
  } catch(err){ T('Unable to resume payment — check your connection'); }
}

// ── "My Bookings" panel: status display, pay/cancel actions ─────────────
var BOOKING_STATUS_PILL = {pending:'spp', confirmed:'spc', completed:'spk', cancelled:'spx'};
var BOOKING_STATUS_LABEL = {pending:'Pending', confirmed:'Confirmed', completed:'Completed', cancelled:'Cancelled'};

function bookingFields(row){
  var loc = (row.listing_town||row.listing_county||'');
  if(row.type==='stay'){
    return [
      ['Property', row.listing_title||'Listing'],
      ['Check-in', row.check_in ? new Date(row.check_in).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}) : '—'],
      ['Check-out', row.check_out ? new Date(row.check_out).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}) : '—'],
      [row.payment_status==='paid'?'Total Paid':'Total Due', row.total_amount ? 'KES '+Number(row.total_amount).toLocaleString() : '—'],
    ];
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
  if((row.type==='stay'||row.type==='rent') && row.payment_status!=='paid' && row.status!=='cancelled'){
    btns += '<button class="btn bp" onclick="resumeStkPayment('+row.id+')">Pay via M-Pesa</button>';
  }
  if(row.status!=='cancelled' && row.status!=='completed'){
    var label=(row.listing_title||'this booking').replace(/'/g,"\\'");
    btns += '<button class="btn bda" onclick="openCancelModal('+row.id+',\''+label+'\')">Cancel</button>';
  }
  return btns;
}

let _cancelBookingId = null;

export function openCancelModal(id, label){
  _cancelBookingId=id;
  var el=document.getElementById('cx-n'); if(el) el.textContent=label;
  OM2('m-cancel');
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
  var rows=[];
  try{
    var res=await fetch('/api/bookings',{headers:{Authorization:'Bearer '+token}});
    if(res.ok) rows=await res.json();
  } catch(err){ console.error('Failed to load bookings:',err); }
  if(rows.length===0){
    list.innerHTML='';
    if(emp) emp.style.display='block';
    return;
  }
  if(emp) emp.style.display='none';
  list.innerHTML=rows.map(function(row){
    var pill=BOOKING_STATUS_PILL[row.status]||'spp';
    var label=BOOKING_STATUS_LABEL[row.status]||row.status;
    var fields=bookingFields(row);
    return '<div class="bkc">'
      +'<div class="bkt"><div class="bkid">'+row.reference+'</div><div class="sp '+pill+'">'+label+'</div></div>'
      +'<div class="bkg">'+fields.map(function(f){return '<div><div class="bkl">'+f[0]+'</div><div class="bkv">'+f[1]+'</div></div>';}).join('')+'</div>'
      +'<div class="bka">'+bookingActions(row)+'</div>'
    +'</div>';
  }).join('');
}

export async function confirmCancelBooking(){
  var id=_cancelBookingId; if(!id) return;
  try{
    var res=await fetch('/api/bookings/'+id+'/cancel',{method:'PATCH',headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}});
    var data=await res.json();
    CM('m-cancel');
    if(!res.ok){ T(data.error||'Unable to cancel booking'); return; }
    T('Booking cancelled');
    renderBookings();
  } catch(err){ CM('m-cancel'); T('Unable to cancel — check your connection'); }
}
