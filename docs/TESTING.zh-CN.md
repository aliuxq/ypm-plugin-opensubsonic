# 本地测试指南

这套工程不需要 NAS、不需要真实音乐服务器，就能把插件从协议层到界面层完整跑通。

## 0. 四层测试，从快到慢

| 层级 | 验证什么 | 需要什么 | 耗时 |
|---|---|---|---|
| L1 自动化 | 插件逻辑、协议映射、错误处理 | 只要 Node | 3 秒 |
| L2 手工协议 | 单个端点返回长什么样 | 只要 Node + 浏览器 | 2 分钟 |
| L3 真机联调 | 界面渲染、播放、歌词、红心 | 需要 YesPlayMusic 客户端 | 15 分钟 |
| L4 真实服务器 | 真实实现的兼容性差异 | Docker 或一台服务器 | 20 分钟 |

建议顺序 1 → 2 → 3，L4 等你真有服务器时再做。

---

## 1. 准备

需要 **Node.js 18 或更高版本**（`node -v` 检查）。没有其他依赖，不用 `npm install`。

```bash
cd yesplaymusic-subsonic
node -v
```

---

## 2. L1：自动化测试（先跑这个）

```bash
npm test
```

期望看到最后一行是 `37 通过，0 失败`。

它做了什么：

1. 在随机端口启动内置的 OpenSubsonic 模拟服务器（`tools/mock-server.mjs`）
2. 伪造一个 YesPlayMusic 的 `host` 对象（`tools/mock-host.mjs`），注入 `globalThis.host`
3. 直接 `import('../index.js')`，把它当成真正的插件来调用
4. 逐条断言 37 个行为：认证、分页、秒转毫秒、Range 请求、歌词解析、收藏往返、歌单增删改、错误码

**这一层的价值**：以后你每次改 `index.js`，跑一次就知道有没有把别的功能写坏。不需要打开客户端。

想加自己的用例，直接在 `tools/test.mjs` 里加 `await test('名字', async () => { ... })`。

---

## 3. L2：手工看协议

启动模拟服务器：

```bash
npm run mock
```

输出会打印地址和凭据：

```
url      http://127.0.0.1:4533
user     tester
pass     test1234
api key  test-api-key-0001
```

浏览器打开 `http://127.0.0.1:4533`，能看到端点清单。

用 curl 看某一条返回（用 API Key 省去算 token 的麻烦）：

```bash
curl "http://127.0.0.1:4533/rest/search3.view?apiKey=test-api-key-0001&v=1.16.1&c=test&f=json&query=Midnight"
```

几个值得亲手看一眼的：

```bash
# 专辑列表，注意 duration 单位是秒
curl "http://127.0.0.1:4533/rest/getAlbum.view?apiKey=test-api-key-0001&v=1.16.1&c=test&f=json&id=al1"

# 结构化歌词，注意 start 单位是毫秒
curl "http://127.0.0.1:4533/rest/getLyricsBySongId.view?apiKey=test-api-key-0001&v=1.16.1&c=test&f=json&id=s1"

# 音频本身（会下载一个 1 秒静音 WAV，说明播放链路真的通）
curl -o /tmp/test.wav "http://127.0.0.1:4533/rest/stream.view?apiKey=test-api-key-0001&v=1.16.1&c=test&id=s1"
```

端口被占用（比如本机已经跑了 Navidrome）就换一个：

```bash
node tools/mock-server.mjs 4600
```

**注意**：`server` 字段只填到端口，不要带 `/rest`。插件会自己拼。

---

## 4. L3：装进 YesPlayMusic

### 4.1 找到插件目录

| 系统 | 路径 |
|---|---|
| Windows | `%APPDATA%\YesPlayMusic\plugins\` |
| macOS | `~/Library/Application Support/YesPlayMusic/plugins/` |
| Linux | `$XDG_DATA_HOME/YesPlayMusic/plugins/` |

目录名必须和 `plugin.json` 里的 `id` 完全一致，这里是 **`aliuxq.opensubsonic`**。

### 4.2 建立链接（推荐，改代码后不用重新安装）

先拿到本仓库的绝对路径，下面用 `<仓库路径>` 代指。

Windows（CMD / Git Bash，`/J` 是目录联接，**不需要管理员权限**）：

```bash
cmd //c mklink /J "%APPDATA%\YesPlayMusic\plugins\aliuxq.opensubsonic" "<仓库路径>"
```

Windows PowerShell：

```powershell
New-Item -ItemType Junction -Path "$env:APPDATA\YesPlayMusic\plugins\aliuxq.opensubsonic" -Target "<仓库路径>"
```

macOS / Linux：

```bash
ln -s "<仓库路径>" ~/Library/Application\ Support/YesPlayMusic/plugins/aliuxq.opensubsonic
```

不想用链接，直接把整个文件夹复制进去也完全可以，只是每次改代码都要复制一次。

### 4.3 在应用里启用

1. 先 `npm run mock` 启动模拟服务器（**这个窗口要一直开着**）
2. 打开 YesPlayMusic → 设置 → 插件
3. 列表里应该出现 **OpenSubsonic**，点启用
4. 点「设置」，按下面填：

| 设置项 | 填什么 |
|---|---|
| 服务器地址 | `http://127.0.0.1:4533` |
| 用户名 | `tester` |
| 密码 | `test1234` |
| API Key | 留空（想测 API Key 模式就填 `test-api-key-0001`，密码随意） |
| 总是播放原始文件 | 先不勾 |

