/**
 * Parameterized D1 analytics queries for Forest Spa.
 * All date windows are computed in Pacific Time (America/Los_Angeles) so daily
 * buckets match Poway business days.
 */

const CLICK_TYPES = [
  'book_click',
  'phone_call',
  'directions_click',
  'social_click',
  'email_click',
  'faq_click',
  'tab_click',
  'nav_click',
  'quiz_click',
  'cta_click',
  'link_click',
];

const CLICK_SQL_LIST = CLICK_TYPES.map((t) => `'${t}'`).join(',');

/** Canonical visual order of sections on the homepage. */
export const SECTION_ORDER = [
  'header',
  'hero',
  'services',
  'packages',
  'specials',
  'head-spa',
  'membership',
  'story',
  'testimonials',
  'gift-cards',
  'faq',
  'location',
  'footer',
  'sticky-bar',
  'mobile-drawer',
  'quiz',
  'journal',
];

/** Format a Date as YYYY-MM-DD in Pacific Time. */
export function ptDateString(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Shift a YYYY-MM-DD string by deltaDays using UTC arithmetic. */
export function shiftDay(dayStr, deltaDays) {
  const d = new Date(`${dayStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/** Build [startDay, endDay] and matching previous window in Pacific Time. */
export function buildDateWindows(rangeParam = '7') {
  const today = ptDateString(new Date());
  if (rangeParam === 'today') {
    const prev = shiftDay(today, -1);
    return {
      range: 'today',
      days: 1,
      current: { start: today, end: today },
      previous: { start: prev, end: prev },
    };
  }
  if (rangeParam === 'yesterday') {
    const y = shiftDay(today, -1);
    const prev = shiftDay(today, -2);
    return {
      range: 'yesterday',
      days: 1,
      current: { start: y, end: y },
      previous: { start: prev, end: prev },
    };
  }

  const n = Math.min(90, Math.max(1, Number.parseInt(String(rangeParam), 10) || 7));
  const end = today;
  const start = shiftDay(end, -(n - 1));
  const prevEnd = shiftDay(start, -1);
  const prevStart = shiftDay(prevEnd, -(n - 1));
  return {
    range: String(n),
    days: n,
    current: { start, end },
    previous: { start: prevStart, end: prevEnd },
  };
}

/** Build an array of every YYYY-MM-DD from start to end inclusive. */
function enumerateDays(start, end) {
  const out = [];
  let cur = start;
  while (cur <= end && out.length < 100) {
    out.push(cur);
    cur = shiftDay(cur, 1);
  }
  return out;
}

async function querySummary(db, start, end) {
  const row = await db
    .prepare(
      `SELECT
        SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
        COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND vid != '' THEN vid END) AS visitors,
        COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND sid != '' THEN sid END) AS sessions,
        SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks,
        COUNT(DISTINCT CASE WHEN event_type = 'book_click' AND sid != '' THEN sid END) AS book_sessions,
        SUM(CASE WHEN event_type = 'phone_call' THEN 1 ELSE 0 END) AS phone_calls,
        SUM(CASE WHEN event_type = 'directions_click' THEN 1 ELSE 0 END) AS directions_clicks,
        SUM(CASE WHEN event_type IN (${CLICK_SQL_LIST}) THEN 1 ELSE 0 END) AS total_clicks,
        COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND device = 'mobile' AND sid != '' THEN sid END) AS mobile_sessions
      FROM events
      WHERE day_pt BETWEEN ?1 AND ?2`,
    )
    .bind(start, end)
    .first();

  return {
    pageviews: Number(row?.pageviews ?? 0),
    visitors: Number(row?.visitors ?? 0),
    sessions: Number(row?.sessions ?? 0),
    book_clicks: Number(row?.book_clicks ?? 0),
    book_sessions: Number(row?.book_sessions ?? 0),
    phone_calls: Number(row?.phone_calls ?? 0),
    directions_clicks: Number(row?.directions_clicks ?? 0),
    total_clicks: Number(row?.total_clicks ?? 0),
    mobile_sessions: Number(row?.mobile_sessions ?? 0),
  };
}

export async function getFullStats(db, rangeParam = '7') {
  const win = buildDateWindows(rangeParam);
  const { start, end } = win.current;
  const { start: prevStart, end: prevEnd } = win.previous;

  const [
    current,
    previous,
    dailyRes,
    sectionRes,
    buttonsRes,
    sourcesRes,
    referrersRes,
    utmRes,
    landingRes,
    citiesRes,
    devicesRes,
    hourlyRes,
    recentRes,
    digestsRes,
  ] = await Promise.all([
    querySummary(db, start, end),
    querySummary(db, prevStart, prevEnd),

    // Daily trend
    db
      .prepare(
        `SELECT
          day_pt AS day,
          SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
          COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND vid != '' THEN vid END) AS visitors,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks,
          SUM(CASE WHEN event_type = 'phone_call' THEN 1 ELSE 0 END) AS phone_calls,
          SUM(CASE WHEN event_type IN (${CLICK_SQL_LIST}) THEN 1 ELSE 0 END) AS total_clicks
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
        GROUP BY day_pt
        ORDER BY day_pt ASC`,
      )
      .bind(start, end)
      .all(),

    // Section reach + clicks per section
    db
      .prepare(
        `SELECT
          section,
          COUNT(DISTINCT CASE WHEN event_type = 'section_view' AND sid != '' THEN sid END) AS reached_sessions,
          SUM(CASE WHEN event_type IN (${CLICK_SQL_LIST}) THEN 1 ELSE 0 END) AS total_clicks,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks,
          SUM(CASE WHEN event_type = 'phone_call' THEN 1 ELSE 0 END) AS phone_calls
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2 AND section != ''
        GROUP BY section`,
      )
      .bind(start, end)
      .all(),

    // Button / element leaderboard
    db
      .prepare(
        `SELECT
          event_type,
          section,
          label,
          MAX(href) AS href,
          COUNT(*) AS clicks,
          COUNT(DISTINCT CASE WHEN sid != '' THEN sid END) AS sessions
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
          AND event_type IN (${CLICK_SQL_LIST})
        GROUP BY event_type, section, label
        ORDER BY clicks DESC
        LIMIT 80`,
      )
      .bind(start, end)
      .all(),

    // Traffic sources with conversion rate
    db
      .prepare(
        `SELECT
          COALESCE(NULLIF(source, ''), 'Direct') AS source,
          COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND vid != '' THEN vid END) AS visitors,
          COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND sid != '' THEN sid END) AS sessions,
          SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks,
          COUNT(DISTINCT CASE WHEN event_type = 'book_click' AND sid != '' THEN sid END) AS book_sessions,
          SUM(CASE WHEN event_type = 'phone_call' THEN 1 ELSE 0 END) AS phone_calls
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
        GROUP BY COALESCE(NULLIF(source, ''), 'Direct')
        ORDER BY sessions DESC, pageviews DESC
        LIMIT 25`,
      )
      .bind(start, end)
      .all(),

    // Exact external referrer URLs
    db
      .prepare(
        `SELECT
          referrer_host,
          referrer,
          COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND sid != '' THEN sid END) AS sessions,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
          AND referrer != ''
        GROUP BY referrer_host, referrer
        ORDER BY sessions DESC
        LIMIT 30`,
      )
      .bind(start, end)
      .all(),

    // UTM campaigns
    db
      .prepare(
        `SELECT
          utm_source,
          utm_medium,
          utm_campaign,
          COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND sid != '' THEN sid END) AS sessions,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
          AND (utm_source != '' OR utm_campaign != '')
        GROUP BY utm_source, utm_medium, utm_campaign
        ORDER BY sessions DESC
        LIMIT 20`,
      )
      .bind(start, end)
      .all(),

    // Landing pages
    db
      .prepare(
        `SELECT
          COALESCE(NULLIF(landing_path, ''), '/') AS landing_path,
          COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND sid != '' THEN sid END) AS sessions,
          SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
        GROUP BY COALESCE(NULLIF(landing_path, ''), '/')
        ORDER BY sessions DESC
        LIMIT 20`,
      )
      .bind(start, end)
      .all(),

    // Visitor cities (from Cloudflare geo)
    db
      .prepare(
        `SELECT
          COALESCE(NULLIF(city, ''), 'Unknown') AS city,
          region,
          country,
          COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND vid != '' THEN vid END) AS visitors,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
        GROUP BY COALESCE(NULLIF(city, ''), 'Unknown'), region, country
        ORDER BY visitors DESC
        LIMIT 20`,
      )
      .bind(start, end)
      .all(),

    // Device split
    db
      .prepare(
        `SELECT
          device,
          COUNT(DISTINCT CASE WHEN event_type = 'page_view' AND sid != '' THEN sid END) AS sessions,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
        GROUP BY device
        ORDER BY sessions DESC`,
      )
      .bind(start, end)
      .all(),

    // Hourly distribution (approx PT = UTC-8; exact enough for peak-hour insights)
    db
      .prepare(
        `SELECT
          CAST(strftime('%H', datetime(created_at, '-8 hours')) AS INTEGER) AS hour_pt,
          SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
          SUM(CASE WHEN event_type = 'book_click' THEN 1 ELSE 0 END) AS book_clicks
        FROM events
        WHERE day_pt BETWEEN ?1 AND ?2
        GROUP BY hour_pt
        ORDER BY hour_pt ASC`,
      )
      .bind(start, end)
      .all(),

    // Recent live feed (exclude passive section_view noise)
    db
      .prepare(
        `SELECT
          created_at,
          day_pt,
          event_type,
          path,
          section,
          label,
          source,
          referrer_host,
          device,
          city,
          region
        FROM events
        WHERE event_type != 'section_view'
        ORDER BY id DESC
        LIMIT 60`,
      )
      .all(),

    // Saved weekly digests
    db
      .prepare(
        `SELECT id, week_start, week_end, created_at, summary_md, emailed
         FROM weekly_digests
         ORDER BY week_start DESC
         LIMIT 12`,
      )
      .all()
      .catch(() => ({ results: [] })),
  ]);

  // Zero-fill missing days so the chart always has a continuous date axis
  const dailyMap = new Map((dailyRes.results ?? []).map((r) => [r.day, r]));
  const daily = enumerateDays(start, end).map((day) => {
    const r = dailyMap.get(day);
    return {
      day,
      pageviews: Number(r?.pageviews ?? 0),
      visitors: Number(r?.visitors ?? 0),
      book_clicks: Number(r?.book_clicks ?? 0),
      phone_calls: Number(r?.phone_calls ?? 0),
      total_clicks: Number(r?.total_clicks ?? 0),
    };
  });

  // Sort sections in page-layout order, then remaining alphabetically
  const orderIdx = (s) => {
    const i = SECTION_ORDER.indexOf(s);
    return i === -1 ? 999 : i;
  };
  const sections = (sectionRes.results ?? [])
    .map((r) => ({
      section: r.section,
      reached_sessions: Number(r.reached_sessions ?? 0),
      reach_pct:
        current.sessions > 0
          ? Math.min(100, Number(((Number(r.reached_sessions ?? 0) / current.sessions) * 100).toFixed(1)))
          : 0,
      total_clicks: Number(r.total_clicks ?? 0),
      book_clicks: Number(r.book_clicks ?? 0),
      phone_calls: Number(r.phone_calls ?? 0),
    }))
    .sort((a, b) => orderIdx(a.section) - orderIdx(b.section) || b.total_clicks - a.total_clicks);

  return {
    generated_at: new Date().toISOString(),
    window: win,
    summary: { current, previous },
    daily,
    sections,
    buttons: (buttonsRes.results ?? []).map((r) => ({
      event_type: r.event_type,
      section: r.section,
      label: r.label,
      href: r.href,
      clicks: Number(r.clicks ?? 0),
      sessions: Number(r.sessions ?? 0),
    })),
    sources: (sourcesRes.results ?? []).map((r) => ({
      source: r.source,
      visitors: Number(r.visitors ?? 0),
      sessions: Number(r.sessions ?? 0),
      pageviews: Number(r.pageviews ?? 0),
      book_clicks: Number(r.book_clicks ?? 0),
      book_sessions: Number(r.book_sessions ?? 0),
      phone_calls: Number(r.phone_calls ?? 0),
      book_rate:
        Number(r.sessions ?? 0) > 0
          ? Number(((Number(r.book_sessions ?? 0) / Number(r.sessions ?? 0)) * 100).toFixed(1))
          : 0,
    })),
    referrers: (referrersRes.results ?? []).map((r) => ({
      referrer_host: r.referrer_host,
      referrer: r.referrer,
      sessions: Number(r.sessions ?? 0),
      book_clicks: Number(r.book_clicks ?? 0),
    })),
    utm: (utmRes.results ?? []).map((r) => ({
      utm_source: r.utm_source,
      utm_medium: r.utm_medium,
      utm_campaign: r.utm_campaign,
      sessions: Number(r.sessions ?? 0),
      book_clicks: Number(r.book_clicks ?? 0),
    })),
    landing_pages: (landingRes.results ?? []).map((r) => ({
      landing_path: r.landing_path,
      sessions: Number(r.sessions ?? 0),
      pageviews: Number(r.pageviews ?? 0),
      book_clicks: Number(r.book_clicks ?? 0),
    })),
    cities: (citiesRes.results ?? []).map((r) => ({
      city: r.city,
      region: r.region,
      country: r.country,
      visitors: Number(r.visitors ?? 0),
      book_clicks: Number(r.book_clicks ?? 0),
    })),
    devices: (devicesRes.results ?? []).map((r) => ({
      device: r.device,
      sessions: Number(r.sessions ?? 0),
      book_clicks: Number(r.book_clicks ?? 0),
    })),
    hourly: Array.from({ length: 24 }, (_, h) => {
      const r = (hourlyRes.results ?? []).find((x) => Number(x.hour_pt) === h);
      return {
        hour: String(h).padStart(2, '0') + ':00',
        pageviews: Number(r?.pageviews ?? 0),
        book_clicks: Number(r?.book_clicks ?? 0),
      };
    }),
    recent: recentRes.results ?? [],
    digests: digestsRes.results ?? [],
  };
}
