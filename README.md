# YesPlayMusic · OpenSubsonic 插件

把你的自建音乐服务器接入 [YesPlayMusic](https://github.com/qier222/YesPlayMusic)，让 NAS 上的曲库出现在全局搜索、侧边栏、队列和播放器里。

*An OpenSubsonic / Subsonic music source plugin for YesPlayMusic.*

非官方插件，与 YesPlayMusic 官方无隶属关系。

支持 Navidrome、Gonic、Airsonic、Ampache、Funkwhale、Jellyfin（Subsonic 兼容模式）等一切实现了 Subsonic API 1.16.1 及以上的服务器。

> [!WARNING]
> **本项目处于开发阶段**，功能与行为仍可能变动，也可能存在尚未发现的问题。不建议在重要场景下依赖它。
>
> 使用中遇到 bug、崩溃或不符合预期的行为，请到 [Issues](https://github.com/aliuxq/ypm-plugin-opensubsonic/issues) 反馈，并尽量附上：
> 服务器类型与版本（如 Navidrome 0.54）、YesPlayMusic 版本、复现步骤、插件「诊断日志」里的相关片段。

## 适用场景

**适合你，如果：**

- 你的音乐放在 NAS 或自建服务器上，跑着 Navidrome / Gonic / Airsonic / Ampache / Funkwhale 等，想用桌面客户端听
- 你想在同一个客户端里并列搜索在线源和自建曲库
- 你希望红心、歌单在手机端和桌面端保持一致

**不适合你，如果：**

- 你没有自建音乐服务器 —— 本插件不提供任何音乐内容，它只连接你自己的库
- 你需要插件控制播放（切歌、拖动进度）—— 插件体系不开放这类能力
- 你的服务器必须走网页登录才能访问 —— 目前只支持 Subsonic 的密码 / API Key 认证

## 能力

| 能力 | 说明 |
|---|---|
| 首页 | 最近添加 / 最近播放 / 最常播放 / 随机专辑，四个分区都可「查看全部」 |
| 搜索 | 歌曲、专辑、歌手、歌单，支持分页 |
| 专辑 / 歌手 | 完整详情页，歌手页带热门歌曲和相关歌手 |
| 播放 | 三档音质映射到服务器码率，支持服务器转码或强制原始文件 |
| 音量均衡 | 读取服务器的 ReplayGain 数据，交给应用的音量均衡使用 |
| 歌词 | 优先用 OpenSubsonic 结构化歌词（可逐字），回退到传统 LRC 接口 |
| 收藏 | 红心双向同步，手机端和桌面端状态一致 |
| 歌单 | 可读、可创建、可改名、可加歌、可删歌 |
| 续播 | 基于「相似歌曲」的无限电台 |

## 前置条件

- YesPlayMusic **3.0.0** 及以上
- 一台可访问的 Subsonic 兼容服务器
- 服务器支持 `search3`（Subsonic 1.16.1 及以上都有）

## 安装

**方式一：从 GitHub 安装（推荐）**

设置 → 插件 → 安装插件 → 粘贴仓库地址：

```
https://github.com/aliuxq/ypm-plugin-opensubsonic
```

确认权限清单后安装。

**方式二：从本地文件夹安装**

把整个仓库目录复制（或做目录联接）到插件的安装目录，然后设置 → 插件 → 从本地文件夹安装：

| 系统 | 目录 |
|---|---|
| Windows | `%APPDATA%\YesPlayMusic\plugins\aliuxq.opensubsonic\` |
| macOS | `~/Library/Application Support/YesPlayMusic/plugins/aliuxq.opensubsonic/` |
| Linux | `$XDG_DATA_HOME/YesPlayMusic/plugins/aliuxq.opensubsonic/` |

## 设置

| 项 | 说明 |
|---|---|
| 服务器地址 | 形如 `http://192.168.1.10:4533`。**只填到端口，不要带 `/rest`**，也不要填会跳转的反代入口 |
| 用户名 | 服务器账号 |
| 密码 | 服务器密码。以 `salt + md5(密码+salt)` 的方式参与认证，不会明文发给服务器 |
| API Key | OpenSubsonic 服务器生成的 API Key。填了它就忽略密码，**推荐使用** |
| 总是播放原始文件 | 勾选后不请求转码，无损音质更可靠，但弱网下更容易卡 |

填完点「测试连接」，成功会显示服务器版本号。

### 关于密码存放

设置项的值以明文保存在本机插件目录的 `settings.json` 里，这是插件体系的现状。如果你在意这一点，请使用 **API Key** 而不是密码。

## 已知限制

这些是协议本身的边界，不是实现遗漏：

1. **按歌曲浏览要额外请求**。Subsonic 没有「列出全部歌曲」的端点，插件用专辑列表里的 `songCount` 把「第 N 首」定位到具体专辑，只拉当前页涉及的那几张，所以进入歌曲页会比专辑页慢一点。
2. **不能调整歌单内歌曲顺序**。协议只支持「追加到末尾」和「按位置删除」，模拟排序需要删除并重建歌单，会换掉歌单 id，代价大于收益。请在服务器网页端操作。
3. **不能反向控制播放**。插件体系不提供 `playPause` / `next` / `seek`。
4. **反代跳转会失败**。插件只能访问你填的那一个主机，重定向到别处会被拒绝。请填最终地址。
5. **首次加载依赖服务器响应**。曲库很大时首页会慢一点，这是服务器的 `getAlbumList2` 决定的。

## 开发与测试

不需要 NAS，仓库自带一个零依赖的 OpenSubsonic 模拟服务器：

```bash
npm test          # 37 项自动化测试，不需要客户端
npm run mock      # 启动模拟服务器，用来在客户端里手工联调
```

完整的四层测试方法（协议层 → 自动化 → 真机 → 真实服务器）和故障排查表见
**[docs/TESTING.zh-CN.md](docs/TESTING.zh-CN.md)**。

目录结构：

```
plugin.json          插件清单
index.js             导出给应用的全部操作
lib/client.js        Subsonic 协议客户端（认证、请求、错误归一化）
lib/map.js           数据结构映射（秒→毫秒、id 前缀、歌词）
tools/mock-server.mjs   模拟 OpenSubsonic 服务器
tools/mock-host.mjs     模拟 YesPlayMusic 的 host 对象
tools/test.mjs          自动化测试
tools/fixtures.mjs      模拟库数据
```

## 作者与致谢

- 作者 / 维护者：[aliuxq](https://github.com/aliuxq)
- 代码实现：由 **DeepSeek** 协助编写，作者负责需求、取舍与验证

## 许可

本项目采用 [MIT 许可证](LICENSE)。

你可以自由使用、修改、分发和商用，只需保留版权声明与许可声明。完整条款见仓库根目录的 [LICENSE](LICENSE) 文件。
