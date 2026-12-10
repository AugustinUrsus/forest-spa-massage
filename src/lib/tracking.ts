/**
 * Analytics + full-site interaction, section-funnel & referrer tracking.
 *
 * Fans out events to every configured destination:
 *   - First-party Cloudflare Worker collector (PUBLIC_ANALYTICS_ENDPOINT) — real-time,
 *     never sampled, captures exact referrers, every section & button click.
 *   - GA4 (PUBLIC_GA4_ID) — conversions + section/CTA interaction events.
 *   - Meta Pixel (PUBLIC_META_PIXEL_ID) — Schedule / InitiateCheckout / Contact.
 *   - Google Ads (PUBLIC_GOOGLE_ADS_ID) — booking conversion.
 *   - Microsoft Clarity (PUBLIC_CLARITY_ID) — custom tags/events to filter recordings.
 *
 * Self-exclusion for the site owner:
 *   Visit `/?notrack=1` once on your phone/laptop to disable tracking on that browser;
 *   visit `/?notrack=0` to re-enable.
 */

type Params = Record<string, unknown>;

import { analytics } from '../data/siteData';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    fbq?: (...args: unknown[]) => void;
    clarity?: (...args: unknown[]) => void;
    fsTrack?: (event: string, params?: Params) => void;
  }
}

const NOTRACK_KEY = 'fs_notrack';
const VISITOR_KEY = 'fs_vid';
const SESSION_KEY = 'fs_sid';
const ENTRY_KEY = 'fs_entry';

interface EntryAttribution {
  referrer: string;
  referrerHost: string;
  source: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  landingPath: string;
}

interface CollectorPayload {
  event_type: string;
  path: string;
  section: string;
  label: string;
  target: string;
  href: string;
  referrer: string;
  referrer_host: string;
  source: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  landing_path: string;
  device: string;
  screen: string;
  sid: string;
  vid: string;
  meta?: Record<string, unknown>;
}

/** Check and process ?notrack=1 / ?notrack=0 owner opt-out flag. */
function isOptedOut(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const url = new URL(window.location.href);
    const flag = url.searchParams.get('notrack');
    if (flag === '1') {
      localStorage.setItem(NOTRACK_KEY, '1');
      console.info('[Forest Spa Analytics] Tracking disabled for this browser (?notrack=0 to re-enable).');
    } else if (flag === '0') {
      localStorage.removeItem(NOTRACK_KEY);
      console.info('[Forest Spa Analytics] Tracking re-enabled for this browser.');
    }
    return localStorage.getItem(NOTRACK_KEY) === '1';
  } catch {
    return false;
  }
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return (
    prefix +
    Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  );
}

function getIds(): { vid: string; sid: string } {
  let vid = '';
  let sid = '';
  try {
    vid = localStorage.getItem(VISITOR_KEY) || '';
    if (!vid) {
      vid = randomId('v_');
      localStorage.setItem(VISITOR_KEY, vid);
    }
    sid = sessionStorage.getItem(SESSION_KEY) || '';
    if (!sid) {
      sid = randomId('s_');
      sessionStorage.setItem(SESSION_KEY, sid);
    }
  } catch {
    vid = vid || randomId('v_');
    sid = sid || randomId('s_');
  }
  return { vid, sid };
}

function detectDevice(): string {
  if (typeof window === 'undefined') return 'unknown';
  const w = window.innerWidth;
  if (w < 768) return 'mobile';
  if (w < 1024) return 'tablet';
  return 'desktop';
}

