# st-ios-app —— 把酒馆装进 iPhone 的壳

一句话：**iOS 上跑不了 Node 服务器，所以这个包不是把引擎搬进手机，而是把酒馆的界面做成一个原生 App 壳，连你自己电脑/服务器上的那套服务。**

```
iPhone（本 App，WKWebView）
        │  https:// 或 http://（局域网 / VPS）
        ▼
SillyTavern :8000  ──►  st-dsh-gateway :8100  ──►  DeepSeek Flash
   （界面+角色卡）        （拦截+省钱+日志）        （模型，关思考）
```

## 为什么不能把整套塞进手机

| 组件 | 能不能在 iOS 里跑 | 原因 |
|---|---|---|
| SillyTavern 服务端 | 不行 | 它是 Node 服务（`node server.js`），iOS 沙盒没 Node 运行时；就算用 nodejs-mobile 编译进去，它的原生依赖（`node-pty`、`sharp` 等）也过不了 iOS 的签名与 JIT 限制 |
| st-dsh-gateway | 不行 | 同上，Node 进程 |
| 酒馆前端界面 | **行** | 就是网页，WKWebView 直接渲染 |
| 模型调用 | 不需要本地 | 本来就在云端，服务端代发 |

所以交付物是「**客户端壳 + 服务端部署包**」：手机负责好看好按，算力和密钥留在你那边。

---

## 目录

| 路径 | 作用 |
|---|---|
| `SillyTavernPocket/App.swift` | 入口，`@AppStorage` 记住服务器地址 |
| `SillyTavernPocket/SetupView.swift` | 首次启动填地址；预置本机/局域网/自定义三种 |
| `SillyTavernPocket/BrowserView.swift` | WKWebView 封装：进度条、前进后退、刷新、换服务器 |
| `SillyTavernPocket/Info.plist` | ATS 允许 http、局域网权限说明、竖横屏 |
| `SillyTavernPocket/Assets.xcassets/` | 1024 图标（深紫底 + 金色「酒」） |
| `project.yml` | XcodeGen 工程描述（CI 里现场生成 `.xcodeproj`） |
| `.github/workflows/ios-unsigned-ipa.yml` | GitHub Actions：出 unsigned IPA |
| `build-ipa.sh` | 本机 macOS 打包脚本 |
| `server/` | VPS 部署：`docker-compose.yml` + 网关镜像 + nginx 反代 |
| `server/gateway/server.js` | 网关源码副本（从 `st-dsh-gateway\server.js` 同步，保证本仓库自包含） |

---

## 一、用 git 出 IPA（推荐，无需 Mac）

1. 新建仓库，把本目录推上去：
   ```bash
   cd st-ios-app
   git init && git add . && git commit -m "SillyTavern Pocket"
   git branch -M main
   git remote add origin git@github.com:<你的账号>/st-ios-app.git
   git push -u origin main
   ```
2. GitHub → Actions → **Build unsigned IPA** → 等 3～5 分钟。
3. 该次构建的 **Artifacts** 里下载 `SillyTavernPocket-unsigned-ipa`，解压得到 `SillyTavernPocket-unsigned.ipa`。

工作流里做的事：

```yaml
brew install xcodegen          # 生成工程
xcodegen generate
xcodebuild -sdk iphoneos -configuration Release \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
mkdir Payload && cp -R *.app Payload/ && zip -r ../xxx.ipa Payload
```

`CODE_SIGNING_ALLOWED=NO` 是关键：产出的是**未签名**的 arm64 包，等你自己签。

> 想改 Bundle ID / 显示名：`project.yml` 里 `PRODUCT_BUNDLE_IDENTIFIER`、`Info.plist` 里 `CFBundleDisplayName`。

## 二、本机 macOS 打包

```bash
brew install xcodegen
./build-ipa.sh          # 产物在当前目录
```

## 三、用企业证书自签

IPA 是标准结构，任何自签工具都吃：`Payload/SillyTavernPocket.app`。

| 工具 | 命令 / 操作 |
|---|---|
| Sideloadly | 拖入 ipa → 选证书 p12 + mobileprovision → Start |
| Esign / 轻松签 | 导入 p12+描述文件 → 签名 → 安装 |
| zsign（命令行） | `zsign -k cert.p12 -p 密码 -m app.mobileprovision -o signed.ipa SillyTavernPocket-unsigned.ipa` |
| ldid + codesign（自建流水线） | `codesign -f -s "iPhone Distribution: xxx" --entitlements ent.plist Payload/SillyTavernPocket.app` |

注意两点：

- **Bundle ID 必须和描述文件里的 App ID 匹配**（或其通配），否则装不上。建议签名前把 `Payload/*.app/Info.plist` 里的 `CFBundleIdentifier` 改成描述文件允许的值，或在 CI 里用 `-D PRODUCT_BUNDLE_IDENTIFIER=...` 直接编出来。
- 企业证书装出来的 App 需要设备**信任描述文件**：设置 → 通用 → VPN 与设备管理 → 企业级 App → 信任。

## 四、服务端怎么放

### 方案 A：只在家里用（最省事）

电脑上照旧跑：

```powershell
# 1) 网关
cd D:\wujianhaoNB\AI-Output\projects\st-dsh-gateway ; node server.js
# 2) 酒馆
cd D:\SillyTavern ; node server.js
```

查电脑局域网 IP：`ipconfig` → IPv4，例如 `192.168.1.23`。
酒馆默认只监听本机，要让它对局域网开放，改 `D:\SillyTavern\config.yaml`：

```yaml
listen: true
whitelistMode: false      # 或把 192.168.1.0/24 加进 whitelist
```

然后手机 App 里填 `http://192.168.1.23:8000`。
前提：手机和电脑同一个 Wi-Fi、电脑没睡眠、Windows 防火墙放行 8000。

### 方案 B：VPS（在外面也能用，走 HTTPS）

```bash
cd server
cp .env.example .env          # 填 DEEPSEEK_API_KEY
cp ../SillyTavern/config.yaml ./config.yaml   # 参照 ST 官方配置，listen: true
docker compose up -d
```

| 容器 | 端口 | 说明 |
|---|---|---|
| `sillytavern` | 127.0.0.1:8000 | 官方镜像，数据挂 `./data` |
| `st-gateway` | 127.0.0.1:8100 | 本仓库网关，密钥走环境变量 |
| `nginx` | 80/443 | 反代 + `proxy_buffering off`（流式必需） |

酒馆里把 Custom Endpoint 填 `http://st-gateway:8100/v1`（容器内网名），手机访问 `https://你的域名`。

## 五、已知边界

| 现象 | 原因 | 处理 |
|---|---|---|
| 打开就白屏 | 地址填错 / 服务没起 | 先在同一 Wi-Fi 的浏览器里试同一地址 |
| 局域网连不上 | 酒馆只听 127.0.0.1 | `config.yaml` 里 `listen: true` |
| 提示不安全连接 | 用的 http | 局域网内可忽略；公网请上 HTTPS |
| 键盘遮挡输入框 | ST 是桌面布局 | 已开 `keyboardDismissMode = .interactive`，下滑收键盘；横屏更好用 |
| 手机端发图失败 | WKWebView 文件选择受限 | 用「相册/文件」入口，别用拖拽 |
| App 装完闪退 | 证书与 Bundle ID 不匹配，或描述文件未信任 | 重签 / 到设置里信任 |
