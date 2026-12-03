# 小王子与小狐狸 · 麦田漫步

> **在线直接体验**：https://momentcell.github.io/little-prince-3d-world/
>
> **50 秒电影巡游模式**：https://momentcell.github.io/little-prince-3d-world/?cinema=1

基于 Three.js 与 SparkJS 构建的纯静态第一人称 3D 交互场景。穿过金色麦田，从 14:30 午后漫步到 19:30 星夜，在老木桩前拆开《我们都是小狐狸》全屏手写信笺。

## 在线体验与本地运行

- **本地运行**：双击 `启动3D场景.bat`，或运行 `python scripts/serve.py --open` 访问 `http://localhost:8770/`。
- **局域网分享**：运行 `python scripts/serve.py --lan`，同一 Wi-Fi 下手机可直接访问。
- **打包发布**：运行 `python scripts/pack_release.py` 生成极简静态目录 `dist/`（约 243 KB），支持 GitHub Pages / Cloudflare Pages / Netlify Drop 直接部署。

## 操作说明

- `W A S D` / 方向键：漫步
- 鼠标拖动 / 单击场景：环顾 / 指针锁定
- `Shift` / `Space` / `C` / `R`：轻跑 / 小跳 / 蹲下 / 回到山坡
- `E`：与小王子、小狐狸、玻璃罩下的玫瑰、日晷、双翼机及「远方旅人的信」互动
- `M`：静音 / 恢复环境音（首次交互自动开启）
- `?cinema=1` 或 `Shift+V`：打开隐藏的 50 秒电影巡游与录屏工具栏
