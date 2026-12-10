/**
 * Automated weekly Chinese digest generator & optional email sender (Resend).
 */

import { getFullStats } from './queries.js';

function pctDelta(cur, prev) {
  if (!prev) return cur > 0 ? '新增' : '持平';
  const pct = ((cur - prev) / prev) * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Generate, persist, and optionally email the 7-day Chinese digest. */
export async function generateWeeklyDigest(env) {
  const stats = await getFullStats(env.DB, '7');
  const cur = stats.summary.current;
  const prev = stats.summary.previous;
  const { start, end } = stats.window.current;

  const bookRate = cur.sessions > 0 ? ((cur.book_sessions / cur.sessions) * 100).toFixed(1) : '0.0';
  const mobilePct = cur.sessions > 0 ? ((cur.mobile_sessions / cur.sessions) * 100).toFixed(0) : '0';

  const topSources = stats.sources
    .slice(0, 5)
    .map(
      (s, i) =>
        `${i + 1}. **${s.source}** — ${s.sessions} 次访问 · ${s.book_clicks} 次预约点击 (转化率 ${s.book_rate}%)`,
    )
    .join('\n');

  const topButtons = stats.buttons
    .slice(0, 8)
    .map(
      (b, i) =>
        `${i + 1}. \`[${b.section}]\` **${b.label}** (${b.event_type}) — ${b.clicks} 次点击`,
    )
    .join('\n');

  const topSections = stats.sections
    .filter((s) => s.reached_sessions > 0 || s.total_clicks > 0)
    .slice(0, 8)
    .map(
      (s) =>
        `- **${s.section}**：触达 ${s.reached_sessions} 人次 (${s.reach_pct}%) · 点击 ${s.total_clicks} 次 (预约 ${s.book_clicks} 次)`,
    )
    .join('\n');

  const summaryMd = [
    `# Forest Spa 网站数据周报 (${start} → ${end})`,
    '',
    '## 一、核心指标（对比前 7 天）',
    `- **页面浏览量 (PV)**：${cur.pageviews} (${pctDelta(cur.pageviews, prev.pageviews)})`,
    `- **独立访客 (UV)**：${cur.visitors} (${pctDelta(cur.visitors, prev.visitors)})`,
    `- **预约按钮点击 (Book)**：${cur.book_clicks} 次 (${pctDelta(cur.book_clicks, prev.book_clicks)}) · 访客预约点击率 **${bookRate}%**`,
    `- **电话点击 (Call)**：${cur.phone_calls} 次 (${pctDelta(cur.phone_calls, prev.phone_calls)})`,
    `- **地图导航点击**：${cur.directions_clicks} 次`,
    `- **全站有效按钮/链接点击**：${cur.total_clicks} 次 · 手机访客占比 **${mobilePct}%**`,
    '',
    '## 二、主要跳转来源 Top 5',
    topSources || '（本周暂无来源数据）',
    '',
    '## 三、点击最多的按钮 / 服务 Top 8',
    topButtons || '（本周暂无按钮点击）',
    '',
    '## 四、页面 Section 浏览到达率 & 点击',
    topSections || '（本周暂无 Section 数据）',
  ].join('\n');

  let emailed = 0;
  let emailError = null;
  if (env.RESEND_API_KEY && env.REPORT_EMAIL_TO) {
    try {
      const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif; max-width: 640px; margin: 0 auto; color: #2E2E2B; background: #FAF7F2; padding: 24px; border-radius: 12px;">
          <h2 style="margin:0 0 8px; color: #6B5C35;">Forest Spa 网站数据周报</h2>
          <p style="margin:0 0 20px; color: #6E6A60; font-size: 13px;">周期：${escapeHtml(start)} → ${escapeHtml(end)}（太平洋时间）</p>
          <table style="width:100%; border-collapse: collapse; margin-bottom: 20px; background: #fff; border-radius: 8px; overflow: hidden;">
            <tr>
              <td style="padding:12px; border:1px solid #EAE2D6;"><strong>页面浏览</strong><br><span style="font-size:20px;">${cur.pageviews}</span> <small style="color:#6B5C35;">(${pctDelta(cur.pageviews, prev.pageviews)})</small></td>
              <td style="padding:12px; border:1px solid #EAE2D6;"><strong>独立访客</strong><br><span style="font-size:20px;">${cur.visitors}</span> <small style="color:#6B5C35;">(${pctDelta(cur.visitors, prev.visitors)})</small></td>
            </tr>
            <tr>
              <td style="padding:12px; border:1px solid #EAE2D6;"><strong>预约点击</strong><br><span style="font-size:20px; color:#6B5C35;">${cur.book_clicks}</span> <small>(${bookRate}% 转化)</small></td>
              <td style="padding:12px; border:1px solid #EAE2D6;"><strong>电话 / 导航</strong><br><span style="font-size:20px;">${cur.phone_calls} / ${cur.directions_clicks}</span></td>
            </tr>
          </table>
          <h3 style="margin:18px 0 8px; font-size:15px;">主要跳转来源</h3>
          <ul style="padding-left:18px; line-height:1.7; font-size:14px;">
            ${stats.sources
              .slice(0, 6)
              .map(
                (s) =>
                  `<li><strong>${escapeHtml(s.source)}</strong>：${s.sessions} 访问 · ${s.book_clicks} 预约点击 (${s.book_rate}%)</li>`,
              )
              .join('') || '<li>暂无数据</li>'}
          </ul>
          <h3 style="margin:18px 0 8px; font-size:15px;">热门按钮点击</h3>
          <ul style="padding-left:18px; line-height:1.7; font-size:14px;">
            ${stats.buttons
              .slice(0, 8)
              .map(
                (b) =>
                  `<li><code>[${escapeHtml(b.section)}]</code> <strong>${escapeHtml(b.label)}</strong> — ${b.clicks} 次</li>`,
              )
              .join('') || '<li>暂无数据</li>'}
          </ul>
          <p style="margin-top:24px; font-size:12px; color:#6E6A60;">
            打开实时后台查看完整图表、实时点击流与每日趋势。
          </p>
        </div>
      `;

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: env.REPORT_EMAIL_FROM || 'Forest Spa Analytics <onboarding@resend.dev>',
          to: env.REPORT_EMAIL_TO.split(',').map((s) => s.trim()).filter(Boolean),
          subject: `Forest Spa 周报 (${start} ~ ${end})：${cur.visitors} 访客 · ${cur.book_clicks} 预约点击`,
          html,
        }),
      });
      if (res.ok) emailed = 1;
      else emailError = await res.text();
    } catch (err) {
      emailError = err instanceof Error ? err.message : String(err);
    }
  }

  await env.DB.prepare(
    `INSERT INTO weekly_digests (week_start, week_end, created_at, summary_md, metrics_json, emailed)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(week_start) DO UPDATE SET
       week_end = excluded.week_end,
       created_at = excluded.created_at,
       summary_md = excluded.summary_md,
       metrics_json = excluded.metrics_json,
       emailed = excluded.emailed`,
  )
    .bind(
      start,
      end,
      new Date().toISOString(),
      summaryMd,
      JSON.stringify({ current: cur, previous: prev }),
      emailed,
    )
    .run();

  return { start, end, emailed: emailed === 1, emailError, summary_md: summaryMd };
}
