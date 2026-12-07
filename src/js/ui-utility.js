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
//    openTermsOfService()), plus legalContentToHtml(), which both use.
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
//  - APP_URL, AD_COPY, REAL_AD_COPY, FX_RATES -- static constants (a base
//    URL, copy templates, the FX table). Nothing to reset.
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
import { SITE_HOST, SITE_URL } from '../../shared/site.js';
import { listingShareUrl } from '../../shared/share-photos.js';
import { canShareFiles, downloadSharePhotos, preparePhotoFiles, sharePhotoSources, sharePhotosNative } from './share-photos.js';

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
var APP_URL=SITE_URL;
var _sharePropId=null, _shareTab='short', _shareIsReal=false;

var AD_COPY={
  short:function(p,ag){
    return '🏠 *'+p.n+'*\n📍 '+p.l+'\n💰 '+p.p+(p.s||'')+'\n'+(p.beds?'🛏 '+p.beds+' Beds   ':'')+( p.baths?'🚿 '+p.baths+' Baths   ':'')+'📐 '+p.sz+'\n\n👤 '+ag.n+' · '+(ag.phone||'+254 797 330 662')+'\n🔗 '+APP_URL+'/listing\n\n_OMARI — Kenya\'s Trusted Real Estate Platform_';
  },
  full:function(p,ag){
    var feats=(p.feat||[]).slice(0,5).map(function(f){return '• '+f;}).join('\n');
    return '🏠 *PROPERTY FOR '+(p.t==='rent'?'RENT':p.t==='stay'?'BNB & STAY':'SALE')+' — '+p.l.toUpperCase()+'*\n\n*'+p.n+'*\n📍 '+p.l+'\n💰 *'+p.p+(p.s||'')+'*\n\n'+(p.beds?'🛏 '+p.beds+' Bedrooms\n':'')+(p.baths?'🚿 '+p.baths+' Bathrooms\n':'')+'📐 Size: '+p.sz+'\n\n✨ *Key Features:*\n'+feats+'\n\n✅ Verified Listing\n\n👤 *Agent:* '+ag.n+'\n📞 '+(ag.phone||'+254 797 330 662')+'\n\n🔗 Full details: '+APP_URL+'/listing\n📲 Book viewing: '+APP_URL+'\n\n_OMARI · '+SITE_HOST+' · M-Pesa Accepted_';
  },
  diaspora:function(p,ag){
    var usd=p.raw?'(approx. USD '+Math.round(p.raw/130).toLocaleString()+')':'';
    return '🇰🇪 *Investing in Kenya from Abroad?*\n\n*'+p.n+'*\n📍 '+p.l+'\n💰 '+p.p+(p.s||'')+' '+usd+'\n\n🏠 '+(p.beds?p.beds+' Bed · ':'')+( p.baths?p.baths+' Bath · ':'')+p.sz+'\n\n📹 Ask the agent for a video walkthrough\n✈️ OMARI diaspora tools (USD/GBP payments, live video viewings): coming soon\n\n👤 *Agent:* '+ag.n+'\n📞 '+(ag.phone||'+254 797 330 662')+'\n\n🔗 '+APP_URL+'/listing\n\n_OMARI · '+SITE_HOST+'_';
  }
};

