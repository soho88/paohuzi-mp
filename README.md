# 衡阳跑胡子 · 微信小程序联机版

一个基于微信小程序 + Node.js WebSocket 的衡阳跑胡子多人联机项目，包含完整的规则引擎、牌局状态机、电脑牌友策略、独立服务端、房间联机、掉线重连与电脑代打、牌桌动画和小程序界面，适合个人学习、研究和亲友房间娱乐。

> 本项目主要用于学习交流和个人非商业使用。没有账号体系、反作弊和支付系统，不建议直接用于公开运营或涉及金钱的牌局。

## 界面预览

![牌桌界面](docs/screenshots/table.jpg)

| 首页 | 选择玩法 |
| :---: | :---: |
| ![首页](docs/screenshots/home.jpg) <br>**首页** | ![选择玩法](docs/screenshots/modes.jpg) <br>**选择玩法** |
| ![加入房间](docs/screenshots/join-room.jpg) <br>**加入房间** | ![对局结算](docs/screenshots/settlement.jpg) <br>**对局结算** |

## 完整版说明

本仓库是公开的精简学习版；作者另有一套更完善、面向生产部署的完整版（`paohuzi-prod`，代码未包含在本仓库中）。完整版主要完善了以下内容：

### 账号与数据

- 微信 openid 登录与会话体系，30 天滑动续期，同一微信多设备登录互踢并提示下线；
- 换手机后可恢复昵称头像、积分、战绩、设置和当前有效房间，支持重新加入进行中的牌局；
- MySQL 5.7 持久化用户、会话、设置、积分、战绩、积分流水、结算任务、管理员与审计日志；
- 版本化数据库迁移，启动自动检查迁移状态，并提供初始化、创建管理员等脚本。

### 服务端与结算

- 服务端权威结算：对局结束由服务端生成结果并在单个 MySQL 事务内写入战绩、座位明细、积分和流水；
- 结算幂等、失败重试补偿（outbox）、重启恢复和对账脚本，避免重复加分或漏结算；
- 云端战绩分页、单局详情、积分查询和本房总榜接口，客户端不再依赖本地计分和历史记录；
- 房间快照原子写入并保留 `.bak`，异常时自动从备份恢复，支持优雅关闭。

### 安全与用户资料

- WebSocket 改为登录 token 鉴权，房间快照只下发公开身份 `publicUid`，不暴露 openid；
- 微信头像上传、内置头像库、随机昵称/头像、上传文件魔数与大小校验、旧头像自动清理；
- 设置云端同步、登录与上传限频、结构化脱敏日志、管理员查询接口与操作审计。

### 运维与部署

- 提供 Nginx / PM2 部署模板、生产环境配置自检、`/healthz` 健康检查；
- 提供数据库备份、恢复、部署、回滚、对账脚本，以及部署运维手册、宝塔面板教程和上线验收清单；
- 增加全流程集成测试、MySQL 集成测试和更完整的自动化测试。

### 牌桌与交互

- 桌布主题、字牌主题以及牌桌弹窗/按钮主题统一；
- 支持吃/碰等响应同时展示、房主标识、座位与弃牌布局优化；
- 飞牌与开局动画优化、手动理牌最多 10 列及拖动提示、操作锁与弱网重连优化。

如需了解完整版、获取商业授权或洽谈合作，请联系：

- 邮箱：**kechenen@163.com**
- GitHub：https://github.com/soho88

## 功能特性

### 玩法与规则

- 支持以下衡阳跑胡子玩法：
  - 六胡抢（4 人，起胡 6 胡息）
  - 十胡卡（3 人，起胡 10 胡息）
  - 十五胡（3 人，起胡 15 胡息）
- 支持一五十、放炮胡、明提明偎等规则开关。
- 完整处理摸牌、出牌、吃、碰、偎、提、跑、胡、过和黄庄。
- 自动提示可响应的吃、碰、胡、过等操作。
- 自动结算、名堂倍率与囤数计算，支持多局续玩。

### 名堂与计分

名堂会在平胡基础上提高本局得分，命中多个名堂时倍率相乘。

#### 六胡抢（4 人）

| 名堂 | 条件 | 倍率 |
| --- | --- | --- |
| 黑胡 | 0 张红字 | ×5 |
| 点胡 | 1 张红字 | ×3 |
| 小红 | 8–9 张红字 | ×3 |
| 大红 | 10 张及以上红字 | ×5 |
| 天胡 | 庄家开局胡牌 | ×5 |
| 地胡 | 闲家开局胡牌 | ×5 |
| 自摸 | 胡自己摸出的牌 | ×2 |
| 平胡 | 未命中以上名堂 | ×1 |

- 六胡抢建房时可以关闭「名堂」翻倍；关闭后只按囤数计分。

#### 十胡卡 / 十五胡（3 人）

