#!/usr/bin/env node
/**
 * Forest Spa — 综合可视化数据看板 & 中文简报生成器
 *
 * 合并拉取所有已配置的数据源（零额外依赖）：
 *   1. 官网流量 & Fresha 真实完成预约（GA4 Data API：包含真实成单数、成交金额、
 *      具体预约的项目/套餐/礼品卡、官网→Fresha 全链路转化漏斗、每日趋势）
 *   2. Google 免费搜索表现（Search Console API：客人搜了什么词找到你、排名与点击）
 *   3. 自有实时后台（Cloudflare Worker，可选：每个 Section 到达率、全站每个按钮点击、实时访客流）
 *
 * 用法：
 *   npm run report                              # 近 14 天，自动在浏览器打开
 *   node scripts/report-dashboard.mjs --days 7  # 近 7 天
 *   node scripts/report-dashboard.mjs --days 30 # 近 30 天
 *   node scripts/report-dashboard.mjs --no-open # 仅生成文件，不自动打开浏览器
 */

import './lib/proxy.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { config, getAccessToken, SCOPES, num, windows } from './lib/google-auth.mjs';

const SITE_HOST = 'www.forestspamassage.com';
const FRESHA_HOST = 'www.fresha.com';
const DEFAULT_GSC_SITE = 'https://www.forestspamassage.com/';

const SERVICE_TERMS = [
  ['日式头疗 / Head Spa', ['head spa', 'scalp', 'japanese head']],
  ['深层按摩 / Deep Tissue', ['deep tissue']],
  ['瑞典式按摩 / Swedish', ['swedish']],
  ['泰式按摩 / Thai', ['thai']],
  ['情侣按摩 / Couples', ['couple', 'couples']],
  ['孕妇按摩 / Prenatal', ['prenatal', 'pregnan']],
  ['颞下颌放松 / TMJ', ['tmj', 'jaw']],
  ['四手按摩 / Four Hands', ['four hand', '4 hand']],
  ['运动按摩 / Sports', ['sports massage']],
  ['足底按摩 / Foot', ['foot', 'reflexolog']],
  ['淋巴排毒 / Lymphatic', ['lymphatic']],
  ['拔罐 / Cupping', ['cupping']],
  ['热石 / Hot Stone', ['hot stone']],
  ['组合套餐与特惠', ['package', 'combo', 'special', 'deal']],
  ['会员计划', ['membership', 'monthly plan']],
  ['礼品卡 / Gift Card', ['gift card', 'gift certificate']],
];

function parseArgs(argv) {
  const args = { days: 14, open: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--days') args.days = Number(argv[++i]);
    else if (a === '--no-open') args.open = false;
    else if (a === '--help' || a === '-h') args.help = true;
  }
  if (!Number.isInteger(args.days) || args.days < 1 || args.days > 365) {
    throw new Error(`--days must be an integer between 1 and 365 (got ${args.days})`);
  }
  return args;
}

function ptToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Translate raw GA4 (source, medium, channel) into plain-Chinese business groups
 * and merge duplicate variants (e.g. m.yelp.com + yelp.com, fb/m.fb/l.fb, etc.).
 */
function classifyPlainSource(source, medium, channel) {
  const s = (source || '').toLowerCase().trim();
  const m = (medium || '').toLowerCase().trim();
  const c = (channel || '').toLowerCase().trim();

  if (s === 'an' && m === 'paid') {
    return {
      key: 'meta_an',
      name: 'Meta 站外联盟广告',
      desc: 'Meta 投放到第三方手游/小App里的弹窗广告（容易产生误点，建议检查广告版位）',
      kind: '付费广告',
    };
  }
  if ((s === 'fb' || s.includes('facebook')) && (m === 'paid' || c.includes('paid'))) {
    return {
      key: 'fb_paid',
      name: 'Facebook 付费广告',
      desc: '你在 Facebook 信息流/动态里投放的付费推广',
      kind: '付费广告',
    };
  }
  if ((s === 'ig' || s.includes('instagram')) && (m === 'paid' || c.includes('paid'))) {
    return {
      key: 'ig_paid',
      name: 'Instagram 付费广告',
      desc: '你在 Instagram 信息流/Reels/快拍里投放的付费推广',
      kind: '付费广告',
    };
  }
  if (s === 'th' && m === 'paid') {
    return {
      key: 'threads_paid',
      name: 'Threads 付费广告',
      desc: 'Meta 自动同步到 Threads 平台展示的广告',
      kind: '付费广告',
    };
  }
  if (s === 'google' && (m === 'cpc' || c.includes('paid') || c.includes('cross-network'))) {
    if (c.includes('cross-network')) {
      return {
        key: 'google_pmax',
        name: 'Google 全网智能广告 (PMax)',
        desc: 'Google 自动投放在地图、搜索、YouTube、Gmail 等多位置的综合广告',
        kind: '付费广告',
      };
    }
    return {
      key: 'google_search_ads',
      name: 'Google 搜索关键词广告',
      desc: '客人在 Google 搜“Poway massage”等词时点进来的置顶广告',
      kind: '付费广告',
    };
  }
  if (s === 'google' && m === 'organic') {
    return {
      key: 'google_organic',
      name: 'Google 免费自然搜索',
      desc: '客人在 Google 搜店名或服务项目后，从自然排名点进官网（免费）',
      kind: '免费搜索',
    };
  }
  if (s === 'bing' || s === 'duckduckgo' || s === 'yahoo' || s === 'ecosia') {
    return {
      key: 'other_search',
      name: 'Bing / 其他免费搜索引擎',
      desc: '来自 Bing、Yahoo、DuckDuckGo 等搜索引擎的免费流量',
      kind: '免费搜索',
    };
  }
  if (s.includes('chatgpt') || s.includes('openai') || s.includes('perplexity') || s.includes('claude')) {
    return {
      key: 'ai_search',
      name: 'ChatGPT 等 AI 搜索推荐',
      desc: '客人问 ChatGPT / AI “Poway 哪家按摩好”后，点 AI 给的链接进来的',
      kind: '免费搜索',
    };
  }
  if (s.includes('yelp')) {
    return {
      key: 'yelp',
      name: 'Yelp 店铺页面跳转',
      desc: '合并了手机版、电脑版 Yelp 点进官网的访客',
      kind: '口碑平台',
    };
  }
  if (s === 'adsmanager.facebook.com') {
    return {
      key: 'internal_fb_mgr',
      name: 'Facebook 广告后台预览（内部）',
      desc: '你自己或运营人员在广告管理后台点开预览产生的访问',
      kind: '内部测试',
    };
  }
  if (s.includes('instagram') || s === 'ig') {
    return {
      key: 'ig_organic',
      name: 'Instagram 免费主页/帖子',
      desc: '合并了 Instagram App 和网页版主页简介/帖子点进来的免费访客',
      kind: '免费社媒',
    };
  }
  if (s.includes('facebook') || s === 'fb') {
    return {
      key: 'fb_organic',
      name: 'Facebook 免费主页/帖子',
      desc: '合并了 Facebook 手机版和电脑版免费主页/帖子点进来的访客',
      kind: '免费社媒',
    };
  }
  if (s.includes('fresha')) {
    return {
      key: 'fresha_ref',
      name: 'Fresha 平台跳回官网',
      desc: '从 Fresha 店铺页点击网站链接跳回官网的访客',
      kind: '口碑平台',
    };
  }
  if (
    !s ||
    s === '(direct)' ||
    s === '(not set)' ||
    s === '(data not available)' ||
    m === '(none)'
  ) {
    return {
      key: 'direct',
      name: '直接访问 / 书签 / 短信微信点开',
      desc: '直接输网址、点收藏夹、或从短信/微信/Apple地图等不带来源标记的地方点开',
      kind: '直接访问',
    };
  }
  return {
    key: `other:${s}`,
    name: `其他网站跳转 (${source})`,
    desc: `从外部域名 ${source} 点击链接进入官网`,
    kind: '外部跳转',
  };
}

/** Merge & group raw GA4 source rows into clean plain-Chinese channels. */
function groupSources(rawRows, bookMap, purchMap = new Map()) {
  const buckets = new Map();
  for (const r of rawRows) {
    const info = classifyPlainSource(r.sessionSource, r.sessionMedium, r.sessionDefaultChannelGroup);
    const k = `${r.sessionSource}|${r.sessionMedium}|${r.sessionDefaultChannelGroup}`;
    const b = bookMap.get(k) ?? { bookClicks: 0, bookUsers: 0 };
    const pr = purchMap.get(k) ?? { purchases: 0, revenue: 0 };

    if (!buckets.has(info.key)) {
      buckets.set(info.key, {
        ...info,
        sessions: 0,
        users: 0,
        bookClicks: 0,
        bookUsers: 0,
        purchases: 0,
        revenue: 0,
        rawSources: new Set(),
      });
    }
    const acc = buckets.get(info.key);
    acc.sessions += r.sessions;
    acc.users += r.activeUsers;
    acc.bookClicks += b.bookClicks;
    acc.bookUsers += b.bookUsers;
    acc.purchases += pr.purchases;
    acc.revenue += pr.revenue;
    acc.rawSources.add(`${r.sessionSource}/${r.sessionMedium}`);
  }

  return [...buckets.values()]
    .map((x) => ({
      name: x.name,
      desc: x.desc,
      kind: x.kind,
      sessions: x.sessions,
      users: x.users,
      bookClicks: x.bookClicks,
      bookUsers: x.bookUsers,
      bookRate: x.users > 0 ? Math.min(100, Number(((x.bookUsers / x.users) * 100).toFixed(1))) : 0,
      purchases: x.purchases,
      revenue: Number(x.revenue.toFixed(0)),
      actualBookRate: x.users > 0 ? Math.min(100, Number(((x.purchases / x.users) * 100).toFixed(1))) : 0,
      mergedFrom: [...x.rawSources],
    }))
    .sort((a, b) => b.users - a.users);
}

/* -------------------------------------------------------------------------- */
/*  GA4 Data API (Website + Fresha Real Bookings)                             */
/* -------------------------------------------------------------------------- */

// Limit GA4 concurrency to 6 in-flight requests (GA4 enforces 10 concurrent per property)
let ga4InFlight = 0;
const ga4Queue = [];
async function withGa4Slot(fn) {
  if (ga4InFlight >= 6) await new Promise((r) => ga4Queue.push(r));
  ga4InFlight++;
  try {
    return await fn();
  } finally {
    ga4InFlight--;
    const next = ga4Queue.shift();
    if (next) next();
  }
}

