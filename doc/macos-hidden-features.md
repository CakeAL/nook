# 暗格（Nook）· macOS 隐藏功能扩展清单

本文档梳理适合纳入「暗格（Nook）」的 macOS 隐藏设置与底层小工具，供后续会话按模块分批实现。编写与开发时请同步遵守仓库根目录下 [AGENTS.md](../AGENTS.md) 与 [DESIGN.md](../DESIGN.md) 的架构、动效、双语文案与测试隔离规范。

---

## 开发总则（给执行会话的约束）

1. **避免重复**：已实现的功能（截图、程序坞现有 6 项、访达现有 7 项、NVRAM 开机选项、菜单栏间距与药丸指示器、App 架构/签名检查/去隔离/提图标、壁纸与录音目录、iMac/MacBook Neo 强调色、IOKit 传感器、系统与电池信息）不重复列入。
2. **先设计后实现**：新增页面或交互状态前，先更新 [DESIGN.md](../DESIGN.md) 中的状态变化与动效策略；所有新增文案必须同步更新 `locales/zh.json` 与 `locales/en.json`。
3. **跨桥与安全性**：
   - `defaults` 偏好项优先复用 [settings.rs](../ext/nook-native/src/api/settings.rs) 与 [preference-model.ts](../src/pages/preference-model.ts) 的「草稿 → 指令预览 → 写入校验 → 冲突检测 → 单步撤销 → 恢复默认」机制。
   - 新增 Rust 接口优先使用 `#[derive(JsObject)]` / `#[derive(PropEnum)]` 强类型导出并带 `///` 文档注释，不新增裸 `JsonValue` 接口。
   - 外部命令统一使用绝对路径（`/usr/bin/defaults`、`/usr/bin/tccutil`、`/usr/bin/pmset` 等）与独立 `.args([...])`，阻塞工作放入 `blocking(...)`。
   - **测试底线**：Rust 单元测试严禁修改本机真实偏好、NVRAM 或 TCC 权限，必须使用临时目录/测试域并在测试后清理。
4. **实验项与版本标注**：任何依赖特定 macOS 版本（如 macOS 15+、macOS 26+）或需要注销/重启生效的设置，必须在界面与文档中明确提示条件与生效方式。

---

## 一、低成本扩展：复用 `PreferencesPage` 偏好引擎

此类功能可直接扩充 `ext/nook-native/src/api/settings.rs`（以及 `SettingGroup` 枚举）并复用现有偏好页面组件。

### 1. 现有分组补全（程序坞 / 访达）

| 页面 | 功能名称 | 偏好域 / 键 | 值类型 | 刷新 / 生效条件 | 验收动作 |
| --- | --- | --- | --- | --- | --- |
| 访达 | 阻止在外接 USB 磁盘写入 `.DS_Store` | `com.apple.desktopservices` / `DSDontWriteUSBStores` | `bool` | 刷新访达或重新挂载外接盘 | 与现有 `DSDontWriteNetworkStores` 并列，写入/撤销与类型保持一致。 |
| 访达 | 默认搜索范围为「当前文件夹」 | `com.apple.finder` / `FXDefaultSearchScope` | `enum`: `"SCcf"`（当前文件夹）、`"SCsp"`（上次搜索位置）、`"SCev"`（这台 Mac） | `killall Finder` | 打开访达搜索栏，确认默认选中目标目录或对应范围。 |
| 访达 | 隐藏桌面所有图标 | `com.apple.finder` / `CreateDesktop` | `bool`（`false` 为隐藏） | `killall Finder` | 切换后桌面图标消失但文件仍在 `~/Desktop`，恢复后重新显示。 |
| 程序坞 | 仅显示已运行应用 | `com.apple.dock` / `static-only` | `bool` | `killall Dock` | 开启后 Dock 仅保留正在运行的应用，关闭后恢复原有固定图标。 |
| 程序坞 | 隐藏应用时图标半透明 | `com.apple.dock` / `showhidden` | `bool` | `killall Dock` | 按 `⌘H` 隐藏任意应用后，核对 Dock 图标是否变为半透明。 |
| 程序坞 | 禁止 Dock 图标弹跳提示 | `com.apple.dock` / `no-bouncing` | `bool` | `killall Dock` | 开启/还原并核对键值写入与恢复默认后删除键的行为。 |

### 2. 新增偏好分组建议：`desktop`（桌面与窗口）

适合收拢较新版本 macOS 的窗口管理、输入指示器与通知行为隐藏选项：

