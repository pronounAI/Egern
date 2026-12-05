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

  // UTC 时间转 UTC+8
  const fmtTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    d.setUTCHours(d.getUTCHours() + 8);
    return pad(d.getUTCMonth() + 1) + '-' +
      pad(d.getUTCDate()) + ' ' +
      pad(d.getUTCHours()) + ':' +
      pad(d.getUTCMinutes());
  };

  // 深浅模式颜色
  const BG = {
    light: '#F5F1E8',
    dark: '#172438'
  };

  const TITLE = {
    light: '#4A5A70',
    dark: '#D5E2F1'
  };

  const AMOUNT = {
    light: '#16283F',
    dark: '#FFFFFF'
  };

  const MUTED = {
    light: '#5F6F84',
    dark: '#A9BDD4'
  };

  const DIM = {
    light: '#8A97A8',
    dark: '#8DA5C1'
  };

  const WARN = {
    light: '#C93A2E',
    dark: '#FF9A8A'
  };

  const DIVIDER = {
    light: '#CBD2DC',
    dark: '#36598C'
  };

  const RED = '#FF3B30';

  // 通用文字
  const txt = (text, size, weight, color, extra) =>
    Object.assign({
      type: 'text',
      text: String(text),
      font: { size, weight },
      textColor: color,
      maxLines: 1,
      minScale: 0.5
    }, extra || {});

  // 信用额度名称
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

  // 原有柱状图颜色
  const BAR_COLORS = [
    'rgb(46,158,107)',
    'rgb(56,189,248)',
    'rgb(168,85,247)',
    'rgb(245,158,11)',
    'rgb(20,184,166)',
    'rgb(244,63,94)'
  ];

  const BAR_HEX = [
    '#2E9E6B',
    '#38BDF8',
    '#A855F7',
    '#F59E0B',
    '#14B8A6',
    '#F43F5E'
  ];

  const BAR_TRACK = 'rgb(138,151,168)';

  // 原有柱状图 SVG
  const barChartSVG = (w, h, values) => {
    const n = values.length || 1;
    const slot = w / n;
    const barW = Math.max(4, Math.round(slot * 0.55));

    let s = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 " +
      w + ' ' + h + "' width='" + w + "' height='" + h + "'>";

    s += "<rect x='0' y='" + (h - 2) +
      "' width='" + w + "' height='2' rx='1' fill='" +
      BAR_TRACK + "' fill-opacity='0.35'/>";

    values.forEach((v, i) => {
      const pct = Math.max(0, Math.min(100, v.pct));
      const barH = Math.max(
        pct > 0 ? 2 : 0,
        Math.round((h - 4) * pct / 100)
      );

      const x = Math.round(i * slot + (slot - barW) / 2);

      s += "<rect x='" + x +
        "' y='" + (h - 2 - barH) +
        "' width='" + barW +
        "' height='" + barH +
        "' rx='2' fill='" + v.color + "'/>";
    });

    return s + '</svg>';
  };

  const chartImage = (w, h, values) => ({
    type: 'image',
    src: 'data:image/svg+xml,' +
      encodeURIComponent(barChartSVG(w, h, values)),
    width: w,
    height: h,
    resizeMode: 'contain'
  });

  // 原有柱状图数据
  const creditBars = () => credits.map((c, i) => {
    const ci = Number(c.initial || 0);
    const cr = Number(c.remaining || 0);

    return {
      pct: ci > 0 ? cr / ci * 100 : 0,
      color: BAR_COLORS[i % BAR_COLORS.length]
    };
  });

  // AWS Logo 橙色弧线
  const awsSmile = {
    type: 'image',
    src: 'data:image/svg+xml,' + encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 9'>" +
      "<path d='M2 2 Q19 13 38 2' fill='none' " +
      "stroke='#FF9900' stroke-width='2.5' " +
      "stroke-linecap='round'/>" +
      "</svg>"
    ),
    width: 34,
    height: 8,
    resizeMode: 'contain'
  };

  // 中号专用：单向余额进度条 SVG
  // 左侧从 0 开始，按余额百分比向右填充
  // 未填充区域只保留在右侧
  const progressBarSVG = (percent) => {
    const w = 120;
    const h = 8;

    const p = Math.max(
      0,
      Math.min(100, Number(percent) || 0)
    );

    const fillWidth = w * p / 100;

    const svg =
      "<svg xmlns='http://www.w3.org/2000/svg' " +
      "viewBox='0 0 120 8' width='120' height='8'>" +

      // 完整背景轨道
      "<rect x='0' y='0' width='120' height='8' " +
      "rx='4' fill='#527096' fill-opacity='0.45'/>" +

      // 从最左侧开始填充
      (fillWidth > 0
        ? "<rect x='0' y='0' width='" + fillWidth +
          "' height='8' rx='4' fill='#20D6B3'/>"
        : '') +

      "</svg>";

    return {
      type: 'image',
      src: 'data:image/svg+xml,' + encodeURIComponent(svg),
      width: w,
      height: h,
      resizeMode: 'contain'
    };
  };

  // 拉取 API 数据
  let data = null;
  let error = '';

  if (!apiUrl || !token) {
    error = 'Missing API_URL / API_TOKEN';
  } else {
    try {
      const resp = await ctx.http.get(
        apiUrl + '/api/v1/summary',
        {
          headers: {
            'Authorization': 'Bearer ' + token
          }
        }
      );

      if (resp.status !== 200) {
        error = 'API error: HTTP ' + resp.status;
      } else {
        data = await resp.json();
      }
    } catch (e) {
      error = 'API request failed: ' + String(e).slice(0, 40);
    }
  }

  // 基础 Widget
  const base = {
    type: 'widget',
    padding: 14,
    gap: 4,
    backgroundColor: BG,
    refreshAfter: new Date(
      Date.now() + 30 * 60 * 1000
    ).toISOString(),
    children: []
  };

  // 错误状态
  if (error || !data) {
    base.children = [
      txt('AWS Credits', 14, 'bold', TITLE),
      txt(error, 13, 'bold', RED),
      txt(
        'Check API_URL / API_TOKEN in the widget env',
        11,
        'regular',
        MUTED
      )
    ];

    return base;
  }

  // 解析数据
  const totals = data.totals_by_currency || {};
  const cur = Object.keys(totals)[0] || 'USD';

  const t = totals[cur] || {
    initial: '0',
    remaining: '0',
    estimated_remaining: '0',
    used_by_balance_difference: '0'
  };

  const remaining = Number(t.remaining || 0);
  const initial = Number(t.initial || 0);

  const pct = initial > 0
    ? remaining / initial * 100
    : 0;

  const pctText = Math.round(pct) + '%';

  const days = (
    data.min_days_to_expiry !== undefined &&
    data.min_days_to_expiry !== null
  ) ? data.min_days_to_expiry : null;

  const expiry = (data.credits || [])
    .filter(x => x.end_date)
    .sort((a, b) =>
      String(a.end_date).localeCompare(String(b.end_date))
    )[0];

  const endDate = expiry
    ? String(expiry.end_date).slice(0, 10)
    : (data.earliest_end_date || '');

  const expiryText = days === null
    ? '到期日未提供'
    : days < 0
      ? '已过期 ' + (-days) + ' 天'
      : days === 0
        ? '今天到期'
        : '还有 ' + days + ' 天到期';

  const expiryColor = (
    days !== null && days <= 7
  ) ? WARN : MUTED;

  const updated = fmtTime(data.captured_at);
  const credits = (data.credits || []).slice(0, 6);

  // ================================
  // 小号组件：保持不变
  // ================================

  if (family === 'systemSmall') {
    base.padding = 12;

    base.children = [
      { type: 'spacer' },
      txt('AWS Credits', 13, 'bold', TITLE),
      txt(money(remaining) + ' ' + cur, 20, 'bold', AMOUNT),
      txt(
        'Remaining balance · ' + pctText,
        10,
        'regular',
        MUTED
      ),
      chartImage(131, 44, creditBars()),
      txt(
        expiryText + (endDate ? ' · ' + endDate : ''),
        11,
        'semibold',
        expiryColor
      ),
      { type: 'spacer' }
    ];

  // ================================
  // 大号组件：保持不变
  // ================================

  } else if (
    family === 'systemLarge' ||
    family === 'systemExtraLarge'
  ) {
    base.children = [
      txt('AWS Credits', 14, 'bold', TITLE),
      txt(money(remaining) + ' ' + cur, 24, 'bold', AMOUNT),
      chartImage(301, 90, creditBars()),
      { type: 'spacer', length: 2 }
    ];

    credits.forEach((c, i) => {
      const ci = Number(c.initial || 0);
      const cr = Number(c.remaining || 0);
      const cp = ci > 0 ? cr / ci * 100 : 0;

      base.children.push({
        type: 'stack',
        direction: 'row',
        alignItems: 'center',
        gap: 6,
        children: [
          {
            type: 'stack',
            width: 8,
            height: 8,
            backgroundColor: BAR_HEX[i % BAR_HEX.length],
            borderRadius: 4,
            children: []
          },
          txt(
            shortName(c.description, c.credit_id) +
              ' · ' + Math.round(cp) + '%',
            10,
            'regular',
            TITLE,
            { flex: 1 }
          ),
          txt(money(cr), 10, 'semibold', AMOUNT)
        ]
      });
    });

    base.children.push({
      type: 'stack',
      direction: 'row',
      alignItems: 'center',
      children: [
        txt(
          endDate + ' · ' + expiryText,
          11,
          'semibold',
          AMOUNT,
          { flex: 1 }
        ),
        txt(
          'Updated ' + updated,
          9,
          'regular',
          DIM
        )
      ]
    });

  // ================================
  // 锁屏圆形组件：保持不变
  // ================================

  } else if (family === 'accessoryCircular') {
    base.children = [
      txt(
        money(remaining).split('.')[0],
        20,
        'bold',
        AMOUNT
      ),
      txt(cur, 9, 'regular', MUTED)
    ];

  // ================================
  // 锁屏矩形组件：保持不变
  // ================================

  } else if (
    family === 'accessoryRectangular' ||
    family === 'accessoryInline'
  ) {
    base.children = [
      txt(money(remaining) + ' ' + cur, 20, 'bold', AMOUNT),
      txt(expiryText, 11, 'regular', MUTED)
    ];

  // ================================
  // 中号组件：仅修复字体和进度条
  // ================================

  } else {

    base.padding = [10, 12, 10, 12];
    base.gap = 0;

    // 顶部：AWS Logo + 标题 + 刷新图标
    const header = {
      type: 'stack',
      direction: 'row',
      alignItems: 'center',
      gap: 8,
      children: [
        {
          type: 'stack',
          direction: 'column',
          width: 38,
          gap: 0,
          children: [
            txt('aws', 21, 'bold', AMOUNT),
            awsSmile
          ]
        },
        {
          type: 'stack',
          width: 1,
          height: 20,
          backgroundColor: DIVIDER,
          children: []
        },
        txt(
          'AWS Credits',
          13,
          'bold',
          TITLE
        ),
        { type: 'spacer' },
        {
          type: 'image',
          src: 'sf-symbol:arrow.clockwise',
          width: 19,
          height: 19,
          color: DIM
        }
      ]
    };

    // 主金额与余额进度
    const hero = {
      type: 'stack',
      direction: 'row',
      alignItems: 'center',
      gap: 6,
      children: [
        txt(
          money(remaining) + ' ' + cur,
          32,
          'bold',
          AMOUNT,
          {
            flex: 1,
            minScale: 0.65
          }
        ),
        {
          type: 'stack',
          direction: 'column',
          width: 120,
          gap: 5,
          children: [
            progressBarSVG(pct),
            txt(
              Math.round(pct) + '% 剩余',
              18,
              'bold',
              TITLE
            )
          ]
        }
      ]
    };

    // 横向分割线
    const horizontalLine = {
      type: 'stack',
      height: 1,
      backgroundColor: DIVIDER,
      children: []
    };

    // 纵向分割线
    const verticalLine = {
      type: 'stack',
      width: 1,
      height: 38,
      backgroundColor: DIVIDER,
      children: []
    };

    // 三列数据
    const metricColumn = (label, value) => ({
      type: 'stack',
      direction: 'column',
      flex: 1,
      gap: 3,
      alignItems: 'start',
      children: [
        txt(
          label,
          11,
          'medium',
          TITLE
        ),
        txt(
          value,
          20,
          'bold',
          AMOUNT,
          { minScale: 0.7 }
        )
      ]
    });

    const metrics = {
      type: 'stack',
      direction: 'row',
      alignItems: 'center',
      gap: 9,
      children: [
        metricColumn(
          '初始',
          money(initial)
        ),
        verticalLine,
        metricColumn(
          '已用',
          money(t.used_by_balance_difference)
        ),
        verticalLine,
        metricColumn(
          '预计',
          money(t.estimated_remaining)
        )
      ]
    };

    // 底部到期信息与更新时间
    const footer = {
      type: 'stack',
      direction: 'row',
      alignItems: 'center',
      gap: 6,
      children: [
        {
          type: 'image',
          src: 'sf-symbol:calendar',
          width: 16,
          height: 16,
          color: TITLE
        },
        txt(
          (days === null
            ? '到期日未提供'
            : days < 0
              ? '已过期 ' + (-days) + ' 天'
              : days === 0
                ? '今天到期'
                : days + '天后到期') +
            (endDate ? ' · ' + endDate : ''),
          11,
          'semibold',
          AMOUNT,
          {
            flex: 1,
            minScale: 0.65
          }
        ),
        txt(
          updated,
          9,
          'regular',
          DIM,
          {
            minScale: 0.7
          }
        )
      ]
    };

    // 最终组合：保持原有排列
    base.children = [
      header,
      { type: 'spacer', length: 4 },
      hero,
      { type: 'spacer', length: 5 },
      horizontalLine,
      { type: 'spacer', length: 5 },
      metrics,
      { type: 'spacer', length: 5 },
      horizontalLine,
      { type: 'spacer', length: 5 },
      footer
    ];
  }

  return base;
}
