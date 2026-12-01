# 暗格 Nook

暗格是果壳助手的新版 macOS 工具箱。它可以调整截图、程序坞、访达和启动选项，检查应用架构与签名、提取图标、打开系统目录，并查看磁盘与电池信息。

[下载发布版本](https://github.com/CakeAL/shell_assistant/releases) · [迁移方案与验收记录](doc/nsh-migration.md)

Native Shell 版本支持 macOS 14 及更新版本，分别提供 Apple 芯片和 Intel 的 DMG。较早的 macOS 可使用 [1.1.0](https://github.com/CakeAL/shell_assistant/releases/tag/v1.1.0)。部分系统调整依赖机型和 macOS 版本，具体条件显示在相应页面。

## 开发

需要 NSH 0.7.2、Rust 和 Xcode 命令行工具。将 NSH 加入 PATH 后，在仓库根目录运行以下命令。[NSH 安装说明](https://nsh.dev/docs/installation)

```sh
nsh run --target macos
nsh check
nsh build
nsh test
```

## 打包

使用 Xcode 26 或更新版本编译分层图标。运行 `just build` 会生成 `.nsh/out/Nook.app`。在 macOS 27 的「系统设置 → 外观 → 图标与小组件样式」选取「深色 → 自动」，图标会随系统切换浅色与深色外观。

安装 `create-dmg` 并准备 Rust 的 `aarch64-apple-darwin` 和 `x86_64-apple-darwin` 目标。运行 `./build_releases.sh`，两个 DMG 会输出到 `release/nsh`。可传入 `arm64` 或 `x86_64` 只构建一个版本。默认使用 ad hoc 签名，可用 `NOOK_SIGN_IDENTITY` 指定签名身份。
