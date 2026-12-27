# claw-mem(中文文档)

[English](./README.md) | [简体中文](./README.zh-CN.md)

> 本文件与 [README.md](./README.md) 结构逐节对齐;以英文版为权威,中文版供阅读便利。

<div align="center">

**Intelligent Memory for Agent**

*让 Agent 真正拥有记忆*

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Version](https://img.shields.io/badge/Version-8.0.0-blue.svg)](https://github.com/opensourceclaw/claw-mem/releases/tag/v8.0.0)
[![CI](https://github.com/opensourceclaw/claw-mem/actions/workflows/ci.yml/badge.svg)](https://github.com/opensourceclaw/claw-mem/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/opensourceclaw/claw-mem/branch/main/graph/badge.svg)](https://codecov.io/gh/opensourceclaw/claw-mem)

</div>

---

## 项目概述

claw-mem 是 Agent 的**智能记忆**组件。它为 OpenClaw、Pi Agent 等 Agent 提供三层存储架构、写入时门控与语义连接,使其真正能够记忆、学习与演化。

### 核心特性

| 特性 | 说明 |
|------|------|
| **写入时门控** | 只存高价值记忆,在写入源头过滤噪声 |
| **概念中介图** | 记忆间的语义连接,超越关键词检索 |
| **三层存储** | STM / LTM / Archive 分层管理 |
| **错误模式卡片** | 可策划的"不再重犯"卡片,含归因、有效性闭环与验证门 |
| **高性能** | 密闭夹具检索 p95 < 10ms(300-fact 腿;Node v24.22.2);进程内构造 ~3–20ms(中位数 3.4ms) |
| **本地优先** | 无外部依赖,数据全部本地存储 |

### 为什么选择 claw-mem?

传统 AI Agent 没有持久记忆,每次对话都从零开始。claw-mem 提供:

- **连续性**:跨会话记忆
- **智能性**:只存有意义的内容
- **速度**:密闭夹具下个位数毫秒检索(p95 < 10ms,见性能说明),支撑实时响应
- **简洁**:单包安装,无需基础设施

---

## 竞品分析

我们将 claw-mem 与全球社区最主流的三个开源 Agent 记忆方案对比:**Mem0**、**Letta**、**Zep**。

### 综合对比

| 维度 | claw-mem | Mem0 | Letta | Zep |
|------|----------|------|-------|-----|
| **架构** | 三层(STM/LTM/Archive) | 双存储(向量 + 知识图谱) | Agent 运行时 + 记忆 | 时序知识图谱(Graphiti) |
| **存储模型** | 本地优先、文件存储 | 云托管、向量库 | 自托管或云 | 云或自托管 |
| **门控策略** | 写入时过滤 | 检索时过滤 | 用户自定义 | 检索时过滤 |
| **语义层** | 概念中介图 | 实体抽取图 | 有限 | 时序知识图谱 |
| **Token 预算** | 二分分配 | 用户自定义 | Token 限额 | Token 限额 |
| **置信度** | 使用度保留分(`metadata.retention` JSON 字符串);结果无 `score`/`confidence` 字段 | 检索打分 | 向量嵌入 | 图推理 |
| **多 Agent** | 支持(fork/isolate 模式) | 支持(scopes) | 支持 | 支持 |
| **子 Agent 生命周期** | 支持(完成后记忆合并) | 有限 | 支持 | 有限 |
| **启动时间** | 进程内 ~3–20ms(中位数 3.4ms) | 取决于云 | 2–5s(Docker) | 取决于云 |
| **检索延迟** | p95 < 10ms | 10–50ms(云) | 50–200ms | 20–100ms |
| **内存占用** | <1MB | 取决于部署 | ~500MB(Docker) | ~200MB |
| **外部依赖** | 无 | 向量库、Redis | PostgreSQL、Docker | Neo4j(可选) |
| **开源许可** | Apache 2.0 | Apache 2.0 | AGPL/商业 | Apache 2.0 |

### 分项分析

#### 1. 存储架构

| 方面 | claw-mem | Mem0 | Letta | Zep |
|------|----------|------|-------|-----|
| 分层存储 | STM / LTM / Archive | 平铺 | 平铺 | 平铺 |
| 本地优先 | 是 | 否 | 可选 | 否 |
| 文件存储 | 是 | 否 | 否 | 否 |

**分析**:claw-mem 是唯一具备真分层存储与本地优先文件架构的方案,数据局部性可控,基础设施复杂度更低。

#### 2. 门控与过滤

| 方面 | claw-mem | Mem0 | Letta | Zep |
|------|----------|------|-------|-----|
| 写入时门控 | 是 | 否 | 否 | 否 |
| 基于置信度的过滤 | 基于保留分(`metadata.retention`) | 检索打分 | 用户自定义 | 图驱动 |
| 漂移检测 | 是 | 否 | 否 | 是 |

**分析**:claw-mem 独家实现写入时门控,在存储前过滤噪声,降低存储开销、提升检索质量。

#### 3. 语义连接

| 方面 | claw-mem | Mem0 | Letta | Zep |
|------|----------|------|-------|-----|
| 知识图谱 | 概念中介 | 实体关系 | 有限 | 时序 |
| 图遍历 | 双向 | 实体关系 | 无 | 时间感知 |
| 语义检索 | 原生 | 向量 + 图 | 仅向量 | 图 + 向量 |

**分析**:除 Letta 外均有图能力。claw-mem 的概念中介图提供超越简单实体关系的语义连接。

#### 4. 性能

| 指标 | claw-mem | Mem0 | Letta | Zep |
|------|----------|------|-------|-----|
| 启动 | 进程内 ~3–20ms(中位数 3.4ms) | 1–5s | 2–5s | 1–3s |
| 检索 | p95 < 10ms(密闭夹具) | 10–50ms | 50–200ms | 20–100ms |
| 占用 | <1MB | 50–500MB | ~500MB | ~200MB |

**分析**:凭借本地优先架构,claw-mem 在启动与检索延迟上显著领先。

#### 5. 集成

| 方面 | claw-mem | Mem0 | Letta | Zep |
|------|----------|------|-------|-----|
| OpenClaw 原生 | 是 | 经 API | 经 API | 经 API |
| 独立使用 | 是 | 是 | 是 | 是 |
| 多 Agent | 是 | 有限 | 是 | 有限 |

**分析**:claw-mem 以插件形式原生集成 OpenClaw;其余方案都需要 API 集成。

### 选型建议

| 场景 | 推荐 |
|------|------|
| 本地优先、隐私敏感 | claw-mem |
| 云托管、快速部署 | Mem0 |
| 完整 Agent 运行时 + 记忆 | Letta |
| 时序知识图谱 | Zep |
| OpenClaw 生态集成 | claw-mem |
| 最小基础设施 | claw-mem |
| 已有 Neo4j 的企业 | Zep |

### 小结

claw-mem 的差异化:
1. **真分层存储**(STM/LTM/Archive)
2. **写入时门控**,源头过滤噪声
3. **本地优先架构**,<1MB 占用
4. **OpenClaw 原生插件**集成
5. **子 Agent 生命周期**记忆管理
6. **概念中介图**语义连接

---

## 记忆基准测试

> **范围说明**：以下数字来自 benchmark harness（`benchmarks/locomo`、`benchmarks/longmemeval`、`benchmarks/memoryagentbench`）。`data/` 下的合成夹具仅供 `tests/performance/memory-benchmarks.test.ts` 做检索冒烟测试，不构成 benchmark 结果。见 [data/README.md](data/README.md)。

### LoCoMo（官方数据集与官方评分，v8.0.1）

在 LoCoMo QA 任务（Maharana 等，ACL 2024）上，使用官方
[snap-research/locomo](https://github.com/snap-research/locomo) 数据集与评测代码评估：`locomo10.json`，10 段对话 / 1,986 道题，数据集 SHA-256 `79fa87e9…`。采用官方检索增强设置（`--use-rag --rag-mode dialog`）：把对话轮次存入全新 workspace 的 episodic 记忆，只用问题文本检索，使用官方 QA prompt 与官方 Porter-stemmed F1 评分。harness 与逐题结果见 [benchmarks/locomo](benchmarks/locomo)。

Reader 模型：`qwen4-max`（temperature 0，max 32 tokens，关闭思考）——不是论文用的 `gpt-3.5-turbo`，跨系统比较仅供参考。

| top-k | 单跳 | 多跳 | 时序 | 开放域 | 对抗 | 总体 |
|------:|-----:|-----:|-----:|------:|-----:|-----:|
| 5  | 48.5 | 21.8 | 47.4 | 27.1 | 93.0 | **53.5** |
| 10 | 52.9 | 27.2 | 46.9 | 25.8 | 93.7 | **56.1** |
| 25 | 57.3 | 35.1 | 47.1 | 26.7 | 93.3 | **59.1** |
| 50 | 60.3 | 38.2 | 45.3 | 25.4 | 92.6 | **60.3** |

以上数字为 #59 搜索窗口与 #60 多行存储修复后的 `main`。v8.0.1 已知限制：语义检索需要 embedding provider，默认未启用。

### LongMemEval（官方数据集与官方 judge，v8.0.1）

在 LongMemEval_S（Wu 等，ICLR 2025）上用官方
[xiaowu0162/LongMemEval](https://github.com/xiaowu0162/LongMemEval) 数据集、生成 prompt 与答案检查模板评估：`longmemeval_s_cleaned.json`，500 道题、6 类题型（含 30 道 abstention），数据集 SHA-256 `d6f21ea9…`。协议：全部 haystack 轮次写入全新 workspace 的 episodic 记忆，只用问题文本检索，官方生成 prompt 与官方 judge prompt。reader 与 judge 为 `qwen4-max`（不是论文的 `gpt-4o` judge）。harness 与逐题结果见 [benchmarks/longmemeval](benchmarks/longmemeval)。

| top-k | 总体准确率 | 任务平均 | Abstention |
|------:|-----------:|---------:|-----------:|
| 5  | 45.4 | 49.9 | 90.0 |
| 10 | 53.2 | 57.4 | 90.0 |
| 25 | 62.2 | 65.5 | 80.0 |

v8.0.1 已知限制：语义检索需要 embedding provider，默认未启用。以上数字为 #59 搜索窗口与 #60 多行存储修复后的 `main`。

### MemoryAgentBench（全量，v8.0.1）

在 [MemoryAgentBench](https://github.com/HUST-AI-HYZ/MemoryAgentBench)（ICLR 2026）上采用其 RAG-agent 协议：4096-token 分块作为 episodic 记忆、只用问题文本检索 top-10、reader 为 `qwen3.8-flash`。全量 shipped 套件：22 次运行、3,671 题、146 个上下文，覆盖四个 split（跳过 1 个过期配置，见 harness README）。harness 与逐题结果见 [benchmarks/memoryagentbench](benchmarks/memoryagentbench)。

| 能力 | 子数据集 | 指标 | 分数 |
|------|------|------|------:|
| 准确检索 | RULER-QA1 197K / QA2 421K | substring_exact_match | 64.0% / 59.0% |
| 准确检索 | EventQA 64K / 128K / full | substring_exact_match | 92.6% / 95.4% / 87.0% * |
| 准确检索 | LongMemEval_s* | LLM-judge answer check | 47.0% |
| 冲突消解 | FactConsolidation-sh 6K → 262K | substring_exact_match | 94.0 / 82.0 / 77.0 / 57.0% |
| 冲突消解 | FactConsolidation-mh 6K → 262K | substring_exact_match | 7.0 / 10.0 / 11.0 / 4.0% |
| 长程理解 | DetectiveQA | exact_match（格式归一） | 70.4% † |
| 长程理解 | InfBench summarization | LLM-judge F1 | 23.7% |
| 测试时学习 | ICL banking77 / clinic150 / nlu / trec_coarse / trec_fine | exact_match（格式归一） | 95.0 / 97.0 / 89.0 / 89.0 / 83.0% † |
| 测试时学习 | RecSys-redial | Recall@5 | 15.0% |

\* EventQA 部分 reader prompt 被 Bailian 内容审核拒绝（64K/128K/full 分别为 33/500、5/500、3/500），按 0 分计；成功返回的题分别得 99.1%、96.4%、87.5%。† DetectiveQA 与 ICL 的严格 `exact_match` 为 0%，因为 prompt 要求 JSON / `label: N` 输出而 benchmark 的匹配器不解析这种格式；表中给的是格式归一后的 exact match。细节与耗时见 [benchmarks/memoryagentbench](benchmarks/memoryagentbench/README.md)。

#### 与 Mem0 / Letta / Zep 对比

对照 benchmark 论文 Table 3（arXiv:2507.05257v4，均为 GPT-4o-mini backbone）：Mem0 21.1、Letta（论文中列为 "MemGPT"）28.3、Zep 24.0（总体）。claw-mem 为 48.7（AR 64.3 / TTL 52.8 / LRU 47.1 / SF 30.5）。同一 benchmark、同一评分口径，但 reader 不同——仅作参考，不是受控排名。论文中同协议的 BM25 RAG 基线为 41.5。完整表与说明见 [benchmarks/memoryagentbench/COMPARISON.md](benchmarks/memoryagentbench/COMPARISON.md)。

> **更正（2026-12-27）**：v6.26.x 的 ConvoMem / LoCoMo / LongMemEval “100%” 表格来自合成冒烟夹具、且用 gold fact 当检索 query 的 runner，不是 LoCoMo 结果，已撤回——见 issue #52。旧 runner 现已只用问题文本检索，并改为在合成夹具上报告 retrieval hit@5（检索冒烟指标，非答题准确率）；夹具来源与覆盖度见 [data/README.md](data/README.md)。ConvoMem 的重测待进行。

---

## 里程碑与进展

| 版本 | 日期 | 主题 | 状态 |
|------|------|------|------|
| v8.0.0 | 2026-12-24 | V8 GA（四项能力集成：双时相、冲突消解、事实与证据） | 当前 |
| v7.0.0 | 2026-08-01 | 能力层（IMemoryCapability for OpenClaw Runtime） | |
| v6.0.0 | 2026-05 | 三层存储完成 | |
| v5.0.0 | 2026-04 | 概念图基础 | |
| v4.0.0 | 2026-03 | 写入时门控 | |
| v3.0.0 | 2026-02 | 基础记忆系统 | |

只列主要版本里程碑。当前发布：v8.0.1（2026-12-25）。

### 近期计划

- 跨 Agent 记忆共享
- 加密记忆存储
- 增强语义检索
- 链可视化的 Mermaid 渲染金测(v7.5.1 消毒的后续)

---

## 安装

### 前置要求

- **Node.js**:18 或更高
- **npm**:最新版

### 快速安装

```bash
# 克隆仓库
git clone https://github.com/opensourceclaw/claw-mem.git
cd claw-mem

# 安装依赖
npm install

# 构建
npm run build
```

### 推送门接线(每个克隆必须)

自 v7.9.0 起本仓库在 `scripts/git-hooks/pre-push` 内置发布门(push-dispatch gate + publish-scope hygiene,Peter 2026-11-06 裁定)。**Git 默认不激活它们** —— `core.hooksPath` 是每克隆的本地配置,每个新克隆都要接线一次:

```bash
git config core.hooksPath scripts/git-hooks
```

验证(预期输出 push-dispatch REJECTED,退出码 1):

```bash
git commit --allow-empty -m "gate-probe" && git push --dry-run origin main; rc=$?; git reset --hard HEAD~1
```

不接线的话,从该克隆推送会静默绕过两道门。家族级发布协议见 devclaw 仓库的 `docs/protocol/UNIFIED-RELEASE-PROCESS.md`。

### 作为 OpenClaw 插件

**插件入口(`openclaw.plugin.json`)指向 `dist/` —— 必须先 `npm run build`。未构建的裸克隆无法加载。**

在 OpenClaw 配置中加入:

```json
{
  "plugins": {
    "slots": {
      "memory": "claw-mem"
    }
  }
}
```

注:Context Engine 功能由 claw-ctx 提供。

### 作为 Pi Agent 插件

claw-mem 也以 **pi agent** 插件形态发布(`pi_plugin/`,自 v7.4.0)。完整记忆工具面包装为 pi agent `AgentTool` 定义,经由与 OpenClaw 插件相同的共享 JSON-RPC bridge(`src/bridge.ts`)执行 —— 两个运行时行为完全一致。

```json
{
  "plugins": {
    "memory": "claw-mem"
  }
}
```

- **入口**:`pi_plugin/index.ts`,以 `./pi` 导出。
- **对等依赖**:`@earendil-works/pi-agent-core >= 0.84.2`。
- **工具**:16 个记忆工具,含 `memory_search`、`memory_store`、`memory_get`、`memory_forget`、`memory_transcript_search`、`memory_session_snapshot`、`memory_get_preference`(参数与 OpenClaw 插件 JSON Schema 一致)。

### 验证安装

```bash
# 跑测试
npm test

# 查看版本
node -p "require('./package.json').version"
```

### 从 v7 迁移到 v8

从 v7 线升级是**增量式**的;现有 v7 数据文件不需要破坏性重写。

- **旧记录上的双时相字段是可选的。** 缺少 `valid_from`、`valid_to`、`recorded_at` 或 `superseded_at` 的 v7 记录仍可读取;这些轴在读取时惰性推导(`recorded_at = created_at`,`valid_from = eventTime ?? created_at`)。除非运行迁移脚本,否则已存储文件不变。
- **可选主动迁移。** `ts-node --transpile-only scripts/migrate-bitemporal.ts --dry-run --workspace <dir>` 预览数量;`--write` 会先备份每个被改动的文件再补齐字段;`--rollback <backupDir> --workspace <dir>` 逐字节还原迁移前文件。
- **回滚已演练。** `scripts/rollback-drill-rc3.sh` 跑五步 v7.12.1 ↔ v8 循环(安装 v7.12.1 → 写入含 facts 与双时相键的 v8 记录 → v7 读回/写回 → 反向迁移 → 再前进到 v8)。演练两轮独立完整重放均通过且结构对账一致;证据与按设计保留的已知限制见 `release-notes/v8.0.0.md`。
- **v8 新能力按需启用。** facts 由调用方写入(`facts[]` + `evidence[]`,无自动生产者),冲突消解默认 `observe` 且不改写记忆正文,v8 API 冻结维持 68 个 bridge action / 22 个插件工具 / 86 个导出。

---

## 架构

```
+-------------------------------------------------------------+
|                      claw-mem                                |
+-------------------------------------------------------------+
|                                                              |
|  +-------------+   +-------------+   +-------------+       |
|  |    STM      | -> |    LTM      | -> |   Archive   |       |
|  | (Working)   |   | (Persistent)|   |  (Long-term)|       |
|  +-------------+   +-------------+   +-------------+       |
|         |               |                 |                 |
|  +-----------------------------------------------------+   |
|  |              Memory Manager                          |   |
|  |  - Gating (Write-Time Filtering)                     |   |
|  |  - Retrieval (Semantic Search)                       |   |
|  |  - Graph (Concept Connections)                     |   |
|  +-----------------------------------------------------+   |
|                                                              |
+-------------------------------------------------------------+
```

### 记忆可变性边界

claw-mem 声明两类存储层:

| 层 | 内容 | 变更规则 |
|----|------|----------|
| **可变(策划)** | `MEMORY.md`、preference 当前值、constitution L1/L2 | 可编辑、折叠、删除 |
| **不可变(追加/历史)** | `memory/YYYY-MM-DD.md`(日笔记)、`transcripts/YYYY-MM-DD/`(会话记录)、preference/error-pattern 版本链、constitution L0 | 只追加。条目永不被覆写或物理删除;过期与移除是软删除,把数据移入该层的 `_archive/` 目录。 |

策划过程(dreaming 式整理)可以读不可变层,但其产出归属可变层或派生(索引/缓存)层。索引与缓存是可重建的派生态,不受此契约约束。

### 记忆策略

八种存储策略是一等公民(v8.0.0-beta.1):每个具名 memory type 恰好解析到一个策略,`episodic` 兼作未声明类型的通配回退。

| 类型 | 策略 | 语义 |
|------|------|------|
| `episodic` | `EpisodicStrategy` | 原始交互记录(轮次、事件)。未声明类型的通配(`*`)回退。 |
| `session_snapshot` | `SessionSnapshotStrategy` | 会话级快照,用于状态恢复。 |
| `fact` | `FactStrategy` | 事实单元(主谓宾),实体索引。 |
| `preference` | `PreferenceStrategy` | 用户偏好,带版本链。 |
| `semantic` | `SemanticStrategy` | 提炼的语义知识。 |
| `procedural` | `ProceduralStrategy` | 程序性知识(如何做事)。 |
| `session_recap` | `RecapStrategy` | 每会话的回顾摘要(每会话保留最新)。 |
| `error_pattern_card` | `ErrorPatternCardStrategy` | 错误模式卡片(验证门控)。 |

```typescript
manager.listStrategies();      // [{ name, memoryTypes }] — 8 项
manager.getStoreStrategy(t);   // memory type 对应的策略名
manager.getStrategyStats();    // [{ name, memoryTypes, count, lastWriteAt, path }]
```

`getStrategyStats()` 报告每策略条目数(共享底层存储的策略间不重叠)与运行中 manager 观察到的最后写入时间(未见写入前为 `null`)。`path` 对通配策略为 `"fallback"`,其余为 `"registry"`。

### 双时相记忆(v8.0.0-beta.2)

每条记录携带**两轴四时间戳**:

| 轴 | 时间戳 | 含义 |
|----|--------|------|
| 有效时间 | `valid_from`、`valid_to` | 该值在现实中何时为真 |
| 事务时间 | `recorded_at`、`superseded_at` | claw-mem 何时记录 / 替换该版本 |

```typescript
// 当前有效视图(= queryAsOf(now, now))
manager.queryCurrent();

// 时点查询:在 knownAt 时点看来,validAt 时什么为真?
manager.queryAsOf('2026-12-01T10:00:00.000', '2026-12-05T00:00:00.000');

// 修正历史不可变 —— 被取代的旧值保持可查:
manager.getCorrections('pref:theme');

// 两个投影之间的稳定字段级差异:
diffSnapshots(snapshotA, snapshotB); // [{ field, before, after }]
```

语义:

- **修正从不擦除历史** —— `queryAsOf(T1)` 仍以旧值作答;`knownAt` 上界只排除"当时尚未记录"的版本。
- 无命中时 `queryAsOf` 返回 `null`("无数据"),绝不伪造空命中。
- `includeArchived`(默认 `true`)控制 VersionChain 历史条目是否参与 as-of 作答。

### 冲突消解(v8.0.0-beta.3)

当记录在相同 `(subject, attribute)` 上互相矛盾时,消解是**确定性、零 LLM** 的:

- 策略:`TEMPORAL_PRECEDENCE`(默认)、`SOURCE_AUTHORITY`、`CONFIDENCE_RECENCY`。
- 默认模式为 **observe**:记忆正文永不被改写。每次决策向
  `memory/conflicts/audit-<YYYYMMDD>.jsonl` 追加一条冻结 12 字段模式的审计条目
  (`auditId`、`conflictKey`、`subject`、`attribute`、`strategy`、`mode`、
  `winnerMemoryId`、`loserMemoryIds`、`basis`、`tieBreak`、`decidedAt`、`axes`)。
- `enforce` 模式 fail-closed,需要产品所有者单独批准。

```typescript
// 经 JSON-RPC bridge(唯一消解路径):
// { method: "inference_resolve_conflicts", params: { memoryIds: [...] } }
// → { decisions, auditEntries, auditFile }
```

### 事实与证据(v8.0.0-rc.1)

记录可以携带结构化事实单元与证据指针:

```typescript
memory.store('Peter lives in Shanghai', 'episodic', ['person:peter'], {}, {
  evidence: [{ span: 'Peter lives in Shanghai', sourceRefs: ['session-2026-12-07'] }],
  eventTime: '2026-12-07',
  facts: [{ subject: 'peter', predicate: 'lives_in', object: 'Shanghai', evidence: 0 }],
});

// 事实封套的精确匹配查询(扫描式,无索引):
manager.queryFacts({ subject: 'peter', predicate: 'lives_in' });
```

- 事实的 `evidence` 索引必须能解析到该记录的 `evidence[]`(写入门强制 —— 悬空索引永远到不了存储)。
- 事实同样遵循双时相窗口(每事实 `valid_from` / `valid_to`,`queryFacts` 支持 `asOfValid` / `asOfKnown`)。

已知限制(rc.1 冻结,rc.3 再评估):

- **没有事实生产者** —— 事实由调用方写入,没有自动抽取。
- 每条记录的 `evidence` 是可选的。
- **事实不进矛盾检测器** —— 检测只读 prose。把事实接入结构化矛盾检测属 rc.3 范围。

### 性能说明

两组口径分开的数字(不要混用):

- **对外承诺**:检索 p95 < 10ms —— 在**密闭夹具**上测得(300-fact 腿;种子化 PRNG;Node v24.22.2)。
- **CI 警戒线**:`benchmarks/operational-cost.ts` 门限 avg ≤ 10ms / p95 ≤ 20ms —— 防回退的警报线,**不是**承诺。
- **进程内构造**:~3–20ms(中位数 3.4ms;含首次冷模块加载的轮次可达 20ms)。插件热激活增量未测 —— **rc.2 不声称**。
- **规模曲线(诚实披露)**:检索是扫描式的;~9,000 条记录的夹具上同一 harness 实测 p95 ≈ 156ms。<10ms 的承诺只覆盖密闭 300-fact 腿,不覆盖生产规模库。
- **本文档不存在无口径的"<1ms 启动"声明。**回归方法论:同会话交错 A/B(rc.1 dist 对 rc.2 dist)或 ≥5 runs 取中位数 —— 跨会话单跑的纯噪声漂移即可达 ≈2×。

---

## 使用

### 基础 API

```typescript
import { MemoryManager } from 'claw-mem';

// `storagePath` 是 `workspace` 的别名。
// `maxTokens` 目前不被构造函数消费 —— 工作内存裁剪另有边界
// (`maxStaged`、WORKING_MAX_SIZE)。
const memory = new MemoryManager({
  workspace: './memory',
});

// 写入:store(content, memoryType = 'episodic', tags = [], metadata = {})
memory.store('User prefers dark mode UI', 'episodic', ['preference', 'ui']);

// 检索:search(query, memoryType?, limit = 10)
const results = memory.search('UI preferences', 'episodic', 5);

console.log(results);
```

`search()` 返回原始记忆记录 —— 结果上没有 `score` 或 `confidence` 字段。使用度保留分在 `metadata.retention`(JSON 字符串,见置信度说明)。

### 混合检索

```typescript
const { results, metadata } = memory.hybridSearch('UI preferences', { topK: 5 });
```

关键词腿开箱即用,无需外部配置。语义腿需要嵌入提供方;未配置时 `metadata.semanticDisabled` 置为 `"no embedding config"`,而不是静默返回零结果。

### OpenClaw 集成

claw-mem 作为默认记忆插件集成 OpenClaw:

```json
{
  "plugins": {
    "slots": {
      "memory": "claw-mem"
    }
  }
}
```

注:Context Engine 功能由 claw-ctx 提供。

---

## 测试

```bash
# 全量测试
npm test

# 覆盖率
npm run test:coverage

# 指定模块测试
npm run test:unit
```

---

## 参与贡献

欢迎社区贡献!

### 如何贡献

1. **Fork** 本仓库
2. **建分支**(`git checkout -b feature/amazing-feature`)
3. **提交**(`git commit -m 'Add amazing feature'`)
4. **推送**(`git push origin feature/amazing-feature`)
5. **开 PR**

### 社区渠道

- **GitHub Issues**:报 bug、提需求
- **Discussions**:提问与讨论

### 开发环境

```bash
# 克隆并初始化
git clone https://github.com/opensourceclaw/claw-mem.git
cd claw-mem

# 安装依赖
npm install

# 跑开发测试
npm test

# 生产构建
npm run build
```

---

欢迎参与贡献!开发环境、编码规范与 PR 指南见 [CONTRIBUTING.md](./CONTRIBUTING.md);项目治理见 [GOVERNANCE.md](./GOVERNANCE.md);现任维护者见 [MAINTAINERS.md](./MAINTAINERS.md)。

---

## 许可证

claw-mem 基于 **Apache License 2.0** 授权。

```
Copyright 2026 OpenSourceClaw Contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### 为什么选 Apache 2.0?

- **宽松**:允许商用与修改
- **安全**:为贡献者提供专利保护
- **兼容**:与 Google、IBM 等主流实践一致
- **行业标准**:业界广泛采用

---

## 支持

- **Issue 跟踪**:[github.com/opensourceclaw/claw-mem/issues](https://github.com/opensourceclaw/claw-mem/issues)
- **讨论区**:[github.com/opensourceclaw/claw-mem/discussions](https://github.com/opensourceclaw/claw-mem/discussions)

---

<div align="center">

由 OpenSourceClaw 社区用爱制造

</div>
