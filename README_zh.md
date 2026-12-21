<div align="center">
  <img src=".github/assets/icon.png" width="80" height="80" alt="MarkerOn icon" />
  <h1>MarkerOn</h1>
  <p>
    <a href="./README.md">English</a> · <strong>中文</strong>
  </p>
  <p>
    <a href="https://github.com/ifer47/markeron/actions/workflows/ci.yml"><img src="https://github.com/ifer47/markeron/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/github/v/tag/ifer47/markeron?label=latest&color=blue" alt="Release" /></a>
    <a href="https://github.com/ifer47/markeron/releases"><img src="https://img.shields.io/endpoint?url=https://markeron.cn/downloads.json" alt="Downloads" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License" /></a>
    <a href="https://github.com/ifer47/markeron/stargazers"><img src="https://img.shields.io/github/stars/ifer47/markeron?style=social" alt="Stars" /></a>
  </p>
  <p><strong>轻量级屏幕标注工具</strong>（~3 MB）— 按下快捷键（<strong>快捷键优先</strong>），随时在桌面上自由绘画、标注。适用于课堂演示 / 会议讲解 / 录屏批注。<strong>免费开源。</strong></p>
  <p>
    <a href="https://markeron.cn/">官网与文档</a> · <a href="https://www.bilibili.com/video/BV17ygy67ETV">B 站上手教程</a>
  </p>
</div>

<p align="center">
  <img src="assets/MarkerOn.png" width="720" alt="MarkerOn" />
</p>