function classifySource(
  referrer: string,
  referrerHost: string,
  utmSource: string,
  utmMedium: string,
  searchParams: URLSearchParams,
): string {
  const host = referrerHost.toLowerCase();
  const ref = referrer.toLowerCase();
  const src = utmSource.toLowerCase();
  const med = utmMedium.toLowerCase();

  if (searchParams.has('gclid') || searchParams.has('gbraid') || searchParams.has('wbraid')) {
    return 'Google Ads';
  }
  if (searchParams.has('fbclid')) {
    return src.includes('ig') || src.includes('insta') ? 'Instagram Ads / Social' : 'Facebook / Meta';
  }
  if (src) {
    if (src.includes('google') && (med.includes('cpc') || med.includes('paid'))) return 'Google Ads';
    if (src.includes('gbp') || src.includes('maps') || src.includes('google_business')) return 'Google Maps / GBP';
    if (src === 'an' || src.includes('audience_network')) return 'Meta Audience Network (Ads)';
    if (src === 'ig' || src.includes('instagram')) return med.includes('paid') ? 'Instagram Ads' : 'Instagram';
    if (src === 'fb' || src.includes('facebook')) return med.includes('paid') ? 'Facebook Ads' : 'Facebook';
    if (src.includes('yelp')) return 'Yelp';
    if (src.includes('tiktok')) return 'TikTok';
    return utmSource;
  }

  if (!host) return 'Direct';
  if (host.includes('google.') && (ref.includes('/maps') || host.startsWith('maps.'))) return 'Google Maps / GBP';
  if (host.includes('google.')) return 'Google Search';
  if (host.includes('yelp.')) return 'Yelp';
  if (host.includes('instagram.') || host === 'l.instagram.com') return 'Instagram';
  if (host.includes('facebook.') || host === 'l.facebook.com' || host === 'lm.facebook.com' || host === 'm.facebook.com') {
    return 'Facebook';
  }
  if (host.includes('tiktok.')) return 'TikTok';
  if (host.includes('fresha.')) return 'Fresha';
  if (host.includes('maps.apple.')) return 'Apple Maps';
  if (host.includes('bing.')) return 'Bing Search';
  if (host.includes('duckduckgo.')) return 'DuckDuckGo';
  if (host.includes('yahoo.')) return 'Yahoo Search';
  if (host.includes('chatgpt.') || host.includes('openai.') || host.includes('perplexity.') || host.includes('claude.')) {
    return 'AI Search';
  }
  if (host.includes('nextdoor.')) return 'Nextdoor';
  if (host.includes('reddit.')) return 'Reddit';
  return host;
}

/** Resolve and persist first-touch entry attribution for this browser session. */
function getAttribution(): EntryAttribution {
  try {
    const cached = sessionStorage.getItem(ENTRY_KEY);
    if (cached) return JSON.parse(cached) as EntryAttribution;
  } catch {
    // ignore storage errors
  }

  const url = new URL(window.location.href);
  const sp = url.searchParams;
  const rawRef = document.referrer || '';
  let referrer = '';
  let referrerHost = '';
  if (rawRef) {
    try {
      const refUrl = new URL(rawRef);
      if (refUrl.hostname !== window.location.hostname) {
        referrer = rawRef.slice(0, 300);
        referrerHost = refUrl.hostname.replace(/^www\./, '');
      }
    } catch {
      // ignore malformed referrer
    }
  }

  const utmSource = (sp.get('utm_source') || '').slice(0, 80);
  const utmMedium = (sp.get('utm_medium') || '').slice(0, 80);
  const utmCampaign = (sp.get('utm_campaign') || '').slice(0, 100);
  const source = classifySource(referrer, referrerHost, utmSource, utmMedium, sp);

  const entry: EntryAttribution = {
    referrer,
    referrerHost,
    source,
    utmSource,
    utmMedium,
    utmCampaign,
    landingPath: window.location.pathname,
  };

  try {
    sessionStorage.setItem(ENTRY_KEY, JSON.stringify(entry));
  } catch {
    // ignore
  }
  return entry;
}

let cachedAttribution: EntryAttribution | null = null;
let cachedIds: { vid: string; sid: string } | null = null;

