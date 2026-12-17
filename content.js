// Edgewise content script.
// Runs inside every web page. It reads the browser's own performance data
// (the same numbers DevTools and Lighthouse use) and:
//   1. sends a small summary to the background worker so the toolbar badge can show a score
//   2. answers the popup when it asks for the full details
(() => {
  if (window.__edgewiseLoaded) return;
  window.__edgewiseLoaded = true;

  // By default the browser only remembers 250 resources; busy pages have more.
  try { performance.setResourceTimingBufferSize(1500); } catch (e) {}

  const vitals = { lcp: null, lcpUrl: null, lcpElement: null, cls: 0, inp: null, fcp: null };

  // Small helper: subscribe to a type of performance entry, including ones that already happened.
  function observe(type, onEntry, extra = {}) {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(onEntry))
        .observe({ type, buffered: true, ...extra });
    } catch (e) { /* type not supported in this browser */ }
  }

  function describe(el) {
    if (!el || !el.tagName) return null;
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    else if (el.classList && el.classList.length) s += '.' + [...el.classList].slice(0, 2).join('.');
    return s;
  }

  // Largest Contentful Paint: when the biggest thing on screen finished drawing.
  observe('largest-contentful-paint', (e) => {
    vitals.lcp = e.startTime;
    vitals.lcpUrl = e.url || null;
    vitals.lcpElement = describe(e.element);
    scheduleReport();
  });

  // First Contentful Paint: when anything first appeared.
  observe('paint', (e) => {
    if (e.name === 'first-contentful-paint') { vitals.fcp = e.startTime; scheduleReport(); }
  });

  // Cumulative Layout Shift: how much the page jumped around (worst 5-second window).
  let win = 0, winStart = 0, winLast = 0;
  observe('layout-shift', (e) => {
    if (e.hadRecentInput) return;
    if (win && e.startTime - winLast < 1000 && e.startTime - winStart < 5000) {
      win += e.value;
    } else {
      win = e.value; winStart = e.startTime;
    }
    winLast = e.startTime;
    if (win > vitals.cls) { vitals.cls = win; scheduleReport(); }
  });

  // Interaction to Next Paint (approximation): slowest click/tap/keypress response.
  observe('event', (e) => {
    if (!e.interactionId) return;
    if (vitals.inp === null || e.duration > vitals.inp) { vitals.inp = e.duration; scheduleReport(); }
  }, { durationThreshold: 40 });

  function navigationTiming() {
    const n = performance.getEntriesByType('navigation')[0];
    if (!n) return null;
    const pos = (v) => (v > 0 ? v : 0);
    return {
      type: n.type,
      protocol: n.nextHopProtocol || null,
      transferSize: n.transferSize,
      encodedBodySize: n.encodedBodySize,
      decodedBodySize: n.decodedBodySize,
      // The load timeline, one phase after another (milliseconds)
      phases: {
        redirect: pos(n.redirectEnd - n.redirectStart),
        dns: pos(n.domainLookupEnd - n.domainLookupStart),
        tcp: pos((n.secureConnectionStart > 0 ? n.secureConnectionStart : n.connectEnd) - n.connectStart),
        tls: n.secureConnectionStart > 0 ? pos(n.connectEnd - n.secureConnectionStart) : 0,
        wait: pos(n.responseStart - n.requestStart),
        download: pos(n.responseEnd - n.responseStart),
        dom: pos(n.domContentLoadedEventEnd - n.responseEnd),
        load: pos(n.loadEventEnd - n.domContentLoadedEventEnd),
      },
      ttfb: pos(n.responseStart - (n.activationStart || 0)),
      domContentLoaded: pos(n.domContentLoadedEventEnd),
      loadEvent: pos(n.loadEventEnd),
      serverTiming: (n.serverTiming || []).map((s) => ({ name: s.name, duration: s.duration, description: s.description })),
    };
  }

  function resources() {
    return performance.getEntriesByType('resource').map((r) => ({
      url: r.name,
      initiator: r.initiatorType,
      start: r.startTime,
      duration: r.duration,
      transferSize: r.transferSize,
      encodedBodySize: r.encodedBodySize,
      decodedBodySize: r.decodedBodySize,
      protocol: r.nextHopProtocol || null,
      // Cross-origin servers that don't send Timing-Allow-Origin hide their details from us.
      opaque: r.responseStart === 0,
      renderBlocking: r.renderBlockingStatus === 'blocking',
      wait: r.responseStart > 0 ? r.responseStart - r.requestStart : null,
    }));
  }

  function summary() {
    const nav = navigationTiming();
    return {
      lcp: vitals.lcp, cls: vitals.cls, inp: vitals.inp, fcp: vitals.fcp,
      ttfb: nav ? nav.ttfb : null,
      cached: !!nav && nav.transferSize === 0, // came from the browser cache, so it says nothing about the network
    };
  }

  function fullReport() {
    return {
      url: location.href,
      title: document.title,
      collectedAt: Date.now(),
      timeOrigin: performance.timeOrigin,
      vitals: { ...vitals, ttfb: summary().ttfb },
      nav: navigationTiming(),
      resources: resources(),
    };
  }

  // Tell the background worker (for the badge), at most twice a second.
  let timer = null;
  function scheduleReport() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      try { chrome.runtime.sendMessage({ type: 'vitals', vitals: summary() }); } catch (e) {}
    }, 500);
  }

  window.addEventListener('load', () => setTimeout(scheduleReport, 300));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') scheduleReport();
  });

  // The popup asks: "give me everything".
  // Demo mode: show a subtitle bar on top of the page.
  let captionHost = null;
  function showCaption(text, style) {
    if (!captionHost) {
      captionHost = document.createElement('div');
      captionHost.style.cssText = 'position:fixed;left:0;right:0;bottom:48px;z-index:2147483647;display:flex;justify-content:center;pointer-events:none;';
      const root = captionHost.attachShadow({ mode: 'open' });
      root.innerHTML = '<style>'
        + '.c{max-width:80vw;font:600 26px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#fff;background:rgba(15,17,22,.88);padding:14px 26px;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.35);text-align:center;transition:opacity .3s,transform .5s,filter .4s}'
        + '.c.p{display:flex;align-items:center;gap:16px;font-size:40px;font-weight:800;letter-spacing:-.02em;text-align:left;padding:14px 28px 16px 22px;background:rgba(10,12,16,.85);backdrop-filter:blur(8px)}'
        + '.c.p:before{content:"";width:6px;align-self:stretch;border-radius:3px;background:linear-gradient(#6d9cff,#2fbf71)}'
        + '.c.p em{font-style:normal;background:linear-gradient(90deg,#2fbf71,#6d9cff);-webkit-background-clip:text;background-clip:text;color:transparent}'
        + '.c.off{opacity:0;transform:translateY(20px);filter:blur(6px)}</style><div class="c off"></div>';
      document.documentElement.appendChild(captionHost);
    }
    const box = captionHost.shadowRoot.querySelector('.c');
    const product = style === 'product';
    captionHost.style.justifyContent = product ? 'flex-start' : 'center';
    captionHost.style.paddingLeft = product ? '48px' : '0';
    box.className = 'c off' + (product ? ' p' : '');
    void box.offsetWidth;
    if (product) {
      // *word* → highlighted; built with DOM nodes, never innerHTML, because this runs inside other sites.
      box.textContent = '';
      String(text).split(/(\*[^*]+\*)/).forEach((part) => {
        if (/^\*[^*]+\*$/.test(part)) { const em = document.createElement('em'); em.textContent = part.slice(1, -1); box.appendChild(em); }
        else if (part) box.appendChild(document.createTextNode(part));
      });
    } else {
      box.textContent = text;
    }
    if (text) box.classList.remove('off');
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg && msg.type === 'collect') reply(fullReport());
    if (msg && msg.type === 'caption') { showCaption(msg.text || '', msg.style); reply(true); }
  });
})();
