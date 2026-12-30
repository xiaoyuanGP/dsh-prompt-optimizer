# dsh-prompt-optimizer

在 DSH 输入框右侧、主智能体模型选择器前添加一个「优化」按钮，用当前会话已选的主智能体模型把草稿改写成更清晰、更容易被 AI 正确执行的提示词。

GitHub 仓库：https://github.com/xiaoyuanGP/dsh-prompt-optimizer

兼容 DSH `0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1`、`0.4.0-rc.2` 及对应 `0.3.x`、`0.4.x`（同时保留原有 `0.2.x` 兼容范围）。

## 功能

- 按钮位于 `conversation.input.right` 插槽；空输入、提交中或超过 8000 字符时禁用。
- 请求携带当前 `sessionId` 和草稿，Host 端通过 `agents.get(sessionId).model.current()` 读取当前会话的 `provider` / `model` / `reasoningEffort`，再调用 `llm.prepareCall()` 流式生成。
- 优化期间草稿未被修改且没有引用片段时，结果直接替换输入框并显示短暂成功提示。
- 草稿在优化期间发生变化、输入框里有引用/指令片段，或输入框正在提交消息时，展示预览弹层，由用户确认「替换输入框」后才覆盖；弹层会提示具体影响。
- 失败时保留草稿，在弹层里显示错误并支持「重试」。
- 系统提示要求保留原语言、事实、数字、路径、URL、代码、命令和约束，不编造缺失信息，只输出优化后的提示词；对模糊点保留待确认说明。
- 关闭页面、取消请求、重试或切换会话时，Host 会把中止信号传递到所选模型的上游流；模型输出超过 131072 个 UTF-16 码元时也会立即中止并返回失败，避免后台继续消耗资源。

## 文件

- `src/shared/protocol.ts`：Host/Client 共用的协议、限制、错误码与请求校验。
- `src/host/`：Host 插件源码（`index.ts` 装配、`route.ts` 路由/鉴权、`optimize.ts` 模型调用与取消/超时/输出上限、`http.ts` 请求体读取、`prompt.ts` 系统提示与结果清理）。
- `src/client/`：Client 插件源码（`index.ts` 模块注册、`plugin.ts` 连接 RPC 与插槽注册、`component.ts` 交互状态机、`icons.ts` 图标、`styles.ts` 内联样式）。
- `index.js`：由 `npm run build` 从 `src/host/index.ts` 生成的 Host 插件。`POST /prompt-optimizer/optimize`（JSON RPC envelope），校验会话与草稿长度，调用当前会话所选模型，90 秒超时，4096 输出 token 上限。
- `client.js`：由 `npm run build` 从 `src/client/index.ts` 生成的 Client 插件。注册 `conversation.input.right` 插槽，弹层通过 `react-dom` portal 挂到 `document.body` 并做视口边界收敛；使用宿主 `--dsw-*` 语义 token 适配明暗主题。
- `cordis.patch.yml`：bundle 插入声明。
- `locale/zh.json`、`locale/en.json`：插件元数据。
- `icon.svg`：插件图标。
- `scripts/build.mjs`：esbuild 构建脚本；`scripts/benchmark.mjs`：Host/Client 基准；`test/`：Host、取消与 Client 回归测试（17 项）。

## 架构说明

本插件只做轻量的协议校验、状态协调和模型调用，真实耗时在模型网络调用而非本地 CPU；mock 上游下本地单请求 p50 约 0.012–0.017 ms（基准进程 RSS/heap 为 apply 后快照，非峰值），因此保持 TypeScript/Node（Host）与浏览器 JavaScript（Client），不引入 Rust、Python、C# 或 Go 运行时。若后续出现经实测确认的 CPU 密集本地模块，再按同一协议边界拆分。

共享的 `OptimizeResult` / 错误码 / 校验逻辑集中在 `src/shared/protocol.ts`，Host 与 Client 不再各自复制常量；`src/` 是唯一维护源，根目录 `index.js`、`client.js` 是构建产物。

## 开发与构建

```powershell
npm install
npm run typecheck
npm run build
npm test
npm run bench
npm run verify   # typecheck + build + test + bench
```

UI 样式由 `test/fixtures/client-styles.txt` 快照守护，`test/client.test.mjs` 会校验构建后的注入样式与快照逐字节一致。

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
npm run verify
```

单独回归：

```powershell
node --test test/host.test.mjs test/cancellation.test.mjs test/client.test.mjs test/client.component.test.mjs
```