| 名堂 | 条件 | 倍率 |
| --- | --- | --- |
| 黑胡 | 0 张红字 | ×5 |
| 点胡 | 1 张红字 | ×3 |
| 十红 | 10–12 张红字 | ×2 |
| 十三红 | 13 张及以上红字 | ×5 |
| 天胡 | 庄家开局胡牌 | ×5 |
| 地胡 | 闲家开局胡牌 | ×5 |
| 自摸 | 胡自己摸出的牌 | ×2 |
| 平胡 | 未命中以上名堂 | ×1 |

#### 计分方式

- 每份得分 = 当前胡息对应的囤数 × 所有命中名堂的倍率乘积；
- 放炮胡：由放炮玩家一人包付全部分数，胡家获得全部分数，其余玩家不变；
- 自摸、胡墩牌、开局胡（天胡/地胡）：其余每位玩家各付一份，胡家获得合计；
- 最终结算根据各座位输赢分更新本局积分。

### 联机与房间

- 4 位房间号创建、加入房间。
- 微信邀请分享，好友点击邀请可直接进房。
- 房主开始游戏、踢出/换电脑、解散房间。
- 人数不足时自动由电脑牌友补位。
- 掉线自动重连；玩家中途离开或掉线后自动由电脑接管。
- 房间状态落盘保存，服务重启后可恢复。
- 支持“继续上次牌局”重新接回座位。

### 牌桌体验

- 全页面横屏布局。
- 开局洗牌、发牌、亮张、理牌动画，可跳过。
- 摸牌、出牌、吃碰偎提跑胡飞牌动画。
- 手牌拖动理牌，支持自动理牌恢复。
- 四套桌布主题、四套字牌主题。
- 方言报牌、动作音效、四首背景音乐随机轮播，可独立开关和调节音量。
- 结算后支持查看牌局、返回首页和本房总榜。
- 积分、历史记录、个人资料、设置和教程页面。

### 平台与数据

- 昵称、头像、积分、设置和历史记录保存在微信本地缓存。
- 服务端使用内存房间 + JSON 文件存档，无需数据库即可启动。
- 牌桌页面和房间逻辑共用同一套规则/状态机代码。

## 技术栈

- **客户端**：微信小程序（WXML / WXSS / JavaScript）
- **服务端**：Node.js、`ws`（WebSocket）、内置 HTTP 静态文件服务
- **规则引擎**：原生 JavaScript（小程序与服务端共享）
- **测试**：Node.js 内置 `node:test`
- **代码检查**：自定义 `scripts/check.mjs`
- **进程管理**：推荐 PM2，必须单进程 fork 模式
- **反向代理**：Nginx（HTTPS + WebSocket 升级）
- **数据存储**：JSON 文件（默认 `server/data/rooms.json`）

## 项目结构

```text
paohuzi-mp/
├─ miniprogram/                 微信小程序源码
│  ├─ config.js                 服务器地址、音乐、重连等配置
│  ├─ app.js / app.json / app.wxss
│  ├─ components/
│  │  └─ app-dialog/            通用确认弹窗
│  ├─ pages/
│  │  ├─ home/                  首页
│  │  ├─ setup/                 玩法与规则设置
│  │  ├─ lobby/                 房间大厅
│  │  ├─ table/                 牌桌
│  │  ├─ profile/               我的积分与资料
│  │  ├─ settings/              设置
│  │  ├─ tutorial/              新手教程
│  │  └─ history/               历史记录
│  ├─ shared/                   规则、牌局状态机、AI、理牌逻辑
│  ├─ utils/                    连接、存储、音频、视图、教程数据等
│  ├─ assets/                   音频、牌友头像、界面图片
│  └─ styles/                   字体等样式资源
├─ server/                      Node.js 服务端
│  ├─ src/
│  │  ├─ index.js               HTTP + WebSocket + 音乐静态服务入口
│  │  ├─ room-logic.js          房间纯逻辑
│  │  ├─ room-service.js        房间连接、广播、托管、存档
│  │  └─ shared/                与小程序共享的规则和状态机代码
│  ├─ media/music/              背景音乐文件（track1~track4.mp3）
│  ├─ data/                     运行时房间存档（不提交）
│  ├─ package.json
│  └─ package-lock.json
├─ scripts/
│  ├─ sync-shared.mjs           同步 miniprogram/shared 到 server/src/shared
│  └─ check.mjs                 检查小程序 JS、JSON、WXML、页面完整性
├─ tests/                       Node.js 测试用例
├─ project.config.json          微信开发者工具项目配置
├─ package.json
├─ LICENSE                      非商业学习研究许可
└─ README.md
```

## 快速开始

### 环境要求

- Node.js ≥ 18（建议使用 Node.js 20 LTS 或更高版本）
- npm
- 微信开发者工具
- 一个用于真机体验的小程序 AppID（个人主体即可）