async function ga4Run(propertyId, token, body) {
  return withGa4Slot(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(
        `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      const json = await res.json();
      if (res.ok) {
        const dimNames = (json.dimensionHeaders ?? []).map((h) => h.name);
        const metNames = (json.metricHeaders ?? []).map((h) => h.name);
        const rows = (json.rows ?? []).map((r) => {
          const out = {};
          dimNames.forEach((n, i) => (out[n] = r.dimensionValues[i].value));
          metNames.forEach((n, i) => (out[n] = Number(r.metricValues[i].value)));
          return out;
        });
        return { rows };
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      return { error: json.error?.message ?? `HTTP ${res.status}`, rows: [] };
    }
    return { error: 'GA4 retries exhausted', rows: [] };
  });
}

const hostFilter = (host) => ({
  filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: host } },
});
const eventFilter = (name) => ({
  filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value: name } },
});
const andFilters = (...expressions) => ({ andGroup: { expressions } });

async function fetchGA4(env, days) {
  const propertyId = env.GA4_PROPERTY_ID;
  const keyFile = env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!propertyId || !keyFile) {
    return { enabled: false, reason: '未配置 GA4_PROPERTY_ID 或 GOOGLE_APPLICATION_CREDENTIALS' };
  }

  try {
    const token = await getAccessToken(keyFile, SCOPES.analytics);
    const { current, previous } = windows(days, 1);
    const siteScope = { dimensionFilter: hostFilter(SITE_HOST) };
    const freshaScope = { dimensionFilter: hostFilter(FRESHA_HOST) };
    const mk = (range, metrics, extra = {}) => ({
      dateRanges: [range],
      metrics: metrics.map((name) => ({ name })),
      ...extra,
    });

    const CORE = ['screenPageViews', 'activeUsers', 'newUsers', 'sessions'];
    const [
      curSite,
      prevSite,
      curFresha,
      prevFresha,
      curBook,
      prevBook,
      curCall,
      prevCall,
      dailyViews,
      dailyBook,
      dailyCall,
      dailyFresha,
      freshaEvents,
      freshaPurchSources,
      freshaItems,
      sources,
      sourcesBook,
      sourcesPurch,
      hourly,
      referrers,
      landings,
      devices,
      cities,
      siteEvents,
      bookCtas,
      allCtaClicks,
    ] = await Promise.all([
      ga4Run(propertyId, token, mk(current, CORE, siteScope)),
      ga4Run(propertyId, token, mk(previous, CORE, siteScope)),
      ga4Run(propertyId, token, mk(current, ['ecommercePurchases', 'purchaseRevenue', 'activeUsers'], freshaScope)),
      ga4Run(propertyId, token, mk(previous, ['ecommercePurchases', 'purchaseRevenue', 'activeUsers'], freshaScope)),
      ga4Run(propertyId, token, mk(current, ['eventCount', 'totalUsers'], {
        dimensionFilter: andFilters(hostFilter(SITE_HOST), eventFilter('book_click')),
      })),
      ga4Run(propertyId, token, mk(previous, ['eventCount', 'totalUsers'], {
        dimensionFilter: andFilters(hostFilter(SITE_HOST), eventFilter('book_click')),
      })),
      ga4Run(propertyId, token, mk(current, ['eventCount', 'totalUsers'], {
        dimensionFilter: andFilters(hostFilter(SITE_HOST), eventFilter('phone_call')),
      })),
      ga4Run(propertyId, token, mk(previous, ['eventCount', 'totalUsers'], {
        dimensionFilter: andFilters(hostFilter(SITE_HOST), eventFilter('phone_call')),
      })),
      ga4Run(propertyId, token, mk(current, ['screenPageViews', 'activeUsers', 'newUsers', 'sessions'], {
        dimensions: [{ name: 'date' }],
        orderBys: [{ dimension: { dimensionName: 'date' } }],
        ...siteScope,
      })),
      ga4Run(propertyId, token, mk(current, ['eventCount', 'totalUsers'], {
        dimensions: [{ name: 'date' }],
        dimensionFilter: andFilters(hostFilter(SITE_HOST), eventFilter('book_click')),
        orderBys: [{ dimension: { dimensionName: 'date' } }],
      })),
      ga4Run(propertyId, token, mk(current, ['eventCount'], {
        dimensions: [{ name: 'date' }],
        dimensionFilter: andFilters(hostFilter(SITE_HOST), eventFilter('phone_call')),
        orderBys: [{ dimension: { dimensionName: 'date' } }],
      })),
      ga4Run(propertyId, token, mk(current, ['ecommercePurchases', 'purchaseRevenue'], {
        dimensions: [{ name: 'date' }],
        orderBys: [{ dimension: { dimensionName: 'date' } }],
        ...freshaScope,
      })),
      // Full Fresha checkout funnel events
      ga4Run(propertyId, token, mk(current, ['eventCount', 'totalUsers'], {
        dimensions: [{ name: 'eventName' }],
        limit: 30,
        ...freshaScope,
      })),
      // Where completed Fresha bookings came from (forestspamassage.com vs direct Fresha vs Google)
      ga4Run(propertyId, token, mk(current, ['ecommercePurchases', 'purchaseRevenue', 'sessions'], {
        dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }],
        orderBys: [{ metric: { metricName: 'ecommercePurchases' }, desc: true }],
        limit: 15,
        ...freshaScope,
      })),
      // Exact booked services / packages / gift cards
      ga4Run(propertyId, token, mk(current, ['itemsPurchased', 'itemRevenue'], {
        dimensions: [{ name: 'itemName' }],
        orderBys: [{ metric: { metricName: 'itemRevenue' }, desc: true }],
        limit: 40,
      })),
      // Website traffic sources
      ga4Run(propertyId, token, mk(current, ['sessions', 'activeUsers'], {
        dimensions: [
          { name: 'sessionSource' },
          { name: 'sessionMedium' },
          { name: 'sessionDefaultChannelGroup' },
        ],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 40,
        ...siteScope,
      })),
      ga4Run(propertyId, token, mk(current, ['eventCount', 'totalUsers'], {
        dimensions: [
          { name: 'sessionSource' },
          { name: 'sessionMedium' },
          { name: 'sessionDefaultChannelGroup' },
        ],
        dimensionFilter: andFilters(hostFilter(SITE_HOST), eventFilter('book_click')),
        limit: 60,
      })),
      // Real Fresha completed purchases & revenue per original source (lights up even further after cross-domain setup)
      ga4Run(propertyId, token, mk(current, ['ecommercePurchases', 'purchaseRevenue'], {
        dimensions: [
          { name: 'sessionSource' },
          { name: 'sessionMedium' },
          { name: 'sessionDefaultChannelGroup' },
        ],
        orderBys: [{ metric: { metricName: 'ecommercePurchases' }, desc: true }],
        limit: 40,
      })),
      // Time-of-day distribution (hour 00-23) for website visitors & booking clicks
      ga4Run(propertyId, token, mk(current, ['activeUsers', 'sessions'], {
        dimensions: [{ name: 'hour' }],
        orderBys: [{ dimension: { dimensionName: 'hour' } }],
        ...siteScope,
      })),
      ga4Run(propertyId, token, mk(current, ['sessions', 'activeUsers'], {
        dimensions: [{ name: 'pageReferrer' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 40,
        ...siteScope,
      })),
      ga4Run(propertyId, token, mk(current, ['sessions', 'activeUsers', 'screenPageViews'], {
        dimensions: [{ name: 'landingPagePlusQueryString' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 20,
        ...siteScope,
      })),
      ga4Run(propertyId, token, mk(current, ['sessions', 'activeUsers'], {
        dimensions: [{ name: 'deviceCategory' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        ...siteScope,
      })),
      ga4Run(propertyId, token, mk(current, ['activeUsers', 'sessions'], {
        dimensions: [{ name: 'city' }],
        orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
        limit: 15,
        ...siteScope,
      })),
      ga4Run(propertyId, token, mk(current, ['eventCount', 'totalUsers'], {
        dimensions: [{ name: 'eventName' }],
        orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
        limit: 25,
        ...siteScope,
      })),
      ga4Run(propertyId, token, mk(current, ['eventCount', 'totalUsers'], {
        dimensions: [{ name: 'customEvent:cta_location' }],
        dimensionFilter: eventFilter('book_click'),
        orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
        limit: 30,
      })),
      ga4Run(propertyId, token, mk(current, ['eventCount', 'totalUsers'], {
        dimensions: [
          { name: 'customEvent:section' },
          { name: 'customEvent:click_type' },
          { name: 'customEvent:click_label' },
        ],
        dimensionFilter: eventFilter('cta_click'),
        orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
        limit: 40,
      })),
    ]);

    if (curSite.error) return { enabled: false, reason: curSite.error };

    // Build complete continuous daily series combining Website + Fresha real bookings
    const bookByDate = new Map(dailyBook.rows.map((r) => [r.date, { clicks: r.eventCount, users: r.totalUsers }]));
    const callByDate = new Map(dailyCall.rows.map((r) => [r.date, r.eventCount]));
    const freshaByDate = new Map(
      dailyFresha.rows.map((r) => [r.date, { purchases: r.ecommercePurchases, revenue: r.purchaseRevenue }]),
    );
    const daily = dailyViews.rows.map((r) => {
      const bk = bookByDate.get(r.date) ?? { clicks: 0, users: 0 };
      const fr = freshaByDate.get(r.date) ?? { purchases: 0, revenue: 0 };
      return {
        day: `${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6)}`,
        pageviews: r.screenPageViews,
        users: r.activeUsers,
        newUsers: r.newUsers,
        bookClicks: bk.clicks,
        bookUsers: bk.users,
        phoneCalls: callByDate.get(r.date) ?? 0,
        purchases: fr.purchases,
        revenue: Number(fr.revenue.toFixed(2)),
      };
    });

    // Clean, merged, plain-Chinese traffic sources (with both click rate AND real Fresha bookings!)
    const srcBookMap = new Map(
      sourcesBook.rows.map((r) => [
        `${r.sessionSource}|${r.sessionMedium}|${r.sessionDefaultChannelGroup}`,
        { bookClicks: r.eventCount, bookUsers: r.totalUsers },
      ]),
    );
    const srcPurchMap = new Map();
    for (const r of sourcesPurch.rows) {
      if ((r.sessionSource || '').includes('forestspamassage.com')) continue;
      const k = `${r.sessionSource}|${r.sessionMedium}|${r.sessionDefaultChannelGroup}`;
      srcPurchMap.set(k, {
        purchases: r.ecommercePurchases,
        revenue: r.purchaseRevenue,
      });
    }
    const groupedSources = groupSources(sources.rows, srcBookMap, srcPurchMap);

    // Day-of-week averages (Mon–Sun) from daily series
    const dowBuckets = Array.from({ length: 7 }, (_, i) => ({
      dayIdx: i,
      label: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][i],
      days: 0,
      users: 0,
      bookClicks: 0,
      purchases: 0,
      revenue: 0,
    }));
    for (const d of daily) {
      const idx = new Date(`${d.day}T12:00:00Z`).getUTCDay();
      const b = dowBuckets[idx];
      b.days += 1;
      b.users += d.users;
      b.bookClicks += d.bookClicks;
      b.purchases += d.purchases;
      b.revenue += d.revenue;
    }
    const weekdaySummary = [1, 2, 3, 4, 5, 6, 0].map((i) => {
      const b = dowBuckets[i];
      const n = Math.max(1, b.days);
      return {
        label: b.label,
        avgUsers: Math.round(b.users / n),
        avgBookClicks: Number((b.bookClicks / n).toFixed(1)),
        avgPurchases: Number((b.purchases / n).toFixed(1)),
        totalPurchases: b.purchases,
        totalRevenue: Number(b.revenue.toFixed(0)),
      };
    });

    const hourlyDist = Array.from({ length: 24 }, (_, h) => {
      const key = String(h).padStart(2, '0');
      const row = hourly.rows.find((r) => r.hour === key);
      return { hour: `${key}:00`, users: row?.activeUsers ?? 0, sessions: row?.sessions ?? 0 };
    });

    // Fresha funnel breakdown
    const fMap = new Map(freshaEvents.rows.map((r) => [r.eventName, { count: r.eventCount, users: r.totalUsers }]));
    const siteUsers = curSite.rows[0]?.activeUsers ?? 0;
    const bookUsers = curBook.rows[0]?.totalUsers ?? 0;
    const freshaPurchasesTotal = curFresha.rows[0]?.ecommercePurchases ?? 0;
    const freshaRevenueTotal = Number((curFresha.rows[0]?.purchaseRevenue ?? 0).toFixed(2));
    const freshaFromWebsite = freshaPurchSources.rows
      .filter((r) => (r.sessionSource || '').includes('forestspamassage.com'))
      .reduce(
        (acc, r) => ({
          purchases: acc.purchases + r.ecommercePurchases,
          revenue: acc.revenue + r.purchaseRevenue,
        }),
        { purchases: 0, revenue: 0 },
      );

    const funnel = [
      { step: '1. 访问官网', desc: '进入 forestspamassage.com 的独立人数', users: siteUsers },
      { step: '2. 官网点「预约」', desc: '在官网点击任意预约按钮准备跳转 Fresha', users: bookUsers },
      { step: '3. 进入 Fresha 看项目', desc: '到达 Fresha 预约页并浏览服务列表', users: Math.max(fMap.get('view_item_list')?.users ?? 0, fMap.get('view_item')?.users ?? 0) },
      { step: '4. 加入预约单', desc: '选定了具体按摩/头疗项目', users: fMap.get('add_to_cart')?.users ?? 0 },
      { step: '5. 查看可预约时间', desc: '打开日历挑日期和时间段', users: fMap.get('view_time_slots')?.users ?? 0 },
      { step: '6. 进入确认结账页', desc: '确认预约信息准备提交', users: fMap.get('begin_checkout')?.users ?? 0 },
      { step: '7. 真正完成预约！', desc: `共完成 ${freshaPurchasesTotal} 单 · 金额 $${freshaRevenueTotal.toLocaleString('en-US')}`, users: fMap.get('purchase')?.users ?? freshaPurchasesTotal },
    ];

    // Normalize & deduplicate Fresha purchased items (merge "gift card" + "Gift Card", separate $0 promos)
    const itemMap = new Map();
    for (const row of freshaItems.rows) {
      const cleanName = (row.itemName || '').trim();
      if (!cleanName || cleanName === '(not set)') continue;
      const normKey = cleanName.toLowerCase().replace(/\s+/g, ' ');
      const displayName = normKey === 'gift card' ? '礼品卡 (Gift Card)' : cleanName;
      if (!itemMap.has(normKey)) {
        itemMap.set(normKey, { name: displayName, count: 0, revenue: 0 });
      }
      const acc = itemMap.get(normKey);
      acc.count += row.itemsPurchased;
      acc.revenue += row.itemRevenue;
    }
    const allItems = [...itemMap.values()].map((i) => ({
      ...i,
      revenue: Number(i.revenue.toFixed(2)),
      isPromoTag: i.revenue === 0 && /special|free|off|cash/i.test(i.name),
    }));
    const paidItems = allItems.filter((i) => !i.isPromoTag).sort((a, b) => b.revenue - a.revenue || b.count - a.count);
    const promoItems = allItems.filter((i) => i.isPromoTag).sort((a, b) => b.count - a.count);

    // Fresha booking source split in plain Chinese
    const freshaBookingOrigins = freshaPurchSources.rows
      .filter((r) => r.ecommercePurchases > 0)
      .map((r) => {
        const s = (r.sessionSource || '').toLowerCase();
        let label = `${r.sessionSource} (${r.sessionMedium})`;
        if (s.includes('forestspamassage.com')) label = '从你们官网点过去下单（官网直接转化）';
        else if (s === '(direct)' || s === '(not set)') label = '老客/直接打开 Fresha 下单（或 App 预约）';
        else if (s === 'google' && r.sessionMedium === 'organic') label = 'Google 免费搜索直达 Fresha 下单';
        else if (s === 'google' && r.sessionMedium === 'cpc') label = 'Google 广告直达 Fresha 下单';
        return {
          label,
          purchases: r.ecommercePurchases,
          revenue: Number(r.purchaseRevenue.toFixed(2)),
        };
      });

    // External referrers (exclude self)
    const externalReferrers = referrers.rows
      .filter((r) => {
        const ref = (r.pageReferrer || '').trim();
        return ref && ref !== '(not set)' && !ref.includes('forestspamassage.com');
      })
      .slice(0, 20);

    return {
      enabled: true,
      window: { current, previous },
      summary: {
        current: {
          pageviews: curSite.rows[0]?.screenPageViews ?? 0,
          users: siteUsers,
          newUsers: curSite.rows[0]?.newUsers ?? 0,
          bookClicks: curBook.rows[0]?.eventCount ?? 0,
          bookUsers,
          phoneCalls: curCall.rows[0]?.eventCount ?? 0,
          phoneUsers: curCall.rows[0]?.totalUsers ?? 0,
          purchases: freshaPurchasesTotal,
          revenue: freshaRevenueTotal,
          websitePurchases: freshaFromWebsite.purchases,
          websiteRevenue: Number(freshaFromWebsite.revenue.toFixed(2)),
        },
        previous: {
          pageviews: prevSite.rows[0]?.screenPageViews ?? 0,
          users: prevSite.rows[0]?.activeUsers ?? 0,
          newUsers: prevSite.rows[0]?.newUsers ?? 0,
          bookClicks: prevBook.rows[0]?.eventCount ?? 0,
          bookUsers: prevBook.rows[0]?.totalUsers ?? 0,
          phoneCalls: prevCall.rows[0]?.eventCount ?? 0,
          phoneUsers: prevCall.rows[0]?.totalUsers ?? 0,
          purchases: prevFresha.rows[0]?.ecommercePurchases ?? 0,
          revenue: Number((prevFresha.rows[0]?.purchaseRevenue ?? 0).toFixed(2)),
        },
      },
      daily,
      weekdaySummary,
      hourlyDist,
      funnel,
      paidItems,
      promoItems,
      freshaBookingOrigins,
      sources: groupedSources,
      referrers: externalReferrers,
      landings: landings.rows,
      devices: devices.rows.map((d) => ({
        label:
          d.deviceCategory === 'mobile'
            ? '手机'
            : d.deviceCategory === 'desktop'
              ? '电脑'
              : d.deviceCategory === 'tablet'
                ? '平板'
                : d.deviceCategory,
        users: d.activeUsers,
        sessions: d.sessions,
      })),
      cities: cities.rows.filter((c) => c.city && c.city !== '(not set)'),
      siteEvents: siteEvents.rows,
      bookCtas,
      allCtaClicks,
    };
  } catch (err) {
    return { enabled: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/* -------------------------------------------------------------------------- */
/*  Google Search Console API                                                 */
/* -------------------------------------------------------------------------- */

async function gscQuery(siteUrl, token, body) {
  const res = await fetch(
    `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ dataState: 'all', ...body }),
    },
  );
  const json = await res.json();
  if (!res.ok) return { error: json.error?.message ?? `HTTP ${res.status}`, rows: [] };
  return { rows: json.rows ?? [] };
}

