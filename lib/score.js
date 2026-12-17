// Scoring for Core Web Vitals, using Google's published "good" / "poor" thresholds.
// Each metric maps to 0–100 (90+ good, 50–89 needs work, <50 poor), then a weighted average.
(function (root) {
  const THRESHOLDS = {
    lcp: [2500, 4000],   // ms
    fcp: [1800, 3000],   // ms
    ttfb: [800, 1800],   // ms
    inp: [200, 500],     // ms
    cls: [0.1, 0.25],    // unitless
  };
  const WEIGHTS = { lcp: 0.35, cls: 0.2, fcp: 0.15, ttfb: 0.15, inp: 0.15 };

  function rating(metric, v) {
    if (v === null || v === undefined) return null;
    const [good, poor] = THRESHOLDS[metric];
    return v <= good ? 'good' : v <= poor ? 'needs-work' : 'poor';
  }

  function metricScore(metric, v) {
    const [good, poor] = THRESHOLDS[metric];
    if (v <= good) return 100 - 10 * (v / good);
    if (v <= poor) return 90 - 40 * ((v - good) / (poor - good));
    return Math.max(0, 50 - 50 * ((v - poor) / poor));
  }

  function overall(vitals) {
    if (!vitals) return null;
    let sum = 0, weight = 0;
    for (const [k, w] of Object.entries(WEIGHTS)) {
      const v = vitals[k];
      if (v === null || v === undefined) continue;
      sum += metricScore(k, v) * w;
      weight += w;
    }
    // Need at least FCP or LCP before a score means anything.
    if (weight < 0.15 || (vitals.lcp == null && vitals.fcp == null)) return null;
    return Math.round(sum / weight);
  }

  function color(score) {
    return score >= 90 ? '#0c9d58' : score >= 50 ? '#e8a200' : '#d93025';
  }

  root.EdgewiseScore = { THRESHOLDS, rating, metricScore, overall, color };
})(typeof self !== 'undefined' ? self : globalThis);
