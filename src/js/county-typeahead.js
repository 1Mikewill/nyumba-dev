// ── County typeahead ──────────────────────────────────────────────────
// Progressively enhances a plain <select> of counties into a type-to-filter
// combo: a visible text input the user can type into, plus a filtered list
// of matches below it. The original <select> is kept in the DOM, hidden,
// and stays the single source of truth for .value -- every existing line of
// code that already reads e.g. document.getElementById('lp-county').value
// keeps working completely unchanged, and if this script ever fails to run
// for any reason the original select is simply left visible and usable
// (nothing hides it except this function's own runtime call).
//
// Used by three real county dropdowns in index.html: the advanced search
// filter (#adv-loc), the List a Property form (#lp-county), and the Add a
// Building modal (#ab-county) -- one shared implementation, not three.

export function initCountyTypeahead(selectId){
  var select = document.getElementById(selectId);
  if(!select || select.dataset.taInit) return;
  select.dataset.taInit = '1';

  var counties = Array.prototype.slice.call(select.options)
    .filter(function(o){ return o.value !== ''; })
    .map(function(o){ return o.value || o.textContent; });
  var placeholderOpt = select.options[0];
  var placeholder = (placeholderOpt && placeholderOpt.value === '') ? placeholderOpt.textContent : 'Select county';

  var wrap = document.createElement('div');
  wrap.style.position = 'relative';
  select.parentNode.insertBefore(wrap, select);
  wrap.appendChild(select);
  select.style.display = 'none';

  var input = document.createElement('input');
  input.type = 'text';
  input.className = select.className || '';
  input.placeholder = placeholder;
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('data-ta-input', selectId); // for tests/automation -- not styled against
  wrap.appendChild(input);

  var list = document.createElement('div');
  list.setAttribute('data-ta-list', selectId); // for tests/automation -- not styled against
  list.style.cssText = 'display:none;position:absolute;top:100%;left:0;right:0;margin-top:4px;max-height:240px;overflow-y:auto;background:var(--sur);border:1px solid var(--bdr);border-radius:var(--r);box-shadow:0 8px 24px rgba(0,0,0,.14);z-index:50;';
  wrap.appendChild(list);

  var activeIndex = -1;
  var filtered = counties;

  function syncDisplay(){ input.value = select.value || ''; }
  syncDisplay();

  function rowHtml(county, i){
    var safe = county.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    return '<div data-i="'+i+'" style="padding:9px 14px;cursor:pointer;font-size:13px;'
      + (i===activeIndex ? 'background:var(--sur2);' : '') + '">'+safe+'</div>';
  }

  function renderList(){
    var q = input.value.trim().toLowerCase();
    filtered = q ? counties.filter(function(c){ return c.toLowerCase().indexOf(q) !== -1; }) : counties;
    list.innerHTML = filtered.length
      ? filtered.map(rowHtml).join('')
      : '<div style="padding:9px 14px;font-size:13px;color:var(--stone);">No match</div>';
  }

  function openList(){
    activeIndex = -1;
    renderList();
    list.style.display = 'block';
    input.setAttribute('aria-expanded', 'true');
  }
  function closeList(){
    list.style.display = 'none';
    input.setAttribute('aria-expanded', 'false');
    syncDisplay(); // typed text with nothing picked snaps back to the real selected value
  }
  function pick(county){
    select.value = county;
    input.value = county;
    closeList();
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  input.addEventListener('focus', openList);
  input.addEventListener('input', openList);
  input.addEventListener('keydown', function(e){
    if(list.style.display === 'none' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')){ openList(); return; }
    if(e.key === 'ArrowDown'){ e.preventDefault(); activeIndex = Math.min(activeIndex + 1, filtered.length - 1); renderList(); }
    else if(e.key === 'ArrowUp'){ e.preventDefault(); activeIndex = Math.max(activeIndex - 1, 0); renderList(); }
    else if(e.key === 'Enter'){ e.preventDefault(); if(filtered[activeIndex]) pick(filtered[activeIndex]); }
    else if(e.key === 'Escape'){ closeList(); input.blur(); }
  });
  // Updates the hover highlight on the existing row elements directly,
  // never via renderList()'s innerHTML rebuild -- that would destroy and
  // recreate the very row the mouse is over (and about to click), which is
  // exactly what caused a real, repeatable click failure here: Playwright's
  // hover-then-click sequence kept finding the target "detached from the
  // DOM" because re-rendering on mouseover tore it out from under the click.
  list.addEventListener('mouseover', function(e){
    var row = e.target.closest('[data-i]');
    if(!row) return;
    var i = Number(row.dataset.i);
    if(i === activeIndex) return;
    activeIndex = i;
    Array.prototype.forEach.call(list.children, function(child){
      child.style.background = (Number(child.dataset.i) === activeIndex) ? 'var(--sur2)' : '';
    });
  });
  // Split across two events on purpose: preventDefault on mousedown keeps
  // focus on the input (so the input's own blur-close never fires first),
  // but the actual pick() -- which hides the list -- waits for click. Doing
  // the pick on mousedown instead hid the row before the browser's mouseup/
  // click stages finished running against it, which native clicks tolerate
  // but Playwright's actionability checks do not (a real failure this test
  // caught: "element was detached from the DOM, retrying" in a loop until
  // timeout).
  list.addEventListener('mousedown', function(e){ e.preventDefault(); });
  list.addEventListener('click', function(e){
    var row = e.target.closest('[data-i]');
    if(row) pick(filtered[Number(row.dataset.i)]);
  });
  input.addEventListener('blur', function(){ setTimeout(closeList, 150); });
  document.addEventListener('click', function(e){
    if(!wrap.contains(e.target)) closeList();
  });

  // External code (e.g. clearAdv() in app.js) sets select.value/selectedIndex
  // directly, which never fires a native 'change' event on its own -- those
  // call sites dispatch one themselves after resetting, which this picks up.
  select.addEventListener('change', syncDisplay);
}
