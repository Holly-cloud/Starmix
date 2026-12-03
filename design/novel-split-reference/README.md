# 小说分镜参考资料（原始包）

这是外部自动分镜技能包的原始归档，只用于对照、追溯与再编译。**应用运行时不读这里**。

- `director-storyboard/`：126 个文件的完整技能包（含 18 类题材、49 项表现模块与案例图）。
- `director-storyboard.manifest.json`：逐文件路径、大小与 SHA-256。
- `install-state.json`：采集时的安装状态记录。
- `studio-structure.md` / `skill-structure.md`：两份结构分析。

运行期真正加载的是 `src/features/split/skills/shot-split-novel/extensions.json`：它把题材与模块编译成平铺清单，默认全关，只有用户显式勾选的条目才会拼进提示词。原始包与本清单之间如有出入，以运行期的 `extensions.json` 与技能版本号为准。
