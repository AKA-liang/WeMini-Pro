# WeMini Pro

在同一局域网内登记和管理由团队授权的 Apple 芯片 Mac。管理员通过 Windows 浏览器查看设备、检查软件状态并发起远程协助。使用者在 Mac 上确认安装来源，并在系统设置中决定是否授予屏幕录制和辅助功能权限。

**这是供管理员集成的源码。** 仓库不提供可直接安装的镜像、已配置的服务器或任何设备的登录权限。公开版本使用示例地址，不能直接连接现有设备。

[部署准备](docs/SETUP.md) · [首次安装说明](packaging/assistant/first-install.txt) · [验证清单](docs/VERIFICATION.md)

## 先在本机检查

安装 Node.js 22 或更高版本，在仓库根目录运行下列命令。测试使用临时目录和模拟设备，无需登录服务器。

~~~sh
node --test server/fleet.test.cjs
~~~

## 项目结构

| 目录 | 用途 |
| --- | --- |
| [frontend](frontend) | MeshCentral 自定义界面、设备工作区和团队管理页面 |
| [server](server) | 设备登记、身份校验、操作记录、任务执行和整合脚本 |
| [packaging/assistant](packaging/assistant) | macOS 安装向导、登记、重新连接和旧版换装检查 |
| [packaging/lan6](packaging/lan6) | 内网服务启动、访问限制和 Windows 本地入口 |

## 使用边界

仅在获得授权的设备和网络中使用。安装客户端后，管理员可以执行命令和传输文件。远程桌面需要额外的系统权限。请先告知设备使用者管理范围、数据处理方式和退出途径。没有单独授权时，请勿对个人设备执行登记或控制。

当前集成以 MeshCentral 1.3.2 和 macOS 13 以上的 Apple 芯片设备为目标。该版本没有经过 Apple 公证，安装时系统可能拒绝打开。请向管理员核实来源和文件摘要，保留系统安全设置。
