
# Egern
![image](https://github.com/hdhjbc/Egern/assets/112400226/5d9e5c9f-5453-4a6e-865a-7af91d3e9ac9)

小松鼠Egern懒人配置 


因为我不用机场，所以没那么多节点也就没那么多分组，分流也是基本一个Global包含差不多了，。每个人的需求不一样，这类代理软件还是自行学习一下怎么使用自己去调试


https://raw.githubusercontent.com/pronounAI/Egern/main/egern.yaml

下载懒人配置，打开策略组，看到第一个“订阅”在URL栏填入你的机场订阅
![image](https://github.com/hdhjbc/Egern/assets/112400226/fc534efe-3341-4018-9046-24731bbe032c)

导入订阅后还记得去工具-证书里生成新证书，然后去设置里安装并信任，不然模块无法生效

这个懒人配置我的分流并没有很细，不一定适合你，你可以按需求自己添加。分流可以去爬虫佬仓库找 https://github.com/blackmatrix7/ios_rule_script/tree/master/rule/Surge

我不生产水，我是大自然的搬运工
懒人配置是各设置，分流，模块等的集合。分流,模块来自于互联网各大佬
@RuCu6 @VirgilClyne @blackmatrix7 @DivineEngine @Maasea @key @app2smile @Peng-YM @NobyDa @Semporia
## 小组件

- 网络与订阅：[NetworkStatusWidget.js](widgets/network/NetworkStatusWidget.js)（流媒体解锁检测 + IP 风险评估）、[Subscription-Widget.js](widgets/network/Subscription-Widget.js)（订阅流量）、[TailscaleWidget.js](widgets/network/TailscaleWidget.js)（Tailscale 设备状态）
- 服务器与家庭网络：[ServerMonitorWidget.js](widgets/server/ServerMonitorWidget.js)（SSH 服务器监控）、[adgrardhome.widget.js](widgets/server/adgrardhome.widget.js)（AdGuard Home 统计）、[aws-credits-widget.js](widgets/server/aws-credits-widget.js)（AWS 抵扣金余额，建议用 Tailscale 访问，配 [部署提示词](widgets/server/aws-credits-部署提示词.md)）
- 生活：[Countdown-Widget.js](widgets/life/Countdown-Widget.js)（时光倒数，含农历和节日）