/** Send an event to our first-party Cloudflare Worker collector (no-op if unconfigured). */
function sendFirstParty(
  eventType: string,
  fields: {
    section?: string;
    label?: string;
    target?: string;
    href?: string;
    meta?: Record<string, unknown>;
  } = {},
): void {
  if (typeof window === 'undefined' || !analytics.endpoint || isOptedOut()) return;

  const attr = (cachedAttribution ??= getAttribution());
  const ids = (cachedIds ??= getIds());

  const payload: CollectorPayload = {
    event_type: eventType,
    path: window.location.pathname,
    section: (fields.section || '').slice(0, 80),
    label: (fields.label || '').slice(0, 160),
    target: (fields.target || '').slice(0, 120),
    href: (fields.href || '').slice(0, 260),
    referrer: attr.referrer,
    referrer_host: attr.referrerHost,
    source: attr.source,
    utm_source: attr.utmSource,
    utm_medium: attr.utmMedium,
    utm_campaign: attr.utmCampaign,
    landing_path: attr.landingPath,
    device: detectDevice(),
    screen: `${window.innerWidth}x${window.innerHeight}`,
    sid: ids.sid,
    vid: ids.vid,
    ...(fields.meta ? { meta: fields.meta } : {}),
  };

  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon) {
      // text/plain avoids CORS preflight OPTIONS so outbound clicks never drop on navigation
      const blob = new Blob([body], { type: 'text/plain;charset=UTF-8' });
      const queued = navigator.sendBeacon(analytics.endpoint, blob);
      if (queued) return;
    }
    fetch(analytics.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body,
      keepalive: true,
      mode: 'cors',
    }).catch(() => {});
  } catch {
    // never break UX if analytics fails
  }
}

/** Fire a GA4 event (no-op if gtag isn't loaded or opted out). */
export function track(event: string, params: Params = {}): void {
  if (typeof window === 'undefined' || isOptedOut()) return;
  if (typeof window.gtag === 'function') window.gtag('event', event, params);
}

/** Fire a Meta Pixel standard event (no-op if fbq isn't loaded or opted out). */
function metaTrack(event: string, params: Params = {}): void {
  if (typeof window === 'undefined' || isOptedOut() || typeof window.fbq !== 'function') return;
  window.fbq('track', event, params);
}

/** Fire a Microsoft Clarity tag / custom event (no-op if Clarity isn't loaded). */
function clarityTag(key: string, value: string): void {
  if (typeof window === 'undefined' || isOptedOut() || typeof window.clarity !== 'function') return;
  window.clarity('set', key, value);
}

function clarityEvent(name: string): void {
  if (typeof window === 'undefined' || isOptedOut() || typeof window.clarity !== 'function') return;
  window.clarity('event', name);
}

/** Fire a Google Ads conversion for a booking click (no-op unless configured). */
function adsBookingConversion(): void {
  if (typeof window === 'undefined' || isOptedOut() || typeof window.gtag !== 'function') return;
  if (!analytics.googleAdsId) return;
  const sendTo = analytics.adsBookingLabel
    ? `${analytics.googleAdsId}/${analytics.adsBookingLabel}`
    : analytics.googleAdsId;
  window.gtag('event', 'conversion', { send_to: sendTo });
}

/** Normalize section name for any clicked element on the page. */
function resolveSection(el: HTMLElement): string {
  const explicit = el.closest<HTMLElement>('[data-section]')?.getAttribute('data-section');
  if (explicit) return explicit;

  if (el.closest('#mobile-sticky-bar')) return 'sticky-bar';
  if (el.closest('[role="dialog"], [aria-modal="true"]')) return 'mobile-drawer';
  if (el.closest('#site-header')) return 'header';

  const sec = el.closest<HTMLElement>('section[id]');
  if (sec?.id) return sec.id === 'top' ? 'hero' : sec.id;

  if (el.closest('footer')) return 'footer';
  if (el.closest('header')) return 'header';

  const path = window.location.pathname.replace(/^\/|\/$/g, '');
  if (!path) return 'page';
  return path.split('/')[0] || 'page';
}

