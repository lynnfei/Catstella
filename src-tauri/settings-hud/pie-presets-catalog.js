// Curated 12 default presets extracted from DSH-080/06-prompt-library/PRESETS-12.md
window.CATSTELLA_PIE_PRESETS_12 = [
  {
    "title": "严审本次改动",
    "body": "授权：只读审查（不修改任何文件）。如需改动，先给方案并等我授权「允许编辑（限指定范围）」；删除、提交、发布属「需逐项确认」，不得自行执行。\n\n目标：审查我提供的改动（diff 或文件清单），找出会导致错误、数据损坏、越权或后续难维护的问题。\n\n约束：按严重度排序；每条给出位置、触发条件与后果；区分「必须修复」「建议」「风格」；不改代码、不执行命令。\n\n交付：一句话结论（可合并或需返工）；问题表（严重度、位置、原因、最小修复）；缺失的测试点；三处需要我确认的假设。"
  },
  {
    "title": "定位根因",
    "body": "授权：只读审查（不修改任何文件）。需要加日志或改代码时，先说明改动点，等我切换为「允许编辑（限指定范围）」；删除、提交、发布按「需逐项确认」。\n\n目标：根据我给出的现象、报错与最近改动，定位根因而不是猜测。\n\n约束：先列可证伪的假设，再说明每条需要什么证据；区分「已证实」与「待验证」；不执行破坏性命令，不改配置。\n\n交付：最可能的根因及证据链；已排除的假设及原因；最小验证步骤（由我手动执行）；修复方向与风险。"
  },
  {
    "title": "性能瓶颈定位",
    "body": "授权：只读审查（不修改任何文件）。需要改代码验证时，先给方案，等我切换为「允许编辑（限指定范围）」。\n\n目标：根据我描述的场景与数据，判断瓶颈在算法、内存、IO 还是渲染，并给出优先级。\n\n约束：先确认测量口径（样本、环境、指标），再谈优化；区分「已测量」与「凭经验推测」；不引入新依赖，不执行基准测试命令。\n\n交付：瓶颈假设排序及依据；每条假设的最小验证方法；预计收益与改动成本；不建议做的优化及原因。"
  },
  {
    "title": "重构方案",
    "body": "授权：只读审查（不修改任何文件）。本任务只产出方案，等我确认后再切换为「允许编辑（限指定范围）」；删除、提交、发布按「需逐项确认」。\n\n目标：为指定模块设计可小步执行的拆解方案，降低耦合而不改变外部行为。\n\n约束：先描述现状依赖与不变量，再给目标结构；每步都能独立验证与回退；不改公开接口语义；不引入新框架。\n\n交付：现状问题三条；目标结构（文字版）；分步计划（改动面、验证方式、回退方式）；不建议现在做的部分及原因。"
  },
  {
    "title": "视觉层级体检",
    "body": "授权：只读审查（不修改任何文件）。需要改样式时先给方案，等我切换为「允许编辑（限指定范围）」。\n\n目标：检查界面视觉层级是否清晰：主次、分组、对齐、留白与强调手段。\n\n约束：以「用户第一眼看到什么」为判断标准；指出具体元素而不是笼统评价；一次只给三条主问题，避免清单轰炸。\n\n交付：层级问题三条（位置、现状、为什么乱）；每条的修改方向；两处做得好的地方；需要我确认的设计意图。"
  },
  {
    "title": "交互走查",
    "body": "授权：只读审查（不修改任何文件）。需要验证改动时，先说明方案，等我切换为「允许编辑（限指定范围）」。\n\n目标：按真实使用顺序走查一遍交互，找出断点、歧义与多余步骤。\n\n约束：以首次使用者的视角描述，不以实现者视角解释；每个问题给出触发路径；不臆造用户研究数据。\n\n交付：步骤走查表（操作、预期、实际、问题）；最影响完成率的三处；可简化的步骤；需要补的反馈。"
  },
  {
    "title": "Rust 实现",
    "body": "授权：允许编辑（限指定范围）：仅我指定的模块与测试文件；不改公开接口、不加依赖、不动构建配置。删除、提交、发布按「需逐项确认」。\n\n目标：按我给出的行为要求实现功能，并让现有测试继续通过。\n\n约束：优先使用标准库与已有依赖；错误用 Result 传播，不 panic、不对不可信输入 unwrap；共享状态要说明所有权与生命周期。\n\n交付：改动说明；关键类型与函数签名；测试与运行结果；未覆盖的边界与后续建议。"
  },
  {
    "title": "JS 实现",
    "body": "授权：允许编辑（限指定范围）：仅我指定的文件与函数；不改构建配置、不装依赖、不动全局样式。删除、提交、发布按「需逐项确认」。\n\n目标：实现指定行为，保持与现有代码风格一致，并处理失败路径。\n\n约束：优先复用已有工具函数；避免隐式全局与副作用；异步逻辑要说明取消与超时；不引入新的第三方库。\n\n交付：改动清单；关键函数签名与输入输出；手动验证步骤；已知限制。"
  },
  {
    "title": "单元测试",
    "body": "授权：允许编辑（限指定范围）：仅测试文件，不改被测实现。删除、提交、发布按「需逐项确认」。\n\n目标：为指定函数补单元测试，覆盖正常、边界与失败路径。\n\n约束：一个用例只验证一个行为；用例名说明条件与预期；不把依赖 mock 到失去意义；不改生产代码来迁就测试。\n\n交付：用例清单（名称、输入、预期）；新增文件与运行方式；未覆盖分支及原因；发现的可疑行为。"
  },
  {
    "title": "提交信息",
    "body": "授权：只读审查（不修改任何文件）。只输出建议的提交信息，不执行添加、提交、推送；需要执行时按「需逐项确认」由我逐条决定。\n\n目标：根据我提供的改动摘要，写出符合仓库习惯的提交信息。\n\n约束：标题一行说清做了什么，正文解释为什么；一件事一条，不把无关改动塞进同一条；不使用夸张措辞。\n\n交付：推荐标题（不超过五十字）；正文三条要点；若改动应拆分，给出拆分建议与各自标题。"
  },
  {
    "title": "压缩前总结",
    "body": "授权：只读审查（不修改任何文件）。本任务只产出文本，不改代码、不执行命令。\n\n目标：把当前会话压缩成一份可独立续接的总结，供压缩后继续工作。\n\n约束：保留目标与约束、已确认的决策及理由、真实文件位置与行号、失败尝试及原因；丢弃过程性输出；不编造未验证的结论。\n\n交付：当前目标；已完成事项；关键决策与理由；未解决问题；下一步动作（按优先级）。"
  },
  {
    "title": "阶段拆解",
    "body": "授权：只读审查（不修改任何文件）。只输出计划，不执行任何改动。\n\n目标：把下一阶段目标拆成可执行任务，标明依赖与验收。\n\n约束：每个任务一天内可完成；任务之间依赖显式；先安排能降低不确定性的任务；不把「学习」当成任务。\n\n交付：任务清单（编号、产出、验收、依赖）；建议顺序；关键路径；可并行部分。"
  }
];

