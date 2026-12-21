<div align="center">
  <img src=".github/assets/icon.png" width="80" height="80" alt="MarkerOn icon" />
  <h1>MarkerOn</h1>
  <p>
    <a href="./README.md">English</a>
  </p>
  <p>
    <a href="https://github.com/ifer47/markeron/actions/workflows/ci.yml"><img src="https://github.com/ifer47/markeron/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/github/v/tag/ifer47/markeron?label=latest&color=blue" alt="Release" /></a>
    <a href="https://github.com/ifer47/markeron/releases"><img src="https://img.shields.io/endpoint?url=https://markeron.cn/downloads.json" alt="Downloads" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License" /></a>
    <a href="https://github.com/ifer47/markeron/stargazers"><img src="https://img.shields.io/github/stars/ifer47/markeron?style=social" alt="Stars" /></a>
    <a href="https://markeron.cn/"><img src="https://img.shields.io/badge/网站-文档-0ea5e9" alt="网站" /></a>
    <a href="https://www.bilibili.com/video/BV17ygy67ETV"><img src="https://img.shields.io/badge/Bilibili-使用教程-fb7299" alt="Bilibili 使用教程" /></a>
  </p>
  <p><strong>轻量级屏幕标注工具</strong>（~1.5 MB）— 按下快捷键（<strong>快捷键优先</strong>），随时在桌面上自由绘画、标注。适用于课堂演示 / 会议讲解 / 录屏批注。<strong>免费开源。</strong></p>
</div>


<p align="center">
  <img src="assets/MarkerOn.png" width="720" alt="MarkerOn" />
</p>

