/**
 * AWS Credits FinTech Widget for Egern (v2.6 容错缓存 + 右上角状态标)
 * 适配接口: ${API_URL}/api/v1/summary
 */

const DEFAULT_API_URL = "";
const DEFAULT_API_TOKEN = "";
const CACHE_KEY = "aws_credits_widget_cache_v1";

// ==================== 深浅模式自适应色板 ====================
const C = {
  bg: { light: "#F8F6F1", dark: "#0B0D12" },
  cardBg: { light: "#FFFFFF", dark: "rgba(255,255,255,0.05)" },
  cardBorder: { light: "rgba(0,0,0,0.07)", dark: "rgba(255,255,255,0.08)" },
  pillBg: { light: "rgba(0,0,0,0.06)", dark: "rgba(255,255,255,0.08)" },
  textPrimary: { light: "#111111", dark: "#FFFFFF" },
  textSecondary: { light: "#48484A", dark: "#AEAEB2" },
  textMuted: { light: "#6E6E73", dark: "#8E8E93" },
  textLegend: { light: "#2C2C2E", dark: "#D1D1D6" },
  pillText: { light: "#1C1C1E", dark: "#E5E5EA" },
  accent: { light: "#E06500", dark: "#FF9F0A" },
};

export default async function (ctx) {
  const apiUrl = (ctx.env?.API_URL || DEFAULT_API_URL).trim().replace(/\/$/, "");
  const apiToken = (ctx.env?.API_TOKEN || DEFAULT_API_TOKEN).trim();
  const family = ctx.widgetFamily || "systemMedium";

  // 严重配置错误：直接报错
  if (!apiUrl || !apiToken) {
    return renderError("Missing API_URL / API_TOKEN（请填在小组件的 Env 中）");
  }

  let raw = null;
  let isCached = false;
  let cacheTimeLabel = "";

  try {
    const resp = await ctx.http.get(`${apiUrl}/api/v1/summary`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });

    // 严重鉴权错误：直接报错提醒更换 Token
    if (resp.status === 401 || resp.status === 403) {
      return renderError(`鉴权失败: HTTP ${resp.status}（请检查 API_TOKEN）`);
    }

    if (resp.status && resp.status !== 200) {
      throw new Error(`HTTP ${resp.status}`);
    }

    raw = await resp.json();
    writeCache(ctx, raw);
  } catch (err) {
    const cached = readCache(ctx);
    if (cached && cached.raw) {
      raw = cached.raw;
      isCached = true;
      cacheTimeLabel = cached.updatedAt ? formatTimeHM(cached.updatedAt) : "";
    } else {
      return renderError(err?.message || "API Request Failed");
    }
  }

  const data = normalizeData(raw);
  data.isCached = isCached;
  data.cacheTimeLabel = cacheTimeLabel;

  if (family === "systemSmall") return renderSmall(data);
  if (family === "systemLarge") return renderLarge(data);
  return renderMedium(data);
}

// ==================== 本地缓存读写 ====================
function readCache(ctx) {
  try {
    return ctx.storage?.getJSON?.(CACHE_KEY) || null;
  } catch (_) {
    return null;
  }
}

function writeCache(ctx, raw) {
  try {
    ctx.storage?.setJSON?.(CACHE_KEY, { raw, updatedAt: Date.now() });
  } catch (_) {}
}

