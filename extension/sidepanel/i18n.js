(() => {
  const STORAGE_KEY = 'fbadsbot_ui_lang';
  const DICT = {
    'พร้อมทำงาน': 'Ready',
    'ตรวจแท็บ Ads...': 'Checking Ads tab...',
    '⛶ เต็มจอ': '⛶ Fullscreen',
    'สร้างแอด': 'Create Ad',
    'ประวัติ': 'History',
    'ตั้งค่า': 'Settings',
    'กำลังโหลดระบบ...': 'Loading...',
  };
  const origT = new WeakMap();
  let lang = localStorage.getItem(STORAGE_KEY) === 'th' ? 'th' : 'en';

  function applyLang(next) {
    lang = next === 'th' ? 'th' : 'en';
    localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const tag = n.parentElement?.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE') continue;
      if (!origT.has(n)) origT.set(n, n.nodeValue);
      const raw = origT.get(n);
      const tr = raw.trim();
      if (tr && lang === 'en' && DICT[tr]) n.nodeValue = raw.replace(tr, DICT[tr]);
      else if (lang === 'th') n.nodeValue = raw;
    }
    const th = document.getElementById('fb-lang-th');
    const en = document.getElementById('fb-lang-en');
    if (th && en) {
      th.style.background = lang === 'th' ? '#2563eb' : 'transparent';
      th.style.color = lang === 'th' ? '#fff' : '#94a3b8';
      en.style.background = lang === 'en' ? '#2563eb' : 'transparent';
      en.style.color = lang === 'en' ? '#fff' : '#94a3b8';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const hdr = document.querySelector('header, .topbar, .tabs, body > div');
    if (hdr && !document.getElementById('fb-lang-toggle')) {
      const box = document.createElement('div');
      box.id = 'fb-lang-toggle';
      box.style.cssText = 'display:inline-flex;background:#0f172a;border:1px solid #334155;border-radius:7px;padding:2px;gap:2px;margin-left:auto;';
      box.innerHTML =
        '<button type="button" id="fb-lang-th" style="border:none;padding:3px 7px;border-radius:5px;font-size:10px;font-weight:700;cursor:pointer;">TH</button>' +
        '<button type="button" id="fb-lang-en" style="border:none;padding:3px 7px;border-radius:5px;font-size:10px;font-weight:700;cursor:pointer;">ENG</button>';
      hdr.appendChild(box);
      document.getElementById('fb-lang-th').addEventListener('click', () => applyLang('th'));
      document.getElementById('fb-lang-en').addEventListener('click', () => applyLang('en'));
    }
    applyLang(lang);
  });
})();
