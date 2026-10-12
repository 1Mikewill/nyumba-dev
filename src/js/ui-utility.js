// ── UI utility modals and widgets: share, currency, About, legal, search ──
// Extracted from src/js/app.js. Seventh of the Phase 4 app.js splits called
// for in docs/IMPLEMENTATION_PLAN.md (WI-26), and the second-to-last of the eight
// planned (routing follows, deliberately last). Same leaf-module shape as
// booking-payment.js (WI-19), listings.js (WI-20), auth.js (WI-21),
// landlord.js (WI-22), agent-crm.js (WI-23), and services-marketplace.js
// (WI-24): real state, real DOM work, and real handlers live here; app.js
// imports what it still wires up and re-exposes anything an inline onclick=""
// attribute calls by name, since those always resolve against the global scope.
//
// Covers:
//  - Social share: openShareModal(propId) and its three ad-copy tabs
//    (short/full/diaspora), plus the copy-text, copy-link, WhatsApp, Facebook,
//    Instagram, X, and SMS actions. Serves both real listings (read from
//    REAL_PROPERTIES_CACHE) and the legacy PROPS mock listings.
//  - Currency switcher: applyCurrencyToPrices(), toggleCurrencyMenu(),
//    setCurrency(), and the boot-time initCurrencySwitcher() (see below).
//  - The About modal (openAbout()).
//  - Privacy Policy and Terms of Service modals (openPrivacyPolicy(),
//    openTermsOfService()), plus legalContentToHtml() and LEGAL_DRAFT_NOTICE,
//    which both use.
//  - The live property-search dropdown under the hero search box
//    (initSearchOverlay()).
//  - The "Coming soon" popup for social icons with no real account yet
//    (openSocialComingSoon()) -- still used by index.html's X, LinkedIn, and
//    YouTube footer links.
//
// ── What did NOT move, and why ───────────────────────────────────────────
//  - Every window.X = X line for these functions stays in app.js, untouched.
//    app.js still owns global exposure, so inline onclick="" markup in
//    index.html and the template strings built in this file and its
//    neighbours keeps resolving with no change to the markup itself.
//  - Routing. The nav "Properties" dropdown (toggleNavPropertiesMenu(),
//    navGoProperties(), and their outside-click listener) sits between the two
//    currency pieces in app.js and calls SP(), so it stays in app.js. So does
//    doSearch(), which the search overlay reaches only through an onclick=""
//    string, never a bare call.
//  - setTimeout(initSearchOverlay, 300) stays in app.js's FINAL INIT block,
//    next to updateNotifBadge() and the footer link patching. It is boot
//    wiring, and it belongs with the rest of that block.
//  - PROPS, AGENTS, REAL_PROPERTIES_CACHE, and PLATFORM_STATS stay in app.js.
//    This file reaches them only through the read-only wrappers in
//    ui-primitives.js (see the "Four more crossings" block there). AGENTS
//    needed a window binding added for this, following the PROPS precedent.
//    PLATFORM_STATS is reassigned by loadPlatformStats(), not mutated in place,
//    so a snapshot read would go stale. Its About-modal refresh decision
//    therefore moved to a single app.js function instead (see
//    refreshPlatformStatCards() in ui-primitives.js).
//
// ── Imports and crossings ────────────────────────────────────────────────
// Only ui-primitives.js and rendering.js. Neither imports anything from
// app.js or from this file, so the graph has no cycle. Every app.js crossing
// goes through a named wrapper in ui-primitives.js, never a raw window.X in
// this file. The window.open() and window.location.href calls below are
// browser globals, not app.js crossings.
//
// ── State ownership (every module-level var/let/const, enumerated) ──────────
//  - APP_URL, AD_COPY, REAL_AD_COPY, FX_RATES, LEGAL_DRAFT_NOTICE -- static
//    constants (a base URL, copy templates, the FX table, an HTML notice).
//    Nothing to reset.
//  - legalContentToHtml() -- a pure function over its argument. Nothing to reset.
//  - _sharePropId, _shareTab, _shareIsReal -- per-open-modal state, not session
//    state. Every openShareModal() call sets all three before anything reads
//    them. The real branch sets _shareIsReal, _sharePropId, and _shareTab, and
//    so does the mock branch before its own early returns. Nothing outside
//    openShareModal()/the share buttons reads them, and no sign-out path
//    touches them. Not reset.
//  - CURRENT_CURRENCY -- the active display currency ('KES'/'USD'/'GBP').
//    Deliberately NOT reset on sign-out. It is a device-level display
//    preference, persisted in localStorage('omari_currency') and read back at
//    load, and it is not user data. Clearing only the in-memory value would
//    desync it from localStorage, and the same device should keep its chosen
//    currency across accounts. resetSessionScopedCaches() in app.js never
//    touched it before this extraction either. Flagged in the report for
//    confirmation.
//
// ── Bare-identifier audit (first established bug class) ──────────────────
// Every bare function call in this file was traced to a local definition, an
// import, or a browser global (document, navigator, localStorage, window.open,
// window.location, Number, Math, String, JSON). The imported names are T, OM2,
// CM (ui-primitives.js), getPropertyCache/getDemoProperties/getDemoAgents/
// refreshPlatformStatCards (ui-primitives.js), and escapeHtml/safeAssetUrl
// (rendering.js). The earlier app.js code that called SP(), OProp(), doSearch(),
// and CM() only from inside onclick="" strings is unchanged, and those strings
// resolve against window at click time as before.
//
// ── Boot-time call: initCurrencySwitcher() (the most important check) ──────
// initCurrencySwitcher() is NOT called from the boot sequence. It is called
// from a top-level if/else at the bottom of the currency section:
//   if (document.readyState === 'loading') DOMContentLoaded else call now.
// This file is evaluated as a module (main.js imports app.js, which imports
// this file; index.html loads main.js as type="module"). Module scripts run
// after parsing, so readyState is 'interactive' and the else branch fires
// immediately, during this file's evaluation. The timing matches the old
// location: the call used to run during app.js's evaluation, earlier than
// app.js's own boot code.
//  - What it reaches: FX_RATES and CURRENT_CURRENCY (both declared earlier in
//    this file, so no temporal-dead-zone risk), and the DOM nodes .cur-opt,
//    #cur-label, and .pp. It calls no window.X wrapper and no app.js binding,
//    so the "wrapper not assigned yet" trap cannot apply here.
//  - Price nodes at that moment: none. index.html has no static .pp price
//    markup, and nothing before renderAll() renders property cards. renderAll()
//    runs at the very end of app.js, later than this call, and it re-applies
//    the currency through rg() -> applyCurrencyToPrices(). So the initial call
//    is the same no-op it was before the move, and boot-time currency
//    conversion behaves exactly as it did.
//  - The document click listener at the top of the currency block also runs
//    at module evaluation. It only closes the currency menu on an outside
//    click, and it has no ordering dependency on app.js's own click listeners.
//
// ── Test pins (checked, not assumed) ─────────────────────────────────────
// No test pins any function, constant, or legal text in this file. The
// regex-matching tests that read src/js/app.js were checked one by one:
// no-fabricated-market-content (Market Trends, BLOG_ARTICLES, and openBlogArticle
// links), no-fake-payment-flow and no-unwired-backend-fakes (booking and
// services functions), landlord-portal (a comment only), and
// e2e/county-filter. tests/e2e/legal-pages.spec.js checks the rendered DOM
// text ("Draft", "Data Protection Act", "Governing Law"), not source text, so
// where the code lives does not affect it. The legal wording itself moved
// verbatim.
//
// ── Session reset ─────────────────────────────────────────────────────────
// This file exports no reset function. The only session-scoped candidate,
// CURRENT_CURRENCY, is deliberately not reset (see above). The share state is
// per-open. app.js's resetSessionScopedCaches() is unchanged.

