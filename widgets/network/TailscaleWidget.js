// TailscaleWidget-v12.2.js
// Tailscale 设备状态小组件 — Egern
//
// v12.2 更新:
//   1. 小号 / 中号 / 未配置界面图标统一为 logoTile(24, 16)
//   2. 重绘 Tailscale 官方样式图标（3×3 圆点）
//   3. 大号副标题读取控制台设备名，设备名 / 副标题 / 密钥提醒左对齐
//   4. 大号等距布局：左右边距与列间距相等
//
// 显示数量:
//   小号 / 中号: 固定显示 3 个设备
//   大号: 最多显示 4 个设备
//
// 设备: aws / egern / muse / tokyo（小号/中号显示前 3 台，大号显示 4 台）
// API:  Tailscale API v2 fields=all
// 刷新: 5 分钟
// 配色: 深色中性黑 / 浅色米白，自适应

export default async function(ctx) {

  // ==========================================
  // 1. Configuration
  // ==========================================

  const API_KEY = (ctx.env.TAILSCALE_API_KEY || "").trim();

  const API_URL =
    "https://api.tailscale.com/api/v2/tailnet/-/devices?fields=all";

  const COLORS = {
    bg: { light: "#F4F1EA", dark: "#1A2029" },
    card: { light: "#FFFFFF", dark: "#252D38" },
    border: { light: "#E3DDD0", dark: "#333E4D" },
    tile: { light: "#FFFFFF", dark: "#2B3542" },
    white: { light: "#1C1C1E", dark: "#F4F4F5" },
    secondary: { light: "#6B7280", dark: "#8E8EA3" },
    muted: { light: "#6E6E7A", dark: "#6E6E7A" },
    green: { light: "#177245", dark: "#34D399" },
    red: { light: "#D92D20", dark: "#FF453A" },
    orange: { light: "#9A5B00", dark: "#FBBF24" },
    ip: { light: "#3A4356", dark: "#C9C9D1" },
    divider: { light: "#E3DED2", dark: "#333E4D" },
    pillBg: { light: "#D9F0DF", dark: "#1E2B22" },
    pillBgError: { light: "#FCEBD0", dark: "#3A2A17" }
  };

  // ==========================================
  // 2. Icons
  // ==========================================

  const TAILSCALE_ICON =
    "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><g fill='rgb(118,128,138)'><circle cx='3' cy='3' r='3' fill-opacity='0.28'/><circle cx='12' cy='3' r='3' fill-opacity='0.28'/><circle cx='21' cy='3' r='3' fill-opacity='0.28'/><circle cx='3' cy='12' r='3'/><circle cx='12' cy='12' r='3'/><circle cx='21' cy='12' r='3'/><circle cx='3' cy='21' r='3' fill-opacity='0.28'/><circle cx='12' cy='21' r='3'/><circle cx='21' cy='21' r='3' fill-opacity='0.28'/></g></svg>";

  const DEVICE_ICONS = {
    server:
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><g fill='none' stroke='rgb(118,128,138)' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'><rect x='3' y='3' width='18' height='18' rx='3'/><line x1='3' y1='9' x2='21' y2='9'/><line x1='3' y1='15' x2='21' y2='15'/></g><g fill='rgb(118,128,138)'><circle cx='17.5' cy='6' r='1.1'/><circle cx='17.5' cy='12' r='1.1'/><circle cx='17.5' cy='18' r='1.1'/></g></svg>",

    phone:
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><g fill='none' stroke='rgb(118,128,138)' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'><rect x='7' y='2.5' width='10' height='19' rx='2.5'/><line x1='10.5' y1='5.5' x2='13.5' y2='5.5'/><line x1='10' y1='18.5' x2='14' y2='18.5'/></g></svg>",

    monitor:
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><g fill='none' stroke='rgb(118,128,138)' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'><rect x='2.5' y='4' width='19' height='12' rx='2'/><line x1='12' y1='16' x2='12' y2='20'/><line x1='8' y1='20' x2='16' y2='20'/></g></svg>"
  };

  function deviceIcon(kind, size) {
    return {
      type: "image",
      src: DEVICE_ICONS[kind] || DEVICE_ICONS.server,
      width: size,
      height: size
    };
  }

  function logo(size) {
    return {
      type: "image",
      src: TAILSCALE_ICON,
      width: size,
      height: size
    };
  }

  function logoTile(size, markSize) {
    const pad = (size - markSize) / 2;

    return stack("row", [logo(markSize)], {
      gap: 0,
      padding: pad,
      backgroundColor: COLORS.tile,
      borderRadius: size <= 22 ? 6 : 7,
      width: size,
      height: size
    });
  }

  // ==========================================
  // 3. Device configuration
  // ==========================================

  const TARGETS = [
    {
      label: "aws",
      hostname: "ip-172-31-42-162",
      icon: "server"
    },
    {
      label: "egern",
      hostname: "egern-iphone",
      icon: "phone"
    },
    {
      label: "muse",
      hostname: "muse",
      icon: "monitor"
    },
    {
      label: "tokyo",
      hostname: "ip-172-31-44-74",
      icon: "server"
    }
  ];

  // 各尺寸显示的设备数量
  // 小号 / 中号固定 3 个，大号最多 4 个
  const LIMITS = {
    small: 3,
    medium: 3,
    large: 4
  };

  // 大号布局常量（A=LOGO/标题/API，B=设备卡，C=分割线/更新时间）
  // A、C 位置固定；A-B、B-C 间距 10；B 卡间距 8、flex 平分高度
  const LARGE = {
    padding: 16,        // A、C 离组件边缘距离
    gap: 8,             // B 组卡间距（也是根 gap）
    abGap: 10,          // A-B 间距
    bcGap: 10,          // B-C 间距
    logo: 30,           // LOGO 尺寸
    logoMark: 18,       // LOGO 内图案尺寸
    logoTitleGap: 6,    // LOGO-标题间距
    titleSize: 18,      // 标题字号
    subtitleSize: 10    // 副标题字号
  };

  // ==========================================
  // 4. Text / layout helpers
  // ==========================================

  // minScale 可以单独控制文字是否允许自动缩小
  // 默认 0.7，兼容中号 / 大号原有行为
  // 小号设备名称和状态使用 minScale: 1，禁止缩放

  function text(value, size, color, weight, opts = {}) {
    const el = {
      type: "text",
      text: String(value),
      font: {
        size: size || "caption1",
        weight: weight || "regular"
      },
      textColor: color || COLORS.secondary,
      maxLines: opts.maxLines || 1,
      minScale: opts.minScale === undefined ? 0.7 : opts.minScale
    };

    if (opts.textAlign) el.textAlign = opts.textAlign;
    if (opts.flex !== undefined) el.flex = opts.flex;

    return el;
  }

  function stack(direction, children, options = {}) {
    const el = {
      type: "stack",
      direction,
      alignItems: options.alignItems || "center",
      gap: options.gap === undefined ? 6 : options.gap,
      children
    };

    if (options.padding !== undefined) el.padding = options.padding;
    if (options.backgroundColor) el.backgroundColor = options.backgroundColor;
    if (options.borderRadius !== undefined) el.borderRadius = options.borderRadius;
    if (options.borderWidth !== undefined) el.borderWidth = options.borderWidth;
    if (options.borderColor) el.borderColor = options.borderColor;
    if (options.flex !== undefined) el.flex = options.flex;
    if (options.width !== undefined) el.width = options.width;
    if (options.height !== undefined) el.height = options.height;

    return el;
  }

  function spacer(length) {
    return length === undefined
      ? { type: "spacer" }
      : { type: "spacer", length };
  }

  // 左对齐：把元素放进 row 并在右侧加 spacer，
  // 避免 column 里的文字被居中显示
  function leftAlign(el) {
    return stack("row", [el, spacer()], {
      gap: 0
    });
  }

  function icon(src, size, color) {
    return {
      type: "image",
      src,
      width: size,
      height: size,
      color: color || COLORS.muted
    };
  }

  // 状态圆点与状态文字分开
  // minScale 可独立控制状态文字缩放

  function statusEl(status, dotSize, labelSize, minScale = 0.7) {
    return stack("row", [
      text("●", dotSize, status.color, "bold", {
        minScale: 1
      }),

      text(status.label, labelSize, status.color, "semibold", {
        minScale
      })
    ], {
      gap: 3
    });
  }

  function hDivider() {
    return {
      type: "stack",
      direction: "row",
      height: 1,
      children: [
        {
          type: "stack",
          height: 1,
          backgroundColor: COLORS.divider,
          flex: 1,
          children: []
        }
      ]
    };
  }

  // ==========================================
  // 5. API indicator
  // ==========================================

  function apiPill(error, large) {
    const ok = !error;

    return stack("row", [
      text("●", large ? 8 : 7,
        ok ? COLORS.green : COLORS.orange, "bold"),

      text(
        ok ? "API 已连接" : "API 异常",
        10,
        ok ? COLORS.green : COLORS.orange,
        "semibold"
      )
    ], {
      gap: 4,
      padding: large ? [5, 10] : [4, 9],
      backgroundColor: ok ? COLORS.pillBg : COLORS.pillBgError,
      borderRadius: 9
    });
  }

  // ==========================================
  // 6. Time / status / IP
  // ==========================================

  function nowTime() {
    const now = new Date();
    const p = n => String(n).padStart(2, "0");

    return p(now.getHours()) + ":" +
      p(now.getMinutes()) + ":" +
      p(now.getSeconds());
  }

  function onlineCount(devices) {
    return devices.filter(
      item => item.device &&
        item.device.connectedToControl === true
    ).length;
  }

  function getStatus(device) {
    if (!device) {
      return {
        label: "未找到",
        color: COLORS.orange
      };
    }

    if (device.connectedToControl === true) {
      return {
        label: "在线",
        color: COLORS.green
      };
    }

    if (device.connectedToControl === false) {
      return {
        label: "离线",
        color: COLORS.red
      };
    }

    return {
      label: "未知",
        color: COLORS.orange
    };
  }

  function getIP(device) {
    if (!device || !Array.isArray(device.addresses)) {
      return "IP 暂不可用";
    }

    return device.addresses.find(ip =>
      /^100\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)
    ) || "IP 暂不可用";
  }

  // 密钥到期提醒
  // 30 天以内显示，超过 30 天不显示
  // 今天到期显示 0 天

  function keyDaysLeft(device) {
    if (!device || device.keyExpiryDisabled === true) {
      return null;
    }

    if (!device.expires) return null;

    const ms = new Date(device.expires).getTime() - Date.now();

    if (Number.isNaN(ms)) return null;

    const days = Math.ceil(ms / 86400000);

    if (days < 0 || days > 30) return null;

    return days;
  }

  // ==========================================
  // 7. Device cards
  // ==========================================

  function cardData(item) {
    return {
      device: item.device,
      status: getStatus(item.device),
      ip: getIP(item.device),
      name: item.label
    };
  }

  function smallCard(item) {
    const { status, name } = cardData(item);

    return stack("row", [
      deviceIcon(item.icon, 16),

      stack("column", [
        text(name, 11, COLORS.white, "semibold", { minScale: 1 })
      ], { alignItems: "start", gap: 0, width: 60 }),

      spacer(),

      stack("column", [
        statusEl(status, 7, 10, 1)
      ], { alignItems: "start", gap: 0, width: 36 })
    ], { gap: 4 });
  }

  function mediumCard(item) {
    const { device, status, ip, name } = cardData(item);
    const kd = keyDaysLeft(device);

    const nameLines = [text(name, 13, COLORS.white, "semibold")];
    if (kd !== null) {
      nameLines.push(text("密钥 " + kd + " 天到期", 9.5, COLORS.orange));
    }

    return stack("row", [
      deviceIcon(item.icon, 16),

      stack("column", nameLines, {
        alignItems: "start",
        gap: kd !== null ? 2 : 0,
        width: 76
      }),

      stack("column", [
        statusEl(status, 7, 11)
      ], { alignItems: "start", gap: 0, width: 54 }),

      spacer(),

      text(ip, 11, COLORS.ip)
    ], {
      gap: 8,
      padding: [7, 12],
      backgroundColor: COLORS.card,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: COLORS.border
    });
  }

  // 大号卡：四列 图标/名称/状态/IP，flex:1 平分 B 组高度
  // 3 台时卡更高、4 台时卡更矮；列间 spacer 平分，gap 必须为 0
  function largeCard(item, shownCount) {
    const { device, status, ip, name } = cardData(item);
    const kd = keyDaysLeft(device);

    const nameLines = [
      leftAlign(text(name, 13, COLORS.white, "semibold", {
        textAlign: "left"
      }))
    ];
    if (kd !== null) {
      nameLines.push(
        leftAlign(text("密钥 " + kd + " 天到期", 9.5, COLORS.orange, "regular", {
          textAlign: "left"
        }))
      );
    }

    return stack("row", [
      deviceIcon(item.icon, 20),
      spacer(),

      stack("column", nameLines, {
        alignItems: "start", gap: 2, width: 60
      }),

      spacer(),

      stack("column", [
        statusEl(status, 8, 11)
      ], { alignItems: "start", gap: 0, width: 44 }),

      spacer(),

      stack("row", [
        spacer(),
        text(ip, 11, COLORS.ip, "regular", { textAlign: "right" })
      ], { gap: 0, width: 80 })
    ], {
      gap: 0,
      padding: shownCount === LIMITS.large ? [8, 20] : [15, 20],
      flex: 1,
      backgroundColor: COLORS.card,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border
    });
  }

  function makeCard(item, mode, shownCount) {
    if (mode === "small") return smallCard(item);
    if (mode === "medium") return mediumCard(item);
    return largeCard(item, shownCount);
  }

  // ==========================================
  // 8. Main widget
  // ==========================================

  function makeWidget(devices, family, error, stats) {

    const isSmall = family === "systemSmall";
    const isMedium = family === "systemMedium";
    const isLarge = family === "systemLarge";

    const isLargeFamily =
      isLarge || family === "systemExtraLarge";

    const limit = isLargeFamily
      ? LIMITS.large
      : isMedium
        ? LIMITS.medium
        : LIMITS.small;

    const shown = devices.slice(0, limit);
    const extra = devices.length - shown.length;

    // ------------------------------------------
    // Lock Screen
    // ------------------------------------------

    if (
      family === "accessoryInline" ||
      family === "accessoryRectangular"
    ) {
      const summary = shown.map(item => {
        const s = getStatus(item.device);

        return item.label + " " +
          (s.label === "在线" ? "●" :
           s.label === "离线" ? "×" : "?");
      }).join("  ") + (extra > 0 ? "  +" + extra : "");

      return {
        type: "widget",
        children: [
          text("Tailscale", "headline", COLORS.white, "bold"),
          text(summary, "caption1", COLORS.secondary)
        ],
        padding: 8
      };
    }

    // ------------------------------------------
    // SMALL
    // ------------------------------------------

    if (isSmall) {
      // 在线数按 tailnet 全部注册设备算，不是只算名单里的
      const online = stats ? stats.online : onlineCount(devices);
      const total = stats ? stats.total : devices.length;

      const footer = error
        ? text("API 异常", 13, COLORS.orange, "semibold", {
            textAlign: "center"
          })
        : text(
            online + "/" + total + " 在线",
            13,
            COLORS.secondary,
            "semibold",
            { textAlign: "center" }
          );

      return {
        type: "widget",
        backgroundColor: COLORS.bg,
        padding: 16,
        gap: 8,

        refreshAfter: new Date(
          Date.now() + 5 * 60 * 1000
        ).toISOString(),

        children: [
          stack("row", [
            logoTile(23, 15),
            text("Tailscale", 16, COLORS.white, "bold")
          ], {
            // gap 补 3：LOGO 左移 2 且小 1 后，标题位置保持不变
            gap: 11,
            padding: [0, 0, 0, -2]
          }),

          ...shown.map(item => makeCard(item, "small")),

          spacer(),

          hDivider(),

          stack("row", [
            spacer(),
            footer,
            spacer()
          ], {
            gap: 0
          })
        ]
      };
    }

    // ------------------------------------------
    // MEDIUM
    // ------------------------------------------

    if (isMedium) {
      return {
        type: "widget",
        backgroundColor: COLORS.bg,
        padding: 11,
        gap: 6,

        refreshAfter: new Date(
          Date.now() + 5 * 60 * 1000
        ).toISOString(),

        children: [
          stack("row", [
            logoTile(24, 16),

            text(
              "Tailscale Network",
              15,
              COLORS.white,
              "bold"
            ),

            spacer(),

            apiPill(error, false)
          ], {
            gap: 8
          }),

          ...shown.map(item => makeCard(item, "medium"))
        ]
      };
    }

    // ------------------------------------------
    // LARGE
    // ------------------------------------------

    const cards = shown.map(item =>
      makeCard(item, "large", shown.length)
    );

    return {
      type: "widget",
      backgroundColor: COLORS.bg,
      padding: LARGE.padding,
      gap: LARGE.gap,

      refreshAfter: new Date(
        Date.now() + 5 * 60 * 1000
      ).toISOString(),

      children: [
        stack("row", [
          // LOGO + 标题一组
          stack("row", [
            logoTile(LARGE.logo, LARGE.logoMark),

            stack("column", [
              text(
                "Tailscale Network",
                LARGE.titleSize,
                COLORS.white,
                "bold"
              ),

              text(
                "设备状态监控 · v12.2",
                LARGE.subtitleSize,
                COLORS.muted
              )
            ], {
              alignItems: "start",
              gap: 2
            })
          ], {
            gap: 6
          }),

          // 标题-API 间距由这个弹性 spacer 撑开，
          // API 贴右边缘，间距自动变大
          spacer(),

          apiPill(error, true)
        ], {
          gap: 0
        }),

        // A-B 间距 = gap + spacer = LARGE.abGap
        spacer(LARGE.abGap - LARGE.gap),

        // B 组：每张卡 flex:1 平分 A、C 之间的剩余高度，
        // 3 台时卡更高、4 台时卡更矮，卡间距保持 8
        ...cards,

        // B-C 间距 = gap + spacer = LARGE.bcGap
        spacer(LARGE.bcGap - LARGE.gap),

        hDivider(),

        stack("row", [
          icon("sf-symbol:clock", 15, COLORS.muted),

          text(
            "最后更新：" + nowTime(),
            "caption1",
            COLORS.muted
          ),

          spacer(),

          icon("sf-symbol:chart.bar.fill", 14, COLORS.muted),

          text(
            "Tailscale",
            "caption1",
            COLORS.muted
          )
        ], {
          gap: 6
        })
      ]
    };
  }

  // ==========================================
  // 9. API Key validation
  // ==========================================

  if (!API_KEY) {
    return {
      type: "widget",
      children: [
        stack("row", [
          logoTile(24, 16),
          text("Tailscale", 16, COLORS.white, "bold")
        ], {
          gap: 8
        }),

        text("API Key 未配置", "body", COLORS.orange)
      ],
      backgroundColor: COLORS.bg,
      padding: 16
    };
  }

  // ==========================================
  // 10. API request
  // ==========================================

  try {

    const response = await ctx.http.get(API_URL, {
      headers: {
        Authorization: "Bearer " + API_KEY,
        Accept: "application/json"
      },
      timeout: 15000,
      credentials: "omit"
    });

    if (response.status !== 200) {
      throw new Error("HTTP " + response.status);
    }

    const data = await response.json();

    if (!data || !Array.isArray(data.devices)) {
      throw new Error("API 数据格式错误");
    }

    const allDevices = data.devices;

    // ------------------------------------------
    // Match devices
    // ------------------------------------------

    function normalize(value) {
      return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/\.$/, "");
    }

    const result = TARGETS.map(target => {
      // 控制台设备名（label）与主机名任一对上即可，
      // 某台改了主机名也不会显示成未知
      const expected = [
        normalize(target.label),
        normalize(target.hostname)
      ];

      const device = allDevices.find(d => {
        const hostname = normalize(d.hostname);
        const magicName = normalize(d.name).split(".")[0];

        return expected.includes(hostname) ||
          expected.includes(magicName);
      }) || null;

      return {
        ...target,
        device
      };
    });

    // ------------------------------------------
    // Render
    // ------------------------------------------

    return makeWidget(
      result,
      ctx.widgetFamily,
      null,
      {
        online: allDevices.filter(
          d => d.connectedToControl === true
        ).length,
        total: allDevices.length
      }
    );

  } catch (error) {

    // ------------------------------------------
    // API error fallback
    // ------------------------------------------

    return makeWidget(
      TARGETS.map(target => ({
        ...target,
        device: null
      })),
      ctx.widgetFamily,
      String(error.message || error)
    );
  }
}
