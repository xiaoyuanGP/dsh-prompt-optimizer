# dsh-prompt-optimizer

在 DSH 输入框右侧、主智能体模型选择器前添加一个「优化」按钮，用当前会话已选的主智能体模型把草稿改写成更清晰、更容易被 AI 正确执行的提示词。

GitHub 仓库：https://github.com/xiaoyuanGP/dsh-prompt-optimizer

兼容 DSH `0.3.0-rc.2`、`0.3.0-rc.3` 及 `0.3.x`（同时保留原有 `0.2.x` 兼容范围）。

## 功能

- 按钮位于 `conversation.input.right` 插槽；空输入、提交中或超过 8000 字符时禁用。
- 请求携带当前 `sessionId` 和草稿，Host 端通过 `agents.get(sessionId).model.current()` 读取当前会话的 `provider` / `model` / `reasoningEffort`，再调用 `llm.prepareCall()` 流式生成。
- 优化期间草稿未被修改且没有引用片段时，结果直接替换输入框并显示短暂成功提示。
- 草稿在优化期间发生变化、输入框里有引用/指令片段，或输入框正在提交消息时，展示预览弹层，由用户确认「替换输入框」后才覆盖；弹层会提示具体影响。
- 失败时保留草稿，在弹层里显示错误并支持「重试」。
- 系统提示要求保留原语言、事实、数字、路径、URL、代码、命令和约束，不编造缺失信息，只输出优化后的提示词；对模糊点保留待确认说明。

## 文件

- `index.js`：Host 插件。`POST /prompt-optimizer/optimize`（JSON RPC envelope），校验会话与草稿长度，调用当前会话所选模型，90 秒超时，4096 输出 token 上限。
- `client.js`：Client 插件。注册 `conversation.input.right` 插槽，弹层通过 `react-dom` portal 挂到 `document.body` 并做视口边界收敛；使用宿主 `--dsw-*` 语义 token 适配明暗主题。
- `cordis.patch.yml`：bundle 插入声明。
- `locale/zh.json`、`locale/en.json`：插件元数据。
- `icon.svg`：插件图标。

## 安装（desktop profile）

先获取仓库，并将安装配置里的 `D:/path/to/dsh-prompt-optimizer` 替换为实际插件目录：

```powershell
git clone https://github.com/xiaoyuanGP/dsh-prompt-optimizer.git
```

在 `~/.dsh/profiles/desktop/package.json` 增加：

```json
{
  "dependencies": {
    "dsh-prompt-optimizer": "link:D:/path/to/dsh-prompt-optimizer"
  },
  "dsh": {
    "profile": {
      "bundles": ["dsh-prompt-optimizer"]
    }
  }
}
```

然后在 profile 的 `node_modules` 下创建指向本目录的 Junction（Windows）：

```powershell
New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-prompt-optimizer" -Target "D:\path\to\dsh-prompt-optimizer"
```

重新加载 profile / 刷新页面后生效。

## 验证

```powershell
node --check index.js
node --check client.js
node --test test/host.test.mjs test/client.test.mjs
```
