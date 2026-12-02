# AGENTS.md — 暗格（Nook）开发协作指南

本文档面向参与本仓库的工程师与编程 Agent，约定项目架构、Native Shell（NSH）开发规范、Rust 扩展质量标准与验收闭环。修改任何界面或架构前，请同时参考 [DESIGN.md](DESIGN.md) 与 [doc/nsh-migration.md](doc/nsh-migration.md)。

## 1. 项目概览与技术栈

- **定位**：macOS 14+ 桌面系统设置与工具箱（中文名「暗格」，英文名「Nook」，Bundle ID `com.cakeal.shellAssistant`）。
- **架构模式**：NSH **TSX + Rust 混合模式（mixed）**。
  - NSH 版本在 `nsh.json`（`"nsh": "=0.8.0"`）与 `ext/nook-native/Cargo.toml`（`nsh-core`、`nsh-platform-macos`）中严格锁定，**升级时必须同步更新**。
  - Rust Edition：`2024`；UI 运行在 QuickJS + NSH 原生渲染引擎上，部分 macOS 专属能力通过 `#[native_components(macos)]` 接入 AppKit。

## 2. 目录结构与依赖方向

```text
App.tsx                   主窗口、侧栏导航壳与顶层应用状态挂载（不承载具体页面逻辑）
App.test.tsx              NSH headless 交互测试（stub nook-native）
nsh.json / nsh.lock       应用清单、能力声明（capabilities）、本地 Rust 依赖
DESIGN.md                 设计标准与各界面动效清单
locales/{en,zh}.json      双语文案（新增或删除 key 必须两边同步）
assets/icons/*.svg        应用统一 SVG 图标集
src/
├── ui/                   应用自有样式化 UI 层（封装 nsh/base 与 macOS nativeComponent）
│   ├── theme.tsx         动效 token、系统强调色同步（nook.systemAppearance）
│   ├── controls.tsx      Icon / Button / Toggle / FieldInput / Segments / Choice / Confirm 等
│   ├── layout.tsx        PageScroll / Group / Row / Note
│   └── command-details.tsx 终端指令折叠预览与复制
└── pages/                各功能页面与页面级模型（每个页面职责单一）
ext/nook-native/
├── Cargo.toml            独立 [workspace] 的本地 nshm crate
└── src/
    ├── lib.rs            #[native_module("nook-native")] 与 #[native_components(macos)] 入口
    ├── macos_*.rs        AppKit / IOKit 原生组件与传感器桥接（仅 macOS）
    └── api/              系统偏好、启动项、应用检查、系统信息、菜单栏间距、更新检查
.nsh/                     NSH CLI 生成物与类型声明（禁止手工编辑）
```

**依赖方向（单向向下，禁止破坏）：**
- `App.tsx -> src/pages/ -> (共享工具 / src/ui/ / nook-native)`
- `src/ui/ -> (nsh / nsh/base / nativeComponent)`
- **禁止** `src/pages/` 之间互相导入私有实现或工具函数；跨页面复用的纯函数（如错误格式化、容量格式化）应放入独立共享模块（如 `src/lib/`），而非从相邻页面导入。
- **禁止** `src/pages/` 直接从 `nsh/base` 导入交互控件（`Button`、`Switch`、`Radio`、`RadioGroup`、`Select`、`Dialog` 等）；如需新控件或变体，先在 `src/ui/` 封装再供页面消费。

## 3. NSH TSX 开发规范

1. **组件体只执行一次（核心铁律）**
   - 严禁在组件函数体内解构 `props` 或提前快照读取动态 `props` / `signal`（例如 `const spec = props.spec`、`const { value } = props`）。
   - 所有会随状态更新的读取必须放在 JSX 绑定、`computed(() => ...)`、闭包或 `effect()` 中；透传剩余 props 时使用 `split(props, [...])`。
2. **语义控件、图标与主题 Token**
   - 交互控件必须基于 `nsh/base` 对应语义组件包装（按钮用 `Button`，下拉选择用 `Select`，确认框用 `Dialog`，折叠区域触发器优先 `Button`），禁止用 `<View role="button">` 手搓键盘与无障碍行为。
   - 图标统一使用 SVG 通过 `src/ui/controls.tsx` 的 `Icon` 渲染，**禁止**在 GUI 中使用 Unicode 字符（`✓`、`▾`、`›`、`✕` 等）或 emoji 充当图标。
   - 展示层颜色一律使用语义 token（`bg-card`、`text-foreground`、`border-border`、`token("primary")` 等），禁止使用原始色板类（如 `bg-black/60`、`text-white`、`border-black/15`）或裸十六进制颜色（数据本身的颜色值如色板预览色块除外）。
   - 字号、圆角、间距优先遵循 Tailwind 标尺，避免任意像素/字号字面量（如 `fontSize: 13`）；承载文本的容器优先 `min-h-*` + `py-*` 而非固定 `h-*`，避免放大字号时文本截断。
   - 含交互控件的容器避免随意使用 `overflow-hidden`，防止裁切向外的 `focus-visible:ring-2` 焦点环。
