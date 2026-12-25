# 提交到 master 后通过 SSH 触发发布

首次配置需要自己的电脑、阿里云 ECS 终端和仓库的设置权限。原有的 root 登录方式不变。专用账号 `rentdeploy` 只接受这套程序的发布请求。**请把私钥只保存在自己的安全设备和 GitHub Actions Secrets 中，不要发到聊天、截图或仓库文件里。**

## 第一步　电脑上生成一对部署密钥

在 Windows PowerShell 执行。密钥放在个人目录，避开代码仓库。文件若已存在，请勿覆盖。之前已经生成过这对密钥，可以跳过本步。

```powershell
ssh-keygen -t ed25519 -C rent-book-actions -f "$HOME/rent-book-actions"
```

本工作流使用无人值守的专用密钥。出现两次密钥口令提示时分别直接回车。这意味着持有私钥的人可以使用它，请单独妥善保管。**不要把这把公钥添加到 root 或其他管理员的 authorized_keys。**

## 第二步　服务器上安装专用账号

通过阿里云控制台以 root 身份进入已确认的 ECS。建议保持当前管理终端开启。下面的命令将公开仓库下载到独立目录，不会覆盖旧的工作目录。运行前可核对 [账号安装脚本](ops/setup-actions.sh)、[强制命令](ops/actions-trigger.sh) 和 [应用安装脚本](ops/install.sh)。

```bash
dnf install -y git &&
dir=$(mktemp -d) &&
git clone --depth 1 --branch master https://github.com/storyOlny/rent-book.git "$dir" &&
bash "$dir/ops/setup-actions.sh"
```

看到「请粘贴电脑上 rent-book-actions.pub」后，回到电脑 PowerShell 复制公钥。

```powershell
(Get-Content -Raw "$HOME/rent-book-actions.pub").Trim() | Set-Clipboard
```

切回 ECS，粘贴并按回车。终端不会显示输入。这里粘贴的是以 `ssh-ed25519` 开头的一行公钥。

- 如已安装旧版服务，脚本保留现有账本。尚未安装时，脚本会执行首次安装并要求设置 16 至 128 位的网页房东密码。该密码与 ECS 登录及 GitHub 无关。
- 房东密码输入时没有星号。出现长度提示时直接重输，两次输入需完全一致。旧版若在校验密码时退出，重新执行本节的安装命令，继续使用原来的 `.pub` 公钥，无需删除文件或重建密钥。
- 脚本会在 ECS 建立专用账号和单条 sudo 规则。该账号只能触发 `rent-book-sync.service` 并返回健康检查中的版本号，不能使用这把密钥进入交互终端或转发端口。
- 脚本最后显示另一行以 `ssh-ed25519` 开头的值，它是服务器的主机公钥。请从可信的 ECS 控制台复制该行作为 `SERVER_HOST_KEY`，与电脑生成的部署公钥分开。
- 如果 ECS 无法从 GitHub 下载项目，可在电脑下载 [项目 ZIP](https://github.com/storyOlny/rent-book/archive/refs/heads/master.zip)，将解压后的完整目录传到 ECS，在该目录执行 `bash ops/setup-actions.sh`。首次从源码安装和后续更新仍需要 ECS 能访问 GitHub 和 npm。网络受限时可先用预编译包安装应用。

## 第三步　填写 GitHub Secrets

部署任务引用本仓库的 `prod` 环境。打开 [仓库的 Environments](https://github.com/storyOlny/rent-book/settings/environments)，选择 `prod`，在 **Environment secrets** 下逐一添加或更新。已有同名环境密钥时，无需在 Repository secrets 里重复创建。若环境设置了审批或分支限制，需满足这些条件后才能开始部署。

环境密钥仅供引用该环境的任务使用。不同仓库中同名的环境相互独立。仓库密钥仍可作为后备，同名环境密钥优先。请仅给需要部署到这台服务器的仓库授权。

| Name | Secret |
| --- | --- |
| `SERVER_HOST` | ECS 的公网 IPv4 地址或主机名，不带协议、端口和路径 |
| `SERVER_HOST_KEY` | 上一步脚本最后输出的服务器主机公钥，完整一行 |
| `SERVER_SSH_KEY` | 电脑上 `rent-book-actions` 文件的完整多行私钥，保留首尾两行 |
| `SERVER_USER` | 可留空。只允许 `rentdeploy`，此前如已填 root 请改为 rentdeploy |
| `SERVER_PORT` | 默认 22。若 SSH 使用其他端口，填写实际的端口号 |

在 Windows PowerShell 复制私钥到剪贴板，然后直接粘贴到 `SERVER_SSH_KEY` 的 Secret 输入框。保存后清理剪贴板和历史记录。避免使用共享或开启跨设备剪贴板同步的电脑。

```powershell
Get-Content -Raw "$HOME/rent-book-actions" | Set-Clipboard
```

在 macOS 可以执行相同的 `ssh-keygen` 命令，用 `pbcopy < "$HOME/rent-book-actions.pub"` 和 `pbcopy < "$HOME/rent-book-actions"` 分别复制公钥和私钥。

## 第四步　验证首次连接

打开 [部署收租手记](https://github.com/storyOlny/rent-book/actions/workflows/deploy.yml)，点 **Run workflow**，选择 **master** 并运行。查看任务摘要，显示「健康检查通过」和对应的提交号时即完成验证。缺少必填凭据时，自动推送与手动任务均会报错，摘要会列出缺少的配置项名称。

之后每次推送到 `master` 都会触发 GitHub Actions，实际耗时包括任务排队、连接、构建、备份和检查。SSH 只发送固定的 `deploy` 指令。服务器自行下载当前 `master` 并构建，连续推送时以最新版本为准。原有定时检查作为备用。自动更新只替换应用程序，修改服务器系统脚本或定时器需要由管理员核对后更新。

## 排查和撤销

- **主机校验失败**　登录阿里云控制台，从可信终端核对 `awk '{print $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub`。主机重装或更换后需重新确认身份，请保留严格校验。
- **连接超时**　检查公网地址、SSH 端口、安全组和防火墙是否允许部署执行器访问。如果 SSH 只允许固定来源，请保留原有限制并使用可控的固定出口。不要为部署把 SSH 端口向所有来源开放。
- **认证失败**　确认公私钥配对、用户名为 `rentdeploy`、密钥没有口令，并在 ECS 检查 `journalctl -u sshd -n 40 --no-pager`。不要把密钥输出到日志。
- **程序更新失败**　查看 `journalctl -u rent-book-sync.service -n 60 --no-pager`。如果上次构建失败而相同版本已暂停重试，请提交修复，或修复环境后在 ECS 核对并执行 `bash /opt/rent-book/sync.sh --retry`。
- **更换密钥**　从可信的最新仓库目录执行 `bash ops/setup-actions.sh --rotate`，输入新的专用公钥，再更新 GitHub 上的私钥。旧公钥会立即失效。
- **撤销 SSH 部署**　仅在按本指南创建的专用账号上，将 `/home/rentdeploy/.ssh/authorized_keys` 移出该目录，移除 `/etc/sudoers.d/rent-book-deploy` 并删除对应的仓库 Secrets。若还要停用后台定时发布，另执行 `systemctl disable --now rent-book-sync.timer`。

请控制仓库写入权限。能修改工作流的人可能使用部署凭据，能修改发布代码的人可以影响应用和数据。公开日志中不要打印服务器地址、凭据、租约或收款流水。详见 [GitHub 安全使用建议](https://docs.github.com/en/actions/reference/security/secure-use) 和 [OpenSSH 公钥限制](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT)。