// ==================== 数据标准化 ====================
function normalizeData(raw) {
  const list = Array.isArray(raw?.credits)
    ? raw.credits
    : Array.isArray(raw?.items)
    ? raw.items
    : Array.isArray(raw?.accounts)
    ? raw.accounts
    : Array.isArray(raw)
    ? raw
    : [];

  const nowSec = Math.floor(Date.now() / 1000);

  const credits = list
    .filter((c) => !c.creditStatus || c.creditStatus === "ENABLED")
    .map((c) => {
      const initial = parseFloat(c.initialAmount?.currencyAmount ?? c.initial ?? c.total ?? 0) || 0;
      const remaining = parseFloat(
        c.estimatedAmount?.currencyAmount ?? c.remainingAmount?.currencyAmount ?? c.remaining ?? c.balance ?? 0
      ) || 0;
      const pct = initial > 0 ? Math.round((remaining / initial) * 100) : Number(c.pct ?? 100);

      const endRaw =
        c.endDate ?? c.end_date ?? c.expirationDate ?? c.expiration_date ??
        c.expiresAt ?? c.expires_at ?? c.expireAt ?? c.expire_at ??
        c.expireTime ?? c.expire_time ?? c.validUntil ?? c.valid_until ?? c.expiry ?? 0;

      const endSec =
        typeof endRaw === "string" && isNaN(Number(endRaw))
          ? Math.floor(new Date(endRaw).getTime() / 1000)
          : Number(endRaw || 0);
      const daysLeft = endSec > nowSec ? Math.ceil((endSec - nowSec) / 86400) : 0;

      return {
        name: String(c.description || c.name || c.creditType || "AWS Credit").replace(/AWS\s*/i, "").trim(),
        initial,
        remaining,
        pct: Math.max(0, Math.min(100, pct)),
        expLabel: endSec > 0 ? formatExp(endSec) : "",
        daysLeft,
      };
    })
    .sort((a, b) => b.remaining - a.remaining);

  const sumRem = credits.reduce((s, c) => s + c.remaining, 0);
  const sumInit = credits.reduce((s, c) => s + c.initial, 0);

  const totalRemaining = Number(
    raw?.totalRemaining ?? raw?.remaining ?? raw?.total_remaining ?? raw?.balance ?? sumRem
  ) || 0;
  const totalInitial = Number(raw?.totalInitial ?? raw?.initial ?? raw?.total_initial ?? sumInit) || 0;
  const totalUsed = Math.max(0, totalInitial - totalRemaining);
  const totalPct = totalInitial > 0
    ? Math.round((totalRemaining / totalInitial) * 100)
    : (credits.length ? Math.round(credits.reduce((s, c) => s + c.pct, 0) / credits.length) : 0);

  const validDays = credits.filter((c) => c.daysLeft > 0).map((c) => c.daysLeft);
  const minDaysLeft = validDays.length ? Math.min(...validDays) : 0;
  const nearestExp = credits.find((c) => c.daysLeft === minDaysLeft)?.expLabel || credits.find((c) => c.expLabel)?.expLabel || "";

  const trend7d = Array.isArray(raw?.trend7d) && raw.trend7d.length >= 2 ? raw.trend7d.map(Number) : null;
  const dailyBurn = raw?.dailyBurn != null ? Number(raw.dailyBurn) : null;
  const services = Array.isArray(raw?.services) && raw.services.length ? raw.services.slice(0, 4) : null;

  return {
    totalRemaining,
    totalInitial,
    totalUsed,
    totalPct,
    nearestExp,
    daysLeft: minDaysLeft,
    dailyBurn,
    credits,
    trend7d,
    services,
  };
}

// ==================== 右上角缓存状态徽标 ====================
function cacheBadge(d) {
  const label = d.cacheTimeLabel ? `缓存 ${d.cacheTimeLabel}` : "缓存";
  return {
    type: "stack",
    direction: "row",
    alignItems: "center",
    gap: 4,
    children: [
      { type: "image", src: svgDot("#FF9F0A"), width: 6, height: 6, resizeMode: "contain" },
      { type: "text", text: label, font: { size: 9, weight: "semibold" }, textColor: C.accent },
    ],
  };
}

