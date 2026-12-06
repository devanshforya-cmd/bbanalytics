/**
 * A small script that runs before anything else on the page, written in plain old JavaScript so even a very
 * old phone can run it. It does two jobs:
 *  - if the browser is missing something the app cannot work without, it says so, in words, with what to do;
 *  - if the app's own scripts fail to load or crash and the app has not started 20 seconds later, it says so
 *    instead of leaving a blank screen. The app marks itself started (see DeviceSupport).
 */
export const BOOT_GUARD_SCRIPT = `
(function () {
  var w = window, d = document;
  var failures = 0;
  function missing() {
    var need = [];
    try {
      if (typeof w.Promise === 'undefined') need.push('Promise');
      if (typeof w.fetch !== 'function') need.push('fetch');
      if (typeof w.Symbol === 'undefined') need.push('Symbol');
      if (typeof w.Map === 'undefined' || typeof w.Set === 'undefined') need.push('Map');
      if (typeof Object.assign !== 'function') need.push('Object.assign');
      if (typeof Array.from !== 'function') need.push('Array.from');
    } catch (e) { need.push('basics'); }
    return need;
  }
  function show(title, body) {
    function put() {
      if (d.getElementById('bb-boot-message')) return;
      var box = d.createElement('div');
      box.id = 'bb-boot-message';
      box.setAttribute('style', 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;background:#fafafa;color:#171717;font:16px/1.5 sans-serif;padding:28px 22px;overflow:auto');
      box.innerHTML = '<div style="max-width:420px;margin:8vh auto 0"><div style="font-weight:700;font-size:20px;margin-bottom:10px"></div><div style="color:#525256;margin-bottom:18px"></div><div style="color:#525256;font-size:14px;margin-bottom:20px">Open the Play Store, update <b>Google Chrome</b> and <b>Android System WebView</b>, then open Brand Bucket again.</div><button type="button" id="bb-boot-retry" style="background:#0c79b5;color:#fff;border:0;border-radius:10px;padding:12px 20px;font-size:16px;font-weight:600">Try again</button></div>';
      var parts = box.firstChild.childNodes;
      parts[0].appendChild(d.createTextNode(title));
      parts[1].appendChild(d.createTextNode(body));
      (d.body || d.documentElement).appendChild(box);
      var retry = d.getElementById('bb-boot-retry');
      if (retry) retry.onclick = function () { w.location.reload(); };
    }
    if (d.body) put(); else d.addEventListener('DOMContentLoaded', put);
  }
  var need = missing();
  if (need.length) {
    show("This phone's browser is too old", 'Brand Bucket cannot start here (missing: ' + need.join(', ') + ').');
    return;
  }
  w.addEventListener('error', function (e) {
    var from = (e && (e.filename || (e.target && (e.target.src || e.target.href)))) || '';
    if (String(from).indexOf('/_next/') !== -1) failures += 1;
  }, true);
  w.setTimeout(function () {
    if (d.documentElement.getAttribute('data-app-ready') === '1') return;
    if (failures > 0) show('Brand Bucket could not start', 'Part of the app did not load or does not run on this browser.');
  }, 20000);
})();
`;