/** Extract concise readable label for a clicked button / link / summary. */
function resolveLabel(el: HTMLElement): string {
  const explicit =
    el.getAttribute('data-track') ||
    el.getAttribute('data-book') ||
    el.getAttribute('data-call') ||
    el.getAttribute('aria-label') ||
    el.getAttribute('title');
  if (explicit) return explicit.trim().slice(0, 120);

  const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  if (text) return text.slice(0, 120);
  if (el instanceof HTMLAnchorElement && el.href) return el.href.slice(0, 120);
  return el.tagName.toLowerCase();
}

/** Classify non-book/non-call interactive clicks into clean reporting buckets. */
function classifyInteraction(el: HTMLElement, section: string): string {
  if (el.tagName === 'SUMMARY' || el.closest('details')) return 'faq_click';
  if (el.getAttribute('role') === 'tab' || section === 'services' && el.tagName === 'BUTTON') {
    return 'tab_click';
  }
  if (section === 'packages' && el.tagName === 'BUTTON') return 'tab_click';

  const anchor = el.tagName === 'A' ? (el as HTMLAnchorElement) : el.closest('a');
  const href = anchor?.getAttribute('href') || '';
  const fullHref = anchor?.href || '';

  if (href.startsWith('mailto:')) return 'email_click';
  if (fullHref.includes('google.com/maps') || fullHref.includes('maps.apple.com')) return 'directions_click';
  if (fullHref.includes('instagram.com') || fullHref.includes('facebook.com') || fullHref.includes('tiktok.com')) {
    return 'social_click';
  }
  if (href.includes('/quiz') || href.endsWith('quiz')) return 'quiz_click';
  if (section === 'header' || section === 'mobile-drawer' || section === 'footer' || el.hasAttribute('data-nav-link')) {
    return 'nav_click';
  }
  if (href.startsWith('#')) return 'cta_click';
  if (el.classList.contains('btn')) return 'cta_click';
  return 'link_click';
}