const sumKey = (rows, key) => rows.reduce((t, r) => t + (r[key] ?? 0), 0);
function weightedPos(rows) {
  const imp = sumKey(rows, 'impressions');
  if (!imp) return 0;
  return rows.reduce((t, r) => t + r.position * r.impressions, 0) / imp;
}

async function fetchGSC(env, days) {
  const keyFile = env.GOOGLE_APPLICATION_CREDENTIALS;
  const siteUrl = env.GSC_SITE_URL || DEFAULT_GSC_SITE;
  if (!keyFile) return { enabled: false, reason: '未配置 GOOGLE_APPLICATION_CREDENTIALS' };

  try {
    const token = await getAccessToken(keyFile, SCOPES.searchConsole);
    const { current, previous } = windows(days, 2);
    const range = (r) => ({ startDate: r.startDate, endDate: r.endDate });

    const [curTotal, prevTotal, curQueries, daily, pages] = await Promise.all([
      gscQuery(siteUrl, token, range(current)),
      gscQuery(siteUrl, token, range(previous)),
      gscQuery(siteUrl, token, { ...range(current), dimensions: ['query'], rowLimit: 2500 }),
      gscQuery(siteUrl, token, { ...range(current), dimensions: ['date'], rowLimit: 400 }),
      gscQuery(siteUrl, token, { ...range(current), dimensions: ['page'], rowLimit: 50 }),
    ]);

    if (curQueries.error) return { enabled: false, reason: curQueries.error };

    const cRows = curTotal.rows.length ? curTotal.rows : curQueries.rows;
    const pRows = prevTotal.rows;
    const cImp = sumKey(cRows, 'impressions');
    const cClk = sumKey(cRows, 'clicks');
    const pImp = sumKey(pRows, 'impressions');
    const pClk = sumKey(pRows, 'clicks');

    const serviceCoverage = SERVICE_TERMS.map(([label, needles]) => {
      const matched = curQueries.rows.filter((r) =>
        needles.some((n) => r.keys[0].toLowerCase().includes(n)),
      );
      return {
        label,
        queries: matched.length,
        impressions: sumKey(matched, 'impressions'),
        clicks: sumKey(matched, 'clicks'),
        position: matched.length ? Number(weightedPos(matched).toFixed(1)) : null,
      };
    }).sort((a, b) => b.impressions - a.impressions);

    return {
      enabled: true,
      window: { current, previous },
      summary: {
        current: {
          impressions: cImp,
          clicks: cClk,
          ctr: cImp ? Number(((cClk / cImp) * 100).toFixed(2)) : 0,
          position: Number(weightedPos(cRows).toFixed(1)),
          distinctQueries: curQueries.rows.length,
        },
        previous: {
          impressions: pImp,
          clicks: pClk,
          ctr: pImp ? Number(((pClk / pImp) * 100).toFixed(2)) : 0,
          position: Number(weightedPos(pRows).toFixed(1)),
        },
      },
      daily: daily.rows.map((r) => ({
        day: r.keys[0],
        impressions: r.impressions,
        clicks: r.clicks,
      })),
      topQueries: [...curQueries.rows]
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
        .slice(0, 35)
        .map((r) => ({
          query: r.keys[0],
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: Number((r.ctr * 100).toFixed(1)),
          position: Number(r.position.toFixed(1)),
        })),
      pages: [...pages.rows]
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
        .slice(0, 15)
        .map((r) => ({
          path: r.keys[0].replace(/^https?:\/\/(www\.)?forestspamassage\.com/, '') || '/',
          clicks: r.clicks,
          impressions: r.impressions,
          position: Number(r.position.toFixed(1)),
        })),
      serviceCoverage,
    };
  } catch (err) {
    return { enabled: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/* -------------------------------------------------------------------------- */
/*  Optional First-Party Cloudflare Worker API                                */
/* -------------------------------------------------------------------------- */

async function fetchWorker(env, days) {
  const endpoint = env.PUBLIC_ANALYTICS_ENDPOINT || env.ANALYTICS_WORKER_URL || '';
  const token = env.ANALYTICS_DASHBOARD_TOKEN || '';
  if (!endpoint || !token) {
    return { enabled: false, reason: '尚未部署或未配置 PUBLIC_ANALYTICS_ENDPOINT / ANALYTICS_DASHBOARD_TOKEN' };
  }
  try {
    const base = endpoint.replace(/\/collect\/?$/, '').replace(/\/$/, '');
    const res = await fetch(`${base}/api/stats?range=${encodeURIComponent(String(days))}`, {
      headers: { 'x-dashboard-token': token },
    });
    if (!res.ok) return { enabled: false, reason: `后台接口返回 HTTP ${res.status}` };
    const data = await res.json();
    return { enabled: true, baseUrl: base, data };
  } catch (err) {
    return { enabled: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/* -------------------------------------------------------------------------- */
/*  Chinese Markdown Digest                                                   */
/* -------------------------------------------------------------------------- */

function pctStr(cur, prev) {
  if (!prev) return cur ? '新增' : '持平';
  const p = ((cur - prev) / prev) * 100;
  return `${p > 0 ? '+' : ''}${p.toFixed(1)}%`;
}

const usd = (n) =>
  '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

function buildMarkdownDigest({ days, ga4, gsc }) {
  const today = ptToday();
  const lines = [`# Forest Spa 网站经营数据简报（${today} · 近 ${days} 天）`, ''];

  if (ga4.enabled) {
    const c = ga4.summary.current;
    const p = ga4.summary.previous;
    const bookRate = c.users ? ((c.bookUsers / c.users) * 100).toFixed(1) : '0.0';
    const actualSiteRate = c.users ? ((c.websitePurchases / c.users) * 100).toFixed(1) : '0.0';
    const clickToBookRate = c.bookUsers ? ((c.websitePurchases / c.bookUsers) * 100).toFixed(1) : '0.0';
    const avgOrder = c.purchases ? Math.round(c.revenue / c.purchases) : 0;
    lines.push(
      `## 一、核心经营结果（${ga4.window.current.startDate} → ${ga4.window.current.endDate}）`,
      `- **来到官网的人数**：${num(c.users)} 人（对比前 ${days} 天 ${pctStr(c.users, p.users)}，共看了 ${num(c.pageviews)} 次页面）`,
      `- **官网点「预约」按钮**：${num(c.bookUsers)} 人 / 共点 ${num(c.bookClicks)} 次（点击预约率 **${bookRate}%**）`,
      `- **Fresha 真正完成预约**：**${num(c.purchases)} 单**（${pctStr(c.purchases, p.purchases)}），其中 **${num(c.websitePurchases)} 单**明确从官网跳转下单`,
      `- **实际预约转化率**：官网访客实际成单率 **${actualSiteRate}%** · 点预约后真正下单率 **${clickToBookRate}%**`,
      `- **Fresha 线上预约总金额**：**${usd(c.revenue)}**（${pctStr(c.revenue, p.revenue)}，平均客单价约 ${usd(avgOrder)}）`,
      `- **直接点官网电话**：${num(c.phoneCalls)} 次（${pctStr(c.phoneCalls, p.phoneCalls)}）`,
      '',
      '## 二、访客从哪来 & 哪个渠道真的有人点预约（已去重归类）',
      ...ga4.sources
        .slice(0, 8)
        .map(
          (s, i) =>
            `${i + 1}. **${s.name}**（${s.kind}）— ${num(s.users)} 人来看 · ${num(s.bookClicks)} 次点预约（预约意向率 ${s.bookRate}%）`,
        ),
      '',
      '## 三、客人真正预约了哪些项目（Fresha 实付 Top 8）',
      ...ga4.paidItems
        .slice(0, 8)
        .map((item, i) => `${i + 1}. **${item.name}** — ${item.count} 单 · ${usd(item.revenue)}`),
      '',
    );
  }

  if (gsc.enabled) {
    const c = gsc.summary.current;
    const p = gsc.summary.previous;
    lines.push(
      `## 四、Google 免费搜索表现（${gsc.window.current.startDate} → ${gsc.window.current.endDate}）`,
      `- 在 Google 搜索结果里出现 **${num(c.impressions)}** 次（${pctStr(c.impressions, p.impressions)}），带来 **${num(c.clicks)}** 次免费点击（平均排名第 ${c.position} 位）`,
      ...gsc.topQueries
        .slice(0, 8)
        .map((q, i) => `${i + 1}. 搜「${q.query}」— ${q.clicks} 次点击 · 出现 ${q.impressions} 次 · 第 ${q.position} 位`),
      '',
    );
  }

  return lines.join('\n');
}

/* -------------------------------------------------------------------------- */
/*  Self-Contained Interactive HTML Dashboard (Crisp Dual-Axis Charts)        */
/* -------------------------------------------------------------------------- */

function buildHtmlReport({ days, ga4, gsc, worker, env }) {
  const payload = JSON.stringify({
    generatedAt: new Date().toISOString(),
    days,
    clarityId: env.PUBLIC_CLARITY_ID || '',
    workerUrl: worker.enabled ? worker.baseUrl : '',
    ga4,
    gsc,
    worker,
  }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Forest Spa · 网站与真实预约数据看板（近 ${days} 天）</title>
  <style>
    :root {
      --sand: #F4EFE6;
      --sand-deep: #E6DDD0;
      --card: #FFFFFF;
      --ink: #1F1E1B;
      --ink-soft: #635D52;
      --bronze: #6B5C35;
      --bronze-light: #9A8550;
      --bronze-soft: rgba(107, 92, 53, 0.12);
      --sage: #4B6E4B;
      --sage-soft: rgba(75, 110, 75, 0.13);
      --charcoal: #2B2B28;
      --gold: #C7B386;
      --red: #B44237;
      --red-soft: rgba(180, 66, 55, 0.11);
      --blue: #2F6496;
      --blue-soft: rgba(47, 100, 150, 0.11);
      --border: rgba(43, 43, 40, 0.1);
      --radius: 14px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Inter", system-ui, sans-serif;
      background: var(--sand);
      color: var(--ink);
      -webkit-font-smoothing: antialiased;
    }
    a { color: var(--bronze); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .wrap { max-width: 1260px; margin: 0 auto; padding: 22px 18px 80px; }

    /* Header */
    .topbar {
      display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between;
      gap: 12px; padding-bottom: 16px; margin-bottom: 18px; border-bottom: 1px solid var(--border);
    }
    .topbar h1 { margin: 0; font-size: 22px; color: var(--charcoal); letter-spacing: -0.01em; }
    .sub { font-size: 12.5px; color: var(--ink-soft); margin-top: 4px; }
    .status-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .pill-status {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 999px;
      font-size: 12px; font-weight: 600; background: var(--card); border: 1px solid var(--border);
    }
    .pill-status.ok { border-color: rgba(75,110,75,0.4); color: var(--sage); }
    .pill-status.off { color: var(--ink-soft); opacity: 0.78; }
    .btn-link {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 13px; border-radius: 9px;
      font-size: 12px; font-weight: 600; background: var(--charcoal); color: #F4EFE6;
    }
    .btn-link:hover { text-decoration: none; background: #1d1d1b; }

    /* Nav tabs */
    .nav-tabs {
      display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 20px;
      background: var(--sand-deep); padding: 4px; border-radius: 12px; width: fit-content;
    }
    .nav-tabs button {
      border: none; background: transparent; padding: 8px 16px; border-radius: 9px;
      font-size: 13px; font-weight: 600; color: var(--ink-soft); cursor: pointer; transition: all 0.15s;
    }
    .nav-tabs button.active { background: var(--card); color: var(--charcoal); box-shadow: 0 1px 4px rgba(0,0,0,0.08); }

    /* KPIs */
    .kpis {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 13px; margin-bottom: 18px;
    }
    @media (max-width: 820px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 520px) { .kpis { grid-template-columns: 1fr; } }
    .kpi {
      background: var(--card); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 16px 18px; display: flex; flex-direction: column; gap: 6px;
    }
    .kpi.accent { background: var(--charcoal); color: #F4EFE6; border-color: var(--charcoal); }
    .kpi.accent .k-label, .kpi.accent .k-sub { color: rgba(244,239,230,0.75); }
    .kpi.accent .k-val { color: var(--gold); }
    .k-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .k-label { font-size: 13px; font-weight: 600; color: var(--ink); }
    .kpi.accent .k-label { color: #F4EFE6; }
    .k-val { font-size: 28px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.15; }
    .k-sub { font-size: 12px; color: var(--ink-soft); line-height: 1.45; }

    .badge { display: inline-flex; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; white-space: nowrap; }
    .badge.up { background: var(--sage-soft); color: var(--sage); }
    .badge.down { background: var(--red-soft); color: var(--red); }
    .badge.flat { background: var(--bronze-soft); color: var(--bronze); }
    .kind-tag {
      display: inline-block; padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 600;
      background: var(--sand); color: var(--ink-soft); white-space: nowrap;
    }
    .kind-tag.paid { background: var(--red-soft); color: var(--red); }
    .kind-tag.free { background: var(--sage-soft); color: var(--sage); }
    .kind-tag.direct { background: var(--blue-soft); color: var(--blue); }

    /* Cards & grids */
    .grid-2 { display: grid; grid-template-columns: 1.15fr 1fr; gap: 16px; margin-bottom: 16px; }
    .grid-2-eq { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
    @media (max-width: 920px) { .grid-2, .grid-2-eq { grid-template-columns: 1fr; } }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 20px; margin-bottom: 16px;
    }
    .grid-2 .card, .grid-2-eq .card { margin-bottom: 0; }
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 14px; }
    .card-title { margin: 0; font-size: 16px; font-weight: 700; color: var(--charcoal); }
    .card-desc { margin: 3px 0 0; font-size: 12.5px; color: var(--ink-soft); line-height: 1.45; }

    /* Summary strip above charts */
    .chart-stats {
      display: flex; flex-wrap: wrap; gap: 16px; padding: 10px 14px; margin-bottom: 12px;
      background: #FAF7F2; border-radius: 10px; font-size: 12.5px; color: var(--ink-soft);
    }
    .chart-stats strong { color: var(--charcoal); font-weight: 700; }

    /* Crisp Responsive SVG Chart Container */
    .chart-shell { position: relative; width: 100%; }
    .chart-scroll { width: 100%; overflow-x: auto; }
    .chart-svg { display: block; width: 100%; height: auto; }
    .chart-legend { display: flex; flex-wrap: wrap; gap: 16px; font-size: 12px; color: var(--ink-soft); margin-top: 10px; align-items: center; }
    .dot { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
    .dot.circle { border-radius: 999px; }

    /* Floating Hover Tooltip */
    .tooltip {
      position: fixed; z-index: 999; pointer-events: none;
      background: rgba(31, 30, 27, 0.96); color: #F4EFE6;
      padding: 10px 13px; border-radius: 10px; font-size: 12px; line-height: 1.6;
      box-shadow: 0 10px 28px rgba(0,0,0,0.28); min-width: 175px;
      opacity: 0; transition: opacity 0.1s ease;
    }
    .tooltip.show { opacity: 1; }
    .tooltip .tt-date { font-weight: 700; color: var(--gold); margin-bottom: 4px; border-bottom: 1px solid rgba(255,255,255,0.12); padding-bottom: 4px; }
    .tooltip .tt-row { display: flex; justify-content: space-between; gap: 14px; }

    /* Funnel */
    .funnel { display: flex; flex-direction: column; gap: 10px; }
    .f-row { display: grid; grid-template-columns: 195px 1fr 110px; gap: 12px; align-items: center; }
    @media (max-width: 640px) { .f-row { grid-template-columns: 1fr; gap: 4px; } }
    .f-name { font-size: 13px; font-weight: 600; color: var(--ink); }
    .f-desc { font-size: 11.5px; color: var(--ink-soft); }
    .f-bar-wrap { background: var(--sand); height: 26px; border-radius: 8px; overflow: hidden; position: relative; }
    .f-bar { height: 100%; border-radius: 8px; background: linear-gradient(90deg, #8B7745, #6B5C35); transition: width 0.3s; }
    .f-bar.final { background: linear-gradient(90deg, #5F8A5F, #4B6E4B); }
    .f-num { text-align: right; font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .f-pct { font-size: 11px; color: var(--ink-soft); font-weight: 500; display: block; }

    /* Tables */
    .tbl-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th {
      text-align: left; font-size: 11.5px; font-weight: 600; color: var(--ink-soft);
      padding: 9px 8px; border-bottom: 1px solid var(--border); white-space: nowrap;
    }
    td { padding: 10px 8px; border-bottom: 1px solid rgba(43,43,40,0.06); vertical-align: middle; }
    tr:last-child td { border-bottom: none; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .bar-bg { height: 8px; border-radius: 999px; background: var(--sand); overflow: hidden; min-width: 72px; }
    .bar-fill { height: 100%; border-radius: 999px; background: var(--bronze); }
    .bar-fill.sage { background: var(--sage); }

    .callout {
      background: #FAF5EB; border-left: 4px solid var(--bronze); border-radius: 0 10px 10px 0;
      padding: 13px 16px; font-size: 13px; color: var(--ink); line-height: 1.65; margin-bottom: 16px;
    }
    .note {
      background: #FAF7F2; border: 1px solid var(--border); border-radius: 10px;
      padding: 13px 15px; font-size: 12.5px; color: var(--ink-soft); line-height: 1.6;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .muted { color: var(--ink-soft); font-size: 12px; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div id="tooltip" class="tooltip"></div>

  <div class="wrap">
    <header class="topbar">
      <div>
        <h1>Forest Spa · 网站流量与真实预约看板（近 ${days} 天）</h1>
        <div class="sub" id="subtitle"></div>
      </div>
      <div class="status-row" id="status-row"></div>
    </header>

    <div class="nav-tabs" id="main-tabs">
      <button data-tab="overview" class="active">经营总览 &amp; 每日趋势</button>
      <button data-tab="bookings">真实完成预约 &amp; 买什么项目</button>
      <button data-tab="sources">访客从哪来（已去重翻译）</button>
      <button data-tab="clicks">页面 Section &amp; 按钮点击</button>
      <button data-tab="seo">Google 搜什么词找到你</button>
    </div>

    <div id="tab-overview"></div>
    <div id="tab-bookings" class="hidden"></div>
    <div id="tab-sources" class="hidden"></div>
    <div id="tab-clicks" class="hidden"></div>
    <div id="tab-seo" class="hidden"></div>
  </div>

  <script>
    const DATA = ${payload};
    const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const num = (n) => Math.round(Number(n || 0)).toLocaleString('en-US');
    const usd = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

    function weekdayOf(dayStr) {
      const d = new Date(dayStr + 'T12:00:00Z');
      return { idx: d.getUTCDay(), label: WEEKDAYS[d.getUTCDay()], isWeekend: d.getUTCDay() === 0 || d.getUTCDay() === 6 };
    }

    function deltaBadge(cur, prev, invert = false) {
      if (!prev) return cur > 0 ? '<span class="badge up">新增</span>' : '<span class="badge flat">持平</span>';
      const pct = ((cur - prev) / prev) * 100;
      const good = invert ? pct < -0.5 : pct > 0.5;
      const bad = invert ? pct > 0.5 : pct < -0.5;
      const cls = good ? 'up' : bad ? 'down' : 'flat';
      const arrow = pct > 0.5 ? '▲' : pct < -0.5 ? '▼' : '·';
      return '<span class="badge ' + cls + '">' + arrow + ' ' + (pct > 0 ? '+' : '') + pct.toFixed(1) + '%</span>';
    }

    /**
     * Undistorted Dual-Axis Combo Chart (Bars on Left Axis + Smooth Line/Dots on Right Axis).
     * Uses true aspect-ratio viewBox (NO preserveAspectRatio="none"!) so text is always sharp.
     */
    function comboChart(rows, cfg) {
      if (!rows || !rows.length) return '<div class="note">当前时间段暂无每日数据</div>';

      const W = 980;
      const H = 290;
      const padL = 52, padR = 54, padT = 26, padB = 46;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;

      const leftVals = rows.map((r) => Number(r[cfg.barKey] || 0));
      const rightVals = rows.map((r) => Number(r[cfg.lineKey] || 0));
      const maxL = Math.max(1, ...leftVals) * 1.15;
      const maxR = Math.max(1, ...rightVals) * 1.2;

      const totalL = leftVals.reduce((a, b) => a + b, 0);
      const totalR = rightVals.reduce((a, b) => a + b, 0);
      const avgL = totalL / rows.length;
      const avgR = totalR / rows.length;
      let peakIdx = 0;
      for (let i = 1; i < rows.length; i++) if (rightVals[i] > rightVals[peakIdx]) peakIdx = i;

      const fmtL = cfg.barFmt || num;
      const fmtR = cfg.lineFmt || num;

      const step = plotW / rows.length;
      const barW = Math.min(34, Math.max(10, step * 0.52));

      let svg = '';

      // Weekend subtle shading
      rows.forEach((r, i) => {
        const wd = weekdayOf(r.day);
        if (wd.isWeekend) {
          const rx = padL + i * step;
          svg += '<rect x="'+rx.toFixed(1)+'" y="'+padT+'" width="'+step.toFixed(1)+'" height="'+plotH+'" fill="rgba(107,92,53,0.055)" />';
        }
      });

      // Horizontal grid + Left/Right axis ticks
      for (let i = 0; i <= 4; i++) {
        const y = padT + (plotH * i) / 4;
        const lv = maxL * (1 - i / 4);
        const rv = maxR * (1 - i / 4);
        svg += '<line x1="'+padL+'" y1="'+y.toFixed(1)+'" x2="'+(W-padR)+'" y2="'+y.toFixed(1)+'" stroke="rgba(43,43,40,0.08)" />';
        svg += '<text x="'+(padL-8)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end" font-size="11" fill="#635D52">'+esc(fmtL(lv))+'</text>';
        svg += '<text x="'+(W-padR+8)+'" y="'+(y+4).toFixed(1)+'" text-anchor="start" font-size="11" fill="'+cfg.lineColor+'">'+esc(fmtR(rv))+'</text>';
      }

      // Average reference line for Right metric
      const avgY = padT + plotH - (avgR / maxR) * plotH;
      svg += '<line x1="'+padL+'" y1="'+avgY.toFixed(1)+'" x2="'+(W-padR)+'" y2="'+avgY.toFixed(1)+'" stroke="'+cfg.lineColor+'" stroke-dasharray="4 4" stroke-opacity="0.45" />';

      // Bars (Left axis)
      const pts = [];
      const showEvery = rows.length > 24 ? 3 : rows.length > 15 ? 2 : 1;
      rows.forEach((r, i) => {
        const cx = padL + i * step + step / 2;
        const lv = leftVals[i];
        const rv = rightVals[i];
        const bh = (lv / maxL) * plotH;
        const by = padT + plotH - bh;
        const bx = cx - barW / 2;
        svg += '<rect x="'+bx.toFixed(1)+'" y="'+by.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+Math.max(lv > 0 ? 3 : 0, bh).toFixed(1)+'" rx="5" fill="'+cfg.barColor+'" />';

        const ly = padT + plotH - (rv / maxR) * plotH;
        pts.push({ x: cx, y: ly, lv, rv, r });

        // X-axis date + weekday
        if (i % showEvery === 0 || i === rows.length - 1) {
          const wd = weekdayOf(r.day);
          svg += '<text x="'+cx.toFixed(1)+'" y="'+(H-22)+'" text-anchor="middle" font-size="11" fill="#3B3832">'+r.day.slice(5)+'</text>';
          svg += '<text x="'+cx.toFixed(1)+'" y="'+(H-7)+'" text-anchor="middle" font-size="10" fill="'+(wd.isWeekend ? '#6B5C35' : '#8C8476')+'">'+wd.label+'</text>';
        }
      });

      // Line (Right axis)
      if (pts.length > 1) {
        const dPath = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
        svg += '<path d="'+dPath+'" fill="none" stroke="'+cfg.lineColor+'" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />';
      }

      // Dots + Value labels above dots (when <= 18 days so never crowded)
      pts.forEach((p) => {
        svg += '<circle cx="'+p.x.toFixed(1)+'" cy="'+p.y.toFixed(1)+'" r="4.5" fill="#fff" stroke="'+cfg.lineColor+'" stroke-width="2.4" />';
        if (rows.length <= 18 && p.rv > 0) {
          svg += '<text x="'+p.x.toFixed(1)+'" y="'+(p.y-9).toFixed(1)+'" text-anchor="middle" font-size="10.5" font-weight="700" fill="'+cfg.lineColor+'">'+esc(fmtR(p.rv))+'</text>';
        }
      });

      // Invisible full-column hover hitboxes for crisp interactive tooltip
      pts.forEach((p, i) => {
        const hx = padL + i * step;
        const wd = weekdayOf(p.r.day);
        const ttLines = [
          [cfg.barLabel, fmtL(p.lv)],
          [cfg.lineLabel, fmtR(p.rv)],
          ...(cfg.extraTooltip ? cfg.extraTooltip(p.r) : []),
        ];
        const payloadAttr = esc(JSON.stringify({ title: p.r.day + ' (' + wd.label + ')', rows: ttLines }));
        svg += '<rect class="chart-hit" x="'+hx.toFixed(1)+'" y="'+padT+'" width="'+step.toFixed(1)+'" height="'+plotH+'" fill="transparent" style="cursor:pointer;" data-tt="'+payloadAttr+'" />';
      });

      const statsBar =
        '<div class="chart-stats">' +
          '<span>' + cfg.barLabel + '合计：<strong>' + fmtL(totalL) + '</strong>（日均 ' + fmtL(avgL) + '）</span>' +
          '<span>' + cfg.lineLabel + '合计：<strong>' + fmtR(totalR) + '</strong>（日均 ' + fmtR(avgR) + '）</span>' +
          '<span>最高峰：<strong>' + rows[peakIdx].day + '（' + fmtR(rightVals[peakIdx]) + '）</strong></span>' +
        '</div>';

      const legend =
        '<div class="chart-legend">' +
          '<span><span class="dot" style="background:'+cfg.barColor+'"></span>柱子（左轴）：'+cfg.barLabel+'</span>' +
          '<span><span class="dot circle" style="background:'+cfg.lineColor+'"></span>折线（右轴）：'+cfg.lineLabel+'（虚线为日均）</span>' +
          '<span><span class="dot" style="background:rgba(107,92,53,0.16)"></span>浅底色 = 周末（周六/周日）</span>' +
          '<span class="muted">把鼠标移到任意一天可看详情</span>' +
        '</div>';

      return statsBar + '<div class="chart-shell"><div class="chart-scroll"><svg class="chart-svg" viewBox="0 0 '+W+' '+H+'">'+svg+'</svg></div></div>' + legend;
    }

    // Header & status pills
    document.getElementById('subtitle').textContent =
      '更新时间：' + new Date(DATA.generatedAt).toLocaleString('zh-CN', { timeZone: 'America/Los_Angeles' }) + '（太平洋时间 · 全部指标已转为通俗中文）';

    const pills = [
      '<span class="pill-status ' + (DATA.ga4.enabled ? 'ok' : 'off') + '">' + (DATA.ga4.enabled ? '● 官网 + Fresha 实单已连接' : '○ GA4 未连接') + '</span>',
      '<span class="pill-status ' + (DATA.gsc.enabled ? 'ok' : 'off') + '">' + (DATA.gsc.enabled ? '● Google 搜索词已连接' : '○ 搜索词未连接') + '</span>',
      '<span class="pill-status ' + (DATA.worker.enabled ? 'ok' : 'off') + '">' + (DATA.worker.enabled ? '● 实时点击后台已连接' : '○ 实时后台待部署') + '</span>',
    ];
    if (DATA.clarityId) {
      pills.push('<a class="btn-link" href="https://clarity.microsoft.com/projects/view/' + encodeURIComponent(DATA.clarityId) + '/dashboard" target="_blank" rel="noopener">打开 Clarity 热力图/录屏 ↗</a>');
    }
    if (DATA.workerUrl) {
      pills.push('<a class="btn-link" href="' + esc(DATA.workerUrl) + '" target="_blank" rel="noopener">打开手机实时后台 ↗</a>');
    }
    document.getElementById('status-row').innerHTML = pills.join('');

    // TAB 1: Overview
    function renderOverview() {
      const g = DATA.ga4;
      const s = DATA.gsc;
      if (!g.enabled) {
        document.getElementById('tab-overview').innerHTML = '<div class="note">数据拉取失败：' + esc(g.reason) + '</div>';
        return;
      }
      const c = g.summary.current, p = g.summary.previous;
      const bookRate = c.users ? ((c.bookUsers / c.users) * 100).toFixed(1) : '0.0';
      const actualSiteRate = c.users ? ((c.websitePurchases / c.users) * 100).toFixed(1) : '0.0';
      const clickToBookRate = c.bookUsers ? ((c.websitePurchases / c.bookUsers) * 100).toFixed(1) : '0.0';
      const avgOrder = c.purchases ? Math.round(c.revenue / c.purchases) : 0;

      // Smart automatic plain-Chinese takeaway banner
      const anRow = g.sources.find((x) => x.name.includes('站外联盟广告'));
      const cleanUsers = Math.max(1, c.users - (anRow ? anRow.users : 0));
      const cleanActualRate = ((c.websitePurchases / cleanUsers) * 100).toFixed(1);
      const gOrg = g.sources.find((x) => x.name.includes('免费自然搜索'));
      let insightHtml = '';
      if (anRow && anRow.users >= 50 && anRow.bookRate < 3) {
        insightHtml =
          '<div class="callout"><strong>关键发现（省广告费提示）：</strong>' +
          '这 ' + DATA.days + ' 天里，<strong>' + esc(anRow.name) + '</strong> 带来了 <strong>' + num(anRow.users) + ' 人</strong>（占全站大头），但只有 <strong>' + num(anRow.bookClicks) + ' 次点预约（意向率仅 ' + anRow.bookRate + '%）</strong>；' +
          (gOrg ? '相比之下 <strong>Google 免费搜索</strong> 的预约意向率高达 <strong>' + gOrg.bookRate + '%</strong>。' : '') +
          '剔除这部分误点后，正常访客的<strong>实际完成预约率达到 ' + cleanActualRate + '%</strong>，且每 100 个点了预约按钮的人里有 <strong>' + clickToBookRate + ' 人真正完成了下单</strong>（共 ' + num(c.purchases) + ' 单 / ' + usd(c.revenue) + '）！</div>';
      }

      const cards = [
        {
          label: '来到官网的访客人数',
          val: num(c.users) + ' 人',
          sub: '共浏览 ' + num(c.pageviews) + ' 次 · 新客 ' + num(c.newUsers) + ' 人 / 回头客 ' + num(Math.max(0, c.users - c.newUsers)) + ' 人',
          d: deltaBadge(c.users, p.users),
        },
        {
          label: '点击「预约」率（意向）',
          val: bookRate + '%',
          sub: num(c.bookUsers) + ' 人点了预约（共 ' + num(c.bookClicks) + ' 次点击）',
          d: deltaBadge(c.bookClicks, p.bookClicks),
        },
        {
          label: '实际预约率（真下单）',
          val: actualSiteRate + '%',
          sub: '官网 ' + num(c.websitePurchases) + ' 笔实单 · 剔除误点广告后约 ' + cleanActualRate + '% · 点预约后成交率 ' + clickToBookRate + '%',
          d: deltaBadge(c.purchases, p.purchases),
          accent: true,
        },
        {
          label: 'Fresha 实单 & 线上金额',
          val: num(c.purchases) + ' 单 · ' + usd(c.revenue),
          sub: '官网直接贡献 ' + num(c.websitePurchases) + ' 单 (' + usd(c.websiteRevenue) + ') · 客单价约 ' + usd(avgOrder),
          d: deltaBadge(c.revenue, p.revenue),
          accent: true,
        },
        {
          label: '官网点「打电话」',
          val: num(c.phoneCalls) + ' 次',
          sub: '共 ' + num(c.phoneUsers) + ' 位访客点击了拨号按钮',
          d: deltaBadge(c.phoneCalls, p.phoneCalls),
        },
        s.enabled
          ? {
              label: 'Google 免费搜索点进来',
              val: num(s.summary.current.clicks) + ' 次',
              sub: '在 Google 搜索结果出现 ' + num(s.summary.current.impressions) + ' 次 · 平均第 ' + s.summary.current.position + ' 位',
              d: deltaBadge(s.summary.current.clicks, s.summary.previous.clicks),
            }
          : {
              label: '访客设备分布',
              val: (g.devices[0]?.label || '手机'),
              sub: g.devices.map((d) => d.label + ' ' + num(d.users) + ' 人').join(' · '),
              d: '',
            },
      ];

      let html = insightHtml;
      html += '<div class="kpis">' + cards.map((k) =>
        '<div class="kpi'+(k.accent?' accent':'')+'">' +
          '<div class="k-top"><span class="k-label">'+k.label+'</span>'+k.d+'</div>' +
          '<div class="k-val">'+k.val+'</div>' +
          '<div class="k-sub">'+k.sub+'</div>' +
        '</div>'
      ).join('') + '</div>';

      // Chart 1: Daily Website Visitors (Bars) + Book Clicks (Line)
      html += '<div class="card"><div class="card-head"><div>' +
        '<h2 class="card-title">每天有多少人来官网 &amp; 点了「预约」</h2>' +
        '<p class="card-desc">时间范围：' + g.window.current.startDate + ' → ' + g.window.current.endDate + '（已剔除 Fresha 页面，纯看官网表现）</p>' +
      '</div></div>' +
      comboChart(g.daily, {
        barKey: 'users',
        barLabel: '来官网人数',
        barColor: '#D4C7B2',
        lineKey: 'bookClicks',
        lineLabel: '点预约次数',
        lineColor: '#6B5C35',
        extraTooltip: (r) => [
          ['页面总浏览', num(r.pageviews) + ' 次'],
          ['点电话次数', num(r.phoneCalls) + ' 次'],
          ['当天 Fresha 实单', num(r.purchases) + ' 单 (' + usd(r.revenue) + ')'],
        ],
      }) + '</div>';

      // Chart 2: Daily REAL Fresha Completed Bookings (Bars) + Revenue (Line)
      html += '<div class="card"><div class="card-head"><div>' +
        '<h2 class="card-title">每天 Fresha 真正完成预约单数 &amp; 成交金额</h2>' +
        '<p class="card-desc">这是客人真正下完单确认的预约（不是只点了预约按钮）</p>' +
      '</div></div>' +
      comboChart(g.daily, {
        barKey: 'purchases',
        barLabel: '真实成单数',
        barColor: '#9FB89F',
        barFmt: (v) => num(v) + ' 单',
        lineKey: 'revenue',
        lineLabel: '线上预约金额',
        lineColor: '#4B6E4B',
        lineFmt: (v) => usd(v),
        extraTooltip: (r) => [['官网点预约次数', num(r.bookClicks) + ' 次']],
      }) + '</div>';

      // Weekday & Hourly Insights (when to schedule ads & Early Bird promos)
      const maxWk = Math.max(1, ...(g.weekdaySummary || []).map((w) => w.totalPurchases));
      const maxHr = Math.max(1, ...(g.hourlyDist || []).map((h) => h.users));
      html += '<div class="grid-2-eq" style="margin-bottom:16px;">' +
        '<div class="card"><div class="card-head"><div><h2 class="card-title">周一到周日：哪天预约最旺？</h2><p class="card-desc">帮你判断哪天该推 Early Bird 特惠、哪天该加广告预算</p></div></div>' +
        '<div class="tbl-wrap"><table><thead><tr><th>星期</th><th>成交分布</th><th class="num">日均访客</th><th class="num">日均点预约</th><th class="num">实单数</th><th class="num">金额</th></tr></thead><tbody>' +
        (g.weekdaySummary || []).map((w) =>
          '<tr><td><strong>' + w.label + '</strong></td><td><div class="bar-bg"><div class="bar-fill sage" style="width:' + ((w.totalPurchases / maxWk) * 100).toFixed(0) + '%"></div></div></td><td class="num muted">' + num(w.avgUsers) + '</td><td class="num">' + w.avgBookClicks + '</td><td class="num" style="color:var(--sage);font-weight:700;">' + num(w.totalPurchases) + ' 单</td><td class="num">' + usd(w.totalRevenue) + '</td></tr>'
        ).join('') +
        '</tbody></table></div></div>' +
        '<div class="card"><div class="card-head"><div><h2 class="card-title">一天 24 小时：客人几点最爱逛官网？</h2><p class="card-desc">横轴为 00:00 → 23:00，用来决定广告投放黄金时段</p></div></div>' +
        '<div style="display:grid;grid-template-columns:repeat(24,minmax(0,1fr));gap:3px;align-items:end;height:150px;padding-top:16px;">' +
        (g.hourlyDist || []).map((h) => {
          const pct = Math.max(4, Math.round((h.users / maxHr) * 100));
          const isPeak = h.users >= maxHr * 0.75;
          return '<div title="' + h.hour + ' · ' + num(h.users) + ' 位访客" style="display:flex;flex-direction:column;align-items:center;height:100%;justify-content:flex-end;">' +
            '<div style="width:100%;height:' + pct + '%;border-radius:3px 3px 0 0;background:' + (isPeak ? '#6B5C35' : '#D4C7B2') + ';"></div></div>';
        }).join('') +
        '</div><div style="display:flex;justify-content:space-between;font-size:11px;color:var(--ink-soft);margin-top:6px;"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span></div>' +
        '<p class="muted" style="margin-top:10px;">深棕色柱子为每天最活跃的高峰时段（悬停柱子可看具体人数）。</p></div></div>';

      // Cities & Devices
      html += '<div class="grid-2-eq">' +
        '<div class="card"><h2 class="card-title" style="margin-bottom:10px;">访客来自哪些城市</h2><div class="tbl-wrap"><table><thead><tr><th>城市</th><th class="num">访客人数</th><th class="num">访问次数</th></tr></thead><tbody>' +
        g.cities.slice(0, 10).map((c) => '<tr><td><strong>' + esc(c.city) + '</strong></td><td class="num">' + num(c.activeUsers) + '</td><td class="num muted">' + num(c.sessions) + '</td></tr>').join('') +
        '</tbody></table></div></div>' +
        '<div class="card"><h2 class="card-title" style="margin-bottom:10px;">访客用手机还是电脑看</h2><div class="tbl-wrap"><table><thead><tr><th>设备</th><th>占比</th><th class="num">人数</th></tr></thead><tbody>' +
        (() => {
          const tot = Math.max(1, g.devices.reduce((a, b) => a + b.users, 0));
          return g.devices.map((d) => {
            const pct = ((d.users / tot) * 100).toFixed(0);
            return '<tr><td><strong>' + esc(d.label) + '</strong></td><td><div class="bar-bg"><div class="bar-fill" style="width:' + pct + '%"></div></div></td><td class="num"><strong>' + num(d.users) + '</strong> <span class="muted">(' + pct + '%)</span></td></tr>';
          }).join('');
        })() +
        '</tbody></table></div></div></div>';

      document.getElementById('tab-overview').innerHTML = html;
    }

    // TAB 2: Real Fresha Bookings & Funnel
    function renderBookings() {
      const g = DATA.ga4;
      if (!g.enabled) {
        document.getElementById('tab-bookings').innerHTML = '<div class="note">暂无 Fresha 数据</div>';
        return;
      }
      const maxU = Math.max(1, g.funnel[0]?.users || 1);
      let html = '';

      // Funnel
      html += '<div class="card"><div class="card-head"><div>' +
        '<h2 class="card-title">从「进官网」到「Fresha 真正预约成功」每一步还剩多少人</h2>' +
        '<p class="card-desc">一眼看出客人是在挑项目、挑时间、还是最后确认付款那一步放弃了</p>' +
      '</div></div><div class="funnel">' +
      g.funnel.map((f, idx) => {
        const w = Math.max(f.users > 0 ? 3 : 0, Math.min(100, (f.users / maxU) * 100));
        const prevU = idx > 0 ? g.funnel[idx - 1].users : f.users;
        const stepRate = idx === 0 ? '起点' : (prevU > 0 ? '较上步留存 ' + Math.min(100, (f.users / prevU) * 100).toFixed(0) + '%' : '');
        const isLast = idx === g.funnel.length - 1;
        return '<div class="f-row">' +
          '<div><div class="f-name">' + esc(f.step) + '</div><div class="f-desc">' + esc(f.desc) + '</div></div>' +
          '<div class="f-bar-wrap"><div class="f-bar' + (isLast ? ' final' : '') + '" style="width:' + w.toFixed(1) + '%"></div></div>' +
          '<div class="f-num">' + num(f.users) + ' 人<span class="f-pct">' + stepRate + '</span></div>' +
        '</div>';
      }).join('') + '</div></div>';

      // Origins of real bookings + Purchased Services
      html += '<div class="grid-2">';
      html += '<div class="card"><div class="card-head"><div><h2 class="card-title">客人真正预约了哪些项目（按金额排行）</h2><p class="card-desc">已合并大小写重复项，只统计真实产生金额的预约与礼品卡</p></div></div>' +
        (!g.paidItems.length
          ? '<div class="note">当前周期暂无项目明细</div>'
          : '<div class="tbl-wrap"><table><thead><tr><th>预约项目 / 套餐 / 礼品卡</th><th class="num">成单数</th><th class="num">金额</th></tr></thead><tbody>' +
            g.paidItems.map((it) => '<tr><td><strong>' + esc(it.name) + '</strong></td><td class="num">' + num(it.count) + ' 单</td><td class="num" style="color:var(--sage);font-weight:700;">' + usd(it.revenue) + '</td></tr>').join('') +
            '</tbody></table></div>') +
        (g.promoItems.length
          ? '<div class="note" style="margin-top:14px;"><strong>同时被选中的 $0 优惠/赠品标签：</strong>' +
            g.promoItems.map((p) => esc(p.name) + '（' + p.count + ' 次）').join(' · ') + '</div>'
          : '') +
        '</div>';

      html += '<div class="card"><div class="card-head"><div><h2 class="card-title">这些真实预约是从哪里进 Fresha 的</h2><p class="card-desc">区分「官网跳转成单」与「客人直接打开 Fresha 下单」</p></div></div>' +
        (!g.freshaBookingOrigins.length
          ? '<div class="note">当前周期暂无成单来源数据</div>'
          : '<div class="tbl-wrap"><table><thead><tr><th>下单路径</th><th class="num">单数</th><th class="num">金额</th></tr></thead><tbody>' +
            g.freshaBookingOrigins.map((o) => '<tr><td><strong>' + esc(o.label) + '</strong></td><td class="num">' + num(o.purchases) + ' 单</td><td class="num" style="color:var(--sage);font-weight:700;">' + usd(o.revenue) + '</td></tr>').join('') +
            '</tbody></table></div>') +
        '<div class="note" style="margin-top:14px;"><strong>已帮你加上跨域名追踪：</strong>最新版官网代码已开启 <code>forestspamassage.com ↔ fresha.com</code> 跨域名连接，上线后未来连「哪个具体广告带来的 Fresha 实单」也会越来越精准。</div>' +
        '</div></div>';

      document.getElementById('tab-bookings').innerHTML = html;
    }

    // TAB 3: Sources (Plain Chinese & Deduplicated)
    function renderSources() {
      const g = DATA.ga4;
      if (!g.enabled) {
        document.getElementById('tab-sources').innerHTML = '<div class="note">暂无来源数据</div>';
        return;
      }
      const maxU = Math.max(1, ...g.sources.map((s) => s.users));
      const kindCls = (k) => k === '付费广告' ? 'paid' : (k === '免费搜索' || k === '免费社媒' || k === '口碑平台') ? 'free' : 'direct';

      let html = '<div class="card"><div class="card-head"><div>' +
        '<h2 class="card-title">访客到底是从哪点进官网的（已合并重复项并翻译成大白话）</h2>' +
        '<p class="card-desc">同时显示「点击预约意向率」与「Fresha 真实成单」；在 GA4 配好跨域名后，各渠道的真实成单列会越来越完整</p>' +
      '</div><button id="export-csv-btn" class="btn-link" style="border:none;cursor:pointer;">导出表格 CSV ↓</button></div><div class="tbl-wrap"><table><thead><tr><th>来源渠道</th><th>类别</th><th>通俗说明</th><th class="num">访客人数</th><th class="num">点预约</th><th class="num">点击预约率</th><th class="num">真实成单</th><th class="num">实际预约率</th></tr></thead><tbody>' +
      g.sources.map((r) =>
        '<tr>' +
          '<td><strong>' + esc(r.name) + '</strong></td>' +
          '<td><span class="kind-tag ' + kindCls(r.kind) + '">' + esc(r.kind) + '</span></td>' +
          '<td class="muted" style="max-width:260px;">' + esc(r.desc) + '</td>' +
          '<td class="num"><strong>' + num(r.users) + '</strong></td>' +
          '<td class="num" style="color:var(--bronze);font-weight:700;">' + num(r.bookClicks) + '</td>' +
          '<td class="num"><strong>' + r.bookRate + '%</strong></td>' +
          '<td class="num" style="color:var(--sage);font-weight:700;">' + (r.purchases ? num(r.purchases) + ' 单 (' + usd(r.revenue) + ')' : '—') + '</td>' +
          '<td class="num">' + (r.purchases ? '<strong>' + r.actualBookRate + '%</strong>' : '<span class="muted">待跨域名</span>') + '</td>' +
        '</tr>'
      ).join('') + '</tbody></table></div></div>';

      html += '<div class="grid-2-eq">' +
        '<div class="card"><h2 class="card-title" style="margin-bottom:8px;">外部具体跳转网址</h2><p class="card-desc" style="margin-bottom:10px;">浏览器愿意透露的具体上游网页链接</p><div class="tbl-wrap">' +
        (!g.referrers.length
          ? '<div class="note">当前周期暂无外部完整跳转链接</div>'
          : '<table><thead><tr><th>来源网址</th><th class="num">访客人数</th></tr></thead><tbody>' +
            g.referrers.map((r) => '<tr><td class="mono" style="max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(r.pageReferrer) + '">' + esc(r.pageReferrer) + '</td><td class="num">' + num(r.activeUsers) + '</td></tr>').join('') +
            '</tbody></table>') +
        '</div></div>' +
        '<div class="card"><h2 class="card-title" style="margin-bottom:8px;">客人最先打开哪个页面</h2><p class="card-desc" style="margin-bottom:10px;">看大家是直接进首页，还是进了某个单项服务/文章页</p><div class="tbl-wrap"><table><thead><tr><th>进入的页面</th><th class="num">访客人数</th><th class="num">浏览次数</th></tr></thead><tbody>' +
        g.landings.slice(0, 12).map((l) => {
          const cleanPath = (l.landingPagePlusQueryString || '/').split('?')[0] || '/';
          return '<tr><td class="mono">' + esc(cleanPath) + '</td><td class="num"><strong>' + num(l.activeUsers) + '</strong></td><td class="num muted">' + num(l.screenPageViews) + '</td></tr>';
        }).join('') +
        '</tbody></table></div></div></div>';

      document.getElementById('tab-sources').innerHTML = html;
    }

    // TAB 4: Sections & Buttons
    function renderClicks() {
      const g = DATA.ga4;
      const w = DATA.worker;
      let html = '';

      if (w.enabled) {
        const secs = w.data.sections || [];
        const btns = w.data.buttons || [];
        html += '<div class="card"><h2 class="card-title" style="margin-bottom:8px;">每个板块（Section）滑到的人数 &amp; 点击次数（自有实时后台）</h2><div class="tbl-wrap"><table><thead><tr><th>页面板块</th><th>到达率</th><th class="num">滑到这里的人</th><th class="num">总点击</th><th class="num">预约点击</th></tr></thead><tbody>' +
          secs.map((s) => '<tr><td><strong>' + esc(s.section) + '</strong></td><td><div class="bar-bg"><div class="bar-fill sage" style="width:' + s.reach_pct + '%"></div></div></td><td class="num">' + num(s.reached_sessions) + ' (' + s.reach_pct + '%)</td><td class="num">' + num(s.total_clicks) + '</td><td class="num" style="color:var(--bronze);font-weight:700;">' + num(s.book_clicks) + '</td></tr>').join('') +
          '</tbody></table></div></div>';

        html += '<div class="card"><h2 class="card-title" style="margin-bottom:8px;">全站每个按钮 / 卡片 / Tab 点击排行（自有实时后台）</h2><div class="tbl-wrap"><table><thead><tr><th>动作</th><th>所在板块</th><th>按钮名称</th><th class="num">点击次数</th></tr></thead><tbody>' +
          btns.slice(0, 40).map((b) => '<tr><td class="mono">' + esc(b.event_type) + '</td><td class="muted">' + esc(b.section) + '</td><td><strong>' + esc(b.label) + '</strong></td><td class="num"><strong>' + num(b.clicks) + '</strong></td></tr>').join('') +
          '</tbody></table></div></div>';
      } else {
        html += '<div class="callout"><strong>为什么现在还看不到“具体每个 Section 和每个按钮的点击明细”？</strong><br/>' +
          '1）GA4 默认没有开启 <code>cta_location</code> 自定义维度，所以只统计了总点击数（这 ' + DATA.days + ' 天共 <strong>' + num(g.summary?.current?.bookClicks || 0) + ' 次点预约</strong>、<strong>' + num(g.summary?.current?.phoneCalls || 0) + ' 次点电话</strong>）；<br/>' +
          '2）我们把 <strong>Cloudflare 自有实时后台 + 新版全站埋点</strong> 一部署上线，不需要在 GA4 里折腾任何设置，这里和你的手机后台就会立刻开始按每一个板块、每一个按摩项目/套餐按钮精确统计！</div>';
      }

      if (g.enabled) {
        const EVENT_ZH = {
          page_view: '打开页面浏览',
          session_start: '开始一次访问',
          first_visit: '首次来访的新客人',
          user_engagement: '认真停留互动',
          book_click: '点击「预约」按钮',
          generate_lead: '预约线索（与点预约同步触发）',
          click: '点击外部链接',
          scroll: '页面下滑到底部（90%）',
          quiz_step: '做“选项目小测试”步骤',
          quiz_complete: '完成“选项目小测试”看推荐',
          phone_call: '点击「打电话」按钮',
          cta_click: '点击其他导航/Tab/FAQ/地图按钮',
          section_view: '滑到某个页面板块',
        };
        html += '<div class="card"><h2 class="card-title" style="margin-bottom:8px;">官网全站动作统计（来自 GA4）</h2><div class="tbl-wrap"><table><thead><tr><th>访客动作</th><th class="num">触发次数</th><th class="num">独立人数</th></tr></thead><tbody>' +
          g.siteEvents
            .filter((e) => e.eventName !== 'generate_lead')
            .map((e) => '<tr><td><strong>' + esc(EVENT_ZH[e.eventName] || e.eventName) + '</strong> <span class="muted mono">(' + esc(e.eventName) + ')</span></td><td class="num"><strong>' + num(e.eventCount) + '</strong></td><td class="num muted">' + num(e.totalUsers) + ' 人</td></tr>')
            .join('') +
          '</tbody></table></div></div>';
      }
      document.getElementById('tab-clicks').innerHTML = html;
    }

    // TAB 5: Google Search Keywords
    function renderSeo() {
      const s = DATA.gsc;
      if (!s.enabled) {
        document.getElementById('tab-seo').innerHTML = '<div class="note">Google 搜索词数据暂不可用：' + esc(s.reason) + '</div>';
        return;
      }
      const c = s.summary.current, p = s.summary.previous;
      let html = '<div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr));">' +
        '<div class="kpi"><div class="k-top"><span class="k-label">在 Google 搜索里出现次数</span>' + deltaBadge(c.impressions, p.impressions) + '</div><div class="k-val">' + num(c.impressions) + ' 次</div><div class="k-sub">前周期 ' + num(p.impressions) + ' 次 · 命中 ' + num(c.distinctQueries) + ' 个不同搜索词</div></div>' +
        '<div class="kpi accent"><div class="k-top"><span class="k-label">客人从 Google 点进官网</span>' + deltaBadge(c.clicks, p.clicks) + '</div><div class="k-val">' + num(c.clicks) + ' 次</div><div class="k-sub">看到后点击的比例 ' + c.ctr + '%（前周期 ' + p.ctr + '%）</div></div>' +
        '<div class="kpi"><div class="k-top"><span class="k-label">Google 平均搜索排名</span>' + deltaBadge(c.position, p.position, true) + '</div><div class="k-val">第 ' + c.position + ' 位</div><div class="k-sub">数字越小越靠前（前 10 位 = 第一页）</div></div>' +
        '</div>';

      html += '<div class="card"><div class="card-head"><div><h2 class="card-title">每天 Google 搜索曝光 &amp; 免费点击</h2><p class="card-desc">左右双坐标轴：柱子是搜索曝光次数，折线是实际点进官网次数</p></div></div>' +
        comboChart(s.daily, {
          barKey: 'impressions',
          barLabel: '搜索曝光',
          barColor: '#D4C7B2',
          lineKey: 'clicks',
          lineLabel: '免费点击',
          lineColor: '#6B5C35',
        }) + '</div>';

      html += '<div class="grid-2">' +
        '<div class="card"><h2 class="card-title" style="margin-bottom:8px;">客人搜什么词点进来的（Top 30）</h2><div class="tbl-wrap"><table><thead><tr><th>搜索词</th><th class="num">点击</th><th class="num">出现次数</th><th class="num">排名</th></tr></thead><tbody>' +
        s.topQueries.slice(0, 30).map((q) => '<tr><td><strong>' + esc(q.query) + '</strong></td><td class="num" style="color:var(--bronze);font-weight:700;">' + num(q.clicks) + '</td><td class="num">' + num(q.impressions) + '</td><td class="num">第 ' + q.position + ' 位</td></tr>').join('') +
        '</tbody></table></div></div>' +
        '<div class="card"><h2 class="card-title" style="margin-bottom:8px;">你们每个服务项目在 Google 搜不搜得到</h2><div class="tbl-wrap"><table><thead><tr><th>服务项目</th><th class="num">出现次数</th><th class="num">点击</th><th class="num">平均排名</th></tr></thead><tbody>' +
        s.serviceCoverage.map((b) => '<tr><td><strong>' + esc(b.label) + '</strong></td><td class="num">' + num(b.impressions) + '</td><td class="num" style="color:var(--bronze);font-weight:700;">' + num(b.clicks) + '</td><td class="num">' + (b.position ? '第 ' + b.position + ' 位' : '暂无排名') + '</td></tr>').join('') +
        '</tbody></table></div></div></div>';

      document.getElementById('tab-seo').innerHTML = html;
    }

    renderOverview();
    renderBookings();
    renderSources();
    renderClicks();
    renderSeo();

    // CSV export for traffic sources
    document.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'export-csv-btn' && DATA.ga4.enabled) {
        const rows = [['来源渠道', '类别', '访客人数', '访问次数', '点预约次数', '点击预约率(%)', '真实成单数', '成交金额($)', '实际预约率(%)']];
        DATA.ga4.sources.forEach((r) => rows.push([r.name, r.kind, r.users, r.sessions, r.bookClicks, r.bookRate, r.purchases, r.revenue, r.actualBookRate]));
        const csv = '\\uFEFF' + rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'forest-spa-sources-' + DATA.days + 'd.csv';
        a.click();
      }
    });

    // Tab switching
    document.getElementById('main-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tab]');
      if (!btn) return;
      const target = btn.dataset.tab;
      document.querySelectorAll('#main-tabs button').forEach((b) => b.classList.toggle('active', b === btn));
      ['overview', 'bookings', 'sources', 'clicks', 'seo'].forEach((id) => {
        document.getElementById('tab-' + id).classList.toggle('hidden', id !== target);
      });
    });

    // Interactive floating tooltip for all charts
    const tt = document.getElementById('tooltip');
    document.addEventListener('mousemove', (e) => {
      const hit = e.target.closest && e.target.closest('.chart-hit');
      if (!hit) {
        tt.classList.remove('show');
        return;
      }
      try {
        const info = JSON.parse(hit.getAttribute('data-tt'));
        tt.innerHTML =
          '<div class="tt-date">' + esc(info.title) + '</div>' +
          info.rows.map(([k, v]) => '<div class="tt-row"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>').join('');
        tt.classList.add('show');
        const x = Math.min(window.innerWidth - tt.offsetWidth - 16, e.clientX + 14);
        const y = Math.max(12, e.clientY - tt.offsetHeight - 12);
        tt.style.left = x + 'px';
        tt.style.top = y + 'px';
      } catch {}
    });
    document.addEventListener('mouseleave', () => tt.classList.remove('show'));
  </script>
</body>
</html>`;
}

/* -------------------------------------------------------------------------- */
/*  Main                                                                      */
/* -------------------------------------------------------------------------- */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      'Usage: node scripts/report-dashboard.mjs [--days N] [--no-open]\n' +
        'Generates a plain-Chinese interactive HTML analytics dashboard + Markdown digest in reports/.',
    );
    return;
  }

  const env = config();
  console.log(`\n正在拉取近 ${args.days} 天数据（官网 + Fresha 实单 + Google 搜索词 + 自有实时后台）...`);

  const [ga4, gsc, worker] = await Promise.all([
    fetchGA4(env, args.days),
    fetchGSC(env, args.days),
    fetchWorker(env, args.days),
  ]);

  console.log(`  官网 + Fresha 实单: ${ga4.enabled ? '✓ 已获取' : `✗ ${ga4.reason}`}`);
  console.log(`  Google 搜索词:      ${gsc.enabled ? '✓ 已获取' : `✗ ${gsc.reason}`}`);
  console.log(`  Cloudflare实时后台: ${worker.enabled ? '✓ 已获取' : `– ${worker.reason}`}`);

  const reportsDir = resolve(process.cwd(), 'reports');
  mkdirSync(reportsDir, { recursive: true });

  const today = ptToday();
  const htmlPath = resolve(reportsDir, `forest-spa-report-${today}.html`);
  const latestPath = resolve(reportsDir, 'latest.html');
  const digestPath = resolve(reportsDir, `weekly-digest-${today}.md`);

  const html = buildHtmlReport({ days: args.days, ga4, gsc, worker, env });
  const digest = buildMarkdownDigest({ days: args.days, ga4, gsc });

  writeFileSync(htmlPath, html, 'utf8');
  writeFileSync(latestPath, html, 'utf8');
  writeFileSync(digestPath, digest, 'utf8');

  console.log(`\n✓ 已生成交互式网页看板: ${htmlPath}`);
  console.log(`✓ 已生成中文经营简报:   ${digestPath}\n`);
  console.log(digest);

  if (args.open && process.platform === 'darwin') {
    execFile('open', [latestPath], () => {});
  }
}

main().catch((err) => {
  console.error(`\n✗ ${err.message}\n`);
  process.exitCode = 1;
});