import {
  T, OM2, CM, getPropertyCache, getDemoProperties, getDemoAgents, refreshPlatformStatCards,
  openPropertyDetail, runFullSearch,
} from './ui-primitives.js';
import { escapeHtml, safeAssetUrl } from './rendering.js';

// ═══ CURRENCY SWITCHER (top-right nav dropdown, Diaspora) ═══
// KES is the canonical currency everywhere in PROPS/rendered markup; other
// currencies are display-only conversions derived from the original KES text,
// never a second source of truth.
let CURRENT_CURRENCY = localStorage.getItem('omari_currency') || 'KES';
const FX_RATES = { KES: 1, USD: 130, GBP: 165 }; // KES per unit (approx)

export function applyCurrencyToPrices(){
  // .trend-price (Market Trends) uses abbreviated "178K/m²" notation rather
  // than comma-grouped digits -- left in KES rather than mis-converting it.
  var rate = FX_RATES[CURRENT_CURRENCY];
  var label = CURRENT_CURRENCY;
  document.querySelectorAll('.pp').forEach(function(el){
    if(el.dataset.origKes === undefined) el.dataset.origKes = el.innerHTML;
    if(CURRENT_CURRENCY === 'KES'){
      el.innerHTML = el.dataset.origKes;
    } else {
      el.innerHTML = el.dataset.origKes.replace(/KES ([\d,]+)/g, function(m, n){
        var kes = parseInt(n.replace(/,/g,''));
        return label + ' ' + Math.round(kes / rate).toLocaleString();
      });
    }
  });
}

export function toggleCurrencyMenu(){
  document.getElementById('cur-menu')?.classList.toggle('open');
}

export function setCurrency(cur){
  CURRENT_CURRENCY = cur;
  localStorage.setItem('omari_currency', cur);
  document.querySelectorAll('.cur-opt').forEach(function(o){ o.classList.toggle('on', o.dataset.cur === cur); });
  var label = document.getElementById('cur-label'); if(label) label.textContent = cur;
  document.getElementById('cur-menu')?.classList.remove('open');
  applyCurrencyToPrices();
  T(cur === 'KES' ? 'Showing prices in KES' : 'Showing prices in ' + cur + ' (approx.)');
}

// Close the currency dropdown on an outside click, same convention as modals.
document.addEventListener('click', function(e){
  var wrap = document.getElementById('cur-wrap');
  if(wrap && !wrap.contains(e.target)) document.getElementById('cur-menu')?.classList.remove('open');
});

function initCurrencySwitcher(){
  document.querySelectorAll('.cur-opt').forEach(function(o){ o.classList.toggle('on', o.dataset.cur === CURRENT_CURRENCY); });
  var label = document.getElementById('cur-label'); if(label) label.textContent = CURRENT_CURRENCY;
  applyCurrencyToPrices();
}
if(document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCurrencySwitcher);
} else {
  initCurrencySwitcher();
}

// ══════════════════════════════════════════════════
// SOCIAL SHARE SYSTEM
// ══════════════════════════════════════════════════
var APP_URL='https://omari.co.ke';
var _sharePropId=null, _shareTab='short', _shareIsReal=false;

