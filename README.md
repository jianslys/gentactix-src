# GenTactix V2

**GenTactix V2** 是一款面向排级战术尺度的确定性物理推演引擎与纸质复古野战桌面工作台，采用 **Rust 纯核后端 + PixiJS v8 / React 19 / GSAP 双层前端** 前后端分离架构，遵循 **“后端算好（50ms 确定性物理子步积分 + 200ms 关键帧与毫秒节奏表），前端纯只读演出”** 原则。

> **文档收敛说明**：本仓库根目录仅保留本 `README.md`（当前阶段全景总览与交接入口）及 `AGENTS.md` / `GEMINI.md`（AI 工程协作红线）；`docs/` 仅保留机器可读契约 `docs/openapi.yaml`。其余历史架构正典、专项规范、底层数学理论与旧版美术参考均封存于 `archive/{docs,art}/`。

---

## 一 · 当前阶段验真基线

| 验真维度 | 命令 | 当前实测基线 |
| :--- | :--- | :--- |
| **Rust 静态与 Clippy 检查** | `cargo check --workspace --all-targets` & `cargo clippy --workspace --all-targets -- -D warnings` | **通过**（`0 error / 0 warning`） |
| **Rust 全量测试** | `cargo test --workspace` | **93 / 93 通过**（44 单元 + 45 集成 + 4 HTTP 冒烟，含拉格朗日 P2M 矩守恒与 1/4/8 线程 SHA-256 比特级一致） |
| **前端类型检查** | `cd frontend && npm run typecheck` | **通过**（`tsc --noEmit` 0 error） |
| **前端单元测试** | `cd frontend && npm test -- --run` | **20 套件 / 101 用例全绿** |
| **前端生产构建** | `cd frontend && npm run build` | **通过**（Vite 生产包构建无误） |
| **全仓治理门禁** | `python scripts/audit_repo_gates.py` | **`ALL_REPO_GATES_PASSED`**（前端 `<= 1000L` / Server `646 LOC < 1000` / 0 BOM / 0 本地盘符 / OpenAPI 闭环 / 54 项 HD 资产实盘存在） |

---

## 二 · 核心特性与已落地全链路标杆

### 1. Rust 纯核后端 (`crates/gentactix-core` + `crates/gentactix-server`)
- **唯一物理尺度与时钟**：强制 `8.0m` ($2^3\,\text{m}$) 战术网格、`256.0m` ($2^8\,\text{m}$) 宏观网格、`16s` 确定性子步与严格有序的 **13 阶段时钟管线**（`TickStage 0..=12`）。
- **三态隔离与比特级可复现**：`WorldState`（权威存盘真相） / `DerivedState`（可销毁重建派生缓存） / `TickScratch`（单步瞬态草稿，步末强制清空断言），全量 `BTreeMap` 有序容器与 SHA-256 权威校验。
- **统一毫秒节奏表与 50ms 确定性动力学 (`cadence.rs`)**：
  - **四号 G (`Pz.Kpfw. IV Ausf. G`) 动力传动与非完整转向**：二阶阻尼发动机飞轮（Maybach HL 120 TRM）、SSG 76 6F/1R 变速箱、23.5t 纵向动力学、单侧离合制动转向与 200ms 同步 `exact_keyframes`；
  - **单兵 2D 惯性运动与行动门**：50ms 子步 2D 惯性加减速积分（`7.2 / 11.5 m/s²`）、4 部位伤情/负重/压制修正、站姿 `240ms` `raise_weapon` 抬枪门、`eat/bandage/recon/squat/hug_head/stand_slung` 动作节奏段与 200ms 同步 `soldier_exact_keyframes`。
- **四维场算子与拉格朗日-欧拉耦合弹道**：
  - **G 场与工兵增广弧**：九点各向同性平滑核 `K_iso`、确定性多容量最小堆拍卖、在途预扣残差、不可逆 `G^work` 销账与 `7.8125mm` 定点量化；
  - **I 场与认知层**：双时间尺度爆炸危害 (`α=0.1690`) / 压制 (`α=0.6412`)、施密特三态姿态滞回、`0.05` 回差四级战争迷雾 (`Hidden / Suspected / Spotted / Full`)、Deygout 无线电绕射与稀疏 ZOH 指令滤波；
  - **精细弹道与损管**：`DirectConeField`（8×4 射线通量走廊，零 P2P 射线）、拉格朗日微地形遮挡与 P2M 矩守恒爆炸回写；步兵按单兵 4 部位 + 16s 流血记账，装甲载具 4 向 RHA + 8 子系统且**绝不过穿**（`transmitted_flux = 0.0`）。
- **60 天长时程调度与极简 HTTP 外壳**：`StepCache` 支持 `324,000` ticks；`TimeMachine` 采用 `SplitMix64 ⊕ FNV1a_64` 双哈希与 5×16 常量表输出 `0..16000ms` 播放帧；`gentactix-server`（Axum，`646 LOC < 1,000`）默认加载纯净测试沙盘 `data/scenarios/sandbox_test.json`。

