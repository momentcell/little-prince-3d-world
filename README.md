# 小王子与小狐狸 · 麦田漫步

> **在线直接体验**：https://momentcell.github.io/little-prince-3d-world/
>
> **50 秒电影巡游模式**：https://momentcell.github.io/little-prince-3d-world/?cinema=1

基于 Three.js 构建的纯静态第一人称 3D 交互场景。穿过金色麦田，从 14:30 午后漫步到 19:30 星夜，在老木桩前拆开《我们都是小狐狸》全屏手写信笺。

## 在线体验与本地运行

- **本地运行**：双击 `启动3D场景.bat`，或运行 `python scripts/serve.py --open` 访问 `http://localhost:8770/`。
- **局域网分享**：运行 `python scripts/serve.py --lan`，同一 Wi-Fi 下手机可直接访问。
- 运行 `python scripts/pack_release.py` 可生成包含各档模型、录音和本地依赖的 `dist/`。首屏默认加载两份 2K 主角模型。支持 8K 的桌面端随后升级主角，走到地标 10.5 米内时按需升级，最多同时保留一件 8K 地标。

## 操作说明

- `W A S D` / 方向键：漫步
- 鼠标拖动 / 单击场景：环顾 / 指针锁定
- `Shift` / `Space` / `C` / `R`：轻跑 / 小跳 / 蹲下 / 回到山坡
- 按 `E` 响应准星旁的提示。收集的 10 张故事纸笺可在右下角的纸笺册重读。
- `M`：静音 / 恢复环境音。麦风和风铃在首次交互后从本地录音加载，切到后台时暂停。
- 按 `P` 下载当前场景的 PNG 明信片。纸笺合上后即可拍摄。
- `?cinema=1` 或 `Shift+V`：打开隐藏的 50 秒电影巡游与录屏工具栏
- 桌面默认启用软阴影、天空反射和 HDR 后处理。可通过 `?rt=0` 切换轻量渲染，通过 `?rt=1` 在支持 HalfFloat 的设备启用后处理。
- 支持 8K 的桌面端可用 `?quality=8k` 直接加载全套高精模型。默认使用 Three.js 粒子表现花粉和雾气，`?spark=1` 可开启本地 SparkJS 效果。

## 本地重建地标

在项目根目录用 Blender 4.5 LTS 分别处理每份 Tripo 原件。将命令末尾的 `biplane` 换成对应资源名，每次启动只处理一份原件。纸箱、木椅和围栏由第二条命令重建。

```powershell
blender --background --factory-startup --python scripts/blender/process_tripo_props.py -- biplane
blender --background --factory-startup --python scripts/blender/build_props.py
```

模型和四视图分别输出到 `assets/models/props/` 与 `blender-renders/`。Tripo 脚本使用随附的 Windows x64 meshoptimizer v1.0 进行离线焊接和减面，导出标准 GLB。`scripts/blender/meshoptimizer/` 附有 MIT 许可证和编译源文件。