// ==================== 1. Small (2×2) ====================
function renderSmall(d) {
  const statusColor = d.isCached ? "#FF9F0A" : (d.daysLeft > 0 && d.daysLeft <= 30 ? "#FF453A" : "#30D158");
  const rightFooter = d.nearestExp ? `Exp ${d.nearestExp}` : `Total ${fmtMoney(d.totalInitial, 0)}`;

  return {
    type: "widget",
    padding: 13,
    backgroundColor: C.bg,
    children: [
      {
        type: "stack",
        direction: "row",
        alignItems: "center",
        gap: 4,
        children: [
          { type: "text", text: `AWS · ${d.credits.length}`, font: { size: 11, weight: "bold" }, textColor: C.textPrimary },
          { type: "spacer" },
          ...(d.isCached
            ? [
                { type: "text", text: "缓存", font: { size: 9, weight: "semibold" }, textColor: C.accent },
                { type: "image", src: svgDot("#FF9F0A"), width: 7, height: 7, resizeMode: "contain" },
              ]
            : [
                ...(d.daysLeft > 0
                  ? [{ type: "text", text: `${d.daysLeft}d`, font: { size: 10, weight: "semibold" }, textColor: C.textMuted }]
                  : []),
                { type: "image", src: svgDot(statusColor), width: 7, height: 7, resizeMode: "contain" },
              ]),
        ],
      },
      { type: "spacer" },
      {
        type: "stack",
        direction: "row",
        alignItems: "center",
        children: [
          { type: "spacer" },
          {
            type: "image",
            src: svgRing(d.totalPct, fmtMoney(d.totalRemaining, 1), `${d.totalPct}% left`, 100),
            width: 100,
            height: 100,
            resizeMode: "contain",
          },
          { type: "spacer" },
        ],
      },
      { type: "spacer" },
      {
        type: "stack",
        direction: "row",
        alignItems: "center",
        children: [
          { type: "text", text: `Used ${fmtMoney(d.totalUsed, 1)}`, font: { size: 10, weight: "medium" }, textColor: C.textMuted },
          { type: "spacer" },
          { type: "text", text: rightFooter, font: { size: 10, weight: "medium" }, textColor: C.textMuted },
        ],
      },
    ],
  };
}

// ==================== 2. Medium (4×2) ====================
function renderMedium(d) {
  const top2 = d.credits.slice(0, 2);
  const sparkData = d.trend7d || [18, 24, 21, 32, 28, 36, 42];

  return {
    type: "widget",
    padding: [15, 18, 15, 18],
    backgroundColor: C.bg,
    children: [
      {
        type: "stack",
        direction: "row",
        gap: 12,
        alignItems: "center",
        children: [
          {
            type: "stack",
            direction: "column",
            flex: 1,
            gap: 4,
            children: [
              {
                type: "stack",
                direction: "row",
                alignItems: "center",
                gap: 5,
                children: [
                  { type: "image", src: svgDot(d.isCached ? "#FF9F0A" : "#30D158"), width: 7, height: 7, resizeMode: "contain" },
                  { type: "text", text: "AWS CREDITS", font: { size: 10, weight: "semibold" }, textColor: C.textMuted },
                ],
              },
              { type: "text", text: fmtMoney(d.totalRemaining, 2), font: { size: 25, weight: "bold" }, textColor: C.textPrimary },
              {
                type: "text",
                text: `${d.totalPct}% of ${fmtMoney(d.totalInitial, 0)}`,
                font: { size: 11 },
                textColor: C.textSecondary,
              },
              { type: "spacer" },
              {
                type: "image",
                src: svgSparkline(sparkData, 128, 40),
                width: 128,
                height: 40,
                resizeMode: "contain",
              },
              {
                type: "text",
                text: d.dailyBurn != null
                  ? `Burn $${d.dailyBurn.toFixed(1)}/d`
                  : `Used ${fmtMoney(d.totalUsed, 2)} · ${d.credits.length} items`,
                font: { size: 10 },
                textColor: C.textMuted,
              },
            ],
          },
          {
            type: "stack",
            direction: "column",
            flex: 1,
            gap: d.isCached ? 5 : 8,
            children: [
              ...(d.isCached
                ? [{ type: "stack", direction: "row", children: [{ type: "spacer" }, cacheBadge(d)] }]
                : []),
              ...(top2.length
                ? top2.map((c) => glassCreditCard(c, 124))
                : [{ type: "text", text: "No active credits", font: { size: 11 }, textColor: C.textMuted }]),
            ],
          },
        ],
      },
    ],
  };
}

