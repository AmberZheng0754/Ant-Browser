# Ant Browser 个人维护版

上游为 [black-ant/Ant-Browser](https://github.com/black-ant/Ant-Browser)，本仓库的 master 维护个人修改。上游历史保留在 Git 和 CHANGELOG.md。合并上游前先在独立分支检查代理连接栈和主题变更。

## 2026-12-19

- 基于官方 1.9.9（d4a84df）建立 fork。修复退出弹窗、导入代理和使用说明选项、日志与标签筛选、分组菜单及危险操作按钮的深色主题对比度。
- 代理池和实例选择器的导入、编辑入口共用两跳选择组件。先用 Clash 订阅 / YAML 或 HTTP / SOCKS5 导入节点，再用链式代理选择入口、出口。可按名称、分组、协议或地址筛选，也可交换顺序。新链默认自动命名和分配端口，禁用同名覆盖以免覆盖被引用的节点。
- 新格式 `chain+pool://` 后面是 URL 编码的 JSON，含 firstId、secondId 和可选 localPort。连接时从同一份代理池快照取两跳配置。订阅保留 ID 时新连接按最新配置生成桥接键。下线、删除、嵌套、直连、虚拟节点、重复 ID 会报错。已保存的 `chain+socks5://` 沿用原有编辑和运行逻辑。
- 前端入口在 `frontend/src/modules/browser/pages/proxyPool/PoolChainFields.tsx` 和 `poolChain.ts`。后端在 `backend/internal/proxy/pool_chain.go`，内核选择在 kernel_resolver.go。两跳须由当前连接栈内的同一内核支持。Xray 使用 proxySettings，sing-box 使用 detour，Mihomo 使用 dialer-proxy。组合栈不能处理的混合协议不自动切换到 Mihomo。
- Windows x64 已构建。全仓 `go test ./... -count=1` 通过。启用 TestPoolChainLoopback 后，三个本机内核均通过两个仅允许指定下一跳的本地 HTTP CONNECT 代理访问测试服务。协议解析测试覆盖 Trojan、VLESS、HY2、HTTP(S) 和 SOCKS5。无头 Chrome 使用模拟数据检查深色弹窗、搜索、节点互斥、导入、回显和交换保存。

### R2 · 深色次按钮可见性

- 上一版的次按钮使用深色主题 muted 底色和默认边框，两者均与弹窗底色 #27272a 相同。共享 Button 改为独立的次按钮主题变量，深色模式使用 #3f3f46 填充、#a1a1aa 实线边框及 #f4f4f5 文字，悬停加亮。其余四个主题沿用原配色。
- 生产构建后用无头 Chrome 渲染退出弹窗。深色默认态边框对弹窗底色的对比度由 1:1 提高至 5.81:1，文字对按钮底色为 9.50:1。已检查悬停、键盘焦点和五个主题。后续修改需同时检查边界和文字，保留弹窗截图作对照。
- Windows x64 便携包为 publish/output/Ant-Browser-1.9.9-amber-win64-r2.zip，预览为 publish/output/dark-tray-r2.png。

### R3 · 多层链式代理

- 代理池和实例选择器的导入、编辑均共享多层列表。首层入口，末层出口，“添加中转”在出口前插入一层。最少两层，无固定层数上限，节点不能重复，且必须在当前连接栈中具备共同可用的内核。
- 每行输入框按名称、分组、协议、地址做不区分大小写的模糊搜索，支持跳字、空格分词和键盘选择。拖动左侧手柄或在手柄上按上下键调整顺序。自动名称随顺序变化，自定义名称保留。
- 新保存的 `chain+pool://` 载荷使用有序 `nodeIds` 数组和可选 `localPort`。R1/R2 的 firstId 和 secondId 仍可读取，旧式 chain+socks5 独立配置继续走原逻辑。不要用 R2 读取新格式。运行时每一跳依赖上一跳，最终出口承接请求。诊断、内核选择、DNS 和缓存键均覆盖完整链路。
- 全仓 Go 测试通过。Xray、sing-box、Mihomo 分别通过四跳本地 CONNECT 实测，各跳只接受预期下一跳。无头 Chrome 使用模拟节点验证双向拖动、键盘排序、模糊筛选、去重、删除、旧配置读取、保存回显，以及 16 层配置和自定义命名。预览见 `publish/output/chain-r3.png`。
- Windows x64 已同步到本机 software 下的安装版，已校验 SHA-256 与内嵌前端文件。旧主程序备份在 `publish/output/ant-chrome-software-r2.exe.bak`。同步时保留了运行中的进程，完全退出再启动生效。

### R4 · SOCKS 分享链接

- 两个导入入口共用 helpers.direct.ts。对携带 Base64 或 Base64URL 认证信息的 SOCKS 分享链接，解析第一个冒号两侧的账号和密码，保留密码中的等号、冒号与特殊字符。读取片段中的节点显示名，兼容转义的协议头。普通账号密码格式沿用原逻辑。
- Node 24 执行 `node --test frontend/scripts/socks-import.test.mjs`，三项回归测试通过。验证了原链接与修复后节点的配置一致，现有节点保留 ID，单节点和链路均在应用内测速成功。不会批量迁移已保存的配置。
- 已通过前端构建和 Windows x64 编译，同步至安装目录并核对哈希。R3 主程序备份在 `publish/output/ant-chrome-software-r3.exe.bak`。更新导入界面需完全退出后重启，当前节点修正即时生效。

## 本机更新约定

后续每次交付更新，都要在完成测试和 Windows 打包后同步到本机 software 下的 Ant Browser 安装版。通过 Windows 卸载项 AntBrowser 的 InstallLocation 和运行进程路径核对目标，避免只更新 publish/output 的便携目录。先备份上一版主程序，默认仅原子替换 ant-chrome.exe，校验文件哈希。保留配置、数据、内核和卸载程序，不强制终止运行实例。记录是否仍需从托盘完全退出后重新打开。

## 构建和验证

使用 Go 1.23.12、Wails v2.12.0、Node.js 24。Wails 生成绑定时，Go 1.27.5 遇到包类型加载错误。以下命令使用仓库内现有绑定，变更 Go 导出方法时应先重新生成绑定。

```powershell
Set-Location frontend
npm.cmd ci --replace-registry-host=always --registry=https://registry.npmjs.org --no-audit --no-fund
npm.cmd run build:clean
Set-Location ..
go test ./... -count=1
wails build -m -skipbindings -s -platform windows/amd64 -o ant-chrome.exe
```

- 构建产物为 `build/bin/ant-chrome.exe`。按 .github/workflows/publish-windows.yml 组装便携版，放在 publish/output 下。使用 publish/config.init.yaml 空白配置。包内有 Xray 和 sing-box，浏览器内核需要另行导入或下载。原版更新源仍指向官方，更新前请确认是否保留 fork 功能。
- 本机 Go SDK 位于 %LOCALAPPDATA%\AntBrowserBuild\go，兼容的 wails.exe 位于 %LOCALAPPDATA%\AntBrowserBuild\wails-1.23，构建时设置 GOTOOLCHAIN=go1.23.12。上游的 Mihomo 查找顺序测试使用隔离 PATH，避免外部同名程序干扰。
- 复测回环时将 ANT_TEST_XRAY、ANT_TEST_SINGBOX、ANT_TEST_MIHOMO 指向内核绝对路径，可设置 ANT_TEST_MMDB 指向本地 Country.mmdb，避免内核首次启动联网下载。未设置对应程序时相应集成测试会跳过。

## 仍待验证

使用测试订阅在独立便携目录验收真实出口 IP 和订阅刷新。当前未导入私人订阅、用户数据或现有浏览器实例。跨内核串联和虚拟分组作为单跳暂不支持。