var AD_COPY={
  short:function(p,ag){
    return '🏠 *'+p.n+'*\n📍 '+p.l+'\n💰 '+p.p+(p.s||'')+'\n'+(p.beds?'🛏 '+p.beds+' Beds   ':'')+( p.baths?'🚿 '+p.baths+' Baths   ':'')+'📐 '+p.sz+'\n\n👤 '+ag.n+' · '+(ag.phone||'+254 797 330 662')+'\n🔗 '+APP_URL+'/listing\n\n_OMARI — Kenya\'s Trusted Real Estate Platform_';
  },
  full:function(p,ag){
    var feats=(p.feat||[]).slice(0,5).map(function(f){return '• '+f;}).join('\n');
    return '🏠 *PROPERTY FOR '+(p.t==='rent'?'RENT':p.t==='stay'?'BNB & STAY':'SALE')+' — '+p.l.toUpperCase()+'*\n\n*'+p.n+'*\n📍 '+p.l+'\n💰 *'+p.p+(p.s||'')+'*\n\n'+(p.beds?'🛏 '+p.beds+' Bedrooms\n':'')+(p.baths?'🚿 '+p.baths+' Bathrooms\n':'')+'📐 Size: '+p.sz+'\n\n✨ *Key Features:*\n'+feats+'\n\n✅ Verified Listing\n\n👤 *Agent:* '+ag.n+'\n📞 '+(ag.phone||'+254 797 330 662')+'\n\n🔗 Full details: '+APP_URL+'/listing\n📲 Book viewing: '+APP_URL+'\n\n_OMARI · omari.co.ke · M-Pesa Accepted_';
  },
  diaspora:function(p,ag){
    var usd=p.raw?'(approx. USD '+Math.round(p.raw/130).toLocaleString()+')':'';
    return '🇰🇪 *Investing in Kenya from Abroad?*\n\n*'+p.n+'*\n📍 '+p.l+'\n💰 '+p.p+(p.s||'')+' '+usd+'\n\n🏠 '+(p.beds?p.beds+' Bed · ':'')+( p.baths?p.baths+' Bath · ':'')+p.sz+'\n\n✅ Verified listing · Title deed confirmed\n📹 Virtual tour available — explore remotely\n📅 Live video call with agent available\n💳 USD/GBP/SWIFT payments accepted\n📜 Legal escrow & conveyancing support\n\n👤 *Agent:* '+ag.n+'\n📞 '+(ag.phone||'+254 797 330 662')+'\n\n🔗 '+APP_URL+'/listing\n\n_OMARI — Trusted by the Kenyan Diaspora_';
  }
};

// Real-listing equivalent of AD_COPY -- same three tabs, real fields. Unlike
// the mock version, "Verified" claims are only made when verification_tier
// actually says so, not unconditionally.
var REAL_AD_COPY={
  short:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    var specs=(row.bedrooms?'🛏 '+row.bedrooms+' Beds   ':'')+(row.bathrooms?'🚿 '+row.bathrooms+' Baths   ':'')+(row.size?'📐 '+row.size:'');
    return '🏠 *'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 '+priceLabel+'\n'+specs+'\n\n👤 '+(row.agent_name||'OMARI Agent')+' · '+(row.agent_phone||'')+'\n🔗 '+APP_URL+'\n\n_OMARI — Kenya\'s Trusted Real Estate Platform_';
  },
  full:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    var typeLabel=row.type==='rent'?'RENT':row.type==='stay'?'BNB & STAY':'SALE';
    var feats=Array.isArray(row.features)?row.features:[];
    var body=feats.length ? feats.slice(0,6).map(function(f){return '✓ '+f;}).join('\n') : (row.description||'');
    return '🏠 *PROPERTY FOR '+typeLabel+' — '+((row.town||row.area||'')+', '+row.county).toUpperCase()+'*\n\n*'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 *'+priceLabel+'*\n\n'+(row.bedrooms?'🛏 '+row.bedrooms+' Bedrooms\n':'')+(row.bathrooms?'🚿 '+row.bathrooms+' Bathrooms\n':'')+(row.size?'📐 Size: '+row.size+'\n':'')+'\n✨ *Details:*\n'+body+'\n\n'+(row.verification_tier==='verified'?'✅ Verified Listing\n\n':'')+'👤 *Agent:* '+(row.agent_name||'OMARI Agent')+'\n📞 '+(row.agent_phone||'')+'\n\n🔗 '+APP_URL+'\n\n_OMARI · omari.co.ke · M-Pesa Accepted_';
  },
  diaspora:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    return '🇰🇪 *Investing in Kenya from Abroad?*\n\n*'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 '+priceLabel+'\n\n🏠 '+(row.bedrooms?row.bedrooms+' Bed · ':'')+(row.bathrooms?row.bathrooms+' Bath · ':'')+(row.size||'')+'\n\n'+(row.verification_tier==='verified'?'✅ Verified listing · Ownership document confirmed\n':'')+'📅 Live video call with agent available\n💳 USD/GBP/SWIFT payments accepted\n\n👤 *Agent:* '+(row.agent_name||'OMARI Agent')+'\n📞 '+(row.agent_phone||'')+'\n\n🔗 '+APP_URL+'\n\n_OMARI — Trusted by the Kenyan Diaspora_';
  }
};

