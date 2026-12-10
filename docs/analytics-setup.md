# Forest Spa 网站数据后台与报告配置指南

这套方案把网站数据分析拆成了 **3 层互补工具**，不再只依赖难用的 Google Analytics 后台：

| 工具 | 解决什么问题 | 费用 | 查看方式 |
|---|---|---|---|
| **1. 本地综合网页看板 (`npm run report`)** | 整合 **GA4（官网/Fresha拆分）+ Google Search Console（搜什么词找到你）+ 自有实时后台**，并自动生成中文 Markdown 简报 | 免费 | **现在立即可用**：终端跑 `npm run report` 自动在浏览器打开 |
| **2. Microsoft Clarity** | **真实用户点击热力图、滚动深度热力图、手机/电脑操作录屏**，一眼看出客人在哪个按钮或 Section 卡住 | 永久免费 | 官网 clarity.microsoft.com（或从后台右上角一键跳转） |
| **3. 自建 Cloudflare 实时后台 (`analytics-worker/`)** | **完全自有、实时不延迟、不怕广告屏蔽**：每天点击趋势、每个 Section 到达率、每个按钮/Tab/FAQ/地图点击、精确 Referrer 跳转网址、城市分布、实时访客流 + **每周一自动中文周报/邮件** | Cloudflare 免费额度（每天 10 万次请求） | 手机/电脑随时打开你的私人后台网址（密码保护） |

---

## 一、立刻查看本地综合报告（已配好，0 额外步骤）

你本地 `.env` 里已经有 GA4 和 Search Console 凭证，直接运行即可在浏览器打开交互式看板：

```bash
npm run report        # 默认看近 14 天，自动打开浏览器
npm run report:7d     # 看近 7 天（周报）
npm run report:30d    # 看近 30 天（月报）
```

报告文件保存在 `reports/` 目录（已加入 `.gitignore`，不会提交到 GitHub）：
- `reports/latest.html` — 交互式网页看板
- `reports/weekly-digest-YYYY-MM-DD.md` — 简明中文数据简报

---

## 二、开启 Microsoft Clarity 免费热力图 & 录屏（2 分钟）

1. 打开 [clarity.microsoft.com](https://clarity.microsoft.com/)，用 Microsoft / Google 账号免费登录。
2. 点击 **Add new project** → 填写 `Forest Spa` 和 `https://www.forestspamassage.com`。
3. 复制生成的 **Project ID**（一串约 10 位字母数字，例如 `p8x9a2b3c4`）。
4. 把它配置到两处：
   - **GitHub 仓库** → Settings → Secrets and variables → Actions → 新增 Secret：`PUBLIC_CLARITY_ID` = 你的 Project ID
   - **本地 `.env`** → 加上 `PUBLIC_CLARITY_ID=你的ProjectID`
5. 推送上线后几分钟内，Clarity 就会开始录制热力图和真实访客回放！我们的埋点还会自动把 `book_click`、`phone_call`、`directions_click` 和 `traffic_source` 标进 Clarity，让你能直接筛选「点了预约的人」或「从 Yelp / Instagram 来的人」看回放。

---

## 三、部署手机随时看的自有实时后台 + 自动周一中文周报（5 分钟）

代码全部在 `analytics-worker/` 里，使用 Cloudflare Workers + D1 免费版：

```bash
cd analytics-worker

# 1. 登录 Cloudflare（没有账号可免费注册）
npx wrangler login

# 2. 创建免费 D1 数据库
npx wrangler d1 create forest-spa-analytics
# → 把终端打印出的 database_id 填进 analytics-worker/wrangler.toml

# 3. 初始化数据库表
npx wrangler d1 execute forest-spa-analytics --remote --file=./schema.sql

# 4. 设置你的私人后台登录密码（自己定一个强密码）
npx wrangler secret put DASHBOARD_TOKEN

# 5.（可选）每周一早上自动发中文周报到你邮箱：
#    去 resend.com 免费拿一个 API Key，在 wrangler.toml 填 REPORT_EMAIL_TO="你的邮箱"
npx wrangler secret put RESEND_API_KEY

# 6. 发布上线！
npx wrangler deploy
```

发布成功后会得到一个专属网址，例如：`https://forest-spa-analytics.<你的子域名>.workers.dev`：
1. **手机/电脑看后台**：打开这个网址，输入你设置的 `DASHBOARD_TOKEN` 即可（也可以把 `https://...workers.dev/?token=你的密码` 添加到 iPhone 主屏幕一键打开）。
2. **让官网把点击发给这个后台**：
   - 在 **GitHub 仓库 Secrets** 新增：`PUBLIC_ANALYTICS_ENDPOINT` = `https://forest-spa-analytics.<你的子域名>.workers.dev/collect`
   - 在 **本地 `.env`** 新增：
     ```env
     PUBLIC_ANALYTICS_ENDPOINT=https://forest-spa-analytics.<你的子域名>.workers.dev/collect
     ANALYTICS_DASHBOARD_TOKEN=你设置的密码
     ```
   - 如果配置了 Clarity，也可以把 Clarity ID 填到 `analytics-worker/wrangler.toml` 的 `CLARITY_PROJECT_ID`，线上后台右上角就会出现一键跳转热力图的按钮。

---

## 四、实用小技巧

- **屏蔽自己点网站产生的统计**：在你自己的手机和电脑浏览器打开一次 `https://www.forestspamassage.com/?notrack=1`（恢复统计用 `?notrack=0`）。之后你浏览和测试网站不会污染 Clarity、GA4 或自有后台的数据。
- **GA4 自定义维度（可选）**：如果你想在 GA4 里也按 Section 和按钮拆分，进入 GA4 管理 → 自定义定义 → 创建 4 个「事件范围」自定义维度：`cta_location`、`section`、`click_type`、`click_label`。如果不配也没关系，自有 Cloudflare 后台完全不依赖这些配置，开箱即看全部细分。
- **给对外链接加 UTM（强烈建议）**：
  - Google Maps (GBP) 官网链接：`https://www.forestspamassage.com/?utm_source=gbp&utm_medium=organic`
  - Instagram 主页链接：`https://www.forestspamassage.com/?utm_source=instagram&utm_medium=bio`
  - Yelp 官网链接：`https://www.forestspamassage.com/?utm_source=yelp&utm_medium=listing`
  加上后，就算浏览器隐藏 Referrer，后台也能 100% 准确区分 Google Maps、Instagram 和 Yelp 各自带来了多少预约点击！