### 2. 前端野战桌面工作台 (`frontend/`)
- **单画布双层零夹层架构**：唯一全屏 PixiJS v8 WebGL2 画布（`z-index: 1`，承载 `L0..L7 + L9`）压在 React 19 + GSAP `L8` 功能 HUD（`z-index: 10`）之下；零 DOM 夹层、零 `backdrop-filter: blur`、高频变换全走 `ref` 直驱。
- **96 px/m 高清实景渲染（54 项 HD 资产 + 21 个丢图即生效槽位）**：
  - **四号 G 真 3D 多图集坦克**：73 帧地形坡度车体/炮塔壳 + 81 帧 Z-Clip 独立炮盾/炮管俯仰 + 一阶液压炮管后坐 + 零打滑左右履带滚动；
  - **Enlisted 1943 8 层模块化单兵**：31 项 `96 px/m` 分件 + 7 帧 512px 2×SSAA 背挂 Kar98k 图集 + 14 套黄金姿势 + 零滑步步态 + Z4 矢量手持道具 + 世界坐标落地鞋印 + 解绑世界空间枪口焰与飘散枪烟；
  - **世界特效与 2D 墨水烘焙**：`WorldSpaceVfxPool` 与纯 2D Canvas 512 项 LRU 档案墨水烘焙（`inkBaker.ts`，零第二 WebGL2 上下文）。
- **四族野战与参谋 UI 体系**：`O / O1A / Q` 野战手写板与盘查对峙槽、`F1` 真实视图底边木卷帘工作台、`M` 族 9 模式 CAD 标绘系统（五色纯视觉中性）、`A1` 战术图底边波次协同大表（零原生 `<select>`），支持 `field` / `drafting` 双皮肤切换。

---

## 三 · 不可回退的锁死参数与红线

1. **零滑步步态常数**（`data/art_presets/golden_soldier_motion_1943.json`）：
   - `walk`: `frontX = 25.0, rearX = -39.0, stanceFrac = 0.52` (`1.282 m/cycle`)
   - `sprint`: `frontX = 29.0, rearX = -43.0, stanceFrac = 0.315` (`2.381 m/cycle`)
   - `crouch`: `frontX = 22.0, rearX = -36.0, stanceFrac = 0.43` (`1.405 m/cycle`)
   - `prone_cycle_m = 0.56`；单膝跪严格采用 `leg_short_f <-> leg_kneel_r` 直接交替混合 + 屈肘摆臂。
2. **7 帧背挂 Kar98k 烘焙锁死参数**：`rotX=-86, rotY=-72, rotZ=7, screenRot=31, swingAxis="world_y", swingHalfDeg=4, muzzleHighlight=0.80, offset_px_256=[-17, 20]`，渲染缩放 `0.5`（512px 2×SSAA 落 96 px/m）。
3. **测试沙盘纯净约定**：默认沙盘保持 `data/scenarios/sandbox_test.json`（`1 SOLDIER + 1 TANK`，零额外剧本污染）。
4. **仓库治理硬门禁**：非测试前端 `.ts/.tsx/.css <= 1000` 行；`crates/gentactix-server/src < 1,000` 行；全仓 UTF-8 无 BOM；零本地绝对盘符路径；严禁入库外部版权 `.ogg` 音频。

---

## 四 · 目录结构

```text
gentactix/
├── Cargo.toml                         # Rust workspace (gentactix-core + gentactix-server)
├── README.md                          # 当前阶段唯一总览、锁死基线与快速入口
├── AGENTS.md / GEMINI.md              # AI 协作宪法与工程红线（双文件同步）
├── crates/
│   ├── gentactix-core/                # 纯模拟引擎（13 阶段时钟、四维场算子、cadence.rs 节奏表）
│   └── gentactix-server/              # Axum 无头 HTTP/二进制薄壳（< 1,000 行）
├── data/
│   ├── items_catalog.json             # 装备与武器目录
│   ├── art_presets/                   # 淡墨线 / KwK 40 VFX / 德军步兵黄金姿态与运动学预设
│   └── scenarios/                     # 内置纯净测试沙盘（sandbox_test.json）
├── docs/
│   └── openapi.yaml                   # OpenAPI 3.1.0 统一前后端机器契约
├── tools/art-lab/                     # 离线 3D 烘焙管线、坦克试车场、单兵/地形试验场与调参器
├── scripts/                           # 本地一键试玩、仓库门禁审计与 20 拍满编压测脚本
├── frontend/                          # PixiJS v8 + React 19 + GSAP + Vite + Vitest 工作台
│   ├── public/assets/                 # UI 双皮肤 + R 卡剖面图 + 96 px/m 四号 G / 单兵 / 地形 / VFX 资产
│   ├── e2e/                           # Playwright WebGL2 真后端端到端回归套件
│   └── src/                           # 渲染层、CAD 标绘、HTTP 适配、状态库、四族 UI 与 20 套单测
└── archive/                           # 统一冷备归档区（默认不注入上下文，按需查阅）
    ├── art/                           # 历史视觉概念图、UI 原始母版/旧贴花与退役实景分件备份
    └── docs/                          # 历史架构正典、专项渲染规范与 research-theory 数学推导文献
```

---

## 五 · 快速启动与验真门禁

### 1. 一键起服与离线实验室

```powershell
# 一键拉起 Rust 真核 (:8767, 纯净测试沙盘) + Vite 前端 (:5173)
.\scripts\run_demo_dev.ps1

# 启动离线美术/动作/地形实验室 (:8788: soldier_lab.html / vehicle.html / rifle_tuner.html / terrain_lab.html)
python -m http.server 8788 --bind 127.0.0.1 --directory tools/art-lab/public
```

### 2. 提交前全套门禁

```powershell
# Rust 后端检查、Clippy 零警告与全量测试
cargo check --workspace --all-targets
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# 前端类型检查、20 套回归测试与生产构建
cd frontend
npm run typecheck
npm test -- --run
npm run build

# 全仓库治理门禁审计
cd ..
python scripts/audit_repo_gates.py
```