**目录：** [下载安装](#下载安装) · [快速开始](#快速开始) · [功能一览](#功能一览) · [快捷键](#快捷键一览) · [赞助档位](#赞助与档位) · [反馈](#反馈与-issue) · [开发构建](#开发构建)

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

> **刚上手？** 按 <kbd>Space</kbd> 呼出工具栏。完整列表见 [快捷键一览](#快捷键一览)。

## 功能一览

**核心标注**
- **轻量随处画** — 安装包仅 ~3 MB（Rust + Canvas），低内存、无遥测；覆盖全屏包括任务栏，任意应用上方即画。
- **11 种工具与样式** — 选择、画笔、荧光笔、激光笔、箭头、矩形、椭圆、直线、橡皮擦、文字、序号；支持实线/虚线/点线、半透明或实色填充、可选边框及桌面马赛克打码。
- **智能线条与毛笔锋** — 画笔/荧光笔停住约 0.5 秒自动拉直轻微弧线，直线/箭头支持中点弯曲与端点吸附；可在「设置 → 常规」开关随速度变化的毛笔字效果。

**截图、贴图与放大**
- **截图与可交互贴图** — 冻结屏幕框选后可复制、保存、标注（含马赛克与取色器）或贴图；贴图上支持滚轮缩放（最高 4×）、调节透明度、锁定位置和重置视图。
- **屏幕放大（最多 8×）** — 类似 ZoomIt 的冻结放大；平移、缩放并在放大画面上直接标注，已画内容随画面移动。

**编辑与操控**
- **框选与批量编辑** — 支持框选、点选和套索（自由选择），可整组拖动、角点缩放、顶部手柄旋转及批量删除。
- **灵活工具栏与穿透** — 独立浮动窗口（呼出或常驻），紧凑面板可展开更多选项；穿透模式下可操作下层应用并保留标注。
- **全键盘操控** — 所有核心操作都有快捷键，无需频繁翻找菜单。

**白板与保留**
- **白板模式** — 支持白底/黑底画板与可选点阵，一键复制当前白板为图片。
- **退出后保留标注** — 可在「白板与内容」中开启；按一次 <kbd>Esc</kbd> 将笔迹留在桌面可穿透，按两次完全收起并保留供下次恢复。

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

<table>
<tr>
<td width="33%">
<img src="assets/线型与线宽.png" alt="实线、虚线、点线与九档线宽" />
</td>
<td width="33%">
<img src="assets/编辑与精修.png" alt="框选编辑、长按拉直、文字描边与穿透模式" />
</td>
<td width="33%">
<img src="assets/白板模式.png" alt="白底与黑底白板模式" />
</td>
</tr>
</table>

## 快捷键一览

在 **macOS** 上，用 <kbd>Command</kbd>（⌘）替代 <kbd>Ctrl</kbd>，用 <kbd>Option</kbd>（⌥）替代 <kbd>Alt</kbd>。

### 全局快捷键

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">功能</th>
<th width="27%" align="left">快捷键</th>
<th width="45%" align="left">说明</th>
</tr>
</thead>
<tbody>
<tr>
<td>开启 / 退出标注模式</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd></td>
<td>可在「设置 → 快捷键」自定义</td>
</tr>
<tr>
<td>清除所有标注</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd></td>
<td>可撤销恢复</td>
</tr>
<tr>
<td>切换穿透模式</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd></td>
<td>保留标注的同时操作下层应用</td>
</tr>
<tr>
<td>截图（框选区域）</td>
<td><kbd>Alt</kbd> + <kbd>S</kbd></td>
<td>双击选区直接贴图</td>
</tr>
<tr>
<td>贴图（剪贴板图片）</td>
<td><kbd>Alt</kbd> + <kbd>D</kbd></td>
<td>将剪贴板中的图片置顶贴到桌面</td>
</tr>
<tr>
<td>屏幕放大</td>
<td><kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd></td>
<td>再按一次退出</td>
</tr>
</tbody>
</table>

### 屏幕放大

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">功能</th>
<th width="27%" align="left">快捷键</th>
<th width="45%" align="left">说明</th>
</tr>
</thead>
<tbody>
<tr>
<td>放大 / 缩小（1×–8×）</td>
<td>滚轮、<kbd>↑</kbd> / <kbd>↓</kbd>、<kbd>+</kbd> / <kbd>-</kbd></td>
<td>—</td>
</tr>
<tr>
<td>平移</td>
<td>移动鼠标</td>
<td>—</td>
</tr>
<tr>
<td>冻结画面并开始标注</td>
<td>左键单击或工具键</td>
<td>按工具键（<kbd>1</kbd>–<kbd>8</kbd>、<kbd>V</kbd>、<kbd>T</kbd>、<kbd>N</kbd>）同时切换工具</td>
</tr>
<tr>
<td>回到平移</td>
<td><kbd>Esc</kbd> 或滚轮</td>
<td>已画内容跟随画面</td>
</tr>
<tr>
<td>复制放大后的画面</td>
<td><kbd>Ctrl</kbd> + <kbd>C</kbd></td>
<td>—</td>
</tr>
<tr>
<td>截取放大后的画面</td>
<td><kbd>Alt</kbd> + <kbd>S</kbd></td>
<td>截图后仍保持放大</td>
</tr>
<tr>
<td>平移时退出</td>
<td><kbd>Esc</kbd></td>
<td>放大画面上的标注不保留</td>
</tr>
</tbody>
</table>

### 贴图窗口

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">功能</th>
<th width="27%" align="left">快捷键</th>
<th width="45%" align="left">说明</th>
</tr>
</thead>
<tbody>
<tr>
<td>以鼠标位置为中心缩放</td>
<td>滚轮</td>
<td>最高 4×</td>
</tr>
<tr>
<td>调节透明度</td>
<td><kbd>Ctrl</kbd> + 滚轮</td>
<td>10%–100%</td>
</tr>
<tr>
<td>锁定 / 解锁位置</td>
<td><kbd>L</kbd></td>
<td>—</td>
</tr>
<tr>
<td>重置缩放与透明度</td>
<td><kbd>Ctrl</kbd> + <kbd>0</kbd></td>
<td>—</td>
</tr>
<tr>
<td>复制 / 保存图片</td>
<td><kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>S</kbd></td>
<td>—</td>
</tr>
<tr>
<td>关闭</td>
<td><kbd>Esc</kbd> 或双击</td>
<td>—</td>
</tr>
</tbody>
</table>

### 工具切换

<table width="100%">
<thead>
<tr>
<th width="14%" align="center">按键</th>
<th width="36%" align="left">工具</th>
<th width="14%" align="center">按键</th>
<th width="36%" align="left">工具</th>
</tr>
</thead>
<tbody>
<tr>
<td align="center"><kbd>V</kbd></td>
<td>选择</td>
<td align="center"><kbd>5</kbd></td>
<td>椭圆</td>
</tr>
<tr>
<td align="center"><kbd>1</kbd></td>
<td>画笔</td>
<td align="center"><kbd>6</kbd></td>
<td>直线</td>
</tr>
<tr>
<td align="center"><kbd>2</kbd></td>
<td>荧光笔</td>
<td align="center"><kbd>7</kbd></td>
<td>橡皮擦</td>
</tr>
<tr>
<td align="center"><kbd>3</kbd></td>
<td>箭头</td>
<td align="center"><kbd>8</kbd></td>
<td>激光笔</td>
</tr>
<tr>
<td align="center"><kbd>4</kbd></td>
<td>矩形</td>
<td align="center"><kbd>T</kbd></td>
<td>文字</td>
</tr>
<tr>
<td></td>
<td></td>
<td align="center"><kbd>N</kbd></td>
<td>序号</td>
</tr>
</tbody>
</table>

### 常用操作

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">功能</th>
<th width="27%" align="left">快捷键</th>
<th width="45%" align="left">说明</th>
</tr>
</thead>
<tbody>
<tr>
<td>呼出 / 隐藏工具栏</td>
<td><kbd>Space</kbd></td>
<td>—</td>
</tr>
<tr>
<td>穿透模式（绘制中）</td>
<td><kbd>X</kbd> / <kbd>`</kbd></td>
<td>白板模式下不可用</td>
</tr>
<tr>
<td>切换橡皮擦模式</td>
<td><kbd>7</kbd></td>
<td>选中橡皮擦后再按：轨迹 ↔ 对象</td>
</tr>
<tr>
<td>复制屏幕 / 白板 / 选中内容</td>
<td><kbd>Ctrl</kbd> + <kbd>C</kbd></td>
<td>有选中时复制选区，否则复制整屏/白板</td>
</tr>
<tr>
<td>粘贴选中内容</td>
<td><kbd>Ctrl</kbd> + <kbd>V</kbd></td>
<td>—</td>
</tr>
<tr>
<td>删除选中</td>
<td><kbd>Delete</kbd> / <kbd>Backspace</kbd></td>
<td>—</td>
</tr>
<tr>
<td>撤销 / 重做</td>
<td><kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd></td>
<td>—</td>
</tr>
<tr>
<td>调整线宽</td>
<td><kbd>Ctrl</kbd> + 滚轮</td>
<td>画笔、激光笔与形状共用；荧光笔/橡皮擦/文字与序号各自独立</td>
</tr>
<tr>
<td>切换配色目标（描边 ↔ 填充）</td>
<td><kbd>G</kbd></td>
<td>矩形、椭圆；切换后用 <kbd>Q</kbd> / <kbd>E</kbd> 换色</td>
</tr>
<tr>
<td>线型切换</td>
<td><kbd>D</kbd> / <kbd>Shift</kbd> + <kbd>D</kbd></td>
<td>实线 → 虚线 → 点线（<kbd>Shift</kbd> 反向）；画笔、直线、箭头、矩形、椭圆</td>
</tr>
<tr>
<td>图形填充</td>
<td><kbd>F</kbd> / <kbd>Shift</kbd> + <kbd>F</kbd></td>
<td>仅边框 → 25% → 50% → 75% → 实色（<kbd>Shift</kbd> 反向）；矩形、椭圆；马赛克下按 <kbd>F</kbd> 切回颜色填充</td>
</tr>
<tr>
<td>马赛克打码</td>
<td><kbd>M</kbd></td>
<td>矩形、椭圆改用框内桌面马赛克遮挡；按 <kbd>F</kbd> 切回颜色填充</td>
</tr>
<tr>
<td>边框开关</td>
<td><kbd>B</kbd></td>
<td>有填充的矩形、椭圆（默认无边框）</td>
</tr>
<tr>
<td>白板模式切换</td>
<td><kbd>W</kbd></td>
<td>—</td>
</tr>
<tr>
<td>退出标注</td>
<td><kbd>Esc</kbd></td>
<td>—</td>
</tr>
</tbody>
</table>

<details>
<summary><strong>全部快捷键</strong></summary>

#### 修饰键绘制

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">绘制内容</th>
<th width="27%" align="left">快捷键</th>
<th width="45%" align="left">说明</th>
</tr>
</thead>
<tbody>
<tr>
<td>当前工具（默认画笔）</td>
<td>拖动</td>
<td>—</td>
</tr>
<tr>
<td>直线</td>
<td><kbd>Alt</kbd> + 拖动</td>
<td>按设定步进角度吸附</td>
</tr>
<tr>
<td>矩形</td>
<td><kbd>Ctrl</kbd> + 拖动</td>
<td>—</td>
</tr>
<tr>
<td>正方形</td>
<td><kbd>Ctrl</kbd> + <kbd>Alt</kbd> + 拖动</td>
<td>—</td>
</tr>
<tr>
<td>椭圆</td>
<td><kbd>Shift</kbd> + 拖动</td>
<td>—</td>
</tr>
<tr>
<td>正圆</td>
<td><kbd>Shift</kbd> + <kbd>Alt</kbd> + 拖动</td>
<td>—</td>
</tr>
<tr>
<td>箭头</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + 拖动</td>
<td>—</td>
</tr>
</tbody>
</table>

#### 编辑、颜色与其他

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">操作</th>
<th width="27%" align="left">快捷键</th>
<th width="45%" align="left">说明</th>
</tr>
</thead>
<tbody>
<tr>
<td>选择 / 套索 / 全选</td>
<td><kbd>V</kbd> / <kbd>Ctrl</kbd> + <kbd>A</kbd></td>
<td>再按 <kbd>V</kbd> 切换套索（记住上次选择）；双击 <kbd>V</kbd> 全选（再次双击取消）</td>
</tr>
<tr>
<td>缩放 / 旋转选中项</td>
<td>拖动手柄</td>
<td><kbd>Shift</kbd> 吸附；<kbd>Alt</kbd> 从中心缩放；<kbd>Esc</kbd> 清空选中</td>
</tr>
<tr>
<td>微调选中项位置</td>
<td>方向键</td>
<td>每次 1px；按住 <kbd>Shift</kbd> 为 10px</td>
</tr>
<tr>
<td>编辑 / 确认文字</td>
<td>双击文字 / <kbd>Ctrl</kbd> + <kbd>Enter</kbd></td>
<td>再次双击进入编辑；双击右键也可确认</td>
</tr>
<tr>
<td>光标处新建文字</td>
<td>双击空白处</td>
<td>处于 <kbd>T</kbd>（文字）模式下</td>
</tr>
<tr>
<td>序号切换 / 重置</td>
<td><kbd>N</kbd> / <kbd>Shift</kbd> + <kbd>N</kbd></td>
<td>再按 <kbd>N</kbd> 切换数字 ↔ 字母；<kbd>Shift</kbd> + <kbd>N</kbd> 重置计数</td>
</tr>
<tr>
<td>上一个 / 下一个颜色</td>
<td><kbd>Q</kbd> / <kbd>E</kbd></td>
<td>—</td>
</tr>
<tr>
<td>临时擦除</td>
<td>右键按住</td>
<td>松开恢复原工具</td>
</tr>
<tr>
<td>重做（备用）</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd></td>
<td>—</td>
</tr>
</tbody>
</table>

</details>

<details>
<summary><strong>更多设置</strong></summary>

在 **设置 → 常规** 中可配置：

- **工具栏显示** — 按 <kbd>Space</kbd> 呼出或常驻显示；紧凑 / 展开布局
- **外观与语言** — 深色 / 浅色 / 跟随系统主题及界面语言
- **白板与内容** — 默认进入（屏幕标注 / 白板）、画板样式（白底/黑底、纯色/点阵）、退出后保留绘制内容、按 <kbd>W</kbd> 切换时保留
- **光标大小与画笔角度** — 光标缩放（100%–200%）及画笔图标旋转角度（0–359°）；再按 <kbd>1</kbd> 或形状/激光笔键可切换圆点光标
- **激光笔模式** — **拖尾**或**书写**（停笔约 1 秒后整体淡出）
- **元素拖拽** — 关闭、悬停拖动，或按住 <kbd>Ctrl</kbd> 才拖动（橡皮擦工具下不触发）
- **橡皮擦模式** — 轨迹擦除（局部）或对象擦除（划过删除整段）
- **参考辅助线** — 贯穿光标的全屏十字虚线（不会被绘制或保存）
- **画完自动切回画笔** — 绘制完直线、箭头、矩形或椭圆后自动回到画笔
- **吸附角度步进** — 按住 <kbd>Alt</kbd> 绘制直线时的吸附角度间隔
- **反转箭头方向** — 按下处即为箭头尖，拖动拉出箭尾（默认关闭）
- **开机自动启动** — 系统启动时自动在后台运行

</details>

## 赞助与档位

感谢每一位支持者！致谢名单里的档位只影响标签颜色和头像描边（应用内入口：设置 → 侧栏底部「致谢」），不影响任何功能权限。

<details>
<summary><strong>查看档位说明</strong></summary>

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">档位</th>
<th width="27%" align="left">含义</th>
<th width="45%" align="left">参考标准</th>
</tr>
</thead>
<tbody>
<tr>
<td><strong>支持者</strong> Supporter</td>
<td>任意形式的支持</td>
<td>任意金额，或一次性赞助</td>
</tr>
<tr>
<td><strong>同行者</strong> Patron</td>
<td>持续或较多的支持</td>
<td>累计 ≥ ¥50，或连续支持 3 个月</td>
</tr>
<tr>
<td><strong>守护者</strong> Guardian</td>
<td>长期或大额的支持</td>
<td>累计 ≥ ¥200，或连续支持 12 个月</td>
</tr>
<tr>
<td><strong>共创者</strong> Co-creator</td>
<td>代码、文档、翻译、设计、推广等贡献</td>
<td>有被合并的 PR 或其他有效贡献</td>
</tr>
</tbody>
</table>

- 金额与时长只是参考标准，会按实际情况调整，也可以不公开金额。
- 名单维护在 [`src/data/sponsors.json`](./src/data/sponsors.json)；共创者由 GitHub Contributors 自动同步。

</details>

## 反馈与 Issue

- **报 Bug：** 设置 → **诊断** → 导出报告，再到 [GitHub Issues](https://github.com/ifer47/markeron/issues) 提交
- **隐私政策：** [PRIVACY.md](./PRIVACY.md)

## 开发构建

详见 [CONTRIBUTING.md](./CONTRIBUTING.md)（环境依赖、搭建与完整流程）。**技术栈：** Tauri v2 · Vue 3 · Vite · TypeScript · Canvas API
