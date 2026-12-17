# GenTactix V2 · AI 与工程协作宪法 (AGENTS.md)

> 本文件与根目录 `GEMINI.md` 保持完全同步，为本仓库唯一工程协作总纲。任何代码修改、文档更新与接口演进必须遵守以下不变量与验真门禁。

---

## 1. 强制阅读顺序

接手任务时按作用域读取，严禁脱离正典盲改：

1. `AGENTS.md`（或 `GEMINI.md`）—— 工程宪法、架构红线与验真门禁
2. `README.md` —— 仓库拓扑、当前阶段全景现状、锁死参数基线与快速启动命令
3. 跨前后端接口/协议任务必读 `docs/openapi.yaml`（机器可读接口契约；底层二进制协议参考 `archive/docs/PROTOCOL.md`）
4. 历史架构正典、专项美术规范与底层数学理论统一封存于 `archive/docs/`（含 `BACKEND_ARCHITECTURE.md`、`FRONTEND_ARCHITECTURE.md`、`LAB_TO_SANDBOX_PIPELINE.md`、`SPEC_*.md` 与 `research-theory/`），仅在需要追溯细节时按需读取

---

## 2. 后端八大核心不变量 (`crates/`)

1. **唯一战术网格尺度**：硬锁定 `TACTICAL_CELL_SIZE_M = 8.0m` ($2^3\,\text{m}$)、`MACRO_CELL_SIZE_M = 256.0m` ($2^8\,\text{m}$)、`TICK_SECONDS = 16`。连续坐标 `WorldPos` 与离散索引 `CellCoord` 强类型隔离，越界返回显式错误，严禁静默 clamp 或无符号回绕。
2. **三态严格分离**：
   - `WorldState`：唯一权威存盘/哈希真相；
   - `DerivedState`：纯可销毁重建缓存（严禁进存档，销毁后 `rebuild_if_needed` 必须产出比特级一致视图）；
   - `TickScratch`：单步瞬态草稿，Stage 12 结束前必须执行 `clear_and_assert_empty()`。
3. **13 阶段有序时钟 (`TickStage 0..=12`)**：
   - 仅 **Stage 7 (`CommitMotion`)** 允许修改单位坐标 `pos`（Stage 6 强制 `<= 3.5m` 防隧穿分段约束）；
   - 仅 **Stage 10 (`CommitPersistent`)** 允许提交伤亡、弹药消耗、压制、地形毁伤与不可逆 `G^work` 销账。
4. **欧拉弹道场与精细损管**：
   - 直瞄交火统一走 `DirectConeField`（8×4 射线通量走廊），严禁回退为 O(N²) 点对点射线；
   - 装甲载具遵循 4 向 RHA + 8 子系统与**零过穿铁律**（`transmitted_flux = 0.0`，剩余动能 100% 转化为内部崩落）；步兵按单兵 4 部位 + 16s 流血独立记账。
5. **物理存在与认知显影解耦**：实体与实例由 `WorldState` 维护，可见性严格仅由认知 I 场（`team_i_intel` + `0.05` 回差 `team_i_vis_tier`）驱动；`StepCache` 只管触发时刻（最高 60 天 = `324,000` ticks），严禁兼职迷雾过滤。
6. **外置时间机零业务污染**：`time_machine` 仅基于 `SplitMix64(abs_sec) ⊕ FNV1a_64(unit_name).rotate_left(27)` 与 5×16 常量表分配错峰回合与 `exact_ms`，绝不篡改物理伤害/压制数值；预渲染裙边（`64.0m`）初始 `initial_visibility = 0`。
7. **Server 薄壳红线**：`crates/gentactix-server` 保持纯路由/反序列化薄壳（源码总行数 `< 1,000` 行），禁止在 HTTP 层编写任何仿真物理逻辑。
8. **比特级确定性**：禁止在核心仿真路径使用非确定性随机源或无序 `HashMap` 迭代影响结果，权威集合统一采用 `BTreeMap` / 排序输出，确保 `authoritative_sha256` 存读零漂移。