**目录：** [下载安装](#下载安装) · [快速开始](#快速开始) · [功能一览](#功能一览) · [快捷键](#快捷键一览) · [反馈](#反馈与-issue) · [开发构建](#开发构建)

## 下载安装

<p>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&logoColor=white" alt="Windows" /></a>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/macOS-ARM64-000000?logo=apple&logoColor=white" alt="macOS ARM64" /></a>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/macOS-x64-666666?logo=apple&logoColor=white" alt="macOS x64" /></a>
  <a href="https://get.microsoft.com/installer/download/9n6623x973jv?referrer=appbadge"><img src="https://img.shields.io/badge/微软商店-MarkerOn-0078D4?logo=microsoftstore&logoColor=white" alt="Microsoft Store" /></a>
</p>

**[下载最新版本](https://github.com/ifer47/markeron/releases/latest)** — 在 Assets 列表中选择对应平台的安装包下载。Windows 另提供 **绿色免安装版**（`*_x64_portable.zip`）：解压即用，配置写在程序目录下的 `data\`，不写系统 AppData。

更新版本时会自动保留已有的快捷键、外观、画笔粗细和工具栏位置等全部设置；在安装版、微软商店版与绿色版之间切换也会自动迁移原配置。

Windows 用户也可以通过 WinGet 安装微软商店版本：

```powershell
winget install --id 9N6623X973JV --source msstore
```

> 官方下载渠道为 GitHub Releases 和微软商店。第三方镜像或网盘可能版本滞后，或存在被重新打包的风险。

## 快速开始

1. **安装并启动** — MarkerOn 在 **系统托盘** 静默运行，不会弹出窗口。
2. **进入标注模式** — 按 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd>（macOS 为 <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd>）。
3. **绘画与穿透** — 数字键与 <kbd>V</kbd>（选择）切换工具；按 <kbd>X</kbd> 可在保留标注的同时操作下层应用；按 <kbd>Esc</kbd> 退出。

> **刚上手？** 按 <kbd>Space</kbd> 呼出工具栏。完整列表见 [快捷键一览](#快捷键一览)。视频教程：[B 站上手演示](https://www.bilibili.com/video/BV17ygy67ETV)。

## 功能一览

- **轻量高效** — 安装包仅 ~1.5 MB（Rust + Canvas），内存占用极低；托盘静默运行（无多余服务、无遥测）
- **随处标注** — 在任何应用上方绘制，覆盖全屏包括任务栏
- **截图与贴图** — 按 <kbd>Alt</kbd> + <kbd>S</kbd> 冻结屏幕并框选区域，可复制或把截图贴在桌面上（双击选区直接贴图）；按 <kbd>Alt</kbd> + <kbd>D</kbd> 把剪贴板里的图片贴到桌面
- **屏幕放大** — 按 <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd>（或点工具栏的放大镜按钮、托盘菜单）冻结屏幕并放大（最多 8 倍，类似 ZoomIt）：移动鼠标平移，滚轮缩放，单击后可在放大画面上标注；按 <kbd>Esc</kbd> 回到平移（已画内容跟随画面），再按一次 <kbd>Esc</kbd> 退出，原有标注保持不变
- **可交互贴图** — 在贴图上滚动滚轮以鼠标位置为中心缩放，<kbd>Ctrl</kbd>/<kbd>⌘</kbd> + 滚轮调透明度，<kbd>L</kbd> 锁定位置，<kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>0</kbd> 重置视图
- **11 种工具** — 选择、画笔、荧光笔、激光笔、箭头、矩形、椭圆、直线、橡皮擦、文字、序号
- **线型切换** — 按 <kbd>D</kbd> 循环实线 → 虚线 → 点线（<kbd>Shift</kbd>+<kbd>D</kbd> 反向），适用于画笔、直线、箭头、矩形、椭圆
- **图形填充** — 按 <kbd>F</kbd> 让矩形、椭圆按 仅边框 → 25% → 50% → 75% → 实色 循环切换填充（<kbd>Shift</kbd>+<kbd>F</kbd> 反向）：半透明填充用来高亮区域且不遮挡内容，实色填充可用来遮挡屏幕内容；有填充的图形默认无边框，按 <kbd>B</kbd> 可显示或隐藏边框，得到干净的高亮色块；马赛克下按 <kbd>F</kbd> 可切回颜色填充；按 <kbd>M</kbd> 让矩形 / 椭圆改用框内桌面的马赛克遮挡，替代突兀的纯色块；有选中图形时直接修改选中项
- **长按拉直** — 钢笔/荧光笔绘制时停住约 0.5 秒锁定为直线，可继续拖动预览（只对接近直线的笔迹生效，轻微弧线会被拉直，波浪、闭环和折角保留手绘形状）；按住 <kbd>Alt</kbd> 可立即画精确直线
- **毛笔字效果** — 画笔粗细随书写速度变化（快则细、慢则粗），配合起笔的尖入与收笔的长尾，写出来像毛笔字；荧光笔保持等宽，线条和图形不带笔锋，可在「设置 → 常规」关闭
- **框选批量编辑** — <kbd>V</kbd> 进入选择：框选 / 点选后整组拖动，角点缩放，顶部手柄旋转，<kbd>Delete</kbd> 批量删除
- **灵活工具栏** — 按 <kbd>Space</kbd> 呼出，或在设置中**常驻显示**；紧凑面板，点「展开」查看完整选项，面板内可撤销、复制、切换白板；**独立浮动窗口**，含绘制 / 穿透模式切换按钮
- **穿透模式** — 标注会话中可点击下层应用；工具栏按钮、<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd>（全局）或 <kbd>X</kbd> / <kbd>`</kbd>（绘制中）切换；白板模式下不可用
- **全键盘操控** — 每个操作都有快捷键，无需菜单
- **保留标注** — 可在「白板与内容」中开启退出后保留；下次进入自动恢复
- **白板模式** — 可设为默认进入白板，或按 <kbd>W</kbd> 切换；在「白板与内容」中可选**白底 / 黑底**画板颜色，并可开启**点阵**
- **白板复制** — 在白板模式下按 <kbd>Ctrl</kbd>/<kbd>Command</kbd> + <kbd>C</kbd> 可复制当前白板为图片

<table>
<tr>
<td width="50%">
<img src="assets/十种标注工具.png" alt="MarkerOn 标注工具" />
</td>
<td width="50%">
<img src="assets/设置面板.png" alt="设置面板" />
</td>
</tr>
</table>

## 快捷键一览

在 **macOS** 上，<kbd>Ctrl</kbd> 对应 <kbd>Command</kbd>（⌘），<kbd>Alt</kbd> 对应 <kbd>Option</kbd>（⌥）。

### 全局快捷键

| 功能 | Windows | macOS |
| :--- | :--- | :--- |
| 开启 / 退出标注模式 | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> | <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> |
| 清除所有标注 | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> |
| 切换穿透模式 | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd> | <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd> |
| 截图（框选区域） | <kbd>Alt</kbd> + <kbd>S</kbd> | <kbd>Option</kbd> + <kbd>S</kbd> |
| 贴图（剪贴板图片） | <kbd>Alt</kbd> + <kbd>D</kbd> | <kbd>Option</kbd> + <kbd>D</kbd> |
| 屏幕放大（再按一次退出） | <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> | <kbd>Option</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> |

### 屏幕放大

| 功能 | Windows | macOS |
| :--- | :--- | :--- |
| 放大 / 缩小（1–8 倍） | 滚轮、<kbd>↑</kbd> / <kbd>↓</kbd> | 滚轮、<kbd>↑</kbd> / <kbd>↓</kbd> |
| 平移 | 移动鼠标 | 移动鼠标 |
| 冻结画面并开始标注 | 左键单击，或按工具键（<kbd>1</kbd>–<kbd>8</kbd>、<kbd>V</kbd>、<kbd>T</kbd>、<kbd>N</kbd>）同时切换工具 | 同左 |
| 回到平移（已画内容跟随画面） | <kbd>Esc</kbd> 或滚轮 | <kbd>Esc</kbd> 或滚轮 |
| 复制放大后的画面 | <kbd>Ctrl</kbd> + <kbd>C</kbd> | <kbd>Command</kbd> + <kbd>C</kbd> |
| 截取放大后的画面（截图后仍保持放大） | <kbd>Alt</kbd> + <kbd>S</kbd> | <kbd>Option</kbd> + <kbd>S</kbd> |
| 平移时退出（放大画面上的标注不保留） | <kbd>Esc</kbd> | <kbd>Esc</kbd> |

### 贴图窗口

| 功能 | Windows | macOS |
| :--- | :--- | :--- |
| 以鼠标位置为中心缩放 | 滚轮 | 滚轮 |
| 透明度（10%–100%） | <kbd>Ctrl</kbd> + 滚轮 | <kbd>Command</kbd> + 滚轮 |
| 锁定 / 解锁位置 | <kbd>L</kbd> | <kbd>L</kbd> |
| 重置缩放与透明度 | <kbd>Ctrl</kbd> + <kbd>0</kbd> | <kbd>Command</kbd> + <kbd>0</kbd> |
| 复制 / 保存图片 | <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>S</kbd> | <kbd>Command</kbd> + <kbd>C</kbd> / <kbd>S</kbd> |
| 关闭 | <kbd>Esc</kbd> 或双击 | <kbd>Esc</kbd> 或双击 |

### 工具切换

| 按键 | 工具 | 按键 | 工具 |
| :---: | :--- | :---: | :--- |
| <kbd>V</kbd> | 选择 | <kbd>5</kbd> | 椭圆 |
| <kbd>1</kbd> | 画笔 | <kbd>6</kbd> | 直线 |
| <kbd>2</kbd> | 荧光笔 | <kbd>7</kbd> | 橡皮擦 |
| <kbd>3</kbd> | 箭头 | <kbd>8</kbd> | 激光笔 |
| <kbd>4</kbd> | 矩形 | <kbd>T</kbd> | 文字 |
|  |  | <kbd>N</kbd> | 序号 |

### 常用操作

| 功能 | Windows | macOS |
| :--- | :--- | :--- |
| 呼出工具栏 | <kbd>Space</kbd> | <kbd>Space</kbd> |
| 删除选中 | <kbd>Delete</kbd> / <kbd>Backspace</kbd> | <kbd>Delete</kbd> / <kbd>Backspace</kbd> |
| 穿透模式（绘制中） | <kbd>X</kbd> / <kbd>`</kbd> | <kbd>X</kbd> / <kbd>`</kbd> |
| 切换橡皮擦模式（轨迹 / 对象） | 选中橡皮擦后再按 <kbd>7</kbd> | 选中橡皮擦后再按 <kbd>7</kbd> |
| 工具栏常驻 / 布局 | 设置 → 常规 | 设置 → 常规 |
| 复制屏幕 / 白板 | <kbd>Ctrl</kbd> + <kbd>C</kbd> | <kbd>Command</kbd> + <kbd>C</kbd> |
| 复制 / 粘贴选中内容 | <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>V</kbd> | <kbd>Command</kbd> + <kbd>C</kbd> / <kbd>V</kbd>（有选中时 <kbd>C</kbd> 复制选区，否则复制整屏） |
| 白板模式切换 | <kbd>W</kbd> | <kbd>W</kbd> |
| 撤销 / 重做 | <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd> | <kbd>Command</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd> |
| 调整线宽 | <kbd>Ctrl</kbd> + 滚轮 | <kbd>Command</kbd> + 滚轮（画笔、激光笔与形状共用；荧光笔/橡皮擦/文字各自独立） |
| 线型（实线 / 虚线 / 点线） | <kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd> | <kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd>（画笔、直线、箭头、矩形、椭圆） |
| 填充（仅边框 / 25% / 50% / 75% / 实色） | <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> | <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd>（矩形、椭圆；马赛克下按 F 切回颜色填充） |
| 边框开关（有填充的图形，默认无边框） | <kbd>B</kbd> | <kbd>B</kbd>（有填充的矩形、椭圆） |
| 马赛克打码 | <kbd>M</kbd> | <kbd>M</kbd>（矩形、椭圆改用桌面马赛克实色遮挡；按 F 切回颜色填充） |
| 退出标注 | <kbd>Esc</kbd> | <kbd>Esc</kbd> |

<details>
<summary><strong>全部快捷键</strong></summary>

#### 修饰键绘制

| 绘制内容 | Windows | macOS |
| :--- | :--- | :--- |
| 当前工具（默认画笔） | 拖动 | 拖动 |
| 直线 | <kbd>Alt</kbd> + 拖动 | <kbd>Option</kbd> + 拖动 |
| 矩形 | <kbd>Ctrl</kbd> + 拖动 | <kbd>Command</kbd> + 拖动 |
| 正方形 | <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + 拖动 | <kbd>Command</kbd> + <kbd>Option</kbd> + 拖动 |
| 椭圆 | <kbd>Shift</kbd> + 拖动 | <kbd>Shift</kbd> + 拖动 |
| 正圆 | <kbd>Shift</kbd> + <kbd>Alt</kbd> + 拖动 | <kbd>Shift</kbd> + <kbd>Option</kbd> + 拖动 |
| 箭头 | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + 拖动 | <kbd>Command</kbd> + <kbd>Shift</kbd> + 拖动 |

#### 编辑与移动

| 操作 | 功能 |
| :--- | :--- |
| 选择工具（<kbd>V</kbd>） | 框选或点选；再按 <kbd>V</kbd> 切换自由选择（套索，会记住上次选择）；双击 <kbd>V</kbd> 全选（再次双击取消全选），或按 <kbd>Ctrl</kbd>/<kbd>Command</kbd>+<kbd>A</kbd> 全选所有标注；选中后可整组拖动；拖角点缩放、顶部手柄旋转（<kbd>Shift</kbd> 吸附；<kbd>Alt</kbd> 从中心缩放）；<kbd>Delete</kbd> / <kbd>Backspace</kbd> 删除；<kbd>Esc</kbd> 清空选中 |
| 元素拖拽 | 在「常规」设置中选择：**关闭** / **悬停拖动** / **按住 Ctrl 才拖动** |
| 双击已有文字 | 重新进入该文字的**编辑模式** |
| <kbd>T</kbd> 模式下双击空白处 | 在光标位置新建文字输入框 |

#### 颜色与线型

| 操作 | 功能 |
| :--- | :--- |
| <kbd>Q</kbd> / <kbd>E</kbd> | 上一个 / 下一个颜色 |
| <kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd> | 循环实线 → 虚线 → 点线（Shift 反向）；适用于画笔、直线、箭头、矩形、椭圆 |
| <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> | 循环 仅边框 → 25% → 50% → 75% → 实色 填充（Shift 反向）；适用于矩形、椭圆；马赛克下按 F 切回颜色填充 |
| <kbd>B</kbd> | 显示 / 隐藏有填充的矩形、椭圆的边框（填充后默认无边框） |
| <kbd>M</kbd> | 矩形、椭圆切换马赛克打码：取框内桌面画面做马赛克遮挡（网课、报告、截图更美观），按 F 切回颜色填充 |
| 鼠标右键 | 按住擦除，松开恢复原工具 |

#### 其他

| 功能 | Windows | macOS |
| :--- | :--- | :--- |
| 重做（备用） | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> | <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> |

</details>

<details>
<summary><strong>更多设置</strong></summary>

在 **设置 → 常规** 中可配置（工具栏显示、穿透模式、线宽等见 [功能一览](#功能一览)）：

- **白板与内容** — 默认进入（屏幕标注 / 白板）、画板颜色（白板 / 黑板）、画板图案（纯色 / 点阵）、退出后保留绘制内容（快捷键关闭时留在桌面可穿透；Esc 按一次留笔迹、按两次才完全收起）、按 <kbd>W</kbd> 切换时保留
- **元素拖拽** — 关闭、悬停拖动，或按住 <kbd>Ctrl</kbd>/<kbd>Command</kbd> 才拖动（橡皮擦工具下不触发）
- **橡皮擦模式** — 轨迹擦除（局部）或对象擦除（划过删除整段）；选中橡皮擦后再按 <kbd>7</kbd>（或再点工具栏橡皮擦）可切换
- **吸附角度步进** — 按住 <kbd>Alt</kbd> 绘制直线时的吸附角度间隔
- **反转箭头方向** — 按下处即为箭头尖，拖动拉出箭尾（默认关闭：按下处是箭尾）
- **开机自动启动** — 系统启动时自动在后台运行

</details>

## 赞助与档位

感谢每一位支持者。致谢名单里的档位只影响标签颜色和头像描边，不影响任何功能权限。

| 档位 | 含义 | 参考标准 |
| :--- | :--- | :--- |
| **支持者** Supporter | 任意形式的支持 | 任意金额，或一次性赞助 |
| **同行者** Patron | 持续或较多的支持 | 累计 ≥ ¥50，或连续支持 3 个月 |
| **守护者** Guardian | 长期或大额的支持 | 累计 ≥ ¥200，或连续支持 12 个月 |
| **共创者** Co-creator | 代码、文档、翻译、设计、推广等贡献 | 有被合并的 PR 或其他有效贡献 |

- 金额与时长只是参考标准，会按实际情况调整，也可以不公开金额。
- 名单维护在 [`src/data/sponsors.json`](./src/data/sponsors.json)；共创者由 GitHub Contributors 自动同步。
- 应用内入口：设置 → 侧栏底部「致谢」。

## 反馈与 Issue

- **报 Bug：** 设置 → **诊断** → 导出报告，再到 [GitHub Issues](https://github.com/ifer47/markeron/issues) 提交
- **隐私政策：** [PRIVACY.md](./PRIVACY.md)

## 开发构建

详见 [CONTRIBUTING.md](./CONTRIBUTING.md)（环境依赖、搭建与完整流程）。**技术栈：** Tauri v2 · Vue 3 · Vite · TypeScript · Canvas API