export function openShareModal(propId){
  var real=getPropertyCache()[propId];
  if(real){
    _shareIsReal=true; _sharePropId=propId; _shareTab='short';
    var img=document.getElementById('sh-img');
    img.className='scp-img';
    img.style.backgroundImage=real.cover_photo?'url(\''+safeAssetUrl(real.cover_photo)+'\')':'';
    img.style.backgroundSize='cover'; img.style.backgroundPosition='center';
    document.getElementById('sh-badge').textContent=real.type==='rent'?'For Rent':real.type==='land'?'Land':real.type==='stay'?'BnB & Stays':'For Sale';
    document.getElementById('sh-price').textContent='KES '+Number(real.price).toLocaleString()+(real.type==='rent'?'/mo':real.type==='stay'?'/night':'');
    document.getElementById('sh-name').textContent=real.title;
    document.getElementById('sh-loc').textContent='📍 '+(real.town||real.area||'')+(real.county?', '+real.county:'');
    var rspecs=[real.bedrooms&&('🛏 '+real.bedrooms),real.bathrooms&&('🚿 '+real.bathrooms),real.size&&('📐 '+real.size)].filter(Boolean);
    document.getElementById('sh-specs').textContent=rspecs.join('  ');
    var rav=document.getElementById('sh-ag-av');
    rav.textContent=real.agent_name?real.agent_name.charAt(0).toUpperCase():'A';
    rav.className='sab-av'; rav.style.background='';
    document.getElementById('sh-ag-name').textContent=real.agent_name||'OMARI Agent';
    document.getElementById('sh-ag-info').textContent=(real.verification_tier==='verified'?'✓ OMARI Verified · ':'')+(real.agent_phone||'');
    document.querySelectorAll('.stab').forEach(function(t){t.classList.remove('on');});
    var rfirstTab=document.querySelector('.stab');if(rfirstTab)rfirstTab.classList.add('on');
    updateShareCopy();
    OM2('m-share');
    return;
  }
  _shareIsReal=false;
  var p=getDemoProperties()[propId];if(!p)return;
  var ag=getDemoAgents()[p.ag];if(!ag)return;
  _sharePropId=propId; _shareTab='short';
  // Preview card
  document.getElementById('sh-img').className='scp-img '+p.ic;
  document.getElementById('sh-badge').textContent=p.bdg;
  document.getElementById('sh-price').textContent=p.p+(p.s||'');
  document.getElementById('sh-name').textContent=p.n;
  document.getElementById('sh-loc').textContent='📍 '+p.l;
  var specs=[p.beds&&('🛏 '+p.beds),p.baths&&('🚿 '+p.baths),'📐 '+p.sz].filter(Boolean);
  document.getElementById('sh-specs').textContent=specs.join('  ');
  // Agent banner
  var av=document.getElementById('sh-ag-av');
  av.textContent=ag.i; av.className='sab-av '+(ag.avbg?'':ag.avc);
  if(ag.avbg)av.style.background=ag.avbg; else av.style.background='';
  document.getElementById('sh-ag-name').textContent=ag.n+' · '+ag.tx;
  document.getElementById('sh-ag-info').textContent='OMARI Verified Agent · '+(ag.phone||'+254 797 330 662');
  // Reset tabs
  document.querySelectorAll('.stab').forEach(function(t){t.classList.remove('on');});
  var firstTab=document.querySelector('.stab');if(firstTab)firstTab.classList.add('on');
  updateShareCopy();
  OM2('m-share');
}

export function setShareTab(el,tab){
  _shareTab=tab;
  document.querySelectorAll('.stab').forEach(function(t){t.classList.remove('on');});
  el.classList.add('on');
  updateShareCopy();
}

export function updateShareCopy(){
  if(_shareIsReal){
    var real=getPropertyCache()[_sharePropId];if(!real)return;
    var rfn=REAL_AD_COPY[_shareTab]||REAL_AD_COPY.short;
    var rel=document.getElementById('sh-copy');
    if(rel)rel.value=rfn(real);
    return;
  }
  var p=getDemoProperties()[_sharePropId];if(!p)return;
  var ag=getDemoAgents()[p.ag];
  var fn=AD_COPY[_shareTab]||AD_COPY.short;
  var el=document.getElementById('sh-copy');
  if(el)el.value=fn(p,ag);
}

export function copyShareText(){
  var ta=document.getElementById('sh-copy');if(!ta)return;
  if(navigator.clipboard){navigator.clipboard.writeText(ta.value).then(function(){T('Ad copy copied to clipboard ✓');});}
  else{ta.select();document.execCommand('copy');T('Copied ✓');}
}

export function copyPropertyLink(){
  var link=APP_URL+'/listing/'+_sharePropId;
  if(navigator.clipboard){navigator.clipboard.writeText(link).then(function(){T('Link copied ✓');});}
  else{T('Copy: '+link);}
  CM('m-share');
}