// Real-listing equivalent of AD_COPY -- same three tabs, real fields. Unlike
// the mock version, "Verified" claims are only made when verification_tier
// actually says so, not unconditionally.
var REAL_AD_COPY={
  short:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    var specs=(row.bedrooms?'🛏 '+row.bedrooms+' Beds   ':'')+(row.bathrooms?'🚿 '+row.bathrooms+' Baths   ':'')+(row.size?'📐 '+row.size:'');
    return '🏠 *'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 '+priceLabel+'\n'+specs+'\n\n👤 '+(row.agent_name||'OMARI Agent')+' · '+(row.agent_phone||'')+'\n🔗 '+listingShareUrl(row.id)+'\n\n_OMARI — Kenya\'s Trusted Real Estate Platform_';
  },
  full:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    var typeLabel=row.type==='rent'?'RENT':row.type==='stay'?'BNB & STAY':'SALE';
    var feats=Array.isArray(row.features)?row.features:[];
    var body=feats.length ? feats.slice(0,6).map(function(f){return '✓ '+f;}).join('\n') : (row.description||'');
    return '🏠 *PROPERTY FOR '+typeLabel+' — '+((row.town||row.area||'')+', '+row.county).toUpperCase()+'*\n\n*'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 *'+priceLabel+'*\n\n'+(row.bedrooms?'🛏 '+row.bedrooms+' Bedrooms\n':'')+(row.bathrooms?'🚿 '+row.bathrooms+' Bathrooms\n':'')+(row.size?'📐 Size: '+row.size+'\n':'')+'\n✨ *Details:*\n'+body+'\n\n'+(row.verification_tier==='verified'?'✅ Verified Listing\n\n':'')+'👤 *Agent:* '+(row.agent_name||'OMARI Agent')+'\n📞 '+(row.agent_phone||'')+'\n\n🔗 '+listingShareUrl(row.id)+'\n\n_OMARI · '+SITE_HOST+' · M-Pesa Accepted_';
  },
  diaspora:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    return '🇰🇪 *Investing in Kenya from Abroad?*\n\n*'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 '+priceLabel+'\n\n🏠 '+(row.bedrooms?row.bedrooms+' Bed · ':'')+(row.bathrooms?row.bathrooms+' Bath · ':'')+(row.size||'')+'\n\n'+(row.verification_tier==='verified'?'✅ Verified listing · Ownership document confirmed\n':'')+'📹 Ask the agent for a video walkthrough\n✈️ OMARI diaspora tools (USD/GBP payments, live video viewings): coming soon\n\n👤 *Agent:* '+(row.agent_name||'OMARI Agent')+'\n📞 '+(row.agent_phone||'')+'\n\n🔗 '+listingShareUrl(row.id)+'\n\n_OMARI · '+SITE_HOST+'_';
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
    renderSharePhotos(real);
    updateShareCopy();
    OM2('m-share');
    return;
  }
  _shareIsReal=false;
  var p=getDemoProperties()[propId];if(!p)return;
  renderSharePhotos(null);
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

// The photos that go out with a share: a thumbnail strip under the preview
// card, and the download starts now so they're ready the moment someone taps
// WhatsApp or Instagram (see src/js/share-photos.js for why). The WhatsApp
// button's subtitle says what it will actually send on this device.
function renderSharePhotos(row){
  var strip=document.getElementById('sh-photos');
  var waSub=document.getElementById('sh-wa-sub');
  var saveBtn=document.getElementById('sh-save-photos');
  var urls=row?sharePhotoSources(row):[];
  var native=!!row&&urls.length>0&&canShareFiles();
  if(waSub) waSub.textContent=native?'Photos + details, via your share menu':'Direct message or status';
  if(saveBtn) saveBtn.style.display=urls.length?'':'none';
  var nativeBtn=document.getElementById('sh-native-btn');
  if(nativeBtn) nativeBtn.style.display=native?'':'none';
  if(!strip) return;
  if(!urls.length){ strip.style.display='none'; strip.innerHTML=''; return; }
  strip.style.display='';
  strip.innerHTML='<div class="sh-photos-row">'+urls.map(function(u,i){
    return '<div class="sh-photo" style="background-image:url(\''+escapeHtml(u)+'\')" role="img" aria-label="Photo '+(i+1)+'"></div>';
  }).join('')+'</div><div class="sh-photos-note">📷 '+urls.length+' photo'+(urls.length===1?'':'s')+' go'+(urls.length===1?'es':'')+' with your share</div>';
  preparePhotoFiles(row);
}

function currentShareRow(){
  return _shareIsReal ? getPropertyCache()[_sharePropId] : null;
}

function currentShareLink(){
  return _shareIsReal ? listingShareUrl(_sharePropId) : APP_URL;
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
  var link=currentShareLink();
  if(navigator.clipboard){navigator.clipboard.writeText(link).then(function(){T('Link copied ✓');});}
  else{T('Copy: '+link);}
  CM('m-share');
}

// On a device that can share files, WhatsApp gets the listing photos plus the
// ad text through the share sheet (wa.me links can only carry text). Anywhere
// else it opens wa.me with the text, whose listing link previews with the
// listing's photos.
export async function shareToWhatsApp(){
  updateShareCopy();
  var text=document.getElementById('sh-copy').value;
  var real=currentShareRow();
  if(real&&sharePhotoSources(real).length&&canShareFiles()){
    var outcome=await sharePhotosNative(real,text);
    if(outcome==='shared'||outcome==='cancelled') return;
    if(outcome==='retry'){ T('Photos are ready. Tap WhatsApp again to send them.'); return; }
  }
  window.open('https://wa.me/?text='+encodeURIComponent(text),'_blank');
  T(real?'Opening WhatsApp. The listing link shows its photos in the chat.':'Opening WhatsApp…');
}