5. 点「测试连接」，应显示 **已连接 http://127.0.0.1:4533（Subsonic 1.16.1）**

如果这一步就失败，直接跳到第 7 节故障排查。

### 4.4 验收清单

逐项打勾，全部通过才说明插件是好的：

- [ ] 侧边栏出现 OpenSubsonic 入口
- [ ] 首页有「最近添加 / 最近播放 / 最常播放 / 随机专辑」四个分区，封面能显示
- [ ] 搜索 `Midnight`，能搜到「Midnight Signal」
- [ ] 点播放，进度条正常走动（**听到的是静音，这是正常的**，模拟服务器发的是 1 秒静音 WAV）
- [ ] 拖动进度条能跳转（验证 Range 请求是否生效）
- [ ] 点进专辑「Night Drive」，三首歌，第一首时长显示 3:34
- [ ] 点进歌手「Aurora Lane」，有热门歌曲、专辑、相关歌手
- [ ] 给一首歌点红心，然后去「我喜欢的音乐」能看到它
- [ ] 新建一个歌单、往里加两首歌、再删掉一首
- [ ] 播放「Midnight Signal」时歌词面板有滚动歌词

### 4.5 看日志

设置 → 插件 → **诊断日志**，能看到 `console.*` 的输出和错误原因。调不通时先看这里。

改完 `index.js` 不用重启应用：设置页里点「重新加载」。

---

## 5. L4：换真实服务器（可选）

想验证真实实现的差异，用 Docker 起一个 Navidrome：

```bash
docker run -d --name navidrome \
  -p 4533:4533 \
  -v "$HOME/Music:/music" \
  -e ND_SCANSCHEDULE=1h \
  deluan/navidrome:latest
```

首次启动要去 `http://127.0.0.1:4533` 建管理员账号，然后等它扫完 `/music` 目录。

插件设置里换成这套真实凭据即可。**跑 Navidrome 前记得把 mock 停掉，否则 4533 端口冲突。**

真实服务器通常能暴露模拟器覆盖不到的差异，重点观察这几处：

- 结构化歌词（`getLyricsBySongId`）你的服务器到底支不支持，不支持时是否有回退
- 转码参数 `maxBitRate` / `format` 是否被接受
- 封面 `getCoverArt` 的 `size` 参数是否生效
- 反代场景下是否出现重定向（这是最高频的故障）

---

## 6. 数据规模

模拟库里有 3 张真实专辑 + 55 张填充专辑，共 58 张，是**故意超过一页（50 条）**的，用来验证 `offset` 翻页真的在工作。删掉填充数据会让分页测试失去意义。

---

## 7. 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| 插件列表里看不到 | 目录名与 `id` 不一致；缺 `plugin.json`；文件夹以 `.` 开头 | 目录必须叫 `aliuxq.opensubsonic` |
| 测试连接报「连不上」 | mock 没启动 / 端口不对 | 浏览器先打开 `http://127.0.0.1:4533` 确认 |
| 报「返回的不是 JSON」 | 撞上了反代跳转或登录页 | 填最终地址，不要填会 301 的入口 |
| 报「服务器拒绝访问」 | 密码或 API Key 错 | 模拟服务器用 `test1234` / `test-api-key-0001` |
| 首页有分区但没封面 | `getCoverArt` 被拦 | 浏览器直接打开封面 URL 看返回什么 |
| 能搜到但播放没声音 | 正常现象 | 模拟服务器发的是静音 WAV |
| 播放直接报错 | `stream` 端点返回失败 | 把 `stream.url` 复制到浏览器打开看 |
| 歌词面板空白 | 服务器没有该歌歌词 | 模拟库里只有 `Midnight Signal` 有歌词 |
| 拖进度条跳回开头 | 服务器不支持 Range | 模拟服务器已支持；真实服务器要看实现 |
| 改了代码没生效 | 走的是复制的副本 | 换成目录联接，或重新复制后点「重新加载」 |
| Mac 上提示「无法验证开发者」 | 软链接权限 | 改用复制文件夹 |

---

## 8. 上传 GitHub 前的检查清单

- [ ] 把 `plugin.json` 的 `id` 改成 `<你的ID>.opensubsonic`（**发布后不能改**，设置和权限都按 id 存）
- [ ] 把 `author.name` 改成你的名字或 GitHub ID
- [ ] `version` 从 `1.0.0` 开始，之后每次发版递增并打 tag（应用靠 tag 检查更新）
- [ ] 确认 `permissions` 只有 `network: ["{setting:server}"]`，没有多加
- [ ] `npm test` 全绿
- [ ] 用 GitHub 链接实际安装一遍：设置 → 插件 → 安装插件 → 粘贴仓库地址
      （这条最容易被忽略，但它是用户真实的安装路径，必须自己走一遍）
- [ ] README 里写清楚：需要什么服务器、填什么、有哪些已知限制