---

## 3. 前端双层架构与四族 UI 红线 (`frontend/`)

1. **单画布双层零夹层**：全屏仅保留唯一 PixiJS v8 WebGL2 画布（`z-index: 1`，承载 `L0..L7 + L9`），React 19 + GSAP 功能 HUD 统一位于顶层 `data-layer="8"`（`z-index: 10`）。严禁在画布与世界元素之间插入 DOM 夹层。
2. **低配机性能红线**：
   - 严禁使用重度 `backdrop-filter: blur(...)`；
   - 镜头平移/缩放、卷帘拖拽与手写板自由拖动走 `ref` / GSAP 直驱 DOM/Pixi 变换，避免高频 `setState` 触发 React 整树重渲染。
3. **文件体积与编码硬约束**：
   - 所有新建或修改的**非测试前端文件**（`frontend/src/**/*.{ts,tsx,css}`，排除 `__tests__/`）严格 `<= 1000` 行，超限必须按职责拆分模块；
   - 全仓库源码、样式、配置与文档严格使用 **UTF-8 无 BOM** 编码。
4. **不可破坏的既有不变量**：
   - `frontend/src/store/windowStore.ts` 保留 `STORAGE_KEY = 'gentactix_window_layout_v4'`；
   - `frontend/src/styles.css` 保留 `var(--gtx-bg-app` 与 `var(--gtx-text-primary` 主题变量锚点；
   - `frontend/src/ui/FieldWoodShutter.tsx` 保留 `ensureHalfOpenToken` 设置 `data-shutter-open-ratio="0.55"`；
   - `M1` 五色笔（红/蓝/黄/黑/白）严格作为**纯视觉属性**，禁止绑定任何系统阵营或业务语义；
   - `A1` 波次协同大表严格仅收录地图绑定战术指令卡（`unitId !== undefined && waveId`），严禁混入个人未绑定草稿或 `O1/F1` 业务文书，严禁引入原生 HTML `<select>`。
5. **美术槽位回退不崩溃**：21 个丢图即生效 PNG 槽位（`frontend/src/art/assetManifest.ts`）在无图或加载失败时必须无缝回退程序化渲染，绝不白屏或抛未捕获异常。

---

## 4. 接口契约与文档同步纪律

1. **单源契约**：所有 HTTP 路由、请求/响应结构体、错误码与二进制流变更，必须同步更新 `docs/openapi.yaml`（底层协议参考 `archive/docs/PROTOCOL.md`）。
2. **清晰区分实现态与草案态**：
   - `docs/openapi.yaml` 中标记 `x-status: implemented` 的操作必须与 `crates/gentactix-server/src/routes.rs` 及 `gentactix-core` 结构体保持 100% 字段级一致；
   - 标记 `x-status: draft` 的 v2.1 四族前端同步端点作为后端后续落地蓝图，实现后同步切换为 `implemented` 并补齐集成测试。
3. **跨机可移植与归档守则**：仓库内文档禁止写入本机绝对盘符路径，统一使用相对路径；历史文献与退役美术资产统一归档于 `archive/{docs,art}/`，根目录仅保留当前阶段入口文档。

---

## 5. 提交前双端验真门禁

任何涉及代码或契约的提交前，必须全部通过以下真实命令验真（禁止跳过）：

### Rust 后端门禁
```powershell
cargo check --workspace --all-targets
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

### 前端门禁（在 `frontend/` 下执行）
```powershell
npm run typecheck
npm test -- --run
npm run build
```

### 规范体检（编码、行数与 OpenAPI 语法）
```powershell
python scripts/audit_repo_gates.py
```
- 确认 `frontend/src` 下所有非测试 `.ts/.tsx/.css` 文件行数 `<= 1000`；
- 确认全仓库变更文件均为 UTF-8 无 BOM；
- 修改 `docs/openapi.yaml` 后须经 YAML 解析器验真无语法错误。
