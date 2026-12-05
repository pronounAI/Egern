# AWS Credits 接口部署提示词

把下面整个提示词复制，丢给任意 AI（Muse、ChatGPT 等），再回答它问的 4 个问题，它就能在你的 EC2 上把余额接口部署好。接口部署好后，拿到的 `API_URL` 和 `API_TOKEN` 填进 Egern 小组件就能用。

提示词里的服务器代码就是已经验证跑通过的那份（只把真实地址和账号换成了占位符），不用再改逻辑。

````text
你是一名熟悉 AWS 和 Linux 的运维工程师。请帮我在我自己的 EC2 服务器上部署一个「AWS 抵扣金查询接口」，供我 iPhone 上的 Egern 小组件查询余额。整个接口只读，不改任何 AWS 资源。

开始前，先问我下面 4 个问题，缺一个都不要擅自编造，等我回答齐了再动手：
1. EC2 的 SSH 地址和用户名（例如 root@1.2.3.4，或 ubuntu@xxx），以及登录方式（密码还是密钥文件）。
2. 我的 AWS 账号 ID（12 位数字），也就是抵扣金所在的账号。
3. 服务器用什么地址给小组件访问：Tailscale 内网 IP、公网 IP 还是域名？（推荐 Tailscale 内网 IP，不用开公网端口。）
4. EC2 是 Debian 还是 Ubuntu？你有没有 sudo 权限？

按顺序部署，每步做完验证通过再做下一步；出错先看日志（journalctl -u aws-credits-simple），把报错原样告诉我，不要反复重试同一条命令。

1. IAM（只读）：创建一个名为 aws-credits-agent-readonly 的策略，内容如下（只含 billing:GetCredits 和 sts:GetCallerIdentity），再创建一个同名角色，信任实体选 EC2，挂上这个策略，最后把角色附加到这台 EC2 实例上。优先用 AWS CLI 做；如果我没有给你管理员凭证，就一步步教我在 AWS 控制台点哪里。不要创建 Access Key，不要给写权限。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadCredits",
      "Effect": "Allow",
      "Action": ["billing:GetCredits", "sts:GetCallerIdentity"],
      "Resource": "*"
    }
  ]
}
```

2. 在 EC2 上安装依赖、建专用用户和目录（不要动服务器上已有的其他服务，改重要配置前先备份）：

```bash
sudo apt update && sudo apt install -y python3-venv python3-pip
sudo useradd --system --home-dir /opt/aws-credits-agent --shell /usr/sbin/nologin awscredits || true
sudo mkdir -p /opt/aws-credits-agent/data
sudo chown -R awscredits:awscredits /opt/aws-credits-agent
```

3. 按下面的内容原样写入三个文件（不要自己改代码逻辑，只把 <占位符> 换成我的真实值）。
   如果我选了 Tailscale 内网 IP 但服务器上还没装 Tailscale，先帮我装好并确认 tailscaled 在运行。

/opt/aws-credits-agent/server.py：

```python
#!/usr/bin/env python3
"""AWS Credits - simple version. Only GetCredits, on-demand + 30-min cache.

Env (in /etc/aws-credits-agent.env, 600 root:root):
  AWS_ACCOUNT_ID=<12 位 AWS 账号 ID>  # 必填
  API_TOKEN=<长随机串>               # 必填，Egern 用的 Bearer token
  HOST=<服务器的 Tailscale 内网 IP>   # 必填，只绑这个地址
  PORT=8787                     # default 8787
  CACHE_FILE=/opt/aws-credits-agent/data/cache.json
  CACHE_TTL_SECONDS=1800        # 30 min

No AI, no Cost Explorer, no allocation history, no DB, no forecast.
IAM needed on the EC2 instance profile (read-only):
  billing:GetCredits, sts:GetCallerIdentity
"""
import hmac
import json
import logging
import os
import sys
from datetime import datetime, timezone, timedelta
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("aws-credits-simple")

ACCOUNT_ID = os.getenv("AWS_ACCOUNT_ID", "").strip()
API_TOKEN = os.getenv("API_TOKEN", "").strip()
HOST = os.getenv("HOST", "127.0.0.1").strip()
PORT = int(os.getenv("PORT", "8787"))
CACHE_FILE = Path(os.getenv("CACHE_FILE", "/opt/aws-credits-agent/data/cache.json"))
CACHE_TTL = int(os.getenv("CACHE_TTL_SECONDS", "1800"))

if not ACCOUNT_ID or not ACCOUNT_ID.isdigit() or len(ACCOUNT_ID) != 12:
    log.error("AWS_ACCOUNT_ID must be a 12-digit account ID")
    sys.exit(2)
if not API_TOKEN:
    log.error("API_TOKEN is not configured")
    sys.exit(2)

