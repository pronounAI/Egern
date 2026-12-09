// Server Monitor Widget for Egern (自适应深浅色 + 纯透明模式 + 持久化缓存)
// 环境变量：
//   host, username, password 或 privateKey, port（默认 22）
//   glass       = 1/true/yes/on → 完全透明模式，不设置任何背景（默认关闭，使用纯色深色/浅色背景）
//   flag        = 任意 emoji，如 🇸🇬  → 标题栏左侧显示的国旗/图标（默认显示服务器图标）
//   displayName = 自定义名称，如 "Oracle Singapore" → 组件标题（默认使用主机名）
//
// 中号组件（systemMedium）的各处间距/圆环大小已按调好的效果写死在代码里
// （见 systemMedium 分支开头的 gapTitleToSpec / medGaugeSize / medStatRowGap 等常量），
// 不再通过环境变量控制；如需再调整，直接改那几行的数值即可。

export default async function (ctx) {
  const CACHE_KEY = '_widget_cache_v1';
  const META_KEY  = '_widget_meta_v1';

  // ---------- 工具函数 ----------
  const fmtBytes = b => {
    if (b >= 1e12) return (b / 1e12).toFixed(1) + 'T';
    if (b >= 1e9)  return (b / 1e9).toFixed(1) + 'G';
    if (b >= 1e6)  return (b / 1e6).toFixed(1) + 'M';
    if (b >= 1e3)  return (b / 1e3).toFixed(0) + 'K';
    return Math.round(b) + 'B';
  };

  const fmtBytesParts = b => {
    if (b >= 1e12) return [(b / 1e12).toFixed(1), 'TB/s'];
    if (b >= 1e9)  return [(b / 1e9).toFixed(1), 'GB/s'];
    if (b >= 1e6)  return [(b / 1e6).toFixed(1), 'MB/s'];
    if (b >= 1e3)  return [(b / 1e3).toFixed(1), 'KB/s'];
    return [Math.round(b).toString(), 'B/s'];
  };

  // 判断是否为严重性报错（配置缺失或认证失败）
  const isFatalError = msg =>
    /auth|authentication|permission denied|publickey|private\s*key|passphrase|handshake/i.test(msg);

  // 右上角简短报错文案（中/大号用）
  const formatShortError = msg => {
    if (/timeout|timed out/i.test(msg)) return '连接超时';
    if (/refused/i.test(msg)) return '连接被拒';
    if (/dns|resolve|enotfound/i.test(msg)) return '解析失败';
    if (/unreachable|network|offline|reset|closed|eof|socket/i.test(msg)) return '网络异常';
    if (/采集|parse|empty/i.test(msg)) return '采集异常';
    return '连接异常';
  };

  // 右上角超短报错文案（小号组件宽度有限）
  const formatTinyError = msg => {
    if (/timeout|timed out/i.test(msg)) return '超时';
    if (/refused/i.test(msg)) return '被拒';
    if (/dns|resolve|enotfound/i.test(msg)) return '解析';
    if (/unreachable|network|offline|reset|closed|eof|socket/i.test(msg)) return '离线';
    return '异常';
  };

  // ---------- 数据获取与持久化缓存 ----------
  let d;
  const { host, username, password, privateKey, port } = ctx.env;
  const portNum = Number(port || 22);
  const cachedWrap = ctx.storage.getJSON(CACHE_KEY);
  const hasValidCache = Boolean(
    host &&
    cachedWrap &&
    cachedWrap.host === host &&
    cachedWrap.port === portNum &&
    cachedWrap.data
  );

  let session;
  try {
    if (!host || !username) {
      const cfgErr = new Error('请配置 host 和 username');
      cfgErr.fatal = true;
      throw cfgErr;
    }

    // 若切换了服务器，重置差值采样基线，避免新旧机器计数器相减产生异常尖峰
    const prevMeta = ctx.storage.getJSON(META_KEY);
    if (!prevMeta || prevMeta.host !== host || prevMeta.port !== portNum) {
      ctx.storage.setJSON('_cpu', null);
      ctx.storage.setJSON('_cpuH', []);
      ctx.storage.setJSON('_memH', []);
      ctx.storage.setJSON('_net', null);
      ctx.storage.setJSON('_dsk', null);
      ctx.storage.setJSON(META_KEY, { host, port: portNum });
    }

    session = await ctx.ssh.connect({
      host,
      port: portNum,
      username,
      ...(privateKey ? { privateKey } : { password }),
      timeout: 8000,
    });

    const SEP = '<<SEP>>';
    const cmds = [
      'hostname -s 2>/dev/null || hostname',
      'cat /proc/loadavg',
      'cat /proc/uptime',
      'head -1 /proc/stat',
      'free -b',
      'df -B1 / | tail -1',
      'nproc',
      'uname -r',
      "awk '/^ *(eth|en|wlan|ens|eno|bond|veth)/{rx+=$2;tx+=$10}END{print rx,tx}' /proc/net/dev",
      'cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || cat /sys/class/hwmon/hwmon0/temp1_input 2>/dev/null || echo 0',
      "awk '$3~/^(sd[a-z]|vd[a-z]|nvme[0-9]+n[0-9]+|mmcblk[0-9]+)$/{r+=$6;w+=$10}END{print r*512,w*512}' /proc/diskstats 2>/dev/null || echo '0 0'",
      "ls /proc 2>/dev/null | grep -c '^[0-9]' || echo 0",
    ];

    const { stdout } = await session.exec(cmds.join(` && echo '${SEP}' && `));

    const p = (stdout || '').split(SEP).map(s => s.trim());
    if (p.length < 6 || !p[0]) {
      throw new Error('采集输出不完整');
    }

    const hostname = p[0] || 'server';
    const la = (p[1] || '0 0 0').split(' ');
    const load = [la[0], la[1], la[2]];

    const uptimeSec = parseFloat((p[2] || '0').split(' ')[0]) || 0;
    const uptimeDays = Math.floor(uptimeSec / 86400);
    const uptimeHours = Math.floor((uptimeSec % 86400) / 3600);
    const uptimeMins = Math.floor((uptimeSec % 3600) / 60);
    const uptime = `${uptimeDays}d ${uptimeHours}h ${uptimeMins}m`;

    // CPU
    const cpuNums = (p[3] || '').replace(/^cpu\s+/, '').split(/\s+/).map(Number);
    const cpuTotal = cpuNums.reduce((a, b) => a + b, 0);
    const cpuIdle = cpuNums[3] || 0;

    const prevCpu = ctx.storage.getJSON('_cpu');
    let cpuPct = 0;

    if (prevCpu && cpuTotal > prevCpu.t) {
      cpuPct = Math.round(
        ((cpuTotal - prevCpu.t - (cpuIdle - prevCpu.i)) /
          (cpuTotal - prevCpu.t)) * 100
      );
    }

    ctx.storage.setJSON('_cpu', { t: cpuTotal, i: cpuIdle });
    cpuPct = Math.max(0, Math.min(100, cpuPct || 0));

    const cpuHist = ctx.storage.getJSON('_cpuH') || [];
    cpuHist.push(cpuPct);
    while (cpuHist.length > 20) cpuHist.shift();
    ctx.storage.setJSON('_cpuH', cpuHist);

    // Memory
    const memLine = (p[4] || '').split('\n').find(l => /^Mem:/.test(l)) || '';
    const swapLine = (p[4] || '').split('\n').find(l => /^Swap:/.test(l)) || '';
    const mm = memLine.split(/\s+/);
    const sm = swapLine.split(/\s+/);

    const memTotal = Number(mm[1]) || 1;
    const memUsed = Number(mm[2]) || 0;
    const memPct = Math.round((memUsed / memTotal) * 100);

    const swapTotal = Number(sm[1]) || 0;
    const swapUsed = Number(sm[2]) || 0;
    const swapPct = swapTotal > 0 ? Math.round((swapUsed / swapTotal) * 100) : 0;

    const memHist = ctx.storage.getJSON('_memH') || [];
    memHist.push(memPct);
    while (memHist.length > 20) memHist.shift();
    ctx.storage.setJSON('_memH', memHist);

    // Disk
    const df = (p[5] || '').split(/\s+/);
    const diskTotal = Number(df[1]) || 1;
    const diskUsed = Number(df[2]) || 0;
    const diskPct = parseInt(df[4]) || 0;

    const cores = parseInt(p[6]) || 1;
    const kernel = (p[7] || '').split('-')[0];

    // Network
    const nn = (p[8] || '0 0').split(' ');
    const netRx = Number(nn[0]) || 0;
    const netTx = Number(nn[1]) || 0;

    const prevNet = ctx.storage.getJSON('_net');
    const now = Date.now();
    let rxRate = 0;
    let txRate = 0;

    if (prevNet && prevNet.ts) {
      const el = (now - prevNet.ts) / 1000;
      if (el > 0 && el < 3600) {
        rxRate = Math.max(0, (netRx - prevNet.rx) / el);
        txRate = Math.max(0, (netTx - prevNet.tx) / el);
      }
    }

    ctx.storage.setJSON('_net', { rx: netRx, tx: netTx, ts: now });

    // Temperature
    const tempRaw = parseInt(p[9]) || 0;
    const temp = tempRaw > 1000 ? Math.round(tempRaw / 1000) : tempRaw;

    // Disk I/O
    const dio = (p[10] || '0 0').split(' ');
    const drt = Number(dio[0]) || 0;
    const dwt = Number(dio[1]) || 0;

    const prevDsk = ctx.storage.getJSON('_dsk');
    let diskRd = 0;
    let diskWr = 0;

    if (prevDsk && prevDsk.ts) {
      const el = (now - prevDsk.ts) / 1000;
      if (el > 0 && el < 3600) {
        diskRd = Math.max(0, (drt - prevDsk.r) / el);
        diskWr = Math.max(0, (dwt - prevDsk.w) / el);
      }
    }

    ctx.storage.setJSON('_dsk', { r: drt, w: dwt, ts: now });

    const procs = parseInt(p[11]) || 0;

    d = {
      hostname, load, uptime, uptimeDays, cpuPct, cpuHist, cores, kernel,
      memTotal, memUsed, memPct, memHist, swapTotal, swapUsed, swapPct,
      diskTotal, diskUsed, diskPct, diskRd, diskWr,
      rxRate, txRate, netRx, netTx, temp, procs
    };

    // 持久化保存最新成功快照
    ctx.storage.setJSON(CACHE_KEY, {
      host,
      port: portNum,
      ts: now,
      data: d
    });

  } catch (e) {
    const errMsg = String(e.message || e);
    const fatal = Boolean(e.fatal) || isFatalError(errMsg) || !hasValidCache;

    if (fatal) {
      d = { error: errMsg };
    } else {
      // 非严重性报错且有持久化缓存：沿用缓存数据，仅标记右上角状态
      d = {
        ...cachedWrap.data,
        staleError: errMsg,
        staleErrorLabel: formatShortError(errMsg),
        staleErrorShort: formatTinyError(errMsg),
        cachedTs: cachedWrap.ts
      };
    }
  } finally {
    if (session) {
      try {
        await session.close();
      } catch (_) {}
    }
  }

  // ---------- 主题 ----------
  const glass = ['1', 'true', 'yes', 'on'].includes(
    String(ctx.env.glass || '').toLowerCase()
  );

  const C = {
    barBg:  { light: '#E5E5EA', dark: '#3A3A3C' },
    divider:{ light: '#D1D1D6', dark: '#48484A' },
    text:   { light: '#1C1C1E', dark: '#F5F5F7' },
    muted:  { light: '#8E8E93', dark: '#8E8E93' },
    dim:    { light: '#AEAEB2', dark: '#636366' },
    cpu:    { light: '#34C759', dark: '#30D158' },
    mem:    { light: '#007AFF', dark: '#0A84FF' },
    disk:   { light: '#FF9500', dark: '#FF9F0A' },
    net:    { light: '#FF2D55', dark: '#FF375F' },
    temp:   { light: '#FF3B30', dark: '#FF453A' },
    warn:   { light: '#FF9500', dark: '#FF9F0A' }
  };

  const pctColor = (pct, lo = 60, hi = 85) => {
    if (pct >= hi) return C.temp;
    if (pct >= lo) return C.warn;
    return C.cpu;
  };

  const gaugeStrokeColor = pct => {
    if (pct >= 85) return '#FF453A';
    if (pct >= 60) return '#FF9F0A';
    return '#FF9F0A';
  };

  const bg = glass
    ? {}
    : {
        backgroundColor: { light: '#FAF8F0', dark: '#121111' }
      };

  // ---------- 通用组件 ----------
  const hDivider = () => ({
    type: 'stack',
    direction: 'row',
    height: 1,
    children: [
      {
        type: 'stack',
        height: 1,
        backgroundColor: C.divider,
        flex: 1,
        children: []
      }
    ]
  });

  // 圆环：灰色完整轨道 + 按用量的绿色弧（path 方式，从顶部开始，圆角端点）
  // 宽度增加三分之二（6→10），向内外各扩展三分之一；浅色模式轨道使用浅灰色（与深色模式轨道风格一致）
  const gaugeSvg = pct => {
    const p = Math.max(0, Math.min(100, pct));
    const r = 36;
    const cx = 50;
    const cy = 50;
    const sw = 6; // 原 6，增加 2/3，内外各扩 1/3
    const strokeColor = gaugeStrokeColor(p);

    let svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'>`;
    svg += `<style>
      .track { stroke: #E5E5EA; }
      @media (prefers-color-scheme: dark) {
        .track { stroke: #3A3A3C; }
      }
    </style>`;
    svg += `<circle class='track' cx='${cx}' cy='${cy}' r='${r}' fill='none' stroke-width='${sw}'/>`;

    if (p > 0.5) {
      const angle = (p / 100) * 2 * Math.PI - Math.PI / 2;
      const endX = (cx + r * Math.cos(angle)).toFixed(2);
      const endY = (cy + r * Math.sin(angle)).toFixed(2);
      const largeArc = p > 50 ? 1 : 0;
      const pathD = `M ${cx} ${cy - r} A ${r} ${r} 0 ${largeArc} 1 ${endX} ${endY}`;
      svg += `<path d='${pathD}' fill='none' stroke='${strokeColor}' stroke-width='${sw}' stroke-linecap='round'/>`;
    }

    svg += `</svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  };

  const gauge = (label, pct, size = 76, fontSize = 12) => ({
    type: 'stack',
    direction: 'column',
    alignItems: 'center',
    gap: 4,
    children: [
      {
        type: 'text',
        text: label,
        font: { size: 'caption1', weight: 'medium' },
        textColor: C.dim
      },
      {
        type: 'stack',
        width: size,
        height: size,
        backgroundImage: gaugeSvg(pct),
        direction: 'row',
        alignItems: 'center',
        children: [
          { type: 'spacer' },
          {
            type: 'text',
            text: `${Math.round(pct)}%`,
            font: { size: fontSize, weight: 'bold', family: 'Menlo' },
            textColor: { light: '#000000', dark: '#FFFFFF' },
            textAlign: 'center'
          },
          { type: 'spacer' }
        ]
      }
    ]
  });

  const gaugeCircleOnly = (pct, size, fontSize) => ({
    type: 'stack',
    width: size,
    height: size,
    backgroundImage: gaugeSvg(pct),
    direction: 'row',
    alignItems: 'center',
    children: [
      { type: 'spacer' },
      {
        type: 'text',
        text: `${Math.round(pct)}%`,
        font: { size: fontSize, weight: 'bold', family: 'Menlo' },
        textColor: { light: '#000000', dark: '#FFFFFF' },
        textAlign: 'center'
      },
      { type: 'spacer' }
    ]
  });

  const specItem = (icon, text, size = 13) => ({
    type: 'stack',
    direction: 'row',
    alignItems: 'center',
    gap: 4,
    children: [
      {
        type: 'image',
        src: `sf-symbol:${icon}`,
        color: C.muted,
        width: size,
        height: size
      },
      {
        type: 'text',
        text,
        font: { size: 'caption1', weight: 'medium' },
        textColor: C.muted
      }
    ]
  });

  const statLine = (icon, value, unit, fontSize = 16, iconSize = fontSize - 1, unitSize = 11, rowHeight) => ({
    type: 'stack',
    direction: 'row',
    alignItems: 'center',
    gap: 5,
    ...(rowHeight ? { height: rowHeight } : {}),
    children: [
      {
        type: 'image',
        src: `sf-symbol:${icon}`,
        color: C.dim,
        width: iconSize,
        height: iconSize
      },
      {
        type: 'text',
        text: value,
        font: { size: fontSize, weight: 'bold', family: 'Menlo' },
        textColor: C.text,
        maxLines: 1,
        minScale: 0.6
      },
      {
        type: 'text',
        text: unit,
        font: { size: unitSize },
        textColor: C.muted,
        maxLines: 1,
        minScale: 0.6
      }
    ]
  });

  // ---------- 严重性错误态（无可用缓存或配置/鉴权错误） ----------
  if (d.error) {
    return {
      type: 'widget',
      padding: 16,
      gap: 8,
      ...bg,
      children: [
        {
          type: 'stack',
          direction: 'row',
          alignItems: 'center',
          gap: 8,
          children: [
            {
              type: 'image',
              src: 'sf-symbol:exclamationmark.triangle.fill',
              color: C.temp,
              width: 20,
              height: 20
            },
            {
              type: 'text',
              text: '连接失败',
              font: { size: 'headline', weight: 'bold' },
              textColor: C.text
            }
          ]
        },
        {
          type: 'text',
          text: d.error,
          font: { size: 'caption1' },
          textColor: C.muted,
          maxLines: 4
        }
      ]
    };
  }

  const worstPct = Math.max(d.cpuPct, d.memPct, d.diskPct);
  const statusColor = pctColor(worstPct);
  const statusText = worstPct >= 85 ? 'Critical' : worstPct >= 60 ? 'Busy' : 'Online';

  const flag = ctx.env.flag || '';
  const displayName = ctx.env.displayName || d.hostname;

  // ---------- 锁屏 ----------
  if (ctx.widgetFamily === 'accessoryInline') {
    const suffix = d.staleError ? ` ⚠️${d.staleErrorShort}` : '';
    return {
      type: 'widget',
      children: [{ type: 'text', text: `${d.hostname}  CPU ${d.cpuPct}%  MEM ${d.memPct}%${suffix}` }]
    };
  }

  if (ctx.widgetFamily === 'accessoryCircular') {
    return {
      type: 'widget',
      padding: 4,
      children: [
        { type: 'spacer' },
        {
          type: 'text',
          text: `${d.cpuPct}%`,
          font: { size: 'title2', weight: 'bold' },
          textAlign: 'center',
          textColor: C.text
        },
        {
          type: 'text',
          text: d.staleError ? 'CPU!' : 'CPU',
          font: { size: 'caption2' },
          textAlign: 'center',
          textColor: d.staleError ? C.warn : C.muted
        },
        { type: 'spacer' }
      ]
    };
  }

  if (ctx.widgetFamily === 'accessoryRectangular') {
    return {
      type: 'widget',
      gap: 3,
      ...bg,
      children: [
        {
          type: 'stack',
          direction: 'row',
          alignItems: 'center',
          gap: 4,
          children: [
            {
              type: 'image',
              src: 'sf-symbol:server.rack',
              color: C.cpu,
              width: 11,
              height: 11
            },
            {
              type: 'text',
              text: displayName,
              font: { size: 'headline', weight: 'bold' },
              textColor: C.text,
              maxLines: 1
            },
            ...(d.staleError
              ? [
                  { type: 'spacer' },
                  {
                    type: 'image',
                    src: 'sf-symbol:exclamationmark.triangle.fill',
                    color: C.warn,
                    width: 10,
                    height: 10
                  }
                ]
              : [])
          ]
        },
        {
          type: 'text',
          text: `CPU ${d.cpuPct}%  MEM ${d.memPct}%  DSK ${d.diskPct}%`,
          font: { size: 11, family: 'Menlo' },
          textColor: C.text
        },
        {
          type: 'text',
          text: `↓${fmtBytes(d.rxRate)}/s  ↑${fmtBytes(d.txRate)}/s`,
          font: { size: 11, family: 'Menlo' },
          textColor: C.muted
        }
      ]
    };
  }

  // ---------- 小号 ----------
  // 2026-11-13 B 方案 v2：三环并排 + 分割线（只改小号，中/大号与锁屏分支未动）
  // 布局：标题行（国旗 + 名称 14 号字 + 在线绿点/右上角非严重报错）→ CPU/MEM/DISK 三个小圆环一排
  //      → 1px 分割线（复用中号的 hDivider）→ 底部实时网速
  if (ctx.widgetFamily === 'systemSmall') {
    const smallRingSvg = (pct, color) => {
      const p = Math.max(0, Math.min(100, pct));
      const r = 36;
      const cx = 50;
      const cy = 50;
      const sw = 6;
      let svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'>`;
      svg += `<style>
      .track { stroke: #E5E5EA; }
      @media (prefers-color-scheme: dark) {
        .track { stroke: #3A3A3C; }
      }
    </style>`;
      svg += `<circle class='track' cx='${cx}' cy='${cy}' r='${r}' fill='none' stroke-width='${sw}'/>`;
      if (p > 0.5) {
        const angle = (p / 100) * 2 * Math.PI - Math.PI / 2;
        const endX = (cx + r * Math.cos(angle)).toFixed(2);
        const endY = (cy + r * Math.sin(angle)).toFixed(2);
        const largeArc = p > 50 ? 1 : 0;
        svg += `<path d='M ${cx} ${cy - r} A ${r} ${r} 0 ${largeArc} 1 ${endX} ${endY}' fill='none' stroke='${color}' stroke-width='${sw}' stroke-linecap='round'/>`;
      }
      svg += `</svg>`;
      return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    };

    const miniRing = (label, pct, color) => ({
      type: 'stack',
      direction: 'column',
      alignItems: 'center',
      gap: 3,
      children: [
        {
          type: 'stack',
          width: 44,
          height: 44,
          backgroundImage: smallRingSvg(pct, color),
          direction: 'row',
          alignItems: 'center',
          children: [
            { type: 'spacer' },
            {
              type: 'text',
              text: `${Math.round(pct)}%`,
              font: { size: 10, weight: 'bold', family: 'Menlo' },
              textColor: { light: '#000000', dark: '#FFFFFF' },
              textAlign: 'center'
            },
            { type: 'spacer' }
          ]
        },
        {
          type: 'text',
          text: label,
          font: { size: 'caption2', weight: 'medium' },
          textColor: C.dim
        }
      ]
    });

    const smallRightStatus = d.staleError
      ? [
          {
            type: 'stack',
            direction: 'row',
            alignItems: 'center',
            gap: 2,
            children: [
              {
                type: 'image',
                src: 'sf-symbol:exclamationmark.triangle.fill',
                color: C.warn,
                width: 9,
                height: 9
              },
              {
                type: 'text',
                text: d.staleErrorShort,
                font: { size: 10, weight: 'medium' },
                textColor: C.warn,
                maxLines: 1
              }
            ]
          }
        ]
      : [
          {
            type: 'image',
            src: 'sf-symbol:circle.fill',
            color: statusColor,
            width: 7,
            height: 7
          }
        ];

    return {
      type: 'widget',
      padding: [8, 8, 8, 8],
      gap: 8,
      ...bg,
      children: [
        { type: 'spacer' },
        {
          type: 'stack',
          direction: 'row',
          alignItems: 'center',
          gap: 5,
          children: [
            flag
              ? { type: 'text', text: flag, font: { size: 14 } }
              : {
                  type: 'image',
                  src: 'sf-symbol:server.rack',
                  color: C.cpu,
                  width: 12,
                  height: 12
                },
            {
              type: 'text',
              text: displayName,
              font: { size: 14, weight: 'bold' },
              textColor: C.text,
              maxLines: 1,
              minScale: 0.75
            },
            { type: 'spacer' },
            ...smallRightStatus
          ]
        },
        {
          type: 'stack',
          direction: 'row',
          alignItems: 'center',
          children: [
            miniRing('CPU', d.cpuPct, '#30D158'),
            { type: 'spacer' },
            miniRing('MEM', d.memPct, '#0A84FF'),
            { type: 'spacer' },
            miniRing('DISK', d.diskPct, '#FF9F0A')
          ]
        },

        hDivider(),

        {
          type: 'stack',
          direction: 'row',
          children: [
            { type: 'spacer' },
            {
              type: 'text',
              text: `↓${fmtBytes(d.rxRate)}/s  ↑${fmtBytes(d.txRate)}/s`,
              font: { size: 11, family: 'Menlo' },
              textColor: C.muted
            },
            { type: 'spacer' }
          ]
        },
        { type: 'spacer' }
      ]
    };
  }

  // ---------- 中号（数值已按调好的效果写死，不再依赖环境变量） ----------
  if (ctx.widgetFamily === 'systemMedium') {
    const gapTitleToSpec   = 3;
    const gapSpecToDivider = 5;
    const gapDividerToMain = 0;

    const medGaugeSize     = 55;
    const medGaugeFontSize = 12;
    const medStatValueFontSize = 12;
    const medStatUnitFontSize  = 11;
    const medStatIconSize      = 12;

    const medTopPadding      = 18;
    const medLabelToContentGap = 0;

    const statLineHeight = 22;
    const statGap = 6;
    const statBlockHeight = statLineHeight * 2 + statGap;
    const mainRowHeight = Math.max(medGaugeSize, statBlockHeight);

    const contentCell = content => ({
      type: 'stack',
      direction: 'column',
      flex: 1,
      height: mainRowHeight,
      alignItems: 'center',
      children: [
        { type: 'spacer' },
        content,
        { type: 'spacer' }
      ]
    });

    const edgePinnedCell = (topLine, bottomLine) => ({
      type: 'stack',
      direction: 'column',
      flex: 1,
      height: mainRowHeight,
      alignItems: 'center',
      children: [
        topLine,
        { type: 'spacer', length: statGap },
        bottomLine
      ]
    });

    const columnLabel = text => ({
      type: 'stack',
      flex: 1,
      alignItems: 'center',
      children: [
        {
          type: 'text',
          text,
          font: { size: 'caption1', weight: 'medium' },
          textColor: C.dim
        }
      ]
    });

    const medRightStatus = d.staleError
      ? [
          {
            type: 'image',
            src: 'sf-symbol:exclamationmark.triangle.fill',
            color: C.warn,
            width: 11,
            height: 11
          },
          {
            type: 'text',
            text: d.staleErrorLabel,
            font: { size: 'caption2', weight: 'medium' },
            textColor: C.warn,
            maxLines: 1,
            minScale: 0.8
          }
        ]
      : [
          {
            type: 'image',
            src: 'sf-symbol:circle.fill',
            color: statusColor,
            width: 7,
            height: 7
          },
          {
            type: 'text',
            text: statusText,
            font: { size: 'caption2', weight: 'medium' },
            textColor: C.text
          }
        ];

    return {
      type: 'widget',
      padding: [0, 14],
      gap: 0,
      ...bg,
      children: [
        { type: 'spacer', length: medTopPadding },

        {
          type: 'stack',
          direction: 'row',
          alignItems: 'center',
          gap: 6,
          children: [
            flag
              ? { type: 'text', text: flag, font: { size: 16 } }
              : {
                  type: 'image',
                  src: 'sf-symbol:server.rack',
                  color: C.text,
                  width: 15,
                  height: 15
                },
            {
              type: 'text',
              text: displayName,
              font: { size: 'subheadline', weight: 'bold' },
              textColor: C.text,
              maxLines: 1,
              minScale: 0.8
            },
            { type: 'spacer' },
            ...medRightStatus
          ]
        },

        { type: 'spacer', length: gapTitleToSpec },

        {
          type: 'stack',
          direction: 'row',
          alignItems: 'center',
          children: [
            specItem('cpu', `${d.cores} Cores`, 10),
            { type: 'spacer' },
            specItem('memorychip', fmtBytes(d.memTotal), 10),
            { type: 'spacer' },
            specItem('internaldrive', fmtBytes(d.diskTotal), 10),
            { type: 'spacer' },
            specItem('power', `${d.uptimeDays}d`, 10)
          ]
        },

        { type: 'spacer', length: gapSpecToDivider },

        hDivider(),

        { type: 'spacer', length: gapDividerToMain },

        {
          type: 'stack',
          direction: 'row',
          alignItems: 'center',
          children: [
            columnLabel('CPU'),
            columnLabel('RAM'),
            columnLabel('NET'),
            columnLabel('DISK')
          ]
        },

        { type: 'spacer', length: medLabelToContentGap },

        {
          type: 'stack',
          direction: 'row',
          alignItems: 'center',
          gap: 6,
          children: [
            contentCell(
              gaugeCircleOnly(d.cpuPct, medGaugeSize, medGaugeFontSize)
            ),
            contentCell(
              gaugeCircleOnly(d.memPct, medGaugeSize, medGaugeFontSize)
            ),
            edgePinnedCell(
              statLine('arrow.up.circle', ...fmtBytesParts(d.txRate), medStatValueFontSize, medStatIconSize, medStatUnitFontSize, statLineHeight),
              statLine('arrow.down.circle', ...fmtBytesParts(d.rxRate), medStatValueFontSize, medStatIconSize, medStatUnitFontSize, statLineHeight)
            ),
            edgePinnedCell(
              statLine('r.circle', ...fmtBytesParts(d.diskRd), medStatValueFontSize, medStatIconSize, medStatUnitFontSize, statLineHeight),
              statLine('w.circle', ...fmtBytesParts(d.diskWr), medStatValueFontSize, medStatIconSize, medStatUnitFontSize, statLineHeight)
            )
          ]
        },

        { type: 'spacer', length: 18 }
      ]
    };
  }

  // ---------- 大号 ----------
  const largeRightStatus = d.staleError
    ? [
        {
          type: 'image',
          src: 'sf-symbol:exclamationmark.triangle.fill',
          color: C.warn,
          width: 13,
          height: 13
        },
        {
          type: 'text',
          text: d.staleErrorLabel,
          font: { size: 'subheadline', weight: 'medium' },
          textColor: C.warn,
          maxLines: 1,
          minScale: 0.8
        }
      ]
    : [
        {
          type: 'image',
          src: 'sf-symbol:circle.fill',
          color: statusColor,
          width: 9,
          height: 9
        },
        {
          type: 'text',
          text: statusText,
          font: { size: 'subheadline', weight: 'medium' },
          textColor: C.text
        }
      ];

  return {
    type: 'widget',
    padding: 16,
    gap: 12,
    ...bg,
    children: [
      {
        type: 'stack',
        direction: 'row',
        alignItems: 'center',
        gap: 8,
        children: [
          flag
            ? { type: 'text', text: flag, font: { size: 24 } }
            : {
                type: 'image',
                src: 'sf-symbol:server.rack',
                color: C.text,
                width: 24,
                height: 24
              },
          {
            type: 'text',
            text: displayName,
            font: { size: 22, weight: 'bold' },
            textColor: C.text,
            maxLines: 1,
            minScale: 0.8
          },
          { type: 'spacer' },
          ...largeRightStatus
        ]
      },
      {
        type: 'stack',
        direction: 'row',
        alignItems: 'center',
        children: [
          specItem('cpu', `${d.cores} Cores`),
          { type: 'spacer' },
          specItem('memorychip', fmtBytes(d.memTotal)),
          { type: 'spacer' },
          specItem('internaldrive', fmtBytes(d.diskTotal)),
          { type: 'spacer' },
          specItem('power', `${d.uptimeDays} Days`)
        ]
      },
      hDivider(),
      {
        type: 'stack',
        direction: 'row',
        alignItems: 'center',
        gap: 16,
        children: [
          gauge('CPU', d.cpuPct),
          gauge('RAM', d.memPct),
          {
            type: 'stack',
            direction: 'column',
            flex: 1,
            gap: 10,
            children: [
              {
                type: 'text',
                text: 'Network',
                font: { size: 'subheadline', weight: 'medium' },
                textColor: C.dim
              },
              statLine('arrow.up.circle', ...fmtBytesParts(d.txRate)),
              statLine('arrow.down.circle', ...fmtBytesParts(d.rxRate))
            ]
          },
          {
            type: 'stack',
            direction: 'column',
            flex: 1,
            gap: 10,
            children: [
              {
                type: 'text',
                text: 'Disk',
                font: { size: 'subheadline', weight: 'medium' },
                textColor: C.dim
              },
              statLine('r.circle', ...fmtBytesParts(d.diskRd)),
              statLine('w.circle', ...fmtBytesParts(d.diskWr))
            ]
          }
        ]
      }
    ]
  };
}