### 1. 克隆仓库

```bash
git clone https://github.com/soho88/paohuzi-mp.git
cd paohuzi-mp
```

### 2. 安装依赖

项目根目录：

```bash
npm install
```

服务端目录：

```bash
cd server
npm install
cd ..
```

### 3. 本地启动服务端

```bash
npm start
```

默认监听 `http://127.0.0.1:3000` 和 `ws://127.0.0.1:3000/ws`。

验证服务：

```bash
curl http://127.0.0.1:3000/health
curl -I http://127.0.0.1:3000/media/music/track1.mp3
```

### 4. 配置小程序

1. 用微信开发者工具导入项目根目录 `paohuzi-mp`。
2. 打开根目录的 `project.config.json`，把 `"appid": "touristappid"` 改成自己的小程序 AppID。
3. 打开 `miniprogram/config.js`，按环境修改 `serverUrl`：

```js
// 本地开发
serverUrl: 'ws://127.0.0.1:3000/ws'

// 部署到服务器后
serverUrl: 'wss://你的域名/ws'
```

4. 本地调试时，在微信开发者工具「详情 → 本地设置」中勾选：

```text
不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书
```

### 5. 运行测试和代码检查

```bash
npm test      # 同步 shared 代码并运行全部测试
npm run check # 检查 JS 语法、JSON、WXML 标签和页面文件完整性
```

修改 `miniprogram/shared/` 下的规则或状态机代码后，需要同步到服务端：

```bash
npm run sync
```

## 服务端部署

推荐环境：Debian / Ubuntu + 宝塔面板或手动 Nginx，Node.js ≥ 18，已备案并配置 HTTPS 的域名。

### 1. 上传并安装

将整个 `paohuzi-mp` 目录上传到服务器，例如 `/www/paohuzi-mp`：

```bash
cd /www/paohuzi-mp/server
npm install --omit=dev
```

先手工测试启动：

```bash
PORT=3000 HOST=127.0.0.1 node src/index.js
```

### 2. 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口 |
| `HOST` | `127.0.0.1` | 监听地址，生产环境建议只监听本机，由 Nginx 反代 |
| `DATA_FILE` | `server/data/rooms.json` | 房间存档文件路径 |
| `OFFLINE_DELAY_MS` | `15000` | 玩家掉线且轮到其操作时，延迟多久由电脑代打 |

### 3. 使用 PM2 守护进程

房间状态保存在服务端内存中，**必须使用单进程、fork 模式**，不要使用 cluster 多实例。

```bash
npm install -g pm2

cd /www/paohuzi-mp/server
PORT=3000 HOST=127.0.0.1 pm2 start src/index.js --name paohuzi-server
pm2 save
pm2 startup
```

查看日志和状态：

```bash
pm2 status
pm2 logs paohuzi-server
```

### 4. Nginx 反向代理

在 HTTPS 站点配置中加入 WebSocket、健康检查和音乐文件代理：

```nginx
location /ws {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}

location /health {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
}

location /media/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_read_timeout 600s;
}
```

外网验证：

```bash
curl https://你的域名/health
curl -I https://你的域名/media/music/track1.mp3
```

### 5. 小程序合法域名配置

在微信公众平台后台「开发管理 → 开发设置 → 服务器域名」中配置：

- **socket 合法域名**：`wss://你的域名`
- **downloadFile 合法域名**：`https://你的域名`

背景音乐通过 `https://你的域名/media/music/` 加载，不需要额外配置 request 域名。

## 发布体验版

1. 修改 `project.config.json` 中的 AppID。
2. 修改 `miniprogram/config.js` 中的 `serverUrl` 为线上 `wss://你的域名/ws`。
3. 在微信开发者工具中点击「上传」。
4. 登录微信公众平台「版本管理」，将上传的版本设为**体验版**。
5. 在「成员管理 → 体验成员」中添加家人或朋友，发送体验版二维码即可使用。

> 真机和体验版必须使用已配置的合法 HTTPS/WSS 域名；没有备案域名时，只能在开发者工具中通过本地地址调试。

## 配置说明

`miniprogram/config.js` 主要配置：

| 配置项 | 说明 |
| --- | --- |
| `serverUrl` | WebSocket 服务地址。占位符 `YOUR_DOMAIN` 会触发“尚未配置服务器”提示 |
| `musicTracks` | 背景音乐文件列表，对应服务端 `media/music/` 下的文件名 |
| `musicCacheVersion` | 本地音乐缓存版本，替换服务器音乐文件后加 1 可让客户端重新下载 |
| `reconnectDelay` | 掉线重连间隔（毫秒） |
| `heartbeatInterval` | WebSocket 心跳间隔（毫秒） |

## 玩法与操作