def dec(v):
    try:
        return Decimal(str(v if v is not None else "0"))
    except (InvalidOperation, ValueError):
        return Decimal("0")

def amount(obj, field):
    a = (obj or {}).get(field) or {}
    return a.get("currencyCode", "UNKNOWN"), abs(dec(a.get("currencyAmount", "0")))

def days_to_expiry(end_date):
    if not end_date:
        return None
    try:
        dt = datetime.fromisoformat(str(end_date).replace("Z", "+00:00"))
    except ValueError:
        try:
            dt = datetime.strptime(str(end_date)[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return (dt.date() - datetime.now(timezone.utc).date()).days

def build_summary(payload):
    credits = payload.get("credits", [])
    totals = {}
    rows = []
    for c in credits:
        cur, initial = amount(c, "initialAmount")
        _, remaining = amount(c, "remainingAmount")
        est_obj = c.get("estimatedAmount")
        estimated = amount(c, "estimatedAmount")[1] if est_obj else remaining
        t = totals.setdefault(cur, {"initial": Decimal("0"), "remaining": Decimal("0"), "estimated_remaining": Decimal("0")})
        t["initial"] += initial
        t["remaining"] += remaining
        t["estimated_remaining"] += estimated
        rows.append({
            "credit_id": c.get("creditId"),
            "description": c.get("description"),
            "type": c.get("creditType"),
            "status": c.get("creditStatus", "UNKNOWN"),
            "currency": cur,
            "initial": str(initial),
            "remaining": str(remaining),
            "estimated_remaining": str(estimated),
            "start_date": c.get("startDate"),
            "end_date": c.get("endDate"),
            "days_to_expiry": days_to_expiry(c.get("endDate")),
            "services": c.get("applicableProductNames", []),
        })
    expiries = [(days_to_expiry(c.get("endDate")), c.get("endDate")) for c in credits]
    expiries = [(d, e) for d, e in expiries if d is not None]
    return {
        "captured_at": payload["captured_at"],
        "account_id": payload["account_id"],
        "credits_count": len(credits),
        "totals_by_currency": {k: {kk: str(vv) for kk, vv in v.items()} | {"used_by_balance_difference": str(max(Decimal("0"), v["initial"] - v["remaining"]))} for k, v in totals.items()},
        "credits": rows,
        "forecast_by_credit": [{"credit_id": r["credit_id"], "estimated_days_left": None, "days_to_expiry": r["days_to_expiry"]} for r in rows],
        "earliest_end_date": min((e for _, e in expiries), default=None),
        "min_days_to_expiry": min((d for d, _ in expiries), default=None),
        "stale": False,
    }

def fetch_from_aws():
    import boto3
    from botocore.config import Config
    cfg = Config(retries={"max_attempts": 3, "mode": "standard"})
    session = boto3.Session(region_name="us-east-1")
    sts = session.client("sts", config=cfg)
    identity = sts.get_caller_identity()
    if identity.get("Account") != ACCOUNT_ID:
        raise RuntimeError(f"AWS identity mismatch: configured={ACCOUNT_ID}, actual={identity.get('Account')}")
    billing = session.client("billing", region_name="us-east-1", config=cfg)
    start = datetime.now(timezone.utc) - timedelta(days=365)
    resp = billing.get_credits(accountId=ACCOUNT_ID, startDate=start, payerAccountFlag=False)
    payload = {
        "account_id": identity.get("Account"),
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "credits": resp.get("credits", []),
    }
    # JSON-ify datetimes/Decimals from boto3
    return json.loads(json.dumps(payload, default=str))

def load_cache():
    try:
        data = json.loads(CACHE_FILE.read_text())
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(data["captured_at"])).total_seconds()
        if age < CACHE_TTL:
            return data, False
        return data, True  # expired, but usable as stale fallback
    except Exception:
        return None, False

def save_cache(summary):
    try:
        CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = CACHE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(summary, ensure_ascii=False))
        tmp.replace(CACHE_FILE)
    except Exception as exc:
        log.warning("cache write failed: %s", exc)