/** Track once-per-session section reach funnel using IntersectionObserver. */
function initSectionFunnel(): void {
  if (typeof document === 'undefined' || !('IntersectionObserver' in window)) return;
  const targets = Array.from(document.querySelectorAll<HTMLElement>('main section[id], footer'));
  if (!targets.length) return;

  const seenKey = 'fs_seen_sections';
  let seen = new Set<string>();
  try {
    const raw = sessionStorage.getItem(seenKey);
    if (raw) seen = new Set(JSON.parse(raw) as string[]);
  } catch {
    // ignore
  }

  const record = (name: string) => {
    const key = `${window.location.pathname}:${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    try {
      sessionStorage.setItem(seenKey, JSON.stringify([...seen]));
    } catch {
      // ignore
    }
    track('section_view', { section: name, page_path: window.location.pathname });
    sendFirstParty('section_view', { section: name, label: name, target: name });
  };

  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        const name = el.tagName === 'FOOTER' ? 'footer' : el.id === 'top' ? 'hero' : el.id;
        if (name) record(name);
        io.unobserve(el);
      }
    },
    { threshold: [0.15, 0.3], rootMargin: '0px 0px -10% 0px' },
  );

  targets.forEach((el) => io.observe(el));
}

/**
 * Attach the global delegated listener + pageview + section funnel.
 * Elements opt in explicitly via:
 *   data-book="<cta location>"  → Fresha booking click (GA4, Meta, Ads, Clarity, First-Party)
 *   data-call="<cta location>"  → phone tap (GA4, Meta, Clarity, First-Party)
 *   data-track="<label>"        → optional custom label for any other button/link
 * All other `<a>`, `<button>`, `<summary>`, `[role="tab"]` clicks are captured automatically.
 */
export function initTracking(): void {
  if (typeof document === 'undefined' || isOptedOut()) return;

  // Expose unified custom event hook (used by TreatmentQuiz etc.)
  window.fsTrack = (event: string, params: Params = {}) => {
    track(event, params);
    sendFirstParty(event, {
      section: String(params.section || window.location.pathname.replace(/^\/|\/$/g, '') || 'page'),
      label: String(params.label || params.primary_treatment || params.step_name || event),
      target: String(params.step_name || params.cta_location || event),
      meta: params,
    });
  };

  // Record page_view + attribution on load
  const attr = (cachedAttribution ??= getAttribution());
  clarityTag('traffic_source', attr.source);
  if (attr.referrerHost) clarityTag('referrer_host', attr.referrerHost);
  if (attr.utmCampaign) clarityTag('utm_campaign', attr.utmCampaign);

  sendFirstParty('page_view', {
    section: window.location.pathname === '/' ? 'hero' : window.location.pathname.replace(/^\/|\/$/g, ''),
    label: document.title.slice(0, 120),
    target: window.location.pathname,
  });

  // Track section scroll reach funnel
  initSectionFunnel();

  // Global delegated click listener
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target as HTMLElement | null;
      if (!el) return;

      const bookEl = el.closest<HTMLElement>('[data-book]');
      if (bookEl) {
        const location = bookEl.getAttribute('data-book') || 'unknown';
        const section = resolveSection(bookEl);
        const href = (bookEl as HTMLAnchorElement).href || '';
        track('book_click', { method: 'fresha', cta_location: location, section });
        track('generate_lead', { cta_location: location, section });
        metaTrack('Schedule', { content_name: location, currency: 'USD' });
        metaTrack('InitiateCheckout', { content_name: location, currency: 'USD' });
        adsBookingConversion();
        clarityTag('last_book_cta', location);
        clarityEvent('book_click');
        sendFirstParty('book_click', {
          section,
          label: location,
          target: location,
          href,
        });
        return;
      }

      const callEl = el.closest<HTMLElement>('[data-call]');
      if (callEl) {
        const location = callEl.getAttribute('data-call') || 'unknown';
        const section = resolveSection(callEl);
        track('phone_call', { cta_location: location, section });
        metaTrack('Contact', { method: 'phone', content_name: location });
        clarityTag('last_call_cta', location);
        clarityEvent('phone_call');
        sendFirstParty('phone_call', {
          section,
          label: location,
          target: location,
          href: (callEl as HTMLAnchorElement).href || 'tel:',
        });
        return;
      }

      // Capture EVERY other meaningful interactive element (buttons, links, tabs, FAQ, nav, maps, social)
      const interactive = el.closest<HTMLElement>('a, button, summary, [role="tab"], [data-track]');
      if (!interactive) return;

      // Skip tiny carousel dot / decorative buttons with no semantic text or aria-label if desired —
      // actually keep labeled buttons so even carousel/drawer interactions are visible!
      const section = resolveSection(interactive);
      const label = resolveLabel(interactive);
      const eventType = classifyInteraction(interactive, section);
      const anchor = interactive.tagName === 'A' ? (interactive as HTMLAnchorElement) : interactive.closest('a');
      const href = anchor?.getAttribute('href') || '';

      track('cta_click', {
        click_type: eventType,
        section,
        click_label: label,
        link_url: href.slice(0, 160),
      });
      if (eventType === 'directions_click') clarityEvent('directions_click');

      sendFirstParty(eventType, {
        section,
        label,
        target: `${section}:${label}`.slice(0, 120),
        href: anchor?.href || href,
      });
    },
    { capture: true },
  );
}

/**
 * Progressive scroll-reveal: fade `.reveal` elements in (once) as they enter the
 * viewport. The `.js` class on <html> is set by an early inline script so hidden
 * state applies before paint; this only wires the IntersectionObserver. No-op safe.
 */
export function initReveal(): void {
  if (typeof document === 'undefined') return;
  const els = Array.from(document.querySelectorAll<HTMLElement>('.reveal'));
  if (!('IntersectionObserver' in window)) {
    els.forEach((el) => el.classList.add('in-view'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add('in-view');
          io.unobserve(e.target);
        }
      }
    },
    { rootMargin: '250px 0px 250px 0px', threshold: 0.01 },
  );
  els.forEach((el) => io.observe(el));
}