| 功能名称 | 偏好域 / 键 | 值类型 | 适用版本与生效条件 | 验收动作 |
| --- | --- | --- | --- | --- |
| 移除窗口平铺边缘留白 | `com.apple.WindowManager` / `EnableTiledWindowMargins` | `bool`（`false` 为去留白） | macOS 15 Sequoia+；刷新 WindowManager / 重新平铺窗口或注销 | 开启平铺后检查窗口与屏幕边缘/相邻窗口之间是否取消边距留白。 |
| 关闭光标旁输入法/大写锁定浮动提示 | 全局域（`NSGlobalDomain` / `-g`） / `TSMLanguageIndicatorEnabled` | `bool`（`false` 为隐藏） | macOS 14 Sonoma+；需注销后重新登录或重启 | 切换中英文或 Caps Lock，确认光标旁蓝框浮窗不再出现。 |
| 通知中心横幅停留时间 | `com.apple.notificationcenterui` / `bannerTime` | 整数（秒，非负有限范围校验） | `killall NotificationCenter` 或重登 | 发送测试通知观察横幅停留时间变化，恢复默认后删除该键。 |
| 禁用窗口打开与缩放动画 | `NSGlobalDomain` / `NSAutomaticWindowAnimationsEnabled` | `bool`（`false` 为禁用） | 新打开的窗口或重登 | 新建普通应用窗口确认打开/关闭动画取消。 |

### 3. 新增偏好分组建议：`keyboard`（键盘与系统面板）

面向程序员与效率用户的经典全局隐藏选项（均位于用户域，无需管理员权限）：

| 功能名称 | 偏好域 / 键 | 值类型 | 生效条件 | 验收动作 |
| --- | --- | --- | --- | --- |
| 关闭长按重音菜单（恢复连按重复） | `NSGlobalDomain` / `ApplePressAndHoldEnabled` | `bool`（`false` 为连按重复） | 重新打开目标应用 | 在文本编辑器长按字母键，确认连续输入而非弹出选字浮窗。 |
| 极速按键重复速度（突破 UI 下限） | `NSGlobalDomain` / `KeyRepeat`、`InitialKeyRepeat` | 整数（建议设安全下限与推荐预设，如 `KeyRepeat: 1`、`InitialKeyRepeat: 10`） | 注销重登或重新打开应用 | 校验范围防止写入 0 或负数导致异常，对比调节前后光标移动速度。 |
| 默认展开「保存」对话框 | `NSGlobalDomain` / `NSNavPanelExpandedStateForSaveMode` 与 `NSNavPanelExpandedStateForSaveMode2` | `bool`（同步联动或独立项） | 新打开的保存面板 | 在文本编辑中触发保存，确认直接显示完整目录树而非折叠面板。 |
| 默认展开「打印」对话框 | `NSGlobalDomain` / `PMPrintingExpandedStateForPrint` 与 `PMPrintingExpandedStateForPrint2` | `bool` | 新打开的打印面板 | 触发打印面板确认直接以展开形态呈现。 |
| 新建文档默认不保存到 iCloud | `NSGlobalDomain` / `NSDocumentSaveNewDocumentsToCloud` | `bool`（`false` 为默认本地） | 新建文档时 | 在支持 iCloud 的原生应用触发保存，确认默认位置不再优先指向 iCloud Drive。 |
| 调整崩溃报告弹窗模式 | `com.apple.CrashReporter` / `DialogType` | `enum`: `"none"`（不弹窗）、`"basic"`（基础）、`"developer"`（开发者） | 立即对后续崩溃生效 | 校验合法枚举值与恢复默认删除键行为。 |

---

## 二、现有工具页扩展

### 1. 应用工具扩展（对应 `src/pages/app-inspector.tsx` & `ext/nook-native/src/api/tools.rs`）

目前页面已有：架构、下载隔离标记（与移除）、签名类型、提取 ICNS 与 iconset。可扩展为完整的「应用诊断与处理」工作台：

1. **查看签名详情与 Entitlements（权限声明）**
   - 实现：调用 `/usr/bin/codesign -d --entitlements :- --xml <app_path>` 并解析 `plist`，同时读取 `Info.plist` 中的 `CFBundleIdentifier`、`LSMinimumSystemVersion`。
   - 展示：Bundle ID、最低支持系统、是否启用 Hardened Runtime、是否含关键隐私/调试 Entitlement（只读安全展示，折叠详情避免信息过载）。
2. **重置单个应用的系统隐私权限（TCC）**
   - 实现：读取所选 `.app` 的 Bundle ID 后，提供按类别或全部重置功能：`/usr/bin/tccutil reset All <bundle_id>`（或按常用服务如 `Camera`、`Microphone`、`ScreenCapture`、`Accessibility`）。
   - 说明：无需用户去系统设置逐级查找；操作前使用 `Dialog` 二次确认，并明确提示会收回该应用已授予的隐私权限。
3. **Ad-hoc 本地重签名**
   - 实现：`/usr/bin/codesign --force --deep --sign - <app_path>`。
   - 适用场景：部分未签名或被修改过内部资源导致系统提示已损坏无法打开的本地应用（与“移除 quarantine”互补）。
   - 安全设计：必须弹确认框提醒“仅用于信任的本地应用，且会替换原签名”，写后重新检查签名状态。
4. **应用关联目录扫描（只读定位）**
   - 实现：根据 Bundle ID（及应用名）扫描以下路径中实际存在的项目并统计占用大小，提供「在访达中打开」按钮（不做一键强删，保持暗格克制与安全）：
     - `~/Library/Application Support/<bundle_id>`
     - `~/Library/Preferences/<bundle_id>.plist`
     - `~/Library/Caches/<bundle_id>`
     - `~/Library/Containers/<bundle_id>`
     - `~/Library/LaunchAgents/*<bundle_id>*`

