/**
 * patch_dashboard_labels.js
 * Run from project root: node patch_dashboard_labels.js
 *
 * Applies role-based dashboard button labels to src/js/app.js:
 *   agent    → Agent Dashboard
 *   provider → Provider Dashboard
 *   landlord → Landlord Dashboard
 *   buyer    → My Dashboard
 */

import fs from 'fs';
import path from 'path';

const FILE = path.join('src', 'js', 'app.js');

if (!fs.existsSync(FILE)) {
  console.error(`❌ Cannot find ${FILE} — run this script from your project root.`);
  process.exit(1);
}

let src = fs.readFileSync(FILE, 'utf8');
const original = src;

// ── 1. Add getDashboardLabel + updateDashboardLabels after openDashboardForUser ──
const openDashFn = `function openDashboardForUser(){
  if(window.currentUser && window.currentUser.role){
    if(window.currentUser.role==='landlord') return openLandlordPortal();
    if(window.currentUser.role==='agent') return SP('agent-dashboard');
    if(window.currentUser.role==='provider') return SP('provider-dashboard');
    return SP('user-dashboard');
  }
  return SP('account');
}`;

const openDashFnReplacement = `function openDashboardForUser(){
  if(window.currentUser && window.currentUser.role){
    if(window.currentUser.role==='landlord') return openLandlordPortal();
    if(window.currentUser.role==='agent') return SP('agent-dashboard');
    if(window.currentUser.role==='provider') return SP('provider-dashboard');
    return SP('user-dashboard');
  }
  return SP('account');
}

function getDashboardLabel(){
  var role = window.currentUser && window.currentUser.role;
  if(role==='agent')    return 'Agent Dashboard';
  if(role==='provider') return 'Provider Dashboard';
  if(role==='landlord') return 'Landlord Dashboard';
  return 'My Dashboard';
}

function updateDashboardLabels(){
  var label = getDashboardLabel();
  var pl = document.querySelector('.mnl[data-ldp-account]');
  if(pl) pl.innerHTML = '\\u{1F3E2} ' + label;
  var ll = document.querySelector('#mm [data-ldp]');
  if(ll) ll.innerHTML = '\\u{1F3E2} ' + label;
  var cn = document.querySelector('[data-ldp-cat] .cn');
  if(cn) cn.textContent = label;
  var bt = document.querySelector('.db-title');
  if(bt) bt.textContent = label;
}
window.updateDashboardLabels = updateDashboardLabels;`;

if (!src.includes('getDashboardLabel')) {
  if (src.includes(openDashFn)) {
    src = src.replace(openDashFn, openDashFnReplacement);
    console.log('✅ 1. Added getDashboardLabel + updateDashboardLabels');
  } else {
    console.warn('⚠️  1. Could not locate openDashboardForUser — check manually');
  }
} else {
  console.log('ℹ️  1. getDashboardLabel already present — skipping');
}

// ── 2. Call updateDashboardLabels from updateProfileDisplay ──
const profEnd = `  if(profPhone) profPhone.value = u.phone || '';
}`;
const profEndReplacement = `  if(profPhone) profPhone.value = u.phone || '';
  updateDashboardLabels();
}`;

if (!src.includes('updateDashboardLabels();\n}')) {
  if (src.includes(profEnd)) {
    src = src.replace(profEnd, profEndReplacement);
    console.log('✅ 2. Hooked updateDashboardLabels into updateProfileDisplay');
  } else {
    console.warn('⚠️  2. Could not locate end of updateProfileDisplay — check manually');
  }
} else {
  console.log('ℹ️  2. Hook already present — skipping');
}

// ── 3. Banner title: add class db-title + use getDashboardLabel() ──
const bannerTitle = `+'<div style="font-family:\\'Playfair Display\\',serif;font-size:18px;font-weight:700;color:#FAFAF8;margin-bottom:4px;">Dashboard</div>'`;
const bannerTitleReplacement = `+'<div class="db-title" style="font-family:\\'Playfair Display\\',serif;font-size:18px;font-weight:700;color:#FAFAF8;margin-bottom:4px;">'+getDashboardLabel()+'</div>'`;

if (!src.includes('class="db-title"')) {
  if (src.includes(bannerTitle)) {
    src = src.replace(bannerTitle, bannerTitleReplacement);
    console.log('✅ 3. Updated banner title in agent-dashboard banner');
  } else {
    console.warn('⚠️  3. Could not locate banner title string — check manually');
  }
} else {
  console.log('ℹ️  3. Banner title already patched — skipping');
}

// ── 4. portalLink (account sidebar) — add data attr + dynamic label ──
const portalStatic = `    portalLink.innerHTML = '🏢 Dashboard';
    portalLink.onclick = openDashboardForUser;`;
const portalDynamic = `    portalLink.setAttribute('data-ldp-account','1');
    portalLink.innerHTML = '🏢 ' + getDashboardLabel();
    portalLink.onclick = openDashboardForUser;`;

if (!src.includes('data-ldp-account')) {
  if (src.includes(portalStatic)) {
    src = src.replace(portalStatic, portalDynamic);
    console.log('✅ 4. Updated account sidebar portalLink label');
  } else {
    console.warn('⚠️  4. Could not locate portalLink.innerHTML — check manually');
  }
} else {
  console.log('ℹ️  4. portalLink already patched — skipping');
}

// ── 5. ldpLink (mobile menu) — dynamic label ──
const ldpStatic = `    ldpLink.innerHTML = '🏢 Dashboard';
    ldpLink.onclick = function(){ openDashboardForUser(); mm.classList.remove('op'); };`;
const ldpDynamic = `    ldpLink.innerHTML = '🏢 ' + getDashboardLabel();
    ldpLink.onclick = function(){ openDashboardForUser(); mm.classList.remove('op'); };`;

if (src.includes(ldpStatic)) {
  src = src.replace(ldpStatic, ldpDynamic);
  console.log('✅ 5. Updated mobile menu ldpLink label');
} else {
  console.log('ℹ️  5. ldpLink already patched — skipping');
}

// ── 6. catCard (home grid tile) — dynamic label ──
const catStatic = `    catCard.innerHTML = '<div class="ci">🏢</div><div class="cn">Dashboard</div><div class="cct">Open your dashboard</div>';`;
const catDynamic = `    catCard.innerHTML = '<div class="ci">🏢</div><div class="cn">'+getDashboardLabel()+'</div><div class="cct">Open your dashboard</div>';`;

if (src.includes(catStatic)) {
  src = src.replace(catStatic, catDynamic);
  console.log('✅ 6. Updated home grid catCard label');
} else {
  console.log('ℹ️  6. catCard already patched — skipping');
}

// ── Write output ──
if (src !== original) {
  // Backup
  fs.writeFileSync(FILE + '.bak', original, 'utf8');
  fs.writeFileSync(FILE, src, 'utf8');
  console.log(`\n✅ Done. Original backed up to ${FILE}.bak`);
} else {
  console.log('\nℹ️  No changes written — file may already be up to date.');
}