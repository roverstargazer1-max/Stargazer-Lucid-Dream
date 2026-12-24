# 2026-12-24 选星、引导线与阅读缩放

在 `68d1d6d` 上，选中《梦开始的地方》后水平拖动 10 像素，松手时 Read Me 变灰。1440×900 视口向左拖动 260 像素，选中的文章星移出视野，观测卡引导曲线由一条变成零条。

## 复测结果

- 完整动效下向左、右、上、下拖出视野时，观测卡保留指向屏边的细线和方向箭头。屏边不增加点击区域。减少动态效果时保留静态线。
- 从文章星按住 550 毫秒再拖动，松手后正文保持关闭。改变窗口高度不会把镜头拉回。点击 Read Me 打开原文，关闭后保留视角，反向拖回时曲线接回原星。点击空白后选星、面板和连线一起消失。
- 桌面首次打开与恢复默认为 85%，手机为 100%。手动调节后刷新仍保留个人设置。
- Node.js 22.19.0、npm 10.9.3 下 165 项测试和双主题构建通过。Chromium 与 WebKit 各通过已有交互检查 76 项。预览和本地正式构建共检查 1,952 组短文版面及 120 处长文滚动位置。

浏览器使用 Playwright，桌面为 1440×900，手机视口为 390×844。Chromium 手机使用模拟触摸拖动，WebKit 手机使用鼠标拖动和触摸点按。结果仅覆盖本地构建与浏览器模拟，未做真机验收。

## 复测方法

在仓库根目录依次运行 `npm test`、`npm run build`、`npm run serve:starfield`。保持预览服务运行，在另一终端执行以下命令。若 Playwright 安装在项目外，可设置 `PLAYWRIGHT_MODULE` 指向其 ESM 入口。自定义预览地址可通过 `STARFIELD_TEST_URL` 设置，末尾保留斜杠。

```sh
dir=.scratch/starry-blog/evidence
node "$dir/selection-20261224/check.mjs"
node --test "$dir/read-reliability-20261026/regression.mjs"
for engine in chromium webkit; do
  ENGINE="$engine" node "$dir/reader-zoom-20261120/check.mjs"
  ENGINE="$engine" node "$dir/ux-20261212/motion.mjs"
  ENGINE="$engine" node "$dir/ux-20261212/verify.mjs"
done
SITE="${STARFIELD_TEST_URL:-http://127.0.0.1:4175/}" node "$dir/reader-gap-20261212/sheet.mjs"
```

[书页复测步骤](../reader-gap-20261212/README.md)中提供了静态预览 `public/` 的命令。将 `STARFIELD_TEST_URL` 和 `SITE` 指向该本地服务，重跑选星与书页检查即可覆盖未开放留言的正式构建。交互和缩放脚本中的留言输入检查使用本地开发预览。