def get_summary():
    cached, expired = load_cache()
    if cached and not expired:
        return cached, None
    try:
        payload = fetch_from_aws()
        summary = build_summary(payload)
        save_cache(summary)
        return summary, None
    except Exception as exc:
        log.warning("AWS fetch failed: %s: %s", type(exc).__name__, exc)
        if cached:
            stale = dict(cached)
            stale["stale"] = True
            stale["warning"] = f"{type(exc).__name__}: {exc}"
            return stale, None
        return None, f"{type(exc).__name__}: {exc}"

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        log.info("%s - %s", self.address_string(), fmt % args)
    def _send(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def _auth(self):
        if not API_TOKEN:
            return False
        return hmac.compare_digest(self.headers.get("Authorization") or "", "Bearer " + API_TOKEN)
    def do_GET(self):
        if self.path == "/api/v1/health":
            if not self._auth():
                return self._send(401, {"detail": "Unauthorized"})
            cached, _ = load_cache()
            return self._send(200, {"status": "ok", "last_sync_at": cached["captured_at"] if cached else None})
        if self.path == "/api/v1/summary":
            if not self._auth():
                return self._send(401, {"detail": "Unauthorized"})
            summary, err = get_summary()
            if summary is None:
                return self._send(503, {"detail": f"No AWS data yet: {err}"})
            return self._send(200, summary)
        return self._send(404, {"detail": "Not found"})

if __name__ == "__main__":
    log.info("listening on %s:%d account=%s", HOST, PORT, ACCOUNT_ID)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
```

/etc/systemd/system/aws-credits-simple.service：

```ini
[Unit]
Description=AWS Credits simple API (GetCredits only)
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
User=awscredits
Group=awscredits
WorkingDirectory=/opt/aws-credits-agent
EnvironmentFile=/etc/aws-credits-agent.env
ExecStart=/opt/aws-credits-agent/.venv/bin/python /opt/aws-credits-agent/server.py
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/opt/aws-credits-agent/data

[Install]
WantedBy=multi-user.target
```

/etc/aws-credits-agent.env（权限 600，属主 root；API_TOKEN 用 openssl rand -hex 32 现场生成，不要复用别人的 Token）：

```ini
AWS_ACCOUNT_ID=<12 位 AWS 账号 ID>
API_TOKEN=<用 openssl rand -hex 32 生成的随机串>
HOST=<服务器的 Tailscale 内网 IP 或 127.0.0.1>
PORT=8787
CACHE_FILE=/opt/aws-credits-agent/data/cache.json
CACHE_TTL_SECONDS=1800
```

4. 创建 Python 虚拟环境并安装 boto3，检查代码能通过编译：

```bash
cd /opt/aws-credits-agent && sudo -u awscredits python3 -m venv .venv
sudo -u awscredits /opt/aws-credits-agent/.venv/bin/pip install boto3
sudo -u awscredits /opt/aws-credits-agent/.venv/bin/python -m py_compile server.py
sudo chmod 600 /etc/aws-credits-agent.env
```

5. 启动服务并设开机自启，检查状态是 active：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now aws-credits-simple.service
sudo systemctl status aws-credits-simple.service --no-pager
```

6. 验证（在服务器上执行，把结果贴给我）：
   - 不带 Token 访问应返回 401；
   - 带 Token 访问 /api/v1/health 应返回 200；
   - 带 Token 访问 /api/v1/summary 应返回 200，且里面的 account_id 和我给你的账号 ID 一致，totals 里有余额数字。

```bash
curl -s http://<服务器地址>:8787/api/v1/summary
curl -s -H "Authorization: Bearer <Token>" http://<服务器地址>:8787/api/v1/health
curl -s -H "Authorization: Bearer <Token>" http://<服务器地址>:8787/api/v1/summary
```

7. 最后告诉我两样东西（这是填进小组件要用的）：API_URL（http://<服务器地址>:8787）和 API_TOKEN。并提醒我：填在 Egern「小组件」的 Env 里，不是脚本的 Env 里。

安全要求：
- 建议用 Tailscale 访问：内网流量全程加密，HTTP 在里面传是安全的。
  走公网的话，HTTP 明文会泄露 Token，必须先上 HTTPS（本提示词不含 HTTPS 部署）。
- 接口只绑我指定的那个地址（Tailscale 内网 IP 或 127.0.0.1），不要绑 0.0.0.0，不要为了图方便放行公网端口。
- 服务以 awscredits 这个专用用户运行，不要以 root 运行。
- Token 是钥匙，不要把它发到群聊或写进公开的地方。
- 如果这台 EC2 上已经跑着别的服务（比如代理面板），不要动它们。

接口行为（供你核对，不用改代码）：
- 每次小组件查询时，30 分钟内直接返回缓存，超过 30 分钟才重新查 AWS；查不到时返回上一次的缓存并标记 stale。
- 余额来自 Billing 的 GetCredits；先调 STS 核对账号 ID，不一致就拒绝。
- 两个接口都要带 Bearer Token：GET /api/v1/health、GET /api/v1/summary。
````

---

## 分享时注意

- 这份提示词里没有任何真实地址、账号和 Token，全是占位符，可以直接转发。
- 对方需要：自己的一台 EC2（Debian/Ubuntu）、自己的 AWS 账号（有抵扣金）、SSH 访问权限。
- 对方部署完后，拿到的 `API_URL` 和 `API_TOKEN` 填进 Egern 小组件的 Env 里，就能用 `aws-credits-widget.js` 那个小组件脚本了。