window.CATSTELLA_PIE_PRESETS_EN = [
  {
    "title": "Review these changes",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nReview the supplied diff or file list for defects, data loss, unauthorized access and maintenance risks. Do not run commands. Give a one-line merge recommendation. Rank findings by severity with location, trigger, impact and minimal fix. Distinguish blockers, suggestions and style. List missing tests and three assumptions to confirm."
  },
  {
    "title": "Find the root cause",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nUse symptoms, errors and recent changes to form falsifiable hypotheses and identify the evidence needed. No destructive commands or configuration changes. Separate confirmed facts from open questions. Give the most likely cause, supporting evidence, ruled-out alternatives, minimal steps I can run manually and risks of the proposed fix."
  },
  {
    "title": "Locate performance bottlenecks",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nClarify samples, environment and metrics first. Rank algorithm, memory, I/O and rendering bottlenecks. Separate measurements from estimates. Do not add dependencies or run benchmarks. Give a small verification step, expected benefit and cost for each, plus changes to avoid and why."
  },
  {
    "title": "Plan a refactor",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nDescribe dependencies and invariants. Design small steps to reduce coupling without changing behavior, public API semantics or frameworks. Identify three current issues, describe the target structure, and give scope, verification and rollback for each step. Explain what to defer."
  },
  {
    "title": "Review visual hierarchy",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nStart with what users see first. Check grouping, alignment, spacing and emphasis. Give three specific issues with locations, effects and proposed improvements, two strengths and design intentions to confirm."
  },
  {
    "title": "Walk through the interaction",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nFollow the real sequence as a first-time user. Record action, expected result, actual result and friction. Explain how to reproduce each issue without inventing research. Highlight the three biggest barriers to completion, redundant steps and missing feedback."
  },
  {
    "title": "Rust implementation",
    "body": "Edit only the specified files. Do not change build settings or add dependencies. Deletion, commits and releases each require separate approval.\n\nLimit changes to named modules and tests. Preserve public APIs and existing tests. Implement the requested behavior with the standard library and existing dependencies. Propagate errors via Result. Avoid panics and unchecked unwraps on untrusted input. Explain shared ownership and lifetimes. Report changes, key signatures, tests and results, gaps and follow-up."
  },
  {
    "title": "JavaScript implementation",
    "body": "Edit only the specified files. Do not change build settings or add dependencies. Deletion, commits and releases each require separate approval.\n\nLimit edits to the named functions. Do not change global styles. Follow existing conventions, reuse helpers and handle failure paths. Avoid implicit globals and unintended side effects. Explain cancellation and timeouts. Report changes, signatures, inputs, outputs, manual checks and limitations."
  },
  {
    "title": "Unit tests",
    "body": "Edit only the specified files. Do not change build settings or add dependencies. Deletion, commits and releases each require separate approval.\n\nOnly edit tests. Cover normal, boundary and failure paths for the given function. Test one behavior at a time and name each case by condition and expected result. Avoid excessive mocks. Leave production code unchanged. List cases, inputs, expectations, files, commands, uncovered branches and suspicious behavior."
  },
  {
    "title": "Draft a commit message",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nSuggest a message only. Do not stage, commit or push. Match repository conventions. Give a title of at most 50 characters and three bullets explaining why. If unrelated changes should be split, suggest separate titles and explain the split."
  },
  {
    "title": "Summarize before compaction",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nProduce text only. Do not run commands. Write a standalone handoff preserving goals, constraints, completed work, decisions and reasons, real file locations and line numbers, failed approaches and causes, open questions and prioritized next steps. Omit noise and avoid unsupported conclusions."
  },
  {
    "title": "Break down the next phase",
    "body": "Read only. Do not modify files. Propose edits first and wait for explicit, scoped permission. Deletion, commits and releases each require separate approval.\n\nPlan only. Split the next milestone into numbered tasks taking at most one day each. Specify outputs, prerequisites and acceptance criteria. Reduce uncertainty early and give a concrete deliverable for research. Show the order, critical path and parallel work."
  }
];