// ==================== 3. Large (4×4) ====================
function renderLarge(d) {
  const top3 = d.credits.slice(0, 3);
  const colors = ["#FF9F0A", "#30D158", "#BF5AF2", "#0A84FF"];
  const pillText = d.daysLeft > 0
    ? `${d.daysLeft}d left · Exp ${d.nearestExp}`
    : `${d.credits.length} Active · Total ${fmtMoney(d.totalInitial, 0)}`;

  const breakdown = d.services
    ? d.services
    : d.credits.slice(0, 4).map((c) => ({ name: c.name.slice(0, 12), amount: c.remaining }));

  return {
    type: "widget",
    padding: 16,
    gap: 10,
    backgroundColor: C.bg,
    children: [
      {
        type: "stack",
        direction: "row",
        alignItems: "center",
        children: [
          {
            type: "stack",
            direction: "column",
            gap: 5,
            children: [
              { type: "text", text: "AWS CREDITS", font: { size: 10, weight: "semibold" }, textColor: C.textMuted },
              { type: "text", text: fmtMoney(d.totalRemaining, 2), font: { size: 28, weight: "bold" }, textColor: C.textPrimary },
              {
                type: "stack",
                direction: "row",
                padding: [3, 8, 3, 8],
                backgroundColor: C.pillBg,
                borderRadius: 10,
                children: [
                  {
                    type: "text",
                    text: pillText,
                    font: { size: 10, weight: "semibold" },
                    textColor: d.daysLeft > 0 && d.daysLeft <= 30 ? "#FF453A" : C.pillText,
                  },
                ],
              },
            ],
          },
          { type: "spacer" },
          {
            type: "stack",
            direction: "column",
            alignItems: "end",
            gap: 4,
            children: [
              ...(d.isCached ? [cacheBadge(d)] : []),
              {
                type: "image",
                src: svgRing(d.totalPct, `${d.totalPct}%`, "", d.isCached ? 52 : 60),
                width: d.isCached ? 52 : 60,
                height: d.isCached ? 52 : 60,
                resizeMode: "contain",
              },
            ],
          },
        ],
      },
      {
        type: "stack",
        direction: "column",
        padding: 12,
        gap: 10,
        backgroundColor: C.cardBg,
        borderColor: C.cardBorder,
        borderWidth: 1,
        borderRadius: 14,
        children: top3.length
          ? top3.map((c) => largeCreditRow(c))
          : [{ type: "text", text: "No active credits", font: { size: 12 }, textColor: C.textMuted }],
      },
      {
        type: "stack",
        direction: "column",
        padding: 12,
        gap: 8,
        backgroundColor: C.cardBg,
        borderColor: C.cardBorder,
        borderWidth: 1,
        borderRadius: 14,
        children: [
          {
            type: "stack",
            direction: "row",
            children: [
              {
                type: "text",
                text: d.services ? "SERVICE ALLOCATION" : "CREDIT BREAKDOWN",
                font: { size: 10, weight: "semibold" },
                textColor: C.textMuted,
              },
              { type: "spacer" },
              {
                type: "text",
                text: `Used ${fmtMoney(d.totalUsed, 2)}`,
                font: { size: 10 },
                textColor: C.textSecondary,
              },
            ],
          },
          { type: "image", src: svgSegmentedBar(breakdown, colors, 300, 10), width: 300, height: 10, resizeMode: "contain" },
          {
            type: "stack",
            direction: "row",
            alignItems: "center",
            gap: 10,
            children: [
              {
                type: "stack",
                direction: "column",
                flex: 1,
                gap: 5,
                children: [0, 2].map((idx) => ({
                  type: "stack",
                  direction: "row",
                  gap: 10,
                  children: [0, 1].map((offset) => {
                    const item = breakdown[idx + offset];
                    if (!item) return { type: "spacer" };
                    return {
                      type: "stack",
                      direction: "row",
                      alignItems: "center",
                      gap: 5,
                      flex: 1,
                      children: [
                        { type: "image", src: svgDot(colors[idx + offset]), width: 6, height: 6, resizeMode: "contain" },
                        {
                          type: "text",
                          text: `${item.name} ${fmtMoney(item.amount, 0)}`,
                          font: { size: 10, weight: "medium" },
                          textColor: C.textLegend,
                          maxLines: 1,
                        },
                      ],
                    };
                  }),
                })),
              },
              ...(d.trend7d
                ? [{ type: "image", src: svgMiniBars(d.trend7d, 106, 40), width: 106, height: 40, resizeMode: "contain" }]
                : []),
            ],
          },
        ],
      },
    ],
  };
}

