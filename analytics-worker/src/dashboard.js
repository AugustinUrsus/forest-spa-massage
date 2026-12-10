/**
 * Self-contained, mobile-friendly real-time analytics dashboard HTML
 * served directly from Cloudflare Workers (zero external build step).
 */

export function renderDashboardHtml({ siteUrl, clarityProjectId }) {
  const clarityUrl = clarityProjectId
    ? `https://clarity.microsoft.com/projects/view/${encodeURIComponent(clarityProjectId)}/dashboard`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Forest Spa · 实时数据后台</title>
  <style>
    :root {
      --sand: #F3EDE3;
      --sand-deep: #E5DDD0;
      --card: #FFFFFF;
      --ink: #22211E;
      --ink-soft: #666055;
      --bronze: #6B5C35;
      --bronze-soft: rgba(107, 92, 53, 0.12);
      --sage: #5E7A5E;
      --sage-soft: rgba(94, 122, 94, 0.14);
      --charcoal: #2E2E2B;
      --gold: #B7A57E;
      --red: #B44237;
      --red-soft: rgba(180, 66, 55, 0.12);
      --border: rgba(46, 46, 43, 0.1);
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
    .wrap { max-width: 1240px; margin: 0 auto; padding: 18px 16px 64px; }
    /* Login */
    .login-shell {
      min-height: 100svh; display: flex; align-items: center; justify-content: center; padding: 20px;
      background: radial-gradient(circle at top, #3A3934 0%, #22221F 100%);
    }
    .login-card {
      width: 100%; max-width: 380px; background: var(--card); border-radius: 18px;
      padding: 28px 24px; box-shadow: 0 24px 60px rgba(0,0,0,0.35);
    }
    .login-card h1 { margin: 0 0 6px; font-size: 21px; color: var(--charcoal); }
    .login-card p { margin: 0 0 18px; font-size: 13px; color: var(--ink-soft); line-height: 1.5; }
    .input {
      width: 100%; padding: 11px 14px; border: 1px solid var(--border); border-radius: 10px;
      font-size: 14px; outline: none; background: #FAF8F4;
    }
    .input:focus { border-color: var(--bronze); background: #fff; }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      border: 1px solid transparent; border-radius: 10px; padding: 9px 14px; font-size: 13px;
      font-weight: 600; cursor: pointer; transition: all 0.15s ease;
    }
    .btn-primary { background: var(--bronze); color: #fff; }
    .btn-primary:hover { background: #574A2A; }
    .btn-ghost { background: var(--card); color: var(--ink); border-color: var(--border); }
    .btn-ghost:hover { border-color: var(--bronze); color: var(--bronze); }
    .btn-dark { background: var(--charcoal); color: #F3EDE3; }
    .btn-dark:hover { background: #1e1e1c; }
    .err { color: var(--red); font-size: 12px; margin-top: 10px; min-height: 18px; }

    /* Top bar */
    .topbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 12px; margin-bottom: 18px; padding-bottom: 14px; border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; flex-direction: column; gap: 3px; }
    .brand h1 { margin: 0; font-size: 20px; letter-spacing: -0.01em; color: var(--charcoal); }
    .brand .sub { font-size: 12px; color: var(--ink-soft); }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .seg {
      display: inline-flex; background: var(--sand-deep); padding: 3px; border-radius: 11px; gap: 2px;
    }
    .seg button {
      border: none; background: transparent; padding: 6px 11px; border-radius: 8px; font-size: 12px;
      font-weight: 600; color: var(--ink-soft); cursor: pointer;
    }
    .seg button.active { background: var(--card); color: var(--ink); box-shadow: 0 1px 3px rgba(0,0,0,0.08); }

    /* KPI Grid */
    .kpis {
      display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px;
    }
    @media (max-width: 1024px) { .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (max-width: 600px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .kpi {
      background: var(--card); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 15px 16px; display: flex; flex-direction: column; gap: 6px;
    }
    .kpi.accent { background: var(--charcoal); color: #F3EDE3; border-color: var(--charcoal); }
    .kpi.accent .k-label, .kpi.accent .k-sub { color: rgba(243,237,227,0.72); }
    .kpi.accent .k-val { color: var(--gold); }
    .k-label { font-size: 12px; color: var(--ink-soft); font-weight: 500; }
    .k-val { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; }
    .k-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; }
    .k-sub { color: var(--ink-soft); }
    .badge {
      display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px;
      font-size: 11px; font-weight: 600;
    }
    .badge.up { background: var(--sage-soft); color: var(--sage); }
    .badge.down { background: var(--red-soft); color: var(--red); }
    .badge.flat { background: var(--bronze-soft); color: var(--bronze); }

    /* Cards & Layout */
    .grid-2 { display: grid; grid-template-columns: 1.15fr 1fr; gap: 16px; margin-bottom: 16px; }
    .grid-2-eq { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
    @media (max-width: 900px) { .grid-2, .grid-2-eq { grid-template-columns: 1fr; } }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 18px; margin-bottom: 16px;
    }
    .grid-2 .card, .grid-2-eq .card { margin-bottom: 0; }
    .card-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 10px; margin-bottom: 14px;
    }
    .card-title { margin: 0; font-size: 15px; font-weight: 700; color: var(--charcoal); }
    .card-desc { margin: 2px 0 0; font-size: 12px; color: var(--ink-soft); }

    /* Chart */
    .chart-box { width: 100%; overflow-x: auto; }
    .chart-svg { width: 100%; min-width: 560px; height: auto; display: block; }
    .chart-legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--ink-soft); margin-top: 8px; }
    .dot { display: inline-block; width: 9px; height: 9px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
    .tooltip {
      position: fixed; z-index: 999; pointer-events: none;
      background: rgba(31,30,27,0.96); color: #F4EFE6;
      padding: 9px 12px; border-radius: 9px; font-size: 12px; line-height: 1.55;
      box-shadow: 0 8px 24px rgba(0,0,0,0.28); opacity: 0; transition: opacity 0.1s;
    }
    .tooltip.show { opacity: 1; }
    .tooltip .tt-d { font-weight: 700; color: var(--gold); margin-bottom: 3px; }

    /* Tables */
    .tbl-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th {
      text-align: left; font-size: 11px; font-weight: 600; color: var(--ink-soft);
      text-transform: uppercase; letter-spacing: 0.04em; padding: 8px 8px;
      border-bottom: 1px solid var(--border); white-space: nowrap;
    }
    td { padding: 9px 8px; border-bottom: 1px solid rgba(46,46,43,0.06); vertical-align: middle; }
    tr:last-child td { border-bottom: none; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .bar-bg {
      height: 8px; border-radius: 999px; background: var(--sand); overflow: hidden; min-width: 70px;
    }
    .bar-fill { height: 100%; border-radius: 999px; background: var(--bronze); }
    .bar-fill.sage { background: var(--sage); }

    /* Pills & tags */
    .pills { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .pill {
      border: 1px solid var(--border); background: #FAF8F4; color: var(--ink-soft);
      padding: 5px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .pill.active { background: var(--charcoal); color: #fff; border-color: var(--charcoal); }
    .tag {
      display: inline-block; padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 600;
      background: var(--sand); color: var(--ink);
    }
    .tag.book { background: var(--bronze-soft); color: var(--bronze); }
    .tag.call { background: var(--sage-soft); color: var(--sage); }
    .tag.dir { background: rgba(45, 114, 184, 0.12); color: #245E99; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .muted { color: var(--ink-soft); font-size: 12px; }
    .empty { padding: 24px; text-align: center; color: var(--ink-soft); font-size: 13px; }
    .digest-pre {
      white-space: pre-wrap; font-family: inherit; font-size: 13px; line-height: 1.65;
      background: #FAF8F4; border: 1px solid var(--border); border-radius: 10px; padding: 14px;
      margin: 0;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div id="tooltip" class="tooltip"></div>
  <!-- Login Gate -->
  <div id="login-view" class="login-shell">
    <div class="login-card">
      <h1>Forest Spa 数据后台</h1>
      <p>输入管理员访问令牌（DASHBOARD_TOKEN）查看实时访问、每个 Section / 按钮点击与跳转来源。</p>
      <form id="login-form">
        <input id="token-input" class="input" type="password" placeholder="输入访问密码 / Token" autocomplete="current-password" required />
        <button type="submit" class="btn btn-primary" style="width:100%; margin-top:12px;">进入后台</button>
        <div id="login-err" class="err"></div>
      </form>
    </div>
  </div>

  <!-- Main Dashboard -->
  <div id="app-view" class="wrap hidden">
    <header class="topbar">
      <div class="brand">
        <h1>Forest Spa · 实时访客与点击后台</h1>
        <div class="sub" id="window-subtitle">加载中...</div>
      </div>
      <div class="controls">
        <div class="seg" id="range-tabs">
          <button data-range="today">今天</button>
          <button data-range="yesterday">昨天</button>
          <button data-range="7" class="active">7天</button>
          <button data-range="14">14天</button>
          <button data-range="30">30天</button>
          <button data-range="90">90天</button>
        </div>
        <button id="refresh-btn" class="btn btn-ghost">刷新</button>
        ${clarityUrl ? `<a class="btn btn-dark" href="${clarityUrl}" target="_blank" rel="noopener">Clarity 热力图/录屏 ↗</a>` : ''}
        <button id="logout-btn" class="btn btn-ghost">退出</button>
      </div>
    </header>

    <!-- KPI Cards -->
    <section class="kpis" id="kpi-grid"></section>

    <!-- Daily Trend -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">每日趋势（太平洋时间）</h2>
          <p class="card-desc">直观对比每天访问量、预约点击、电话与全站按钮点击</p>
        </div>
        <div class="seg" id="chart-mode">
          <button data-mode="traffic" class="active">访客 &amp; 点预约</button>
          <button data-mode="conv">预约 &amp; 打电话</button>
          <button data-mode="clicks">全部按钮点击</button>
        </div>
      </div>
      <div class="chart-box" id="daily-chart"></div>
      <div class="chart-legend" id="chart-legend"></div>
    </section>

    <!-- Section Funnel & Sources -->
    <div class="grid-2">
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">每个 Section 到达率 &amp; 点击表现</h2>
            <p class="card-desc">从页面顶部到底部：多少访客滑到这里、点了多少次</p>
          </div>
        </div>
        <div class="tbl-wrap" id="sections-table"></div>
      </section>

      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">网站从哪里点进来（来源 &amp; 转化）</h2>
            <p class="card-desc">按来源渠道统计访问次数与预约点击转化率</p>
          </div>
        </div>
        <div class="tbl-wrap" id="sources-table"></div>
      </section>
    </div>

    <!-- Button Leaderboard -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">每个按钮 / 链接 / Tab 精确点击排行</h2>
          <p class="card-desc">涵盖所有预约按钮、具体服务/套餐卡片、电话、导航、FAQ、地图与社交媒体</p>
        </div>
        <input id="btn-search" class="input" style="max-width:240px; padding:7px 12px; font-size:12px;" placeholder="搜索按钮、服务名或 Section..." />
      </div>
      <div class="pills" id="btn-filters">
        <button class="pill active" data-filter="all">全部</button>
        <button class="pill" data-filter="book_click">预约按钮</button>
        <button class="pill" data-filter="phone_call">电话</button>
        <button class="pill" data-filter="tab_click">Tab/套餐切换</button>
        <button class="pill" data-filter="nav_click">导航链接</button>
        <button class="pill" data-filter="faq_click">FAQ 展开</button>
        <button class="pill" data-filter="directions_click">地图/导航</button>
        <button class="pill" data-filter="social_click">IG/FB 社交</button>
        <button class="pill" data-filter="other">其他按钮</button>
      </div>
      <div class="tbl-wrap" id="buttons-table"></div>
    </section>

    <!-- Referrers + Landing Pages / Cities -->
    <div class="grid-2-eq">
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">具体外部跳转网址 (Referrer) &amp; UTM</h2>
            <p class="card-desc">真实来源域名/链接，看清楚是从哪个网页点进来的</p>
          </div>
        </div>
        <div class="tbl-wrap" id="referrers-table"></div>
        <div id="utm-block" style="margin-top:16px;"></div>
      </section>

      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">落地页 · 访客城市 · 设备占比</h2>
            <p class="card-desc">访客最先进入哪个页面，以及来自哪些本地城市</p>
          </div>
        </div>
        <div class="tbl-wrap" id="landing-table"></div>
        <div style="margin-top:16px;" class="tbl-wrap" id="cities-table"></div>
      </section>
    </div>

    <!-- Hourly Peak Strip -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">一天 24 小时：客人几点最爱逛官网 / 点预约（太平洋时间）</h2>
          <p class="card-desc">深棕色为高峰时段，方便判断什么时候发推广或调广告时段</p>
        </div>
      </div>
      <div id="hourly-bars"></div>
    </section>

    <!-- Live Recent Activity -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">实时访客动态（最近 60 条）</h2>
          <p class="card-desc">看清真实访客几点几分、从哪进来、在哪座城市、点了哪个按钮</p>
        </div>
      </div>
      <div class="tbl-wrap" id="recent-table"></div>
    </section>

    <!-- Weekly Digests -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">每周中文周报存档</h2>
          <p class="card-desc">每周一上午自动生成（配置 Resend 后同步发到你邮箱）</p>
        </div>
        <button id="gen-weekly-btn" class="btn btn-primary">立即生成一份 7 天周报</button>
      </div>
      <div id="digests-list"></div>
    </section>

    <p class="muted" style="text-align:center; margin-top:20px;">
      小提示：在你自己的手机/电脑打开 <span class="mono">${siteUrl}/?notrack=1</span> 一次，即可屏蔽自己浏览产生的数据。
    </p>
  </div>

  <script>
    const TOKEN_KEY = 'fs_analytics_token';
    const SECTION_NAMES = {
      header: '顶部导航 (Header)',
      hero: '首屏 (Hero)',
      services: '服务菜单 (Services)',
      packages: '组合套餐 (Packages)',
      specials: '每月特惠 (Monthly Special)',
      'head-spa': '日式头疗 (Head Spa)',
      membership: '会员计划 (Membership)',
      story: '品牌故事 (Story)',
      testimonials: '客户好评 (Testimonials)',
      'gift-cards': '礼品卡 (Gift Cards)',
      faq: '常见问题 (FAQ)',
      location: '地址与地图 (Location)',
      footer: '页脚 (Footer)',
      'sticky-bar': '手机底部悬浮条 (Sticky Bar)',
      'mobile-drawer': '手机侧滑菜单 (Drawer)',
      quiz: '理疗推荐测试 (Quiz)',
      journal: '健康文章 (Journal)',
    };
    const TYPE_LABELS = {
      book_click: ['预约', 'book'],
      phone_call: ['电话', 'call'],
      directions_click: ['导航', 'dir'],
      social_click: ['社交', ''],
      email_click: ['邮件', ''],
      faq_click: ['FAQ', ''],
      tab_click: ['Tab切换', ''],
      nav_click: ['导航栏', ''],
      quiz_click: ['测试', ''],
      cta_click: ['按钮', ''],
      link_click: ['链接', ''],
      page_view: ['访问', ''],
      quiz_step: ['测试步骤', ''],
      quiz_complete: ['完成测试', 'book'],
    };

    let state = {
      token: '',
      range: '7',
      chartMode: 'traffic',
      btnFilter: 'all',
      btnQuery: '',
      data: null,
    };

    const $ = (id) => document.getElementById(id);
    const esc = (s) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const fmtNum = (n) => Number(n || 0).toLocaleString('en-US');

    function deltaBadge(cur, prev) {
      if (!prev) return cur > 0 ? '<span class="badge up">新增</span>' : '<span class="badge flat">—</span>';
      const pct = ((cur - prev) / prev) * 100;
      const cls = pct > 0.5 ? 'up' : pct < -0.5 ? 'down' : 'flat';
      const arrow = pct > 0.5 ? '▲' : pct < -0.5 ? '▼' : '·';
      return '<span class="badge ' + cls + '">' + arrow + ' ' + (pct > 0 ? '+' : '') + pct.toFixed(1) + '%</span>';
    }

    function fmtTimePT(iso) {
      try {
        return new Intl.DateTimeFormat('zh-CN', {
          timeZone: 'America/Los_Angeles',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(iso));
      } catch {
        return iso;
      }
    }

    async function apiFetch(path, opts = {}) {
      const res = await fetch(path, {
        ...opts,
        headers: {
          'x-dashboard-token': state.token,
          ...(opts.headers || {}),
        },
      });
      if (res.status === 401) throw new Error('UNAUTHORIZED');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }

    async function loadData() {
      $('window-subtitle').textContent = '正在拉取最新数据...';
      try {
        const data = await apiFetch('/api/stats?range=' + encodeURIComponent(state.range));
        state.data = data;
        $('login-view').classList.add('hidden');
        $('app-view').classList.remove('hidden');
        renderAll();
      } catch (err) {
        if (err.message === 'UNAUTHORIZED') {
          localStorage.removeItem(TOKEN_KEY);
          state.token = '';
          $('app-view').classList.add('hidden');
          $('login-view').classList.remove('hidden');
          $('login-err').textContent = '令牌不正确或未配置，请重试。';
        } else {
          $('window-subtitle').textContent = '加载失败：' + err.message;
        }
      }
    }

    function renderAll() {
      const d = state.data;
      if (!d) return;
      const w = d.window;
      $('window-subtitle').textContent =
        w.current.start + ' → ' + w.current.end +
        '（对比 ' + w.previous.start + ' → ' + w.previous.end + ' · 太平洋时间 · 更新于 ' + fmtTimePT(d.generated_at) + '）';

      renderKpis(d.summary.current, d.summary.previous);
      renderChart(d.daily);
      renderSections(d.sections);
      renderSources(d.sources);
      renderButtons(d.buttons);
      renderReferrers(d.referrers, d.utm);
      renderLandingAndCities(d.landing_pages, d.cities, d.devices);
      renderHourly(d.hourly);
      renderRecent(d.recent);
      renderDigests(d.digests);
    }

    function renderHourly(hourly) {
      if (!hourly || !hourly.length) {
        $('hourly-bars').innerHTML = '<div class="empty">暂无时段数据</div>';
        return;
      }
      const maxP = Math.max(1, ...hourly.map((h) => h.pageviews));
      $('hourly-bars').innerHTML =
        '<div style="display:grid;grid-template-columns:repeat(24,minmax(0,1fr));gap:3px;align-items:end;height:110px;padding-top:8px;">' +
        hourly
          .map((h) => {
            const pct = Math.max(4, Math.round((h.pageviews / maxP) * 100));
            const peak = h.pageviews >= maxP * 0.75 && h.pageviews > 0;
            return (
              '<div title="' + h.hour + ' · 浏览 ' + h.pageviews + ' 次 · 点预约 ' + h.book_clicks + ' 次" style="height:100%;display:flex;align-items:flex-end;">' +
                '<div style="width:100%;height:' + pct + '%;border-radius:3px 3px 0 0;background:' + (peak ? '#6B5C35' : '#D4C7B2') + ';"></div>' +
              '</div>'
            );
          })
          .join('') +
        '</div><div style="display:flex;justify-content:space-between;font-size:11px;color:var(--ink-soft);margin-top:6px;"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span></div>';
    }

    const SOURCE_ZH = {
      Direct: '直接访问 / 书签 / 短信微信点开',
      'Google Search': 'Google 免费自然搜索',
      'Google Maps / GBP': 'Google 地图商家页',
      'Google Ads': 'Google 付费广告',
      'Meta Audience Network (Ads)': 'Meta 站外联盟广告（手游/App弹窗）',
      'Facebook Ads': 'Facebook 付费广告',
      'Instagram Ads': 'Instagram 付费广告',
      Facebook: 'Facebook 免费主页/帖子',
      Instagram: 'Instagram 免费主页/帖子',
      Yelp: 'Yelp 店铺页面跳转',
      'AI Search': 'ChatGPT 等 AI 搜索推荐',
      'Apple Maps': 'Apple 地图',
      Fresha: 'Fresha 跳回官网',
    };
    const srcName = (s) => SOURCE_ZH[s] || s;

    function renderKpis(c, p) {
      const bookRate = c.sessions > 0 ? ((c.book_sessions / c.sessions) * 100).toFixed(1) : '0.0';
      const mobilePct = c.sessions > 0 ? ((c.mobile_sessions / c.sessions) * 100).toFixed(0) : '0';
      const cards = [
        { label: '来官网人数', val: fmtNum(c.visitors) + ' 人', sub: '共浏览 ' + fmtNum(c.pageviews) + ' 次页面', delta: deltaBadge(c.visitors, p.visitors) },
        { label: '手机访客占比', val: mobilePct + '%', sub: '总访问 ' + fmtNum(c.sessions) + ' 次', delta: deltaBadge(c.sessions, p.sessions) },
        { label: '点击「预约」按钮', val: fmtNum(c.book_clicks) + ' 次', sub: '约 ' + bookRate + '% 访客点了预约', delta: deltaBadge(c.book_clicks, p.book_clicks), accent: true },
        { label: '点击「打电话」', val: fmtNum(c.phone_calls) + ' 次', sub: '前周期 ' + fmtNum(p.phone_calls) + ' 次', delta: deltaBadge(c.phone_calls, p.phone_calls) },
        { label: '点击「地图导航」', val: fmtNum(c.directions_clicks) + ' 次', sub: '前周期 ' + fmtNum(p.directions_clicks) + ' 次', delta: deltaBadge(c.directions_clicks, p.directions_clicks) },
        { label: '全站有效按钮点击', val: fmtNum(c.total_clicks) + ' 次', sub: '含预约/电话/Tab/FAQ/导航', delta: deltaBadge(c.total_clicks, p.total_clicks) },
      ];
      $('kpi-grid').innerHTML = cards
        .map(
          (k) =>
            '<div class="kpi' + (k.accent ? ' accent' : '') + '">' +
              '<div class="k-label">' + k.label + '</div>' +
              '<div class="k-val">' + k.val + '</div>' +
              '<div class="k-foot"><span class="k-sub">' + k.sub + '</span>' + k.delta + '</div>' +
            '</div>',
        )
        .join('');
    }

    function renderChart(daily) {
      if (!daily || !daily.length) {
        $('daily-chart').innerHTML = '<div class="empty">暂无每日趋势数据</div>';
        $('chart-legend').innerHTML = '';
        return;
      }
      const mode = state.chartMode;
      const cfg =
        mode === 'traffic'
          ? { barKey: 'visitors', barLabel: '来官网人数', barColor: '#D4C7B2', lineKey: 'book_clicks', lineLabel: '点预约次数', lineColor: '#6B5C35' }
          : mode === 'conv'
            ? { barKey: 'book_clicks', barLabel: '点预约次数', barColor: '#C9B384', lineKey: 'phone_calls', lineLabel: '点电话次数', lineColor: '#5E7A5E' }
            : { barKey: 'total_clicks', barLabel: '全站按钮总点击', barColor: '#C8BFB0', lineKey: 'book_clicks', lineLabel: '其中预约点击', lineColor: '#6B5C35' };

      const W = 920, H = 260, padL = 44, padR = 44, padT = 22, padB = 34;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const maxL = Math.max(1, ...daily.map((d) => d[cfg.barKey] || 0)) * 1.15;
      const maxR = Math.max(1, ...daily.map((d) => d[cfg.lineKey] || 0)) * 1.2;
      const step = plotW / daily.length;
      const barW = Math.min(30, Math.max(8, step * 0.52));
      const labelEvery = daily.length > 30 ? 5 : daily.length > 15 ? 2 : 1;

      let svg = '';
      for (let i = 0; i <= 4; i++) {
        const y = padT + (plotH * i) / 4;
        svg += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="rgba(46,46,43,0.08)" />';
        svg += '<text x="' + (padL - 7) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="#666055">' + Math.round(maxL * (1 - i / 4)) + '</text>';
        svg += '<text x="' + (W - padR + 7) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="start" font-size="11" fill="' + cfg.lineColor + '">' + Math.round(maxR * (1 - i / 4)) + '</text>';
      }
      const pts = [];
      daily.forEach((d, idx) => {
        const cx = padL + idx * step + step / 2;
        const lv = d[cfg.barKey] || 0;
        const rv = d[cfg.lineKey] || 0;
        const bh = (lv / maxL) * plotH;
        svg += '<rect x="' + (cx - barW / 2).toFixed(1) + '" y="' + (padT + plotH - bh).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(lv > 0 ? 3 : 0, bh).toFixed(1) + '" rx="4" fill="' + cfg.barColor + '" />';
        pts.push({ x: cx, y: padT + plotH - (rv / maxR) * plotH, d, lv, rv });
        if (idx % labelEvery === 0 || idx === daily.length - 1) {
          svg += '<text x="' + cx.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="11" fill="#666055">' + d.day.slice(5) + '</text>';
        }
      });
      if (pts.length > 1) {
        svg += '<path d="' + pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ') + '" fill="none" stroke="' + cfg.lineColor + '" stroke-width="2.4" stroke-linejoin="round" />';
      }
      pts.forEach((p, i) => {
        svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="4" fill="#fff" stroke="' + cfg.lineColor + '" stroke-width="2.2" />';
        const tip = esc(JSON.stringify({ day: p.d.day, a: cfg.barLabel + ': ' + p.lv, b: cfg.lineLabel + ': ' + p.rv, c: '全部点击: ' + p.d.total_clicks }));
        svg += '<rect class="w-hit" x="' + (padL + i * step).toFixed(1) + '" y="' + padT + '" width="' + step.toFixed(1) + '" height="' + plotH + '" fill="transparent" style="cursor:pointer;" data-tip="' + tip + '" />';
      });

      $('daily-chart').innerHTML = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '">' + svg + '</svg>';
      $('chart-legend').innerHTML =
        '<span><span class="dot" style="background:' + cfg.barColor + '"></span>柱子（左轴）：' + cfg.barLabel + '</span>' +
        '<span><span class="dot" style="border-radius:999px;background:' + cfg.lineColor + '"></span>折线（右轴）：' + cfg.lineLabel + '</span>';
    }

    function renderSections(sections) {
      if (!sections || !sections.length) {
        $('sections-table').innerHTML = '<div class="empty">暂无 Section 统计数据（部署后访问官网即自动采集）</div>';
        return;
      }
      $('sections-table').innerHTML =
        '<table><thead><tr><th>Section</th><th>到达率</th><th class="num">触达</th><th class="num">总点击</th><th class="num">预约</th></tr></thead><tbody>' +
        sections
          .map((s) => {
            const name = SECTION_NAMES[s.section] || s.section;
            return (
              '<tr>' +
                '<td><strong>' + esc(name) + '</strong></td>' +
                '<td><div style="display:flex;align-items:center;gap:8px;"><div class="bar-bg" style="flex:1;"><div class="bar-fill sage" style="width:' + s.reach_pct + '%"></div></div><span class="muted" style="min-width:38px;text-align:right;">' + s.reach_pct + '%</span></div></td>' +
                '<td class="num">' + fmtNum(s.reached_sessions) + '</td>' +
                '<td class="num"><strong>' + fmtNum(s.total_clicks) + '</strong></td>' +
                '<td class="num" style="color:var(--bronze);font-weight:700;">' + fmtNum(s.book_clicks) + '</td>' +
              '</tr>'
            );
          })
          .join('') +
        '</tbody></table>';
    }

    function renderSources(sources) {
      if (!sources || !sources.length) {
        $('sources-table').innerHTML = '<div class="empty">暂无来源数据</div>';
        return;
      }
      const maxS = Math.max(1, ...sources.map((s) => s.sessions));
      $('sources-table').innerHTML =
        '<table><thead><tr><th>来源渠道</th><th>占比</th><th class="num">访问</th><th class="num">预约</th><th class="num">转化率</th></tr></thead><tbody>' +
        sources
          .map(
            (s) =>
              '<tr>' +
                '<td><strong>' + esc(srcName(s.source)) + '</strong></td>' +
                '<td><div class="bar-bg"><div class="bar-fill" style="width:' + ((s.sessions / maxS) * 100).toFixed(0) + '%"></div></div></td>' +
                '<td class="num">' + fmtNum(s.sessions) + '</td>' +
                '<td class="num" style="color:var(--bronze);font-weight:700;">' + fmtNum(s.book_clicks) + '</td>' +
                '<td class="num">' + s.book_rate + '%</td>' +
              '</tr>',
          )
          .join('') +
        '</tbody></table>';
    }

    function renderButtons(buttons) {
      const known = new Set(['book_click', 'phone_call', 'tab_click', 'nav_click', 'faq_click', 'directions_click', 'social_click']);
      const q = state.btnQuery.trim().toLowerCase();
      const filtered = (buttons || []).filter((b) => {
        if (state.btnFilter === 'other') {
          if (known.has(b.event_type)) return false;
        } else if (state.btnFilter !== 'all' && b.event_type !== state.btnFilter) {
          return false;
        }
        if (q) {
          const hay = (b.label + ' ' + b.section + ' ' + b.event_type + ' ' + b.href).toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (!filtered.length) {
        $('buttons-table').innerHTML = '<div class="empty">当前筛选条件下暂无按钮点击</div>';
        return;
      }
      const maxC = Math.max(1, ...filtered.map((b) => b.clicks));
      $('buttons-table').innerHTML =
        '<table><thead><tr><th>类型</th><th>所在 Section</th><th>按钮 / 元素名称</th><th>分布</th><th class="num">点击数</th><th class="num">访客数</th></tr></thead><tbody>' +
        filtered
          .slice(0, 50)
          .map((b) => {
            const [tLabel, tCls] = TYPE_LABELS[b.event_type] || [b.event_type, ''];
            return (
              '<tr>' +
                '<td><span class="tag ' + tCls + '">' + esc(tLabel) + '</span></td>' +
                '<td class="muted">' + esc(SECTION_NAMES[b.section] || b.section) + '</td>' +
                '<td><strong>' + esc(b.label) + '</strong></td>' +
                '<td><div class="bar-bg"><div class="bar-fill" style="width:' + ((b.clicks / maxC) * 100).toFixed(0) + '%"></div></div></td>' +
                '<td class="num"><strong>' + fmtNum(b.clicks) + '</strong></td>' +
                '<td class="num muted">' + fmtNum(b.sessions) + '</td>' +
              '</tr>'
            );
          })
          .join('') +
        '</tbody></table>';
    }

    function renderReferrers(refs, utm) {
      if (!refs || !refs.length) {
        $('referrers-table').innerHTML = '<div class="empty">暂无外部 Referrer 跳转记录（直接访问或隐藏了来源）</div>';
      } else {
        $('referrers-table').innerHTML =
          '<table><thead><tr><th>来源域名 / 网址</th><th class="num">访问</th><th class="num">预约</th></tr></thead><tbody>' +
          refs
            .map(
              (r) =>
                '<tr>' +
                  '<td><div><strong>' + esc(r.referrer_host) + '</strong></div><div class="muted mono" style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(r.referrer) + '">' + esc(r.referrer) + '</div></td>' +
                  '<td class="num">' + fmtNum(r.sessions) + '</td>' +
                  '<td class="num" style="color:var(--bronze);font-weight:700;">' + fmtNum(r.book_clicks) + '</td>' +
                '</tr>',
            )
            .join('') +
          '</tbody></table>';
      }

      if (utm && utm.length) {
        $('utm-block').innerHTML =
          '<h3 style="margin:0 0 8px;font-size:13px;">UTM 推广活动</h3>' +
          '<table><thead><tr><th>Source / Medium / Campaign</th><th class="num">访问</th><th class="num">预约</th></tr></thead><tbody>' +
          utm
            .map(
              (u) =>
                '<tr><td class="mono">' + esc([u.utm_source, u.utm_medium, u.utm_campaign].filter(Boolean).join(' / ')) + '</td><td class="num">' + fmtNum(u.sessions) + '</td><td class="num">' + fmtNum(u.book_clicks) + '</td></tr>',
            )
            .join('') +
          '</tbody></table>';
      } else {
        $('utm-block').innerHTML = '';
      }
    }

    function renderLandingAndCities(landings, cities, devices) {
      $('landing-table').innerHTML =
        !landings || !landings.length
          ? '<div class="empty">暂无落地页数据</div>'
          : '<table><thead><tr><th>落地页路径</th><th class="num">进入次数</th><th class="num">预约</th></tr></thead><tbody>' +
            landings
              .map(
                (l) =>
                  '<tr><td class="mono">' + esc(l.landing_path) + '</td><td class="num">' + fmtNum(l.sessions) + '</td><td class="num" style="color:var(--bronze);font-weight:700;">' + fmtNum(l.book_clicks) + '</td></tr>',
              )
              .join('') +
            '</tbody></table>';

      const devLine = (devices || [])
        .map((d) => esc(d.device) + ': ' + fmtNum(d.sessions))
        .join(' · ');

      $('cities-table').innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;"><strong style="font-size:13px;">访客城市</strong><span class="muted">' + devLine + '</span></div>' +
        (!cities || !cities.length
          ? '<div class="empty">暂无城市数据</div>'
          : '<table><thead><tr><th>城市</th><th class="num">访客</th><th class="num">预约</th></tr></thead><tbody>' +
            cities
              .slice(0, 10)
              .map(
                (c) =>
                  '<tr><td>' + esc(c.city + (c.region ? ', ' + c.region : '')) + '</td><td class="num">' + fmtNum(c.visitors) + '</td><td class="num" style="color:var(--bronze);font-weight:700;">' + fmtNum(c.book_clicks) + '</td></tr>',
              )
              .join('') +
            '</tbody></table>');
    }

    function renderRecent(recent) {
      if (!recent || !recent.length) {
        $('recent-table').innerHTML = '<div class="empty">暂无实时动态</div>';
        return;
      }
      $('recent-table').innerHTML =
        '<table><thead><tr><th>时间 (PT)</th><th>动作</th><th>Section / 按钮</th><th>来源</th><th>城市 / 设备</th></tr></thead><tbody>' +
        recent
          .map((r) => {
            const [tLabel, tCls] = TYPE_LABELS[r.event_type] || [r.event_type, ''];
            const loc = [r.city, r.region].filter(Boolean).join(', ') || '—';
            return (
              '<tr>' +
                '<td class="mono muted">' + fmtTimePT(r.created_at) + '</td>' +
                '<td><span class="tag ' + tCls + '">' + esc(tLabel) + '</span></td>' +
                '<td><span class="muted">[' + esc(r.section || r.path) + ']</span> <strong>' + esc(r.label || r.path) + '</strong></td>' +
                '<td>' + esc(srcName(r.source)) + (r.referrer_host ? ' <span class="muted">(' + esc(r.referrer_host) + ')</span>' : '') + '</td>' +
                '<td class="muted">' + esc(loc) + ' · ' + esc(r.device) + '</td>' +
              '</tr>'
            );
          })
          .join('') +
        '</tbody></table>';
    }

    function renderDigests(digests) {
      if (!digests || !digests.length) {
        $('digests-list').innerHTML = '<div class="empty">还没有生成过周报。每周一上午会自动生成，或点击右上角按钮立即生成。</div>';
        return;
      }
      $('digests-list').innerHTML = digests
        .map(
          (d, i) =>
            '<details ' + (i === 0 ? 'open' : '') + ' style="margin-bottom:10px;border:1px solid var(--border);border-radius:10px;padding:10px 14px;background:#fff;">' +
              '<summary style="cursor:pointer;font-weight:600;font-size:13px;display:flex;justify-content:space-between;align-items:center;"><span>周报：' + esc(d.week_start) + ' → ' + esc(d.week_end) + (d.emailed ? ' <span class="badge up">已发邮件</span>' : '') + '</span><button type="button" class="btn btn-ghost copy-digest-btn" data-idx="' + i + '" style="padding:4px 10px;font-size:11px;">复制文字</button></summary>' +
              '<pre class="digest-pre" style="margin-top:10px;">' + esc(d.summary_md) + '</pre>' +
            '</details>',
        )
        .join('');
    }

    // Event bindings
    $('login-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const tok = $('token-input').value.trim();
      if (!tok) return;
      state.token = tok;
      localStorage.setItem(TOKEN_KEY, tok);
      $('login-err').textContent = '';
      loadData();
    });

    $('logout-btn').addEventListener('click', () => {
      localStorage.removeItem(TOKEN_KEY);
      state.token = '';
      $('app-view').classList.add('hidden');
      $('login-view').classList.remove('hidden');
    });

    $('refresh-btn').addEventListener('click', loadData);

    $('range-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-range]');
      if (!btn) return;
      state.range = btn.dataset.range;
      $('range-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      loadData();
    });

    $('chart-mode').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.chartMode = btn.dataset.mode;
      $('chart-mode').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.data) renderChart(state.data.daily);
    });

    $('btn-filters').addEventListener('click', (e) => {
      const pill = e.target.closest('button[data-filter]');
      if (!pill) return;
      state.btnFilter = pill.dataset.filter;
      $('btn-filters').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === pill));
      if (state.data) renderButtons(state.data.buttons);
    });

    $('btn-search').addEventListener('input', (e) => {
      state.btnQuery = e.target.value;
      if (state.data) renderButtons(state.data.buttons);
    });

    $('digests-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('.copy-digest-btn');
      if (!btn || !state.data?.digests) return;
      e.preventDefault();
      e.stopPropagation();
      const item = state.data.digests[Number(btn.dataset.idx)];
      if (!item) return;
      try {
        await navigator.clipboard.writeText(item.summary_md);
        btn.textContent = '已复制 ✓';
        setTimeout(() => (btn.textContent = '复制文字'), 1800);
      } catch {}
    });

    $('gen-weekly-btn').addEventListener('click', async () => {
      const btn = $('gen-weekly-btn');
      btn.disabled = true;
      btn.textContent = '生成中...';
      try {
        await apiFetch('/api/weekly/generate', { method: 'POST' });
        await loadData();
      } catch (err) {
        alert('生成失败：' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = '立即生成一份 7 天周报';
      }
    });

    // Tooltip for chart
    const wtt = $('tooltip');
    document.addEventListener('mousemove', (e) => {
      const hit = e.target.closest && e.target.closest('.w-hit');
      if (!hit) { wtt.classList.remove('show'); return; }
      try {
        const d = JSON.parse(hit.dataset.tip);
        wtt.innerHTML = '<div class="tt-d">' + esc(d.day) + '</div><div>' + esc(d.a) + '</div><div>' + esc(d.b) + '</div><div>' + esc(d.c) + '</div>';
        wtt.classList.add('show');
        wtt.style.left = Math.min(window.innerWidth - 190, e.clientX + 12) + 'px';
        wtt.style.top = Math.max(10, e.clientY - 80) + 'px';
      } catch {}
    });

    // Boot: support ?token=... one-tap bookmark or saved localStorage token
    (function init() {
      const sp = new URLSearchParams(location.search);
      const urlTok = sp.get('token');
      if (urlTok) {
        localStorage.setItem(TOKEN_KEY, urlTok);
        history.replaceState({}, '', location.pathname);
      }
      const saved = localStorage.getItem(TOKEN_KEY);
      if (saved) {
        state.token = saved;
        loadData();
      }
    })();
  </script>
</body>
</html>`;
}
