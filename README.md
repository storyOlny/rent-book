# 收租手记

在手机和电脑上共用一套家庭出租账本。应用和 SQLite 数据库部署在同一台 Linux 服务器上，浏览器只访问网页和受权限保护的接口。

## 能记什么

- **租约**　登记房源、租客、起租日、租期、月租和押金。默认半年付，支持月付、季付、年付和一次付清。
- **账期**　逐期计算应收、已收和剩余金额。能提前收租、分次到账、单独修改某一期的应收日。
- **共同记账**　房东用独立密码登录。受邀人通过昵称和有效期 48 小时的一次性邀请码加入，可登记、更正和作废收款。房东能撤销访问。
- **历史与备份**　保留收支变更记录。房东可以备份数据库、导出账本。两台设备同时改账时，后提交的一方需要刷新核对。

## 在阿里云 ECS 上运行

**推送即部署**　按 [SSH 首次配置指南](SSH.md) 安装受限账号并配置 GitHub Secrets。每次推送到 `master` 后自动触发，也可在 [Actions](https://github.com/storyOlny/rent-book/actions/workflows/deploy.yml) 手动运行。首次配置脚本已包含应用安装，无需重复执行下方命令。

### 仅使用服务器定时检查

适用于使用 systemd 的 Alibaba Cloud Linux 3，支持 x86_64 和 arm64。先看 [部署与恢复说明](DEPLOY.md)。首次安装需要在服务器终端设置房东密码。

```bash
git clone https://github.com/storyOlny/rent-book.git
cd rent-book
sudo bash ops/install.sh
```

初始服务仅监听 `127.0.0.1:8787`。域名和 HTTPS 就绪后再配置反向代理。无需开通数据库端口。仅使用定时检查时无需 GitHub 部署凭据。

安装后，服务器约每两分钟检查 `master`。发现新提交时先构建和测试，备份原账本，再切换版本。启动检查失败时尝试恢复上一版程序。只有能向该分支写入代码的人才应该拥有发布权限。

## 本地开发

使用 Node.js 24.12 或更高的 24.x 版本，安装构建依赖后生成一个包含网页与服务端的 `dist/rent.mjs`。

```bash
npm ci --ignore-scripts
npm run build
npm test
```

`src/app` 是移动端和桌面端共用的界面，`src/lib` 负责账期、收款及成员权限，`src/server` 提供 HTTP 服务、数据库、导入和备份。自动化测试使用临时目录和虚构数据。

## 数据边界

公开仓库只放程序和部署配置示例。请勿提交真实租约、联系方式、账本导出文件、数据库、备份、私钥或密码。默认数据目录是服务器上的 `/var/lib/rent-book`。安装时创建空账本，历史账本需要单独导入。请另外保存异机备份。

第三方依赖许可见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。
