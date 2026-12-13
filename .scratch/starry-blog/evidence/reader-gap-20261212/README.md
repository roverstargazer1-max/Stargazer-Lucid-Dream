# 2026-12-12 书页底图与文末留言

## 复现与修复

在 `95263a4` 打开《随笔1》，桌面视口 1512×982，阅读缩放 70%。进度已经达到 100%，纸面和固定页脚之间仍露出阅读容器的蓝底。文章自己的最小高度随缩放一起缩小了。让文章占满内容槽的网格轨道，正文沿上边排版，超出时仍自然向下延伸。页脚继续使用同一张图的滚动偏移。

| 同尺寸下的观测 | Chromium | WebKit |
| --- | ---: | ---: |
| 原纸面距页脚的空隙，CSS 像素 | 148.08 | 218.22 |
| 修复后空隙，CSS 像素 | 0 | 0 |
| 原截图最长连续纯蓝行数，2 倍像素密度 | 296 | 436 |
| 修复后连续纯蓝行数 | 0 | 0 |

截图范围为阅读窗。每行超过 93% 的像素与蓝底 `#075ac0` 的 RGB 三通道差值绝对值之和小于 4 时，计为纯蓝行。另在《慢》文末抽查 15 档缩放、1 倍和 2 倍像素密度，页脚接缝附近未见贯穿整行的蓝底。

文末星轨独立于标题、计数和表单。留言未开放时保留分隔与提示。开放时检查横线随输入滚动、长昵称与连续长文本换行、列表阅读、键盘提交、失败保留和重试。另用独立内存 SQLite 验证星空与 Kira 各写入一条，互相读取并定位到同一条留言。未向线上提交留言。

## 复测

在项目根目录使用 Node 22.19.0、npm 10.9.3。测试机为 macOS arm64，Playwright 1.61.0 配 Chromium 149、WebKit 26.5。触摸设备使用模拟视口。Firefox 在该机启动失败，未计入结果。若 Playwright 安装在仓库之外，用 `PLAYWRIGHT_MODULE` 指向其模块入口绝对路径。

```sh
npm test
npm run build
npm run serve:starfield
```

保持 4175 运行，在另一终端执行以下命令。留言测试拦截预览接口，避免写入本地测试库。`FALLBACK=1` 模拟不支持输入区自动增长的浏览器。

```sh
dir=.scratch/starry-blog/evidence/reader-gap-20261212
node "$dir/sheet.mjs"
node "$dir/comments.mjs"
FALLBACK=1 node "$dir/comments.mjs"
```

根配置中 `blog.comments_server` 留空时，另开终端提供正式构建的静态文件，再将 `SITE=http://127.0.0.1:4179/` 置于 `node "$dir/sheet.mjs"` 前重跑。无需更改根配置。

```sh
node --input-type=module -e 'import http from "node:http";import {createPreviewHandler} from "./tools/preview-http.mjs";http.createServer(createPreviewHandler(process.cwd()+"/public")).listen(4179,"127.0.0.1")'
```

- 两种构建各检查 2 个引擎、8 个视口、60% 至 120% 的每个整数缩放值，共 1,952 组。比较纸面底边与进度栏上沿时扣除剩余滚动距离，容许不足 1 CSS 像素的取整误差。
- 长文《设计思路与灵感》在 5 档缩放下检查顶部、中间、末尾的图案偏移和阅读进度，共 120 处。留言的原生与兼容路径各覆盖 2 个引擎、4 个视口。还模拟星图加载失败和留言脚本加载失败。
- `npm test` 通过 160 项。双主题构建、阅读缩放、留言落点及[连续操作回归](../ux-20261212/README.md)分别复测。截图、原始日志和独立试写页面留在仓库外。
