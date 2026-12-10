/**
 * Forest Spa — First-Party Real-Time Analytics Worker (Cloudflare Workers + D1).
 *
 * Routes:
 *   POST /collect              Public event collector (CORS-enabled, bot-filtered)
 *   GET  /                     Mobile-friendly private analytics dashboard (HTML)
 *   GET  /api/stats?range=7    Authenticated JSON metrics API
 *   POST /api/weekly/generate  Manually generate & persist a weekly Chinese digest
 *   GET  /health               Health check
 *
 * Cron (wrangler.toml):
 *   Every Monday morning Pacific Time → automatically generates & stores (and
 *   optionally emails via Resend) the weekly Chinese digest.
 */

import { getFullStats, ptDateString } from './queries.js';
import { renderDashboardHtml } from './dashboard.js';
import { generateWeeklyDigest } from './weekly.js';

const BOT_RE =
  /bot|crawl|spider|slurp|mediapartners|headless|lighthouse|pagespeed|pingdom|uptimerobot|bingpreview|facebookexternalhit|whatsapp|telegrambot|slackbot|discordbot|bytespider|ahrefs|semrush|mj12bot|dotbot|petalbot|yandex|baiduspider|gptbot|claudebot|anthropic/i;

const VALID_EVENTS = new Set([
  'page_view',
  'section_view',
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
  'quiz_step',
  'quiz_complete',
]);

function corsHeaders(request, env) {
  const origin = request.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin =
    !origin || allowed.length === 0 || allowed.includes(origin) ? origin || '*' : allowed[0];

  return {
    'access-control-allow-origin': allowOrigin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization, x-dashboard-token',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function isAuthorized(request, env) {
  const secret = env.DASHBOARD_TOKEN;
  if (!secret) return false;
  const url = new URL(request.url);
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const headerToken = request.headers.get('x-dashboard-token') || '';
  const queryToken = url.searchParams.get('token') || '';
  const candidate = bearer || headerToken || queryToken;
  return Boolean(candidate) && timingSafeEqual(candidate, secret);
}

const clean = (val, max = 160) => String(val ?? '').trim().slice(0, max);

async function handleCollect(request, env, headers) {
  const ua = request.headers.get('user-agent') || '';
  if (!ua || BOT_RE.test(ua)) {
    return new Response(null, { status: 204, headers });
  }

  let body;
  try {
    const raw = await request.text();
    if (!raw || raw.length > 8192) {
      return new Response('Payload too large', { status: 413, headers });
    }
    body = JSON.parse(raw);
  } catch {
    return new Response('Invalid JSON', { status: 400, headers });
  }

  const eventType = clean(body.event_type, 40);
  if (!VALID_EVENTS.has(eventType)) {
    return new Response('Unsupported event_type', { status: 400, headers });
  }

  const now = new Date();
  const createdAt = now.toISOString();
  const dayPt = ptDateString(now);

  const cf = request.cf || {};
  const city = clean(cf.city, 80);
  const region = clean(cf.regionCode || cf.region, 60);
  const country = clean(cf.country, 10);

  await env.DB.prepare(
    `INSERT INTO events (
      created_at, day_pt, event_type, path, section, label, target, href,
      source, referrer, referrer_host, utm_source, utm_medium, utm_campaign,
      landing_path, device, screen, city, region, country, sid, vid
    ) VALUES (
      ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
      ?9, ?10, ?11, ?12, ?13, ?14,
      ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22
    )`,
  )
    .bind(
      createdAt,
      dayPt,
      eventType,
      clean(body.path || '/', 200),
      clean(body.section, 80),
      clean(body.label, 160),
      clean(body.target, 120),
      clean(body.href, 260),
      clean(body.source || 'Direct', 80),
      clean(body.referrer, 300),
      clean(body.referrer_host, 120),
      clean(body.utm_source, 80),
      clean(body.utm_medium, 80),
      clean(body.utm_campaign, 100),
      clean(body.landing_path || body.path || '/', 200),
      clean(body.device || 'unknown', 20),
      clean(body.screen, 24),
      city,
      region,
      country,
      clean(body.sid, 40),
      clean(body.vid, 40),
    )
    .run();

  return new Response(null, { status: 204, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname === '/health') {
      return Response.json(
        { ok: true, service: 'forest-spa-analytics', pt_today: ptDateString() },
        { headers },
      );
    }

    if (url.pathname === '/collect' && request.method === 'POST') {
      return handleCollect(request, env, headers);
    }

    if (url.pathname === '/api/stats' && request.method === 'GET') {
      if (!isAuthorized(request, env)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401, headers });
      }
      const range = url.searchParams.get('range') || url.searchParams.get('days') || '7';
      const stats = await getFullStats(env.DB, range);
      return Response.json(
        {
          ...stats,
          config: {
            site_url: env.SITE_URL || 'https://www.forestspamassage.com',
            clarity_project_id: env.CLARITY_PROJECT_ID || '',
            email_enabled: Boolean(env.RESEND_API_KEY && env.REPORT_EMAIL_TO),
          },
        },
        { headers },
      );
    }

    if (url.pathname === '/api/weekly/generate' && request.method === 'POST') {
      if (!isAuthorized(request, env)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401, headers });
      }
      const digest = await generateWeeklyDigest(env);
      return Response.json({ ok: true, digest }, { headers });
    }

    if (url.pathname === '/' || url.pathname === '/dashboard') {
      return new Response(
        renderDashboardHtml({
          siteUrl: env.SITE_URL || 'https://www.forestspamassage.com',
          clarityProjectId: env.CLARITY_PROJECT_ID || '',
        }),
        {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-robots-tag': 'noindex, nofollow',
          },
        },
      );
    }

    return new Response('Not Found', { status: 404, headers });
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(generateWeeklyDigest(env));
  },
};