export function shareToWhatsApp(){
  updateShareCopy();
  var text=document.getElementById('sh-copy').value;
  window.open('https://wa.me/?text='+encodeURIComponent(text),'_blank');
  T('Opening WhatsApp…');
}
export function shareToFacebook(){
  var link=encodeURIComponent(APP_URL+'/listing/'+_sharePropId);
  window.open('https://www.facebook.com/sharer/sharer.php?u='+link,'_blank','width=600,height=500');
  T('Opening Facebook share…');
}
export function shareToInstagram(){
  updateShareCopy();
  var text=document.getElementById('sh-copy').value;
  if(navigator.clipboard){
    navigator.clipboard.writeText(text).then(function(){T('Caption copied — open Instagram and paste ✓');});
  } else { T('Copy the ad text above and paste into Instagram'); }
  CM('m-share');
}
export function shareToX(){
  var tweet;
  if(_shareIsReal){
    var real=getPropertyCache()[_sharePropId];if(!real)return;
    tweet='🏠 '+real.title+' — '+(real.town||real.area||'')+', '+real.county+'\n💰 KES '+Number(real.price).toLocaleString()+(real.type==='rent'?'/mo':real.type==='stay'?'/night':'')+'\n'+(real.bedrooms?'🛏 '+real.bedrooms+' ':'')+(real.bathrooms?'🚿 '+real.bathrooms+' ':'')+(real.size||'')+'\n\nListed on OMARI '+APP_URL+' #KenyaRealEstate #NairobiHomes #KenyaProperty';
  } else {
    var p=getDemoProperties()[_sharePropId];if(!p)return;
    tweet='🏠 '+p.n+' — '+p.l+'\n💰 '+p.p+(p.s||'')+'\n'+(p.beds?'🛏 '+p.beds+' ':('' ))+(p.baths?'🚿 '+p.baths+' ':'')+p.sz+'\n\nListed on OMARI '+APP_URL+' #KenyaRealEstate #NairobiHomes #KenyaProperty';
  }
  window.open('https://twitter.com/intent/tweet?text='+encodeURIComponent(tweet),'_blank','width=600,height=400');
  T('Opening X (Twitter)…');
}
export function shareToSMS(){
  var sms;
  if(_shareIsReal){
    var real=getPropertyCache()[_sharePropId];if(!real)return;
    sms=real.title+' - '+(real.town||real.area||'')+', '+real.county+' - KES '+Number(real.price).toLocaleString()+(real.type==='rent'?'/mo':real.type==='stay'?'/night':'')+'. Contact '+(real.agent_name||'OMARI')+': '+(real.agent_phone||'')+'. OMARI: '+APP_URL;
    window.location.href='sms:?body='+encodeURIComponent(sms);
    T('Opening SMS…');
    return;
  }
  var p=getDemoProperties()[_sharePropId];if(!p)return;
  var ag=getDemoAgents()[p.ag];
  sms=p.n+' - '+p.l+' - '+p.p+(p.s||'')+'. Contact '+ag.n+': '+(ag.phone||'+254 797 330 662')+'. OMARI: '+APP_URL;
  window.location.href='sms:?body='+encodeURIComponent(sms);
  T('Opening SMS…');
}
// ══════════════════════════════════════════════════════════════
// PROPERTY SEARCH — live results overlay
// ══════════════════════════════════════════════════════════════
export function initSearchOverlay(){
  var inp=document.getElementById('hs');
  if(!inp||inp.dataset.overlayInit)return;
  inp.dataset.overlayInit='1';

  var overlay=document.createElement('div');
  overlay.id='search-overlay';
  overlay.style.cssText='position:absolute;top:calc(100% + 6px);left:0;right:0;background:var(--sur);border:1px solid var(--bdr);border-radius:var(--r);box-shadow:var(--shm);z-index:200;max-height:320px;overflow-y:auto;display:none;';
  inp.parentElement.style.position='relative';
  inp.parentElement.appendChild(overlay);

  // Was Object.keys(getDemoProperties()) -- the same hardcoded demo list
  // used elsewhere in this app, filtered client-side. Now a real, debounced
  // fetch against the same GET /api/listings?q= search.js's own full-search
  // page already uses, so a suggestion here and a result on that page are
  // never two different answers to the same typed text.
  var debounceTimer=null;
  inp.addEventListener('input',function(){
    var typedValue=this.value;
    var q=typedValue.trim();
    if(debounceTimer) clearTimeout(debounceTimer);
    if(q.length<2){overlay.style.display='none';return;}
    debounceTimer=setTimeout(function(){ runOverlaySearch(q, typedValue); },250);
  });

  async function runOverlaySearch(q, typedValue){
    var rows=[];
    try{
      var res=await fetch('/api/listings?q='+encodeURIComponent(q)+'&limit=6');
      var data=res.ok?await res.json():{data:[]};
      rows=Array.isArray(data.data)?data.data:[];
    }catch(err){ console.error('Search overlay fetch failed:', err); }
    // A slower earlier request resolving after a faster later one must not
    // clobber what's now on screen with stale results for old text.
    if(inp.value!==typedValue) return;
    if(!rows.length){overlay.style.display='none';return;}
    // showRealListingQuickView() (opened by openPropertyDetail() below, via
    // OProp()'s real-id dispatch) reads the clicked listing out of this same
    // cache and silently no-ops if it isn't there yet -- these rows have
    // never been fetched anywhere else, so they need caching here too.
    var cache=getPropertyCache();
    rows.forEach(function(row){ cache[row.id]=row; });
    // Built with DOM nodes, not an HTML string: property names and the typed
    // query go in through textContent, so nothing here is parsed as markup.
    // Click handlers are attached as real listeners rather than as inline
    // handler attributes, so they close over this overlay directly instead of
    // relying on a global name.
    overlay.replaceChildren();
    rows.forEach(function(row){
      var id=row.id;
      var p={
        n: row.title,
        l: (row.town||row.area||row.county||''),
        p: 'KES '+Number(row.price).toLocaleString(),
        s: row.type==='rent'?'/mo':row.type==='stay'?'/night':'',
        bdg: row.type==='rent'?'For Rent':row.type==='land'?'Land':row.type==='stay'?'BnB & Stays':'For Sale',
        bc: row.type==='rent'?'bbr':row.type==='land'?'bbl':row.type==='stay'?'bby':'bbs',
      };
      var rowEl=document.createElement('div');
      rowEl.style.cssText='display:flex;gap:10px;align-items:center;padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--bdr);transition:background .15s;';
      rowEl.addEventListener('mouseenter',function(){ this.style.background='var(--sur2)'; });
      rowEl.addEventListener('mouseleave',function(){ this.style.background=''; });
      rowEl.addEventListener('click',function(){
        overlay.style.display='none';
        openPropertyDetail(id);
      });
      var thumb=document.createElement('div');
      thumb.style.cssText='width:44px;height:36px;border-radius:7px;flex-shrink:0;background:var(--sur2);overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:16px;';
      if(row.cover_photo){
        var img=document.createElement('img');
        img.src=row.cover_photo;
        img.style.cssText='width:100%;height:100%;object-fit:cover;';
        thumb.appendChild(img);
      } else {
        thumb.textContent='🏠';
      }
      var text=document.createElement('div');
      text.style.cssText='flex:1;min-width:0;';
      var name=document.createElement('div');
      name.style.cssText='font-size:13px;font-weight:600;color:var(--dark);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      name.textContent=p.n;
      var meta=document.createElement('div');
      meta.style.cssText='font-size:11px;color:var(--stone);';
      meta.textContent='📍 '+p.l+' · '+p.p+(p.s||'');
      text.append(name,meta);
      var badge=document.createElement('div');
      badge.className='pbdg '+p.bc;
      badge.style.cssText='position:static;font-size:9px;';
      badge.textContent=p.bdg;
      rowEl.append(thumb,text,badge);
      overlay.appendChild(rowEl);
    });
    var all=document.createElement('div');
    all.style.cssText='padding:10px 14px;text-align:center;font-size:12.5px;color:var(--gm);font-weight:600;cursor:pointer;';
    all.textContent='See all results for "'+inp.value+'" →';
    all.addEventListener('mouseenter',function(){ this.style.background='var(--sur2)'; });
    all.addEventListener('mouseleave',function(){ this.style.background=''; });
    all.addEventListener('click',function(){ runFullSearch(); });
    overlay.appendChild(all);
    overlay.style.display='block';
  }

  document.addEventListener('click',function(e){
    if(!overlay.contains(e.target)&&e.target!==inp){overlay.style.display='none';}
  });
}