### 2. 文件夹与外观扩展（对应 `src/pages/folders.tsx`）

在现有 `wallpapers`、`dynamic`、`recordings` 基础上补充用户高频难找但空间占用巨大的系统目录：

| 目录 ID | 目标路径 | 用途与注意事项 |
| --- | --- | --- |
| `aerials` | `/Library/Application Support/com.apple.idleassetsd/Customer` | macOS 14+ 航拍动态屏保/壁纸视频缓存（常占用数 GB 至十余 GB），只读统计与访达打开，路径不存在时提示不可用。 |
| `iosBackups` | `~/Library/Application Support/MobileSync/Backup` | iPhone / iPad 本地整机备份目录（受权限保护时复用 `complete: false` 的部分统计标记，必要时提示完全磁盘访问权限）。 |
| `xcodeDerivedData` | `~/Library/Developer/Xcode/DerivedData` | 开发者编译缓存（仅在目录存在时显示或与其他项统一展示 `notFound`）。 |
| `coreSimulator` | `~/Library/Developer/CoreSimulator` | iOS 模拟器镜像与设备数据缓存（常占数十 GB）。 |

### 3. 内置传感器扩展（对应 `src/pages/sensors.tsx` & `macos_*.rs`）

- **SMC 温度与风扇转速**：通过 IOKit / AppleSMC 读取关键温度传感器（如 CPU/SoC 核心、电池温度）及风扇实时 RPM（无风扇机型如 MacBook Air 明确显示无风扇或自动隐藏该分组）。
- **蓝牙外设细粒度电量**：读取已连接外设（AirPods 耳机盒/左右耳、妙控键盘/鼠标/触控板）的精确百分比电量与固件信息。

---

## 三、新增底层能力（硬件 / 电源 / 磁盘）

### 1. 电源与休眠控制（可并入 `boot` 扩展为「启动与电源」，或独立页面）

- **临时防休眠（应用内 Keep Awake）**
  - 实现：调用 IOKit `IOPMAssertionCreateWithName`（`kIOPMAssertionTypePreventUserIdleDisplaySleep` / `kIOPMAssertionTypePreventUserIdleSystemSleep`），**无需管理员授权**，应用退出或关闭开关时自动释放 assertion。
  - 交互：提供简单选项（保持屏幕常亮 / 仅阻止系统休眠）以及可选定时（如 30 分钟 / 1 小时 / 直到关闭）。
- **电源休眠策略调优（`pmset`，高阶选项）**
  - 实现：读取 `/usr/bin/pmset -g custom` 解析当前电池与交流电配置；修改时通过统一管理员授权层写入并回读校验。
  - 候选键：
    - `hibernatemode`（`0` 内存供电、`3` 安全休眠、`25` 深度休眠落盘，改善合盖掉电）
    - `tcpkeepalive`（休眠期间维持网络连接 / Power Nap 相关）
    - `powernap` / `acwake` / `lidwake`
  - 风险约束：提供一键恢复默认参数的能力与明确说明。

### 2. 时间机器本地快照查看与清理（对应 `system` 页或独立工具）

- **痛点**：macOS 磁盘常被隐藏的 APFS 本地快照占满，“系统数据”虚高但访达无法直接查看。
- **实现**：
  - 只读列表：`/usr/bin/tmutil listlocalsnapshots /` 展示本地快照列表与时间。
  - 清理操作（可选，需确认与授权处理）：`/usr/bin/tmutil deletelocalsnapshots <date>`，删除后自动刷新系统页面磁盘空间统计。

---

## 四、推荐实施优先级

建议后续会话按以下批次推进，每批完成后运行完整检查闭环（`nsh check`、`nsh build`、`nsh test`、`cargo clippy`）：

1. **Batch 1（最小闭环，高收益）**：在现有 `settings.rs` 补全访达 3 项（`DSDontWriteUSBStores`、`FXDefaultSearchScope`、`CreateDesktop`）与程序坞 3 项（`static-only`、`showhidden`、`no-bouncing`）；在 `folders.tsx` 增加航拍屏保目录 `aerials` 与 iOS 备份目录 `iosBackups`。
2. **Batch 2（新偏好页，零新框架）**：新增「桌面与窗口」（平铺留白、光标旁输入法气泡、通知横幅时长、窗口动画）与「键盘与面板」（长按重音、按键重复、保存/打印面板展开、默认不存 iCloud、崩溃报告弹窗）。
3. **Batch 3（应用工具深化）**：为 `app-inspector.tsx` 补充 Bundle ID / Entitlements 只读解析、`tccutil` 单应用权限重置、Ad-hoc 重签名与关联目录扫描定位。
4. **Batch 4（系统与硬件深化）**：IOKit 临时防休眠（Keep Awake）、`tmutil` 本地快照查看、SMC 温度/风扇读数与 `pmset` 深度休眠调节。