3. **异步数据与状态生命周期**
   - 优先使用 `nsh` 的 `resource()` 管理异步读取与竞态取消。
   - 手写异步读取必须结合 `cleanup()` 或递增 `revision` 校验，防止组件卸载后或过期请求回写 signal。
   - 文本必须包裹在 `<Text>` 内；长列表使用虚拟化 `<List>`，静态小集合使用带稳定 `key` 的 `<Each>`。
4. **动效与无障碍（硬性要求）**
   - 新增或改动页面前，先在 `DESIGN.md` 补全状态变化、动效工具/token 及减少动态效果策略。
   - 所有动效必须尊重 `reduceMotion()` / `motion-reduce:`；按钮、弹层、布局变化统一消费 `src/ui/theme.tsx` 的动效定义。
   - 所有功能必须支持纯键盘完成（Tab 顺序、组内方向键、Enter/Space、Escape 关闭弹窗并归还焦点），图标按钮提供 `accessibilityLabel`，重要状态结果调用 `announce()` 通知辅助技术。
   - 避免靠数组索引硬编码业务条件（如 `index() === 2`），应由数据模型字段表达。

## 4. TSX 与 Rust 边界及 Rust 编码规范

1. **单一状态拥有权与类型安全跨桥**
   - Rust 负责系统偏好/NVRAM/IOKit 读写、输入校验、变更计划与回读确认；TSX 仅持有草稿与界面状态。
   - `#[module]` 导出接口应优先使用 `#[derive(JsObject)]` 与 `#[derive(PropEnum)]`（`nsh_core::prelude::*` 已提供），让 `nsh check` 生成精确的 `.nsh/types/nook-native.d.ts`；**不要新增返回或接收裸 `JsonValue`（`unknown`）的接口**。
   - 所有 `#[module]` / `#[component]` / `#[class]` 及其导出成员必须带 `///` 文档注释（给 TS 的说明放在首段，仅限 Rust 内部的说明放在 `# Rust` 标题下），保持 `nsh build` 零未文档化导出警告。
2. **线程模型与系统调用安全**
   - 所有文件扫描、子进程、IOKit、网络请求等阻塞工作必须在 `blocking(...)`（即 `lib.rs` 的 `work()`）中执行，绝不阻塞 NSH 引擎线程。
   - 外部命令一律使用绝对路径（`/usr/bin/defaults`、`/usr/sbin/nvram` 等）与分离的 `.args([...])`，严禁将用户输入直接拼进 shell 字符串；优先使用原生 Cocoa/CoreFoundation API（如 `NSProcessInfo`、`CFPreferences`）或 `sysinfo` 替代高频子进程调用。
   - 需要管理员授权的操作（如 `osascript`）必须统一封装、先做冲突校验，并显式识别取消错误码 `(-128)`，且写后回读确认。
3. **FFI 与 `unsafe` 准则**
   - 每处 `unsafe` 必须附带清晰的 `// SAFETY:` 注释说明前置条件与生命周期不变量。
   - 注册给 C / `CFRunLoop` 回调的缓冲区与上下文指针，严禁在取裸指针后对 `Box` 执行 move（避免 Stacked Borrows 失效）；`Drop` 中必须先 `unschedule` 并注销回调、关闭句柄，最后释放堆内存。
   - macOS 专属模块与依赖统一做好 `#[cfg(target_os = "macos")]` 隔离。
4. **代码风格与错误处理**
   - 遵循 `rustfmt` 与 Clippy 零警告；`#[cfg(test)] mod tests` 始终放在文件末尾（避免 `clippy::items_after_test_module`）。
   - 保持全 crate 错误处理风格一致，不要为单个函数保留冗余依赖或未使用的枚举/死代码。

## 5. 开发、检查与打包命令

修改代码后，在仓库根目录按顺序运行完整验证闭环：

```sh
nsh check                                                            # cargo check + 生成 .nsh/types + tsc
nsh build                                                            # 检查未知 class、Text-in-View、未文档化导出等构建警告
nsh test                                                             # 运行 Rust 单测 + App.test.tsx headless 测试
cargo clippy --manifest-path ext/nook-native/Cargo.toml --all-targets # 保持 Clippy 零警告
```

其他常用命令（见 `justfile`）：
- 运行 macOS 实机预览：`nsh run --target macos`（或 `just dev`）
- 单独运行 Rust 测试：`cargo test --manifest-path ext/nook-native/Cargo.toml`
- 打包单架构 `.app`：`just build`（调用 `./package_macos.sh`）
- 构建双架构发布 DMG：`./build_releases.sh`（支持传 `arm64` 或 `x86_64`）

## 6. 测试安全底线

- **严禁污染本机系统配置**：Rust 单元测试涉及 `defaults` / `CFPreferences` 时，必须使用临时目录 plist 路径或隔离测试域（如 `com.cakeal.nook.*`）并在测试结束清理；不得在测试中修改用户真实偏好或 NVRAM。
- **TSX 测试隔离**：`*.test.tsx` 中通过 `open("./App.tsx", { modules: { "nook-native": { ... } } })` stub `Mac.*` 接口，优先通过 `role:` / 文本 / 稳定 `testID` 断言交互结果。
- **视觉变更必须实机核对**：headless 测试仅验证逻辑与结构；涉及布局、主题、原生控件或动效的改动，需在 macOS 实机检查浅色/深色外观与最小窗口尺寸（800 × 600）。
