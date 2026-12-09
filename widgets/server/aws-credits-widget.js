// AWS Credits 小组件 — 优化版（Egern generic）
// v11 2026-12-07：小号柱状图卡保持 132 宽、左右居中，标题 13→15、到期日 11→10
// 布局结构与原版一致，仅做视觉优化：玻璃态卡片 + 环境光渐变 + 渐变进度条/柱状图 + 缓存降级
// 原版：https://raw.githubusercontent.com/pronounAI/Egern/main/widgets/server/aws-credits-widget.js
// 规范：先读 egern-widget-spec.md — 仅用 widget/stack/text/image/spacer/date，禁 HTML 标签与原生模糊滤镜，SVG 全单引号
//
// == 使用前准备：API_URL 和 API_TOKEN（只需做一次）==
// 不直接连 AWS，需一台装了余额接口的 EC2（端口 8787）。填在「小组件」的 Env 里，只填脚本 Env 没用：
//   API_URL = http://<你的服务器地址>:8787   // 建议 Tailscale 内网 IP
//   API_TOKEN = <从 /etc/aws-credits-agent.env 取出，勿外泄>
// 验证：加到主屏幕等刷新（约 30 分钟）或删掉重加；401 / API error = 服务器没起或手机没连上同网络。

export default async function(ctx) {
  const apiUrl = (ctx.env.API_URL || '').replace(/\/$/, '');
  const token = ctx.env.API_TOKEN || '';
  const family = ctx.widgetFamily || 'systemMedium';
  const isLock = String(family).startsWith('accessory');
  const CACHE_KEY = 'aws-credits-cache-v1';

  const money = (v) => Number(v || 0).toFixed(2);
  const pad = (n) => String(n).padStart(2, '0');
  const clampPct = (v) => Math.max(0, Math.min(100, Number(v) || 0));

  // UTC 时间转 UTC+8
  const fmtTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    d.setUTCHours(d.getUTCHours() + 8);
    return pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' +
      pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  };

  // ---------- 颜色：深浅自适应 ----------
  // v4：背景改浅米白纯色，不用渐变。浅色 #F5F1E8（原版米白），深色 #0B0D12 纯色
  const BG = { light: '#F5F1E8', dark: '#0B0D12' };
  const TITLE = { light: '#4A5A70', dark: '#D5E2F1' };
  const AMOUNT = { light: '#16283F', dark: '#FFFFFF' };
  const MUTED = { light: '#5F6F84', dark: '#A9BDD4' };
  const DIM = { light: '#8A97A8', dark: '#8DA5C1' };
  const WARN = { light: '#C93A2E', dark: '#FF9A8A' };
  const DIVIDER = { light: '#CBD2DC', dark: '#36598C' };
  const RED = '#FF3B30';
  const ACCENT = '#FF9900'; // AWS 橙，仅用于 smile / 到期警示点缀

  // ---------- 玻璃态卡片（规范配方，浅色下加白提亮） ----------
  // v4：支持 opts.height 显式高度。Egern 里嵌套 stack 不会像 HTML flex 那样自动撑高，
  // 必须给卡片/行显式高度，否则第二行会叠到第一行上（见中号实测重叠）。
  function createGlassCard(children, opts = {}) {
    const card = {
      type: 'stack',
      direction: opts.direction || 'column',
      alignItems: opts.alignItems || 'start',
      gap: opts.gap ?? 6,
      padding: opts.padding ?? 12,
      flex: opts.flex,
      borderRadius: opts.borderRadius ?? 16,
      borderWidth: 1,
      borderColor: { light: '#FFFFFFD9', dark: '#FFFFFF26' },
      backgroundGradient: {
        type: 'linear',
        colors: [
          { light: '#FFFFFFA6', dark: '#FFFFFF24' },
          { light: '#FFFFFF59', dark: '#FFFFFF08' }
        ],
        stops: [0, 1],
        startPoint: { x: 0, y: 0 },
        endPoint: { x: 1, y: 1 }
      },
      shadowColor: '#00000033',
      shadowRadius: 8,
      shadowOffset: { x: 0, y: 4 },
      children
    };
    if (opts.height !== undefined) card.height = opts.height;
    return card;
  }

  // ---------- 通用文字：family 必须同时给 size（规范硬约束） ----------
  const txt = (text, size, weight, color, extra, family) =>
    Object.assign({
      type: 'text',
      text: String(text),
      font: family ? { size, weight, family } : { size, weight },
      textColor: color,
      maxLines: 1,
      minScale: 0.5
    }, extra || {});

  const shortName = (desc, id) => {
    const d = String(desc || '');
    if (/Free Tier/i.test(d)) return 'Free Tier';
    if (/Lambda/i.test(d)) return 'Lambda';
    if (/Bedrock/i.test(d)) return 'Bedrock';
    if (/Budgets/i.test(d)) return 'Budgets';
    if (/Aurora|RDS/i.test(d)) return 'Aurora / RDS';
    if (/DynamoDB/i.test(d)) return 'DynamoDB';
    return d.slice(0, 20) || String(id || '');
  };

  const BAR_COLORS = [
    'rgb(46,158,107)', 'rgb(56,189,248)', 'rgb(168,85,247)',
    'rgb(245,158,11)', 'rgb(20,184,166)', 'rgb(244,63,94)'
  ];
  const BAR_HEX = ['#2E9E6B', '#38BDF8', '#A855F7', '#F59E0B', '#14B8A6', '#F43F5E'];
  const BAR_TRACK = 'rgb(138,151,168)';

  // ---------- 柱状图：每根加纵向渐变 + 更圆的顶角 ----------
  // v9：柱宽系数可调，默认 0.62；大号传 0.62×5/6，柱宽缩小 1/6，小号不受影响
  const barChartSVG = (w, h, values, barWFactor = 0.62) => {
    const n = values.length || 1;
    const slot = w / n;
    const barW = Math.max(4, Math.round(slot * barWFactor));
    let defs = '<defs>';
    values.forEach((v, i) => {
      defs += "<linearGradient id='bg" + i + "' x1='0' y1='0' x2='0' y2='1'>" +
        "<stop offset='0%' stop-color='" + v.color + "' stop-opacity='1'/>" +
        "<stop offset='100%' stop-color='" + v.color + "' stop-opacity='0.72'/>" +
        '</linearGradient>';
    });
    defs += '</defs>';
    let s = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 " + w + ' ' + h +
      "' width='" + w + "' height='" + h + "'>" + defs;
    s += "<rect x='0' y='" + (h - 2) + "' width='" + w + "' height='2' rx='1' fill='" +
      BAR_TRACK + "' fill-opacity='0.28'/>";
    values.forEach((v, i) => {
      const pct = clampPct(v.pct);
      const barH = Math.max(pct > 0 ? 2 : 0, Math.round((h - 4) * pct / 100));
      const x = Math.round(i * slot + (slot - barW) / 2);
      s += "<rect x='" + x + "' y='" + (h - 2 - barH) + "' width='" + barW +
        "' height='" + barH + "' rx='3' fill='url(#bg" + i + ")'/>";
    });
    return s + '</svg>';
  };

  const chartImage = (w, h, values, barWFactor) => ({
    type: 'image',
    src: 'data:image/svg+xml,' + encodeURIComponent(barChartSVG(w, h, values, barWFactor)),
    width: w, height: h, resizeMode: 'contain'
  });

  const creditBars = () => credits.map((c, i) => {
    const ci = Number(c.initial || 0);
    const cr = Number(c.remaining || 0);
    return { pct: ci > 0 ? cr / ci * 100 : 0, color: BAR_COLORS[i % BAR_COLORS.length] };
  });

  const awsSmile = {
    type: 'image',
    src: 'data:image/svg+xml,' + encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 9'>" +
      "<path d='M2 2 Q19 13 38 2' fill='none' stroke='#FF9900' stroke-width='2.5' stroke-linecap='round'/>" +
      '</svg>'
    ),
    width: 34, height: 8, resizeMode: 'contain'
  };

  // ---------- 进度条：轨道更淡，填充改青→蓝渐变；w/h 可调，默认 120×8 ----------
  const progressBarSVG = (percent, w = 120, h = 8) => {
    const p = clampPct(percent);
    const fillWidth = Math.round(w * p / 100);
    const svg =
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 " + w + ' ' + h + "' width='" + w +
      "' height='" + h + "'>" +
      "<defs><linearGradient id='pg' x1='0' y1='0' x2='1' y2='0'>" +
      "<stop offset='0%' stop-color='#20D6B3' stop-opacity='1'/>" +
      "<stop offset='100%' stop-color='#38BDF8' stop-opacity='1'/>" +
      '</linearGradient></defs>' +
      "<rect x='0' y='0' width='" + w + "' height='" + h + "' rx='" + Math.round(h / 2) +
      "' fill='#8A97A8' fill-opacity='0.32'/>" +
      (fillWidth > 0
        ? "<rect x='0' y='0' width='" + fillWidth + "' height='" + h + "' rx='" +
          Math.round(h / 2) + "' fill='url(#pg)'/>"
        : '') +
      '</svg>';
    return {
      type: 'image',
      src: 'data:image/svg+xml,' + encodeURIComponent(svg),
      width: w, height: h, resizeMode: 'contain'
    };
  };

  // ---------- 拉取 + 缓存降级：失败用上次成功数据，标缓存 ----------
  let data = null;
  let error = '';
  let isStale = false;
  let cached = null;
  try { cached = ctx.storage.getJSON(CACHE_KEY); } catch (e) { cached = null; }

  if (!apiUrl || !token) {
    error = 'Missing API_URL / API_TOKEN';
    if (cached) { data = cached; isStale = true; error = ''; }
  } else {
    try {
      const resp = await ctx.http.get(apiUrl + '/api/v1/summary', {
        headers: { 'Authorization': 'Bearer ' + token },
        timeout: 10000
      });
      if (resp.status !== 200) {
        if (cached) { data = cached; isStale = true; }
        else error = 'API error: HTTP ' + resp.status;
      } else {
        data = await resp.json();
        try { ctx.storage.setJSON(CACHE_KEY, data); } catch (e) { /* 缓存失败不阻塞渲染 */ }
      }
    } catch (e) {
      if (cached) { data = cached; isStale = true; }
      else error = 'API request failed: ' + String(e).slice(0, 40);
    }
  }

  // ---------- 根容器：v4 背景一律浅米白纯色，不用渐变；锁屏同样纯色 ----------
  const base = {
    type: 'widget',
    padding: isLock ? 0 : 12,
    gap: 8,
    backgroundColor: BG,
    refreshAfter: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    children: []
  };

  // ---------- 错误态：修掉原版 txt 参数错位，包一层玻璃卡 ----------
  if (error || !data) {
    const errChildren = [
      txt('AWS Credits', 14, 'bold', TITLE),
      txt(error || 'No data', 13, 'bold', RED),
      txt('Check API_URL / API_TOKEN in the widget env', 11, 'regular', MUTED)
    ];
    base.children = isLock ? errChildren : [createGlassCard(errChildren, { padding: 14, gap: 6 })];
    return base;
  }

  // ---------- 解析数据（与原版一致） ----------
  const totals = data.totals_by_currency || {};
  const cur = Object.keys(totals)[0] || 'USD';
  const t = totals[cur] || {
    initial: '0', remaining: '0', estimated_remaining: '0', used_by_balance_difference: '0'
  };
  const remaining = Number(t.remaining || 0);
  const initial = Number(t.initial || 0);
  const pct = initial > 0 ? remaining / initial * 100 : 0;
  const pctText = Math.round(pct) + '%';
  const days = (data.min_days_to_expiry !== undefined && data.min_days_to_expiry !== null)
    ? data.min_days_to_expiry : null;
  const expiry = (data.credits || [])
    .filter(x => x.end_date)
    .sort((a, b) => String(a.end_date).localeCompare(String(b.end_date)))[0];
  const endDate = expiry ? String(expiry.end_date).slice(0, 10) : (data.earliest_end_date || '');
  const expiryText = days === null ? '到期日未提供'
    : days < 0 ? '已过期 ' + (-days) + ' 天'
    : days === 0 ? '今天到期' : '还有 ' + days + ' 天到期';
  const expiryColor = (days !== null && days <= 7) ? WARN : MUTED;
  const updated = fmtTime(data.captured_at);
  const updatedText = (isStale ? '缓存 · ' : 'Updated ') + updated;
  const credits = (data.credits || []).slice(0, 6);

  // ================================
  // 小号 v11：标题/余额/副标题/到期日全部裸露在外，只把柱状图包进玻璃卡
  //  卡片居中：卡宽保持 132（图 112 + padding 10×2）不变，左右各放一个弹性 spacer，
  //  两边剩余宽度相等，卡到小组件左右边缘的宽度一致。标题 13→15，到期日 11→10。
  // ================================
  if (family === 'systemSmall') {
    base.padding = 10;
    base.gap = 6;
    base.children = [
      { type: 'spacer' },
      txt('AWS Credits', 15, 'bold', TITLE),
      txt(money(remaining) + ' ' + cur, 22, 'bold', AMOUNT, { minScale: 0.7 }, 'Menlo'),
      txt('Remaining balance · ' + pctText, 10, 'regular', MUTED),
      {
        type: 'stack', direction: 'row', alignItems: 'center',
        children: [
          { type: 'spacer' },
          createGlassCard([chartImage(112, 44, creditBars())],
            { padding: 10, gap: 0, alignItems: 'center' }),
          { type: 'spacer' }
        ]
      },
      txt(expiryText + (endDate ? ' · ' + endDate : ''), 8, 'semibold', expiryColor),
      { type: 'spacer' }
    ];
    return base;
  }

  // ================================
  // 大号 v9：在 v8 基础上只改两处，其他保持不变
  //  1) 底部到期日 11→12、Updated 9→10，各增大一号；底部高约 16→17，总高约 363pt，仍 ≤364pt。
  //  2) 柱状图每根柱宽缩小原来的 1/6：柱宽系数 0.62→0.62×5/6≈0.517，
  //     柱宽 31→26（301/6≈50.2 的槽位，柱居中，柱间距随之变宽）。只传给大号，
  //     小号仍用默认 0.62，柱宽不变。
  // ================================
  if (family === 'systemLarge' || family === 'systemExtraLarge') {
    base.padding = [20, 10, 20, 10];
    base.gap = 8;
    const heroCard = createGlassCard([
      txt('AWS Credits', 12, 'bold', TITLE),
      txt(money(remaining) + ' ' + cur, 24, 'bold', AMOUNT, { minScale: 0.7 }, 'Menlo'),
      chartImage(301, 48, creditBars(), 0.62 * 5 / 6)
    ], { padding: 8, gap: 6, height: 116 });

    const listRows = credits.map((c, i) => {
      const ci = Number(c.initial || 0);
      const cr = Number(c.remaining || 0);
      const cp = ci > 0 ? cr / ci * 100 : 0;
      return {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 8, height: 18,
        children: [
          {
            type: 'stack', width: 8, height: 8,
            backgroundColor: BAR_HEX[i % BAR_HEX.length], borderRadius: 4, children: []
          },
          txt(shortName(c.description, c.credit_id) + ' · ' + Math.round(cp) + '%',
            12, 'regular', TITLE, { flex: 1 }),
          txt(money(cr), 12, 'semibold', AMOUNT, { minScale: 0.8 }, 'Menlo')
        ]
      };
    });
    const listCard = createGlassCard(listRows, { padding: 12, gap: 8, height: 174 });

    base.children = [
      heroCard,
      listCard,
      {
        type: 'stack', direction: 'row', alignItems: 'center',
        children: [
          txt(endDate + ' · ' + expiryText, 12, 'semibold', AMOUNT, { flex: 1 }),
          txt(updatedText, 10, 'regular', DIM)
        ]
      }
    ];
    return base;
  }

  // ================================
  // 锁屏：按规范保持不变，不加渐变/阴影/玻璃
  // ================================
  if (family === 'accessoryCircular') {
    base.children = [
      txt(money(remaining).split('.')[0], 20, 'bold', AMOUNT),
      txt(cur, 9, 'regular', MUTED)
    ];
    return base;
  }
  if (family === 'accessoryRectangular' || family === 'accessoryInline') {
    base.children = [
      txt(money(remaining) + ' ' + cur, 20, 'bold', AMOUNT),
      txt(expiryText, 11, 'regular', MUTED)
    ];
    return base;
  }

  // ================================
  // 中号（默认）：header / 合成卡 / footer
  // ================================
  const headerChildren = [
    {
      type: 'stack', direction: 'column', width: 38, gap: 0,
      children: [txt('aws', 23, 'bold', AMOUNT), awsSmile]
    },
    {
      type: 'stack', width: 1, height: 22,
      backgroundColor: DIVIDER, children: []
    },
    txt('AWS Credits', 15, 'bold', TITLE),
    { type: 'spacer' }
  ];
  if (isStale) headerChildren.push(txt('缓存', 10, 'semibold', WARN));
  // v6：去掉右上角刷新图标，其他保持不变
  const header = {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 8, children: headerChildren
  };

  // ================================
  // 中号 v5：玻璃态卡片缩小 2/6（×2/3），里面内容按比例缩
  // 卡 112→75，padding 12→8；hero 行 38→25，金额 32→21，右侧列 120→80，
  // 进度条 120×8→80×5，百分比 18→12；三列行 38→25，标签 11→8（取整下限，再小没法读），
  // 数值 20→13，竖线 38→25；中间 spacer 8→5。
  // 卡高 75 = 25 + 5 + 25 + 8×2（留 4pt 余量），不再叠。
  // 标题和到期日放大：标题 13→15（aws 21→23），到期日 11→13，Updated 9→10。
  // 到期日对齐：实测里底部日历图标半截贴在小组件左边缘，标题 “aws” 却离边缘 14pt，
  // 两边不在一条线上。改掉日历图标，让到期日文字本身成为 footer 最左边的元素，
  // 根左右 padding 改 14，到期日文字和标题 “aws” 都从小组件边缘 14pt 起，左右对齐。
  // ================================
  const hero = {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 4, height: 25,
    children: [
      txt(money(remaining) + ' ' + cur, 21, 'bold', AMOUNT,
        { flex: 1, minScale: 0.65 }, 'Menlo'),
      {
        type: 'stack', direction: 'column', width: 80, gap: 3,
        children: [
          progressBarSVG(pct, 80, 5),
          txt(Math.round(pct) + '% 剩余', 12, 'bold', TITLE)
        ]
      }
    ]
  };

  const verticalLine = {
    type: 'stack', width: 1, height: 25, backgroundColor: DIVIDER, children: []
  };
  const metricColumn = (label, value) => ({
    type: 'stack', direction: 'column', flex: 1, gap: 2, alignItems: 'start',
    children: [
      txt(label, 8, 'medium', TITLE),
      txt(value, 13, 'bold', AMOUNT, { minScale: 0.7 }, 'Menlo')
    ]
  });
  const metricsRow = {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 6, height: 25,
    children: [
      metricColumn('初始', money(initial)),
      verticalLine,
      metricColumn('已用', money(t.used_by_balance_difference)),
      verticalLine,
      metricColumn('预计', money(t.estimated_remaining))
    ]
  };
  const mergedCard = createGlassCard(
    [hero, { type: 'spacer', length: 5 }, metricsRow],
    { padding: 8, gap: 0, height: 75 }
  );

  // v6：到期日 13→12（缩小一号），其他保持不变
  const footer = {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 6,
    children: [
      txt(
        (days === null ? '到期日未提供'
          : days < 0 ? '已过期 ' + (-days) + ' 天'
          : days === 0 ? '今天到期' : days + '天后到期') +
        (endDate ? ' · ' + endDate : ''),
        12, 'semibold', AMOUNT, { flex: 1, minScale: 0.65 }
      ),
      txt(updatedText, 10, 'regular', DIM, { minScale: 0.7 })
    ]
  };

  // 中号 v5：根左右 padding 12→14，标题/到期日都从边缘 14pt 起，对齐
  base.padding = [10, 14, 10, 14];
  base.children = [header, mergedCard, footer];
  return base;
}