// ==================== 复用子组件 ====================
function glassCreditCard(c, barW) {
  return {
    type: "stack",
    direction: "column",
    padding: [8, 10, 8, 10],
    gap: 6,
    backgroundColor: C.cardBg,
    borderColor: C.cardBorder,
    borderWidth: 1,
    borderRadius: 11,
    children: [
      {
        type: "stack",
        direction: "row",
        alignItems: "center",
        gap: 4,
        children: [
          { type: "text", text: c.name.slice(0, 12), font: { size: 11, weight: "semibold" }, textColor: C.textPrimary, maxLines: 1 },
          { type: "spacer" },
          { type: "text", text: fmtMoney(c.remaining, 2), font: { size: 11, weight: "semibold" }, textColor: C.accent },
        ],
      },
      { type: "image", src: svgCapsuleBar(c.pct, barW, 5), width: barW, height: 5, resizeMode: "contain" },
    ],
  };
}

function largeCreditRow(c) {
  const rightLabel = c.expLabel ? `Exp ${c.expLabel}` : `${fmtMoney(c.remaining, 2)} / ${fmtMoney(c.initial, 0)}`;
  return {
    type: "stack",
    direction: "column",
    gap: 5,
    children: [
      {
        type: "stack",
        direction: "row",
        alignItems: "center",
        children: [
          { type: "text", text: c.name.slice(0, 22), font: { size: 12, weight: "semibold" }, textColor: C.textPrimary, maxLines: 1 },
          { type: "spacer" },
          { type: "text", text: rightLabel, font: { size: 10 }, textColor: C.textSecondary },
        ],
      },
      {
        type: "stack",
        direction: "row",
        alignItems: "center",
        gap: 8,
        children: [
          { type: "image", src: svgCapsuleBar(c.pct, 250, 5), width: 250, height: 5, resizeMode: "contain" },
          { type: "spacer" },
          { type: "text", text: `${c.pct}%`, font: { size: 10, weight: "semibold" }, textColor: C.accent },
        ],
      },
    ],
  };
}

// ==================== SVG 矢量生成器 ====================
function svgUri(svg) {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function svgDot(color) {
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="${color}"/></svg>`);
}

function svgRing(pct, title, sub, size) {
  const r = 42;
  const sw = 9;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct));
  const arcLen = p >= 100 ? c : p <= 0 ? 0 : Math.max(1, c * (p / 100) - sw);
  const offset = c - arcLen;

  const subNode = sub
    ? `<text x="55" y="70" text-anchor="middle" fill="#8E8E93" font-size="10" font-family="-apple-system">${sub}</text>`
    : "";
  const titleY = sub ? 54 : 60;
  const titleSize = sub ? 17 : 20;

  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 110 110">
    <defs>
      <linearGradient id="ag" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FF9F0A"/><stop offset="100%" stop-color="#FF5E00"/>
      </linearGradient>
    </defs>
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="rgba(120,120,128,0.22)" stroke-width="${sw}"/>
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="url(#ag)" stroke-width="${sw}"
      stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
      transform="rotate(-90 55 55)"/>
    <text x="55" y="${titleY}" text-anchor="middle" fill="#FF7A00" font-size="${titleSize}" font-weight="700" font-family="-apple-system">${title}</text>
    ${subNode}
  </svg>`);
}

