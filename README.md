
## 小组件

- 网络与订阅：[NetworkStatusWidget.js](widgets/network/NetworkStatusWidget.js)（流媒体解锁检测 + IP 风险评估）、[Subscription-Widget.js](widgets/network/Subscription-Widget.js)（订阅流量）、[TailscaleWidget.js](widgets/network/TailscaleWidget.js)（Tailscale 设备状态）
- 服务器与家庭网络：[ServerMonitorWidget.js](widgets/server/ServerMonitorWidget.js)（SSH 服务器监控）、[adgrardhome.widget.js](widgets/server/adgrardhome.widget.js)（AdGuard Home 统计）、[aws-credits-widget.js](widgets/server/aws-credits-widget.js)（AWS 抵扣金余额，优化版 v11，建议用 Tailscale 访问，配 [部署提示词](widgets/server/aws-credits-部署提示词.md)）、[aws-credits-fintech.js](widgets/server/aws-credits-fintech.js)（AWS 抵扣金余额，FinTech 风格，容错缓存 + 右上角状态标）
- 生活：[Countdown-Widget.js](widgets/life/Countdown-Widget.js)（时光倒数，含农历和节日）
