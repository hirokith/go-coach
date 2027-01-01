# 排查对局中断

前台启动和下棋时，客户端保存一份最近状态。正常对局不会逐手上报。桌面安装版使用 localStorage，普通网页使用独立的 sessionStorage。打开「设置 → 发送故障诊断」可以关闭采集并清除本机待发记录。

## 读取记录

部署前用 Wrangler 对目标 D1 应用 0003_client_diagnostics.sql。诊断接口只接受同源 POST。数据库只允许通过已有管理权限读取，不提供公开查询路由。以下命令读取最近两小时的事件，时间以 UTC 显示。

```sh
pnpm exec wrangler d1 execute go-coach-auth --remote --command "
SELECT datetime(received,'unixepoch') AS received_utc,
       datetime(json_extract(event,'$.at')/1000,'unixepoch') AS observed_utc,
       json_extract(event,'$.kind') AS kind,
       json_extract(event,'$.phase') AS phase,
       json_extract(event,'$.backend') AS backend,
       json_extract(event,'$.gpuPeakMiB') AS gpu_pool_peak_mib,
       json_extract(event,'$.move') AS move_no,
       json_extract(event,'$.repeats') AS consecutive,
       json_extract(event,'$.build') AS build
FROM client_diagnostics WHERE received >= unixepoch()-7200
ORDER BY received DESC LIMIT 100"
```

- interrupted 表示前台标记尚未清除，五分钟内再次启动。at 是最后一次保存的时间，navigation 是下次启动的导航类型。连续中断时 repeats 递增。进入后台、正常离开、更新和历史返回都尽量排除。强制退出、并行打开多个独立窗口也可能触发。失去本地存储或不再重开时可能漏报。要判定系统是否终止进程需对照设备日志。
- update 表示页面因 PWA 更新发起了重载。worker、message、engine、gpu_lost 分别表示推理线程错误、通信异常、推理任务出错和 GPU 上下文丢失。js、promise、react 用于定位页面异常。line 和 column 为可获取的构建产物位置，build 为主脚本文件名中的哈希。浏览器版本只作为提示。
- tensorMiB 为 TF.js 活跃张量的逻辑大小，gpuMiB 是 GPU 缓冲池在任务之间采样的分配量，gpuPeakMiB 为这些采样的最大值。0 也可能表示后端不支持或未完成首次采样。这些值不能相加，也不能推断系统进程的实际驻留内存。

默认开启。诊断请求省略 Cookie 和 Referer。客户端和服务端都限制字段，禁止附带账号、棋谱、完整网址、自由文本或调用栈。每次启动最多记录八种不同的错误与阶段组合，另有一次上次中断补报。离线保留最近四条，启动、恢复网络或前台定时重试时过滤超过一天的记录。同一事件重试沿用随机 ID。服务端按来源限流，插入新事件时清理七天前的记录。数据仅用于排查故障，不能据此计算精确崩溃率。

## 复测推理分配量

```sh
pnpm run build
pnpm exec playwright install webkit
node scripts/profileKataGo.mjs /path/to/local/models
```

目录中放置线上同版本的 kata1-b18c384nbt.f16.bin.gz 和 b18c384nbt-humanv0.f16.bin.gz。固定局面依次运行双模型预热、快速四路分析和 26 次搜索。用同一设备和后端比较输出摘要与各阶段显存分配量。脚本只访问本地构建和权重。