// ══════════════════════════════════════════════════════════════
// ABOUT & CAREERS MODAL (replaces "coming soon" toasts)
// ══════════════════════════════════════════════════════════════
export function openAbout(){
  var existing=document.getElementById('m-about');
  if(!existing){
    existing=document.createElement('div');
    existing.id='m-about';
    existing.className='mo';
    existing.addEventListener('click',function(e){if(e.target===existing)CM('m-about');});
    existing.innerHTML='<div class="md" style="max-width:580px;">'
      +'<div class="mh"><div class="mt">About OMARI</div><button class="mx" onclick="CM(\'m-about\')">✕</button></div>'
      +'<div class="mb">'
        +'<div style="display:flex;align-items:center;gap:14px;margin-bottom:20px;">'
          +'<img src="/omari-globe.png" alt="OMARI" style="width:52px;height:52px;border-radius:12px;">'
          +'<div><div style="font-family:\'Playfair Display\',serif;font-size:20px;font-weight:700;">OMARI Platform Ltd</div>'
          +'<div style="font-size:13px;color:var(--stone);">Nairobi, Kenya · Est. 2024 · Reg. PVT-2024-KE-08812</div></div>'
        +'</div>'
        +'<p style="font-size:13.5px;color:var(--stone);line-height:1.8;margin-bottom:14px;">OMARI is Kenya\'s most trusted real estate platform — connecting buyers, renters, investors, and agents with verified properties across all 47 counties. Built by Kenyans, for Kenya.</p>'
        // WI-22: a second copy of the About page's fabricated stat cards lived
        // here (3,200+ / 820+ / 50K+), so the same invented figures appeared in
        // two places. Now fed by the same loadPlatformStats() call as the About
        // page, reusing its element ids -- and the monthly-visitors card is
        // gone, since no analytics source exists to replace it with.
        +'<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:18px;">'
          +'<div style="background:var(--sur2);border-radius:var(--r);padding:14px;text-align:center;border:1px solid var(--bdr);"><div data-platform-stat="listings_total" style="font-family:\'Playfair Display\',serif;font-size:22px;font-weight:700;color:var(--dark);">—</div><div style="font-size:11.5px;color:var(--stone);">Properties Listed</div></div>'
          +'<div style="background:var(--sur2);border-radius:var(--r);padding:14px;text-align:center;border:1px solid var(--bdr);"><div data-platform-stat="verified_agents" style="font-family:\'Playfair Display\',serif;font-size:22px;font-weight:700;color:var(--dark);">—</div><div style="font-size:11.5px;color:var(--stone);">Verified Agents</div></div>'
          +'<div style="background:var(--sur2);border-radius:var(--r);padding:14px;text-align:center;border:1px solid var(--bdr);"><div data-platform-stat="counties_covered" style="font-family:\'Playfair Display\',serif;font-size:22px;font-weight:700;color:var(--dark);">—</div><div style="font-size:11.5px;color:var(--stone);">Counties Covered</div></div>'
        +'</div>'
        +'<div style="font-size:13px;color:var(--stone);line-height:1.8;">'
          +'<strong style="color:var(--dark);">Our Mission:</strong> To make property transactions in Kenya transparent, secure, and accessible — from the diaspora to the village.<br><br>'
          +'<strong style="color:var(--dark);">Contact:</strong> info@omariplatform.co.ke · +254 797 330 662 · Westlands, Nairobi'
        +'</div>'
        +'<div style="display:flex;gap:8px;margin-top:18px;">'
          +'<button class="btn bp" style="flex:1;justify-content:center;" onclick="SP(\'list-property\');CM(\'m-about\')">List a Property</button>'
          +'<button class="btn bg" style="flex:1;justify-content:center;" onclick="SP(\'agents\');CM(\'m-about\')">Find an Agent</button>'
          +'<button class="btn bg" onclick="CM(\'m-about\')">Close</button>'
        +'</div>'
      +'</div>'
    +'</div>';
    document.body.appendChild(existing);
  }
  // This modal is built lazily, long after loadPlatformStats() ran at boot, so
  // its stat cards would otherwise sit at "—" forever. Re-apply the cached
  // response (and fetch it if boot's attempt failed or hasn't landed yet).
  refreshPlatformStatCards();
  OM2('m-about');
}

