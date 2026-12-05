// AWS Credits 小组件（Egern 通用脚本）
// 显示 AWS 抵扣金余额：总额、每笔余额、到期日。深浅模式自动跟随手机。
// 文档：https://egernapp.com/docs/configuration/widgets/
// 柱状图：每笔余额一根竖条，高度 = 剩余百分比，左到右与图例同序；
// 柱子是透明底 SVG，不带文字，所以深浅模式切换不受影响。
// 颜色：浅色背景 #F5F1E8（米白），深色背景 #172438。
//
// == 使用前准备：API_URL 和 API_TOKEN（只需做一次）==
// 这个小组件不直接连 AWS，需要一台装了余额接口的 EC2 服务器。
// 先在你的 EC2 上部署好接口服务，再按下面两步拿到地址和 Token。
// 还没有接口？问 AI 如何在 EC2 上部署接口、拿到 Token 和 URL，再填进 Egern 小组件的 Env 里。
// 另有现成的《AWS Credits 接口部署提示词》，直接发给 AI 就能部署。
//
// 1. API_URL = 你自己服务器的地址 + 端口 8787，例如：
//       http://<你的服务器地址>:8787
//    建议用 Tailscale 内网 IP：不用开公网端口，流量全程加密，
//    HTTP 在里面传是安全的；手机也要连上同一个 Tailscale 网络。
//    走公网 IP 或域名的话，HTTP 明文会泄露 Token，必须先上 HTTPS。
// 2. API_TOKEN：Token 只存在服务器的 /etc/aws-credits-agent.env 里，
//    用 SSH 连上你的 EC2 取出来：
//       ssh <用户名>@<你的 EC2 地址>
//       grep API_TOKEN /etc/aws-credits-agent.env
//    （用密钥登录的，在 ssh 后面加 -i 你的密钥.pem；
//      提示权限不够的，在 grep 前面加 sudo 再试一次。）
//    输出里 API_TOKEN= 后面的那串字符就是 Token，复制下来，
//    不要带引号和空格。
//    注意：Token 是余额接口的钥匙，别发给别人；泄露了要在服务器上换一个。
// 3. 填进 Egern：小组件库 → 打开 AWS 小组件 → Env，新增两条：
//       API_URL = http://<你的服务器地址>:8787
//       API_TOKEN = （上面拿到的那串字符）
//    必须填在「小组件」的 Env 里，只填在脚本的 Env 里没用。
// 4. 验证：加到主屏幕，等刷新（约 30 分钟）或删掉重加。
//    显示 Missing API_URL / API_TOKEN = Env 没填对；
//    显示 API error = 服务器没起来，或手机没连上服务器所在的网络。
//    浏览器直接打开 API_URL 显示 401 是正常的，因为要带 Token 才能看。
export default async function(ctx) {
  const apiUrl = (ctx.env.API_URL || '').replace(/\/$/, '');
  const token = ctx.env.API_TOKEN || '';
  const family = ctx.widgetFamily || 'systemMedium';

  const money = (v) => Number(v || 0).toFixed(2);
  const pad = (n) => String(n).padStart(2, '0');
  // 服务器给的是 UTC 时间，转成 UTC+8，显示成 MM-DD HH:MM
  const fmtTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso); d.setUTCHours(d.getUTCHours() + 8);
    return pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  };

  // 深浅模式颜色：{浅色, 深色}
  const BG = { light: '#F5F1E8', dark: '#172438' };
  const TITLE = { light: '#4A5A70', dark: '#D5E2F1' };
  const AMOUNT = { light: '#16283F', dark: '#FFFFFF' };
  const MUTED = { light: '#5F6F84', dark: '#A9BDD4' };
  const DIM = { light: '#8A97A8', dark: '#8DA5C1' };
  const WARN = { light: '#C93A2E', dark: '#FF9A8A' };
  const RED = '#FF3B30';

  const txt = (text, size, weight, color, extra) => Object.assign(
    { type: 'text', text, font: { size, weight }, textColor: color, maxLines: 1, minScale: 0.5 }, extra || {});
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

  // 柱状图 SVG：透明底，只有柱子，没有文字；每种颜色对应一笔余额。
  const BAR_COLORS = ['rgb(46,158,107)', 'rgb(56,189,248)', 'rgb(168,85,247)', 'rgb(245,158,11)', 'rgb(20,184,166)', 'rgb(244,63,94)'];
  const BAR_HEX = ['#2E9E6B', '#38BDF8', '#A855F7', '#F59E0B', '#14B8A6', '#F43F5E'];
  const BAR_TRACK = "rgb(138,151,168)";
  // 每笔一根竖条，高度 = 剩余百分比，左到右与图例同序；w/h 单位是 pt。
  const barChartSVG = (w, h, values) => {
    const n = values.length || 1;
    const slot = w / n;
    const barW = Math.max(4, Math.round(slot * 0.55));
    let s = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 " + w + ' ' + h + "' width='" + w + "' height='" + h + "'>";
    s += "<rect x='0' y='" + (h - 2) + "' width='" + w + "' height='2' rx='1' fill='" + BAR_TRACK + "' fill-opacity='0.35'/>";
    values.forEach((v, i) => {
      const pct = Math.max(0, Math.min(100, v.pct));
      const barH = Math.max(pct > 0 ? 2 : 0, Math.round((h - 4) * pct / 100));
      const x = Math.round(i * slot + (slot - barW) / 2);
      s += "<rect x='" + x + "' y='" + (h - 2 - barH) + "' width='" + barW + "' height='" + barH + "' rx='2' fill='" + v.color + "'/>";
    });
    return s + '</svg>';
  };
  const chartImage = (w, h, values) => ({
    type: 'image',
    src: 'data:image/svg+xml,' + encodeURIComponent(barChartSVG(w, h, values)),
    width: w, height: h, resizeMode: 'contain'
  });
  const creditBars = () => credits.map((c, i) => {
    const ci = Number(c.initial || 0), cr = Number(c.remaining || 0);
    return { pct: ci > 0 ? cr / ci * 100 : 0, color: BAR_COLORS[i % BAR_COLORS.length] };
  });

  // 拉取数据
  let data = null, error = '';
  if (!apiUrl || !token) {
    error = 'Missing API_URL / API_TOKEN';
  } else {
    try {
      const resp = await ctx.http.get(apiUrl + '/api/v1/summary', {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      if (resp.status !== 200) error = 'API error: HTTP ' + resp.status;
      else data = await resp.json();
    } catch (e) {
      error = 'API request failed: ' + String(e).slice(0, 40);
    }
  }

  const base = {
    type: 'widget', padding: 14, gap: 4,
    backgroundColor: BG,
    refreshAfter: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    children: []
  };

  if (error || !data) {
    base.children = [
      txt('AWS Credits', 14, 'bold', TITLE),
      txt(error, 13, 'bold', RED),
      txt('Check API_URL / API_TOKEN in the widget env', 11, 'regular', MUTED)
    ];
    return base;
  }

  const totals = data.totals_by_currency || {};
  const cur = Object.keys(totals)[0] || 'USD';
  const t = totals[cur] || { initial: '0', remaining: '0', estimated_remaining: '0', used_by_balance_difference: '0' };
  const remaining = Number(t.remaining || 0), initial = Number(t.initial || 0);
  const pct = initial > 0 ? remaining / initial * 100 : 0;
  const pctText = Math.round(pct) + '%';
  const days = (data.min_days_to_expiry !== undefined && data.min_days_to_expiry !== null) ? data.min_days_to_expiry : null;
  const expiry = (data.credits || []).filter(x => x.end_date).sort((a, b) => String(a.end_date).localeCompare(String(b.end_date)))[0];
  const endDate = expiry ? String(expiry.end_date).slice(0, 10) : (data.earliest_end_date || '');
  const expiryText = days === null ? '到期日未提供'
    : days < 0 ? '已过期 ' + (-days) + ' 天'
    : days === 0 ? '今天到期' : '还有 ' + days + ' 天到期';
  const expiryColor = (days !== null && days <= 7) ? WARN : MUTED;
  const updated = fmtTime(data.captured_at);
  const credits = (data.credits || []).slice(0, 6);

  if (family === 'systemSmall') {
    // 小号 155x155
    base.padding = 12;
    // 上下留白相等，内容居中
    base.children = [
      { type: 'spacer' },
      txt('AWS Credits', 13, 'bold', TITLE),
      txt(money(remaining) + ' ' + cur, 20, 'bold', AMOUNT),
      txt('Remaining balance · ' + pctText, 10, 'regular', MUTED),
      chartImage(131, 44, creditBars()),
      txt(expiryText + (endDate ? ' · ' + endDate : ''), 11, 'semibold', expiryColor),
      { type: 'spacer' }
    ];
  } else if (family === 'systemLarge' || family === 'systemExtraLarge') {
    // 大号 329x345：柱状图在上，图例在下
    base.children = [
      txt('AWS Credits', 14, 'bold', TITLE),
      txt(money(remaining) + ' ' + cur, 24, 'bold', AMOUNT),
      chartImage(301, 90, creditBars()),
      { type: 'spacer', length: 2 }
    ];
    credits.forEach((c, i) => {
      const ci = Number(c.initial || 0), cr = Number(c.remaining || 0);
      const cp = ci > 0 ? cr / ci * 100 : 0;
      base.children.push({
        type: 'stack', direction: 'row', alignItems: 'center', gap: 6, children: [
          { type: 'stack', width: 8, height: 8, backgroundColor: BAR_HEX[i % BAR_HEX.length], borderRadius: 4, children: [] },
          txt(shortName(c.description, c.credit_id) + ' · ' + Math.round(cp) + '%', 10, 'regular', TITLE, { flex: 1 }),
          txt(money(cr), 10, 'semibold', AMOUNT)
        ]
      });
    });
    base.children.push({
      type: 'stack', direction: 'row', alignItems: 'center', children: [
        txt(endDate + ' · ' + expiryText, 11, 'semibold', AMOUNT, { flex: 1 }),
        txt('Updated ' + updated, 9, 'regular', DIM)
      ]
    });
  } else if (family === 'accessoryCircular') {
    base.children = [
      txt(money(remaining).split('.')[0], 20, 'bold', AMOUNT),
      txt(cur, 9, 'regular', MUTED)
    ];
  } else if (family === 'accessoryRectangular' || family === 'accessoryInline') {
    base.children = [
      txt(money(remaining) + ' ' + cur, 20, 'bold', AMOUNT),
      txt(expiryText, 11, 'regular', MUTED)
    ];
  } else {
    // 中号 329x155：文字在左，柱状图在右
    // 上下留白相等，内容居中
    base.children = [
      { type: 'spacer' },
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 12, children: [
          {
            type: 'stack', direction: 'column', gap: 3, alignItems: 'start', children: [
              txt('AWS Credits', 14, 'bold', TITLE),
              txt(money(remaining) + ' ' + cur, 22, 'bold', AMOUNT),
              txt('Remaining balance · ' + pctText, 10, 'regular', MUTED),
              txt('初始 ' + money(initial) + ' · 已用 ' + money(t.used_by_balance_difference), 11, 'regular', MUTED),
              txt('预估 ' + money(t.estimated_remaining) + ' ' + cur, 11, 'regular', MUTED),
              txt(expiryText + (endDate ? ' · ' + endDate : ''), 11, 'semibold', expiryColor)
            ]
          },
          { type: 'spacer' },
          chartImage(96, 64, creditBars())
        ]
      },
      { type: 'stack', direction: 'row', children: [{ type: 'spacer' }, txt('Updated ' + updated, 9, 'regular', DIM)] },
      { type: 'spacer' }
    ];
  }
  return base;
}