1. 在首页选择“创建房间”或“加入房间”。
2. 创建时选择玩法、人数和规则，创建成功后获得 4 位房间号。
3. 点击“邀请家人”分享到微信群，或让好友输入房间号加入。
4. 房间内非房主点击“准备”，房主点击“开始游戏”；人数不足时自动补电脑牌友。
5. 牌桌操作：
   - 轮到自己出牌：点击一张手牌，再点击“出牌”。
   - 拖动理牌：长按手牌拖动调整列；点击“理牌”恢复自动排序。
   - 可吃、碰、胡等时，底部会出现对应按钮；多个吃法点击“吃”后在弹窗中选择。
   - 摸牌、过、胡通过按钮操作；偎、提、跑、黄庄由系统自动处理。
6. 对局结束后：
   - 点击“再来一局”，全部玩家准备后开始下一局。
   - 房主可将未准备/掉线玩家换为电脑。
   - 点击“查看牌局”回看手牌和剩余牌墩。
7. 中途离开或掉线：
   - 座位自动由电脑接管，其他玩家不会卡住。
   - 返回首页后可通过“继续上次牌局”重新连接。
   - 房主可解散房间。

## 数据存储与注意事项

- 客户端数据（昵称、头像、积分、设置、历史记录）保存在微信本地缓存。
- 清除小程序缓存或更换设备会丢失本地积分和历史记录。
- 服务端房间数据保存在 `server/data/rooms.json`，该文件属于运行时数据，不提交到 Git。
- 联机房间使用 JSON 文件保存房间状态，适合家庭/朋友小规模使用。
- 房间快照会把整局牌局数据发给房间内客户端用于展示和动画同步，界面只显示自己的手牌和别人的牌背；本项目**没有严格的防作弊和权限隔离**，请勿用于涉及金钱或高对抗性的公开牌局。
- 请勿把真实的 `.env`、服务器密码、数据库配置、小程序 AppSecret、私钥等敏感信息提交到仓库。

## 开发指南

### 修改规则或状态机

规则与状态机位于：

```text
miniprogram/shared/
server/src/shared/
```

两份内容必须保持一致。修改后执行：

```bash
npm run sync
npm test
npm run check
```

`npm test` 会先自动同步 shared 代码，再执行全部测试。

### 测试范围

测试覆盖房间逻辑、规则和计分、视图转换、房间快照、WebSocket 联机、健康检查和音乐静态文件服务等。也可以单独运行测试文件：

```bash
node --test tests/room.test.js
node --test tests/view.test.js
```

## 常见问题

### 首页提示“还没配置服务器”

打开 `miniprogram/config.js`，把 `serverUrl` 从 `wss://YOUR_DOMAIN/ws` 改成实际的 `wss://你的域名/ws`，本地开发可改成 `ws://127.0.0.1:3000/ws`。

### 本地能打开，真机连接失败

检查：

- 服务端是否正在运行；
- 域名是否已备案并配置有效 HTTPS 证书；
- 微信公众平台是否配置 `socket` 和 `downloadFile` 合法域名；
- `miniprogram/config.js` 是否使用 `wss://`；
- 开发者工具本地调试是否勾选“不校验合法域名”。

### 为什么服务端不能开多进程？

房间状态、定时器和 WebSocket 连接都保存在单个 Node.js 进程内存中，多实例会导致同一房间请求落到不同进程。请使用 PM2 单实例 fork 模式。

### 如何清空房间存档？

停止服务端后删除 `server/data/rooms.json`，再重新启动服务端即可。

### 端口被占用

修改启动端口，例如：

```bash
PORT=3001 HOST=127.0.0.1 node src/index.js
```

同时修改 Nginx 的 `proxy_pass` 和 `miniprogram/config.js` 的本地调试地址。

## 致谢

- 感谢所有参与测试、体验和反馈的家人与朋友。

## License

本项目采用 **非商业学习研究许可**，完整条款见 [LICENSE](LICENSE)。

版权声明：

```text
Copyright 2026 soho88
```

- 允许个人出于学习、研究、测试及非商业目的使用本项目；
- 未经作者事先书面授权，禁止任何形式的商业用途，包括出售、出租、商业运营、付费产品或服务、企业内部商业部署、广告变现等；
- 如需商业使用或了解完整版，请通过邮箱 **kechenen@163.com**，或作者 GitHub 主页（https://github.com/soho88）、本仓库 Issues 联系作者取得书面授权；
- 分发本项目或衍生作品时，请保留原始版权声明和许可协议；
- 项目中的背景音乐、音频、头像、字体、界面图片等素材可能涉及第三方版权，不包含在本许可范围内；公开传播或商用前请确认授权或替换为可自由使用的素材；
- 本项目按“现状”提供，不附带任何明示或默示担保；使用本项目产生的风险由使用者自行承担。