// Footer social icons -- no real OMARI accounts exist on any of these
// platforms yet. Rather than link out to a fake/nonexistent external URL or
// a dead "#" link, each icon opens this one shared, real, on-brand modal.
// Swap this for a direct external link the moment a real account exists for
// that platform -- this is meant to be replaced piecemeal, not all at once.
export function openSocialComingSoon(platform){
  var existing = document.getElementById('m-social-soon');
  if(!existing){
    existing = document.createElement('div');
    existing.id = 'm-social-soon';
    existing.className = 'mo';
    existing.addEventListener('click', function(e){ if(e.target===existing) CM('m-social-soon'); });
    document.body.appendChild(existing);
  }
  existing.innerHTML = '<div class="md" style="max-width:400px;">'
    +'<div class="mh"><div class="mt" id="social-soon-title">' + escapeHtml(platform) + '</div><button class="mx" onclick="CM(\'m-social-soon\')">✕</button></div>'
    +'<div class="mb" style="text-align:center;padding:8px 4px 4px;">'
      +'<div style="font-size:36px;margin-bottom:10px;">🚧</div>'
      +'<div style="font-family:\'Playfair Display\',serif;font-size:17px;font-weight:700;color:var(--dark);margin-bottom:8px;">Coming soon</div>'
      +'<p style="font-size:13px;color:var(--stone);line-height:1.7;margin-bottom:20px;">We\'re not on ' + escapeHtml(platform) + ' yet, but we\'re building a real presence there. Check back soon.</p>'
      +'<button class="btn bg" style="width:100%;justify-content:center;" onclick="CM(\'m-social-soon\')">Close</button>'
    +'</div>'
  +'</div>';
  OM2('m-social-soon');
}
// Shared renderer for the two legal-document modals below: turns a plain-text
// block into real HTML, treating a line starting with "## " as a heading and
// "- " as a list item -- the same lightweight convention openBlogArticle()
// already uses for its own long-form modal content, extended with headings
// since a legal document needs real section structure, not just paragraphs.
function legalContentToHtml(text){
  var html = '';
  var inList = false;
  text.split('\n').forEach(function(line){
    line = line.trim();
    if(line.indexOf('## ')===0){
      if(inList){ html+='</ul>'; inList=false; }
      html += '<div style="font-family:\'Playfair Display\',serif;font-size:15.5px;font-weight:700;color:var(--dark);margin:22px 0 8px;">'+line.slice(3)+'</div>';
    } else if(line.indexOf('- ')===0){
      if(!inList){ html+='<ul style="margin:0 0 12px;padding-left:20px;">'; inList=true; }
      html += '<li style="font-size:13.5px;color:var(--stone);line-height:1.7;margin-bottom:4px;">'+line.slice(2)+'</li>';
    } else if(line){
      if(inList){ html+='</ul>'; inList=false; }
      html += '<p style="font-size:13.5px;color:var(--stone);line-height:1.75;margin:0 0 12px;">'+line+'</p>';
    }
  });
  if(inList) html+='</ul>';
  return html;
}

var LEGAL_DRAFT_NOTICE = '<div style="background:#FDF0ED;border:1px solid #F0C9C0;border-radius:var(--r);padding:12px 14px;margin-bottom:18px;font-size:12.5px;color:#9C3B2E;line-height:1.6;"><strong>Draft — not yet reviewed by counsel.</strong> This document was prepared to give the platform a real starting point instead of a placeholder, and describes OMARI\'s actual data handling and payment mechanics accurately as of the date below. It has not been reviewed by a lawyer and should not be treated as the operative legal document until it has.</div>';