// The share sheet on its own, for any app on the phone (Telegram, email,
// Messages...). Shown only where the device can share files.
export async function shareWithPhotos(){
  var real=currentShareRow(); if(!real) return;
  updateShareCopy();
  var outcome=await sharePhotosNative(real,document.getElementById('sh-copy').value);
  if(outcome==='retry') T('Photos are ready. Tap again to share them.');
  else if(outcome==='no-photos') T('This listing has no photos to share yet.');
  else if(outcome==='unsupported'||outcome==='failed') T('This device can\'t share photos directly. Use Save Photos and attach them.');
}

export async function saveSharePhotos(){
  var real=currentShareRow(); if(!real) return;
  T('Saving photos…');
  var saved=await downloadSharePhotos(real);
  T(saved?saved+' photo'+(saved===1?'':'s')+' saved. Attach them to your post or message.':'Couldn\'t download the photos. Try again in a moment.');
}
export function shareToFacebook(){
  var link=encodeURIComponent(currentShareLink());
  window.open('https://www.facebook.com/sharer/sharer.php?u='+link,'_blank','width=600,height=500');
  T('Opening Facebook share…');
}
// Instagram posts are photos, so the caption goes to the clipboard and the
// photos go through the share sheet (pick Instagram there) or, where a device
// can't share files, are saved for posting from the Instagram app.
export async function shareToInstagram(){
  updateShareCopy();
  var text=document.getElementById('sh-copy').value;
  var real=currentShareRow();
  if(navigator.clipboard){ try{ await navigator.clipboard.writeText(text); }catch(_){ /* caption stays in the box above */ } }
  if(real&&sharePhotoSources(real).length){
    if(canShareFiles()){
      var outcome=await sharePhotosNative(real,text);
      if(outcome==='shared'||outcome==='cancelled'){ T('Caption copied. Paste it into your Instagram post.'); return; }
      if(outcome==='retry'){ T('Photos are ready. Tap Instagram again.'); return; }
    }
    var saved=await downloadSharePhotos(real);
    if(saved){ T('Caption copied and '+saved+' photo'+(saved===1?'':'s')+' saved. Post them from Instagram.'); return; }
  }
  T(navigator.clipboard?'Caption copied — open Instagram and paste ✓':'Copy the ad text above and paste into Instagram');
  CM('m-share');
}
export function shareToX(){
  var tweet;
  if(_shareIsReal){
    var real=getPropertyCache()[_sharePropId];if(!real)return;
    tweet='🏠 '+real.title+' — '+(real.town||real.area||'')+', '+real.county+'\n💰 KES '+Number(real.price).toLocaleString()+(real.type==='rent'?'/mo':real.type==='stay'?'/night':'')+'\n'+(real.bedrooms?'🛏 '+real.bedrooms+' ':'')+(real.bathrooms?'🚿 '+real.bathrooms+' ':'')+(real.size||'')+'\n\nListed on OMARI '+listingShareUrl(_sharePropId)+' #KenyaRealEstate #NairobiHomes #KenyaProperty';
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
    sms=real.title+' - '+(real.town||real.area||'')+', '+real.county+' - KES '+Number(real.price).toLocaleString()+(real.type==='rent'?'/mo':real.type==='stay'?'/night':'')+'. Contact '+(real.agent_name||'OMARI')+': '+(real.agent_phone||'')+'. Photos & details: '+listingShareUrl(_sharePropId);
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
          +'<img src="/omari-mark.png" alt="OMARI" style="width:52px;height:52px;border-radius:12px;">'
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
    'Effective date: 12 October 2026 · Last updated: 12 October 2026 · This Privacy Policy explains how Agora Prasis Group Limited, a private limited company registered in Kenya (Company No. PVT-YQ1DYQRD) ("we", "us"), collects, uses, shares and protects your personal data when you use the OMARI Platform, including omariplatform.co.ke and our related apps and features. We process personal data in accordance with the Data Protection Act, 2019 and the Data Protection (General) Regulations, 2021, and other applicable Kenyan law.',
    'For most of the data described below, we are the data controller. We are registered with the Office of the Data Protection Commissioner (ODPC) as a data controller under Certificate of Registration Serial No. 33650 (Registration ID 377-2883-B069), valid from 15 November 2026 to 15 November 2028.',
    '## 1. Introduction',
    'This Privacy Policy explains how we collect, use, share and protect your personal data when you use the OMARI Platform.',
    '## 2. Personal Data We Collect',
    '<strong>Data you give us</strong>',
    '- Account data: name, email address, phone number, password (stored in hashed form), role (buyer, agent, landlord, tenant, diaspora investor), profile photo.',
    '- Verification data: for agents, EARB registration details and business information; for providers, trade qualifications and business information; [for landlords and hosts, proof of ownership or authorisation]; [national ID or passport number where required for verification, bookings or compliance].',
    '- Listing and transaction data: property details, photos, location, bookings, viewing requests, enquiries, ratings and reviews, messages with other users.',
    '- Payment data: M-Pesa phone number, transaction reference, amount and status. We do not receive or store your M-Pesa PIN or full card numbers.',
    '- Agent CRM data: leads, notes and pipeline information that agents enter about their own clients.',
    '- Communications you send to us, including support requests.',
    '<strong>Data collected automatically</strong>',
    '- Device and usage data: IP address, device type, operating system, browser, pages viewed, actions in the app, log and crash data, and approximate location from your IP address.',
    '- Precise location (for example for map features, emergency dispatch or nearby search) only if you permit it in your device settings.',
    '- Cookies and similar technologies (see section 9).',
    '<strong>Data from others</strong>',
    '- From payment providers (confirmation of payment), EARB or other registries (verification results), and from other users (for example, a review or an enquiry about you).',
    'We do not knowingly collect sensitive personal data (as defined in the Data Protection Act) such as health, ethnic origin or religious belief, and ask you not to put such data in listings or messages. If you provide it, we will handle it with the heightened protection the law requires.',
    '## 3. How and Why We Use Your Data',
    '- <strong>Create and manage your account; provide Platform features</strong> — Legal basis: performance of a contract.',
    '- <strong>Process payments, deposits, bookings and refunds</strong> — Legal basis: performance of a contract; legal obligation.',
    '- <strong>Verify agents, providers, hosts and users; prevent fraud and abuse</strong> — Legal basis: legitimate interests; legal obligation.',
    '- <strong>Match maintenance requests to providers; recommend listings and services</strong> — Legal basis: performance of a contract; legitimate interests.',
    '- <strong>Send service messages (confirmations, receipts, security alerts)</strong> — Legal basis: performance of a contract.',
    '- <strong>Send marketing communications and promotions</strong> — Legal basis: consent (you may withdraw at any time).',
    '- <strong>Improve, secure and debug the Platform; analytics</strong> — Legal basis: legitimate interests.',
    '- <strong>Comply with tax, accounting, anti-money-laundering and other legal duties; respond to lawful requests from authorities</strong> — Legal basis: legal obligation.',
    '- <strong>Establish, exercise or defend legal claims</strong> — Legal basis: legitimate interests; legal obligation.',
    'Where we rely on consent, you may withdraw it at any time. Withdrawal does not affect processing already done. We do not make decisions that produce legal effects solely by automated means without human involvement; our smart-routing and recommendation tools are used to assist, not finally decide, such matters.',
    'Photos you upload and promotional use. Photos, logos and other images you upload to the Platform (for example a service provider\'s or agent\'s profile photo and work images, or photos of a property you list) will be displayed on your profile and listings. By uploading them, you agree that we may also use them to promote you and your listing, including your niche (for example, an agent\'s services or a provider\'s trade), on the Platform and in our marketing, such as our website, social media, email campaigns and online advertising. We rely on performance of our contract with you for display on the Platform and on your consent for use in marketing outside it. You can withdraw that consent at any time by deleting the photo or contacting us — we will stop new uses promptly, though material already published may take a reasonable time to be removed. Only upload photos you own or have the right to use, and do not upload images showing identifiable people unless they have agreed. We will not use your photos to promote unrelated third-party products without asking you first.',
    '## 4. Who We Share Data With',
    'We do not sell your personal data. We share it only as follows:',
    '- Other users, as needed for a transaction: for example, your name, contact details and enquiry are shared with the agent, landlord, host or provider you contact; an agent\'s public profile and verification status are visible to users. Review and rating content is public.',
    '- Service providers (data processors) who help us run the Platform, under written contracts: hosting and infrastructure, Safaricom (M-Pesa Daraja), Google (Maps), Cloudinary (image and media hosting), email and SMS providers, analytics and security tools.',
    '- Verification bodies, such as EARB, to confirm registrations.',
    '- Government and regulators, courts, law enforcement or the Kenya Revenue Authority where required by law or to protect rights, safety and the integrity of the Platform.',
    '- Professional advisers (lawyers, auditors, insurers) under a duty of confidentiality.',
    '- Corporate transactions: a prospective or actual investor, acquirer or successor in a merger, funding round or sale, who will be bound to protect your data on terms no less protective than this Policy.',
    '## 5. Transfers Outside Kenya',
    'Some of our service providers (for example cloud hosting, media storage or maps) and some users (such as diaspora investors) are outside Kenya. Where we transfer personal data outside Kenya, we do so in line with sections 48 to 50 of the Data Protection Act, 2019: that is, only where there are appropriate safeguards (such as contractual protections), the destination provides adequate protection, you have consented where required, or another lawful ground applies. Certain categories of data may be required by law to be processed in Kenya, and we will comply with those requirements.',
    '## 6. How Long We Keep Your Data',
    'We keep personal data only as long as needed for the purposes in this Policy, or as the law requires.',
    '- Account data: while your account is active and for up to [24] months after closure, unless a longer period is required.',
    '- Transaction and payment records: [7] years for tax and accounting purposes.',
    '- Verification records: for as long as the verification is relied on, and up to [24] months afterwards.',
    '- Marketing data: until you withdraw consent or object.',
    '- Logs and analytics: [12] months.',
    'When no longer needed, we delete or anonymise the data.',
    '## 7. How We Protect Your Data',
    'We apply appropriate technical and organisational measures, including encrypted connections (HTTPS/TLS), hashed passwords, token-based authentication, role-based access controls, verification of payment callbacks, regular security reviews and backups, and restricting staff access on a need-to-know basis. No system is completely secure; please use a strong, unique password and keep it confidential.',
    'Data breaches. If a personal data breach is likely to put your rights and freedoms at risk, we will notify the ODPC within 72 hours of becoming aware of it, and will notify you without unreasonable delay where required by law.',
    '## 8. Your Rights',
    'Under the Data Protection Act, 2019 you have the right to: be informed of how your data is used; access your personal data; object to processing of all or part of your data, including for direct marketing; correct inaccurate or incomplete data; delete (erase) data that is false, misleading, no longer needed or unlawfully held; data portability, in a commonly used format where applicable; withdraw consent at any time; and not be subject to a decision based solely on automated processing that significantly affects you, in the circumstances set out in the Act.',
    'To exercise a right, contact us with enough information to verify your identity. We will respond within the period set by law (generally within 30 days). Some requests may be limited where we must keep data for legal reasons or to protect others\' rights; we will explain if so.',
    'Complaints. If you are unhappy with how we handle your data, please contact us first. You also have the right to lodge a complaint with the Office of the Data Protection Commissioner, Kenya (website: odpc.go.ke).',
    '## 9. Cookies and Similar Technologies',
    'We use cookies and similar technologies to keep you signed in, remember preferences, protect against fraud, understand how the Platform is used, and improve it. You can manage cookies through your browser settings; disabling essential cookies may stop parts of the Platform from working. Where we use non-essential analytics or advertising cookies we will ask for your consent.',
    '## 10. Children',
    'The Platform is not intended for anyone under 18, and we do not knowingly collect children\'s data. If you believe a child has given us data, please contact us and we will delete it. The Data Protection Act requires verification and parental or guardian consent before a child\'s data is processed.',
    '## 11. Information You Share With Others',
    'When you contact another user or post a review, listing or message, that information is visible to others as described in section 4. Agents, landlords, hosts and providers who receive your data are responsible for using it lawfully, but we cannot control what they do once they hold it. Do not share sensitive data or payment details in messages.',
    '## 12. Changes to This Policy',
    'We may update this Policy. We will post the new version with its date and notify you of material changes by email or in-app notice. Where the law requires your consent for a new use, we will ask for it.',
    '## 13. Contact',
    'Data Controller: Agora Prasis Group Limited · Nairobi · P.O. Box 4378 – 00100',
  ].join('\n');
  existing.innerHTML = '<div class="md mdw" style="max-width:640px;">'
    +'<div class="mh"><div class="mt">Privacy Policy</div><button class="mx" onclick="CM(\'m-privacy\')">✕</button></div>'
    +'<div class="mb">'+legalContentToHtml(body)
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
    'Effective date: 12 October 2026 · Last updated: 12 October 2026 · These Terms of Service ("Terms") govern your access to and use of the OMARI Platform, including the website at omariplatform.co.ke, any mobile or web applications, and all related features such as property listings, the Agent CRM, Stays (BNB), the Services Marketplace, the Diaspora dashboard and payment features.',
    'The Platform is operated by Agora Prasis Group Limited, a private limited company registered in Kenya (Company No. PVT-YQ1DYQRD), trading as OMARI, of Nairobi, P.O. Box 4378 – 00100 ("OMARI", "we", "us", "our"). By creating an account or using the Platform, you agree to these Terms and to our Privacy Policy. If you do not agree, do not use the Platform. If you use the Platform on behalf of a company or other organisation, you confirm that you are authorised to bind it.',
    '## 1. About These Terms',
    'These Terms govern your access to and use of the OMARI Platform.',
    '## 2. Eligibility and Accounts',
    'You must be at least 18 years old and have legal capacity to enter a binding contract under the laws of Kenya. Accounts are offered in the following roles: buyer, agent, landlord, tenant, Service Providers and diaspora investor. Some features are available only to specific roles. We may require you to complete verification for a role before granting access to its features.',
    'You must provide accurate, current and complete information, and keep it up to date. You are responsible for all activity under your account and for keeping your login credentials confidential. Notify us immediately at omariplatform@gmail.com if you suspect unauthorised access. One person may not hold multiple accounts for the same role without our consent. Accounts may not be sold or transferred.',
    '## 3. Our Role',
    'OMARI is a technology platform that connects buyers, sellers, landlords, tenants, agents, guests, hosts and service providers. Unless we expressly state otherwise in writing, we are not a party to any sale, lease, stay, service or other transaction between users, and we are not a valuer, lawyer, bank, insurer or contractor.',
    'We do not own, inspect, manage or control the properties and services listed by users, and we do not guarantee their accuracy, quality, safety, legality or availability. You are responsible for your own due diligence, including title searches at the relevant land registry, site visits, and independent legal and financial advice before any transaction.',
    'Verification badges (for example, EARB-verified agents or verified providers) indicate only that we checked specific information at a point in time. They are not a warranty of competence, solvency or good conduct.',
    '## 4. Listings and User Content',
    'You may post listings, reviews, ratings, photos, messages and other content ("User Content") only if it is accurate, lawful, not misleading, and you have the right to post it. For property listings you confirm that you are the owner or are duly authorised by the owner to advertise the property.',
    'You grant OMARI a worldwide, non-exclusive, royalty-free, sub-licensable licence to host, store, reproduce, adapt, display and distribute your User Content for operating, promoting and improving the Platform. You keep ownership of your User Content. This licence ends when you delete the content or your account, except where content has been shared with others, or we must retain it by law or for legitimate record-keeping.',
    'We may remove or edit User Content, and refuse or suspend listings, that we reasonably believe breach these Terms, are inaccurate or fraudulent, infringe rights, or expose us or others to harm. Photos and media must be of the actual property or service. Use of images you do not have rights to is prohibited.',
    'Promotional use of photos. Without limiting clause 4.2, you agree that photos, logos and other images you upload (for example a service provider\'s or agent\'s profile photo and work images, or photos of a property you list) may be used by OMARI to promote you and your listing, including your niche (for example, an agent\'s services or a provider\'s trade), on the Platform and in our marketing, such as our website, social media, email campaigns and online advertising. You confirm that you own or have the right to use each photo and, where identifiable people appear in it, that they have agreed to this use. You may withdraw this permission for future marketing at any time by deleting the photo or contacting us — material already published may take a reasonable time to be removed. See our Privacy Policy for how your personal data is handled.',
    '## 5. Provisions for Agents',
    'Agents must hold, and keep current, all licences and registrations required by Kenyan law, including registration with the Estate Agents Registration Board (EARB) where applicable. You authorise us to verify your registration with EARB and to display its status.',
    'Agents must comply with the Estate Agents Act, the Code of Conduct and applicable regulations, must act honestly with clients, and must disclose any interest they hold in a property they are marketing.',
    'Leads, viewing requests and client data that agents receive through the Platform (including through the CRM) may be used only to provide the service the client requested and in compliance with our Privacy Policy and the Data Protection Act, 2019. Agents act as independent data controllers for client data they collect outside the Platform. Agents are solely responsible for their commissions and for their own tax obligations.',
    '## 6. Provisions for Landlords and Tenants',
    'Landlords are responsible for the legality of their tenancy terms, for compliance with the Landlord and Tenant legislation and other laws that apply to their premises, and for the condition of the premises. Any lease, tenancy agreement or sale agreement is solely between the parties. We recommend that you put agreements in writing and have them reviewed by an advocate.',
    'Tenants and buyers must not pay deposits, rent or purchase money to anyone they have not verified, and must be careful of requests for payment outside the Platform.',
    '## 7. Stays (BNB, Medium-Term and Corporate)',
    'Hosts are responsible for the accuracy of their listing, pricing, house rules, availability and the safety of the premises, and for holding any licences, permits and insurance required by law or by the owner of the premises.',
    'Guests must follow the house rules, treat the premises with care and are liable for damage they cause. Cancellation and refund terms are those stated on the listing at the time of booking, subject to applicable consumer law.',
    'Hosts are responsible for declaring and paying all taxes arising from their rental income. Where the Platform generates tax-related reports (including for the Kenya Revenue Authority), these are provided for convenience only and are not tax advice. Corporate portal users confirm that they are authorised to make bookings on behalf of their organisation.',
    '## 8. Services Marketplace',
    'Service providers (for example, plumbers, electricians, cleaners and other fundis) are independent contractors and not employees, agents or partners of OMARI. The contract for any service is between the customer and the provider.',
    'Suggestions made by our smart-routing tool (which matches a maintenance request to a type of provider) are automated recommendations only. They are not a diagnosis, quotation or professional advice.',
    'Emergency dispatch features aim to connect you with available providers quickly, but we do not guarantee response times, availability or outcomes. In a life-threatening emergency, call 999 or 112 first. Ratings and reviews must be honest and based on genuine experience. We may remove reviews that are fake, abusive or paid for.',
    '## 9. Payments, Fees and Escrow',
    'Payments on the Platform are processed through M-Pesa (Safaricom Daraja) and other payment methods that we may add. By paying, you also agree to the terms of the relevant payment provider. We do not store your M-Pesa PIN or full card details.',
    'Fees. We may charge subscription, listing, booking, service, commission or other fees, which will be shown to you before you confirm a payment. Fees are [inclusive/exclusive] of VAT and other applicable taxes. We may change our fees on [30] days\' notice; changes do not affect transactions already confirmed.',
    'Viewing deposits. Where an agent requests a viewing deposit through the Platform, the terms for refund or application of that deposit will be shown at the time of payment: refundable if the viewing is cancelled by the agent or landlord; non-refundable if the user fails to attend without notice.',
    'Escrow. If and when the escrow feature is live: Funds held in escrow are released according to the release conditions stated for the transaction. We act only as a facilitator of the release instructions agreed by the parties and, in a dispute, may hold funds until the parties agree or a court or arbitrator directs otherwise. Escrow is not a bank deposit and is not insured by the Kenya Deposit Insurance Corporation.',
    'Refunds. Unless the law or these Terms say otherwise, payments are non-refundable once the service has been delivered. Where a refund is due, we will process it to the original payment method within [14] working days.',
    'Fraud and compliance. We may delay, decline or reverse a payment, and share information with authorities, where we reasonably suspect fraud, money laundering, terrorist financing or a breach of law, including the Proceeds of Crime and Anti-Money Laundering Act, 2009. Users are responsible for their own taxes. Do not make payments outside the Platform for transactions you found on the Platform where doing so would avoid applicable fees, or where you cannot verify the recipient.',
    '## 10. Diaspora Investors',
    'Diaspora investors are responsible for complying with the laws of Kenya and of their country of residence, including exchange control, tax reporting and rules on foreign ownership of land (for example, restrictions on freehold land held by non-citizens).',
    'Information on the Platform about markets, yields and returns is general and not investment, legal or tax advice. Past performance does not indicate future results. Property investment carries risk, including loss of capital. Diaspora investors should appoint their own advocate, ideally in Kenya, and should not rely on the Platform to verify title, planning approval or the identity of sellers.',
    '## 11. Acceptable Use',
    'You must not:',
    '- Post false, misleading or fraudulent listings, or advertise property or services you are not authorised to offer.',
    '- Impersonate any person or misrepresent your qualifications, licences or affiliation.',
    '- Harass, discriminate against, or threaten any person, or discriminate unlawfully in housing on grounds such as ethnicity, religion, gender, disability or marital status.',
    '- Scrape, crawl or harvest data from the Platform, or use it to build a competing service, without our written consent.',
    '- Interfere with or attempt to bypass the Platform\'s security, authentication or payment systems, or introduce malware, in breach of the Computer Misuse and Cybercrimes Act, 2018.',
    '- Use the Platform for money laundering, fraud or any other unlawful purpose.',
    '- Circumvent the Platform to avoid fees on a transaction introduced through it, where our fees are payable.',
    '## 12. Intellectual Property',
    'The Platform, including its software, design, text, graphics, logos, the name "OMARI Platform" and all related marks (registered or applied for), are owned by or licensed to Agora Prasis Group Limited and protected by Kenyan and international law. We grant you a limited, revocable, non-exclusive, non-transferable licence to use the Platform for its intended purpose. You may not copy, modify, reverse-engineer or exploit any part of it except as permitted by law.',
    'If you believe content on the Platform infringes your rights, send a notice to agoraprasisgroup@gmail.com with details of your work, the infringing content and your contact information. We will review it and act as appropriate.',
    '## 13. Third-Party Services',
    'The Platform uses third-party services such as Google Maps, Cloudinary, Safaricom M-Pesa and EARB verification. These are subject to their own terms, and we are not responsible for their availability or conduct. Links to third-party websites are provided for convenience and are not endorsements.',
    '## 14. Disclaimers',
    'The Platform is provided "as is" and "as available". To the fullest extent permitted by law, we disclaim all warranties, express or implied, including fitness for a particular purpose, accuracy, uninterrupted or error-free operation, and non-infringement.',
    'We do not warrant that listings, valuations, market data, comparative market analysis (CMA) outputs, ratings or verifications are accurate or complete. Nothing on the Platform is legal, financial, tax or valuation advice. Nothing in these Terms excludes or limits any right you have under the Consumer Protection Act, 2012 or any liability that cannot lawfully be excluded.',
    '## 15. Limitation of Liability',
    'To the extent permitted by law, OMARI is not liable for any indirect, incidental, special or consequential loss, loss of profit, revenue, goodwill or data, or for any loss arising from transactions between users, user conduct, or the quality of any property or service.',
    'Subject to clause 14.3, our total aggregate liability to you for any claim arising from the Platform is limited to the greater of (a) the fees you paid to OMARI before the claim arose and (b) KES 10,000.',
    '## 16. Indemnity',
    'You will indemnify and hold harmless OMARI, its directors, shareholders, employees and agents against claims, losses, damages and reasonable legal costs arising from your User Content, your breach of these Terms or the law, or your dealings with other users.',
    '## 17. Suspension and Termination',
    'You may close your account at any time through your account settings or by contacting us. We may suspend or terminate your access, with or without notice, if we reasonably believe you have breached these Terms, pose a risk of fraud or harm, or if required by law. Where practicable and lawful, we will tell you why.',
    'On termination your licence to use the Platform ends. Clauses that by their nature should survive (including 4.2, 9, 12, 14 to 16, 18 and 19) will continue to apply.',
    '## 18. Dispute Resolution',
    'Between you and OMARI: please first write to our support team at omariplatform@gmail.com to give us the chance to resolve your complaint informally. We will acknowledge within 5 working days and aim to respond substantively within 30 days.',
    'If the dispute is not resolved within 30 days, it will be referred to mediation, and failing that to arbitration in Nairobi under the Arbitration Act, 1995, before a single arbitrator appointed by the Chairperson of the Chartered Institute of Arbitrators, in English. Either party may seek urgent injunctive relief from the courts. Consumers keep any right they have to approach the courts or the relevant consumer authority.',
    'Between users: disputes are between those users. We may, at our discretion and without obligation, help facilitate communication or, where escrow applies, act on agreed release instructions.',
    '## 19. Governing Law',
    'These Terms are governed by the laws of Kenya. Subject to clause 18, the courts of Kenya in Nairobi have exclusive jurisdiction.',
    '## 20. Changes to These Terms',
    'We may update these Terms from time to time. We will notify you of material changes by email, in-app notice or on the Platform at least 14 days before they take effect. Continued use after the effective date means you accept the revised Terms.',
    '## 21. General',
    'These Terms and the Privacy Policy are the entire agreement between you and OMARI about the Platform. If any provision is unenforceable, the rest remain in effect. A failure to enforce a right is not a waiver. You may not assign these Terms without our consent; we may assign them in connection with a merger, restructuring or sale of the business. Notices to you may be sent to the email or phone number on your account.',
    '## 22. Contact',
    'Agora Prasis Group Limited (trading as OMARI Platform) · P.O. Box 4378 – 00100, Nairobi · Website: omariplatform.co.ke',
  ].join('\n');
  existing.innerHTML = '<div class="md mdw" style="max-width:640px;">'
    +'<div class="mh"><div class="mt">Terms of Service</div><button class="mx" onclick="CM(\'m-terms\')">✕</button></div>'
    +'<div class="mb">'+legalContentToHtml(body)
      +'<div style="border-top:1px solid var(--bdr);padding-top:16px;margin-top:8px;"><button class="btn bg" onclick="CM(\'m-terms\')">Close</button></div>'
    +'</div>'
  +'</div>';
  OM2('m-terms');
}