function svgCapsuleBar(pct, w, h) {
  const fw = Math.max(4, Math.round((w * Math.max(0, Math.min(100, pct))) / 100));
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#FF6B00"/><stop offset="100%" stop-color="#FF9F0A"/></linearGradient></defs>
    <rect width="${w}" height="${h}" rx="${h / 2}" fill="rgba(120,120,128,0.20)"/>
    <rect width="${fw}" height="${h}" rx="${h / 2}" fill="url(#bg)"/>
  </svg>`);
}

function svgSparkline(values, w, h) {
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const padY = 8;
  const pts = values.map((v, i) => ({
    x: (i / (values.length - 1)) * (w - 8) + 4,
    y: h - padY - ((v - min) / span) * (h - padY * 2),
  }));

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const cx = ((pts[i - 1].x + pts[i].x) / 2).toFixed(1);
    d += ` C ${cx} ${pts[i - 1].y.toFixed(1)}, ${cx} ${pts[i].y.toFixed(1)}, ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}`;
  }
  const area = `${d} L ${pts[pts.length - 1].x.toFixed(1)} ${h} L ${pts[0].x.toFixed(1)} ${h} Z`;
  const last = pts[pts.length - 1];

  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="af" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FF9F0A" stop-opacity="0.40"/><stop offset="100%" stop-color="#FF9F0A" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <path d="${area}" fill="url(#af)"/>
    <path d="${d}" fill="none" stroke="#FF8A00" stroke-width="2" stroke-linecap="round"/>
    <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="5" fill="#FF9F0A" fill-opacity="0.35"/>
    <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="2.5" fill="#FF6B00"/>
  </svg>`);
}

function svgSegmentedBar(services, colors, w, h) {
  const total = services.reduce((s, i) => s + (i.amount || 0), 0) || 1;
  let x = 0;
  const gap = 2;
  const rects = services
    .map((s, i) => {
      const segW = Math.max(6, Math.round(((s.amount || 0) / total) * (w - gap * (services.length - 1))));
      const r = `<rect x="${x}" y="0" width="${segW}" height="${h}" rx="3" fill="${colors[i % colors.length]}"/>`;
      x += segW + gap;
      return r;
    })
    .join("");
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${rects}</svg>`);
}

function svgMiniBars(values, w, h) {
  const list = values.slice(-7);
  const max = Math.max(...list, 1);
  const bw = 9;
  const gap = (w - bw * list.length) / Math.max(1, list.length - 1);
  const labels = ["M", "T", "W", "T", "F", "S", "7"];
  const bars = list
    .map((v, i) => {
      const x = i * (bw + gap);
      const bh = Math.max(4, Math.round((v / max) * (h - 14)));
      const y = h - 12 - bh;
      return `<rect x="${x.toFixed(1)}" y="0" width="${bw}" height="${h - 12}" rx="3" fill="rgba(120,120,128,0.20)"/>
              <rect x="${x.toFixed(1)}" y="${y}" width="${bw}" height="${bh}" rx="3" fill="#FF9F0A"/>
              <text x="${(x + bw / 2).toFixed(1)}" y="${h - 2}" text-anchor="middle" fill="#8E8E93" font-size="8" font-family="-apple-system">${labels[i] || ""}</text>`;
    })
    .join("");
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${bars}</svg>`);
}

function fmtMoney(n, dec = 0) {
  return "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

function formatExp(sec) {
  const dt = new Date(sec * 1000);
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${m}/${d}`;
}

function formatTimeHM(ts) {
  const dt = new Date(ts);
  const h = String(dt.getHours()).padStart(2, "0");
  const m = String(dt.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function renderError(msg) {
  return {
    type: "widget",
    padding: 16,
    backgroundColor: C.bg,
    children: [
      { type: "text", text: "AWS Credits Error", font: { size: 13, weight: "bold" }, textColor: "#FF453A" },
      { type: "text", text: msg, font: { size: 11 }, textColor: C.textMuted, maxLines: 3 },
    ],
  };
}