export function openPrivacyPolicy(){
  var existing = document.getElementById('m-privacy');
  if(!existing){
    existing = document.createElement('div');
    existing.id = 'm-privacy';
    existing.className = 'mo';
    existing.addEventListener('click', function(e){ if(e.target===existing) CM('m-privacy'); });
    document.body.appendChild(existing);
  }
  var body = [
    'Effective date: 29 August 2026 · OMARI Platform Ltd, Westlands, Nairobi (Reg. PVT-2024-KE-08812) is the data controller for the personal data described below.',
    '## 1. What We Collect',
    'Account details you provide directly: name, email, phone number, and password (stored as a bcrypt hash, never in plain text). Depending on your role, we also collect: an EARB licence number and issue/expiry dates (agents); property ownership documents such as a title deed or lease agreement (landlords and agents, for listing verification); skills, location, and hourly rate (service providers).',
    'Property and booking data: listings you create, viewings and stays you book, service jobs you request or fulfil, and rent records if you use the Landlord Portal.',
    'Payment data: M-Pesa phone number, transaction amounts, and Safaricom-issued receipt numbers for every payment made or received through OMARI. We never see or store your M-Pesa PIN — that is entered directly on your own phone via Safaricom\'s STK prompt.',
    'Usage data: pages visited, searches performed, and alerts you set, used to show you relevant listings and to operate saved-search notifications.',
    '## 2. How We Use It',
    '- To create and secure your account, and to show you the dashboard appropriate to your role.',
    '- To process payments: collecting rent, bookings, and service fees via M-Pesa, and paying out verified balances to agents, landlords, and service providers.',
    '- To verify listings, agent licences, and service provider profiles before they are shown publicly, so that a "Verified" badge means something real.',
    '- To send you transactional communications: booking confirmations, payment receipts, alert matches, and account-security notices.',
    '- To investigate fraud or abuse reports, including comparing listing prices and photos against other listings to catch copy-paste scam patterns.',
    '## 3. Legal Basis for Processing',
    'We process your data under the Data Protection Act, 2019 (Kenya) on the following bases: performance of a contract (creating your account, processing a booking or payment you requested), your consent (marketing communications, which you can withdraw at any time), and our legitimate interest in keeping the platform safe from fraud and abuse.',
    '## 4. Who We Share It With',
    'We share the minimum data necessary with the following processors, each bound by their own data protection obligations: Safaricom (M-Pesa collection and payouts), Cloudinary (photo and document storage), Google (sign-in via Google Identity Services, and Maps for location features), and our email provider (transactional email delivery). We do not sell personal data to third parties, ever.',
    '## 5. How Long We Keep It',
    'Account and transaction data is kept for as long as your account is active, and for a reasonable period afterward to meet our legal and tax record-keeping obligations. Verification documents (title deeds, licences) are retained only as long as needed to support the verification they were submitted for, and are deleted on request once no longer required for an active or disputed listing.',
    '## 6. Your Rights',
    'Under the Data Protection Act, 2019, you have the right to: access the personal data we hold about you; request correction of inaccurate data; request deletion of your data, subject to our legal retention obligations; object to processing based on legitimate interest; and lodge a complaint with the Office of the Data Protection Commissioner (ODPC) if you believe your rights have been violated. To exercise any of these rights, contact us using the details below.',
    '## 7. Security',
    'Passwords are hashed with bcrypt and never stored in plain text. Sessions use JWTs that are immediately revoked platform-wide on password reset or role change. Payment amounts are always verified server-side, never trusted from your device. Despite these measures, no system is perfectly secure, and we encourage you to use a strong, unique password.',
    '## 8. Children\'s Privacy',
    'OMARI is not directed at, and does not knowingly collect data from, anyone under 18. If you believe a minor has created an account, contact us and we will remove it.',
    '## 9. Changes to This Policy',
    'We will update the effective date above whenever this policy changes, and post the updated version here. Material changes will also be announced on the platform.',
    '## 10. Contact Us',
    'OMARI Platform Ltd · Westlands, Nairobi, Kenya · info@omariplatform.co.ke · +254 797 330 662',
  ].join('\n');
  existing.innerHTML = '<div class="md mdw" style="max-width:640px;">'
    +'<div class="mh"><div class="mt">Privacy Policy</div><button class="mx" onclick="CM(\'m-privacy\')">✕</button></div>'
    +'<div class="mb">'+LEGAL_DRAFT_NOTICE+legalContentToHtml(body)
      +'<div style="border-top:1px solid var(--bdr);padding-top:16px;margin-top:8px;"><button class="btn bg" onclick="CM(\'m-privacy\')">Close</button></div>'
    +'</div>'
  +'</div>';
  OM2('m-privacy');
}
export function openTermsOfService(){
  var existing = document.getElementById('m-terms');
  if(!existing){
    existing = document.createElement('div');
    existing.id = 'm-terms';
    existing.className = 'mo';
    existing.addEventListener('click', function(e){ if(e.target===existing) CM('m-terms'); });
    document.body.appendChild(existing);
  }
  var body = [
    'Effective date: 29 August 2026 · These Terms govern your use of the OMARI platform, operated by OMARI Platform Ltd, Westlands, Nairobi (Reg. PVT-2024-KE-08812). By creating an account or using OMARI, you agree to these Terms.',
    '## 1. Eligibility',
    'You must be at least 18 years old and able to form a binding contract under Kenyan law to create an OMARI account.',
    '## 2. Accounts and Roles',
    'OMARI offers five account types — buyer, agent, landlord, service provider, and admin — each with role-specific capabilities. You are responsible for keeping your password confidential and for all activity under your account. Agents must submit a real EARB licence for verification before receiving a Verified badge; service providers remain hidden from the public marketplace until an administrator verifies their profile.',
    '## 3. Listings and Verification',
    'Agents and landlords are solely responsible for the accuracy of the listings they create, including price, description, and legal status of the property. OMARI\'s listing verification (an automated price/duplicate-content check, plus human review of submitted ownership documents) is a fraud-reduction measure, not a guarantee of legal title, and does not make OMARI a party to any resulting sale or lease. Report suspected fraudulent listings to info@omariplatform.co.ke.',
    '## 4. Payments',
    'Bookings, rent, and service jobs are paid via M-Pesa directly through the platform. OMARI records every payment in a real, auditable ledger and takes a commission on stay bookings and, where configured, service jobs — never on rent payments, which are passed to the landlord in full. Landlords may separately subscribe to a recurring monthly premium for the rent-collection feature.',
    'Held funds (for example, a stay booking\'s payment) are released to the payee\'s available balance according to the type of transaction — at check-in for a stay, on job completion for a service job, or after a short holding window for rent — and can then be withdrawn to the recipient\'s own verified M-Pesa number. Withdrawals above a threshold set by OMARI require administrator approval before they are sent, as a fraud-prevention measure. Payout functionality may be unavailable at OMARI\'s discretion while it is being rolled out.',
    '## 5. Service Marketplace',
    'Service providers listed on OMARI are independent contractors, not OMARI employees or agents. A service booking made through OMARI forms a contract between you and the provider directly; OMARI facilitates the connection, the request/quote/payment flow, and holds the payment until the job is confirmed complete, but is not a party to the underlying service agreement and does not guarantee the quality of work performed.',
    '## 6. Prohibited Conduct',
    '- Listing a property you do not have the legal right to sell, rent, or advertise.',
    '- Submitting fraudulent verification documents or impersonating another person or business.',
    '- Attempting to circumvent OMARI\'s payment system to avoid applicable commissions.',
    '- Using the platform to harass, defraud, or discriminate against another user.',
    '- Attempting to interfere with, probe, or bypass the platform\'s security measures.',
    '## 7. Disclaimers and Limitation of Liability',
    'OMARI is provided "as is." To the maximum extent permitted by Kenyan law, OMARI is not liable for indirect, incidental, or consequential damages arising from your use of the platform, disputes between users, or the accuracy of listings or provider work. Nothing in these Terms limits liability that cannot be excluded under Kenyan law.',
    '## 8. Suspension and Termination',
    'OMARI may suspend or terminate an account that violates these Terms, engages in fraud, or poses a risk to other users, with or without notice depending on severity. You may close your account at any time by contacting us.',
    '## 9. Governing Law',
    'These Terms are governed by the laws of the Republic of Kenya. Any dispute arising from these Terms or your use of OMARI will be subject to the exclusive jurisdiction of the courts of Kenya.',
    '## 10. Changes to These Terms',
    'We will update the effective date above whenever these Terms change, and post the updated version here. Continued use of OMARI after a change constitutes acceptance of the updated Terms.',
    '## 11. Contact Us',
    'OMARI Platform Ltd · Westlands, Nairobi, Kenya · info@omariplatform.co.ke · +254 797 330 662',
  ].join('\n');
  existing.innerHTML = '<div class="md mdw" style="max-width:640px;">'
    +'<div class="mh"><div class="mt">Terms of Service</div><button class="mx" onclick="CM(\'m-terms\')">✕</button></div>'
    +'<div class="mb">'+LEGAL_DRAFT_NOTICE+legalContentToHtml(body)
      +'<div style="border-top:1px solid var(--bdr);padding-top:16px;margin-top:8px;"><button class="btn bg" onclick="CM(\'m-terms\')">Close</button></div>'
    +'</div>'
  +'</div>';
  OM2('m-terms');
}
