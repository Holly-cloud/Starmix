# 任务：判断章节格式

下面是小说开头的 {{lineCount}} 行，每行前面是绝对行号：

{{excerpt}}

# 输出

```json
{
  "hasChapters": true,
  "firstChapterLine": 7,
  "headingTemplate": "第{n}回",
  "extraHeadings": ["序章", "番外"],
  "confidence": "high",
  "reason": "章节以「第N回 标题」独立成行，首个标题在第 7 行"
}
```

# 字段规则

- `headingTemplate`：用 `{n}` 代表章节序号，例如 `第{n}章`、`第{n}回`、`第{n}节`、`Chapter {n}`、`{n}.`。只写标题的开头部分，不要带正文，也不要带 Markdown 的 `#`。
- `firstChapterLine`：第一个章节标题所在的绝对行号，1 起算。直接引用上面给出的行号，不要自己重新数。
- `extraHeadings`：没有编号、但同样起分章作用的标题词，例如 `序章`、`楔子`、`引子`、`番外`、`尾声`、`后记`。只写词本身，不要写后面的副标题；没有就给空数组。
- `confidence`：`high` / `medium` / `low`。
- `reason`：一句话说明依据，30 字以内。

# 判断规则

- 每章之间用同一种标题写法，就按这种写法填 `headingTemplate`。
- 书名、作者、简介、序言正文、场景小标题（如「1-1 场：客厅」）、正文里的引用，都不算章节标题。
- 如果第一个章节标题是「序章」这类无编号标题，`firstChapterLine` 指向它，同时把它列进 `extraHeadings`。
- 如果整段开头没有任何章节标题，返回：
  `{"hasChapters": false, "firstChapterLine": 1, "headingTemplate": null, "extraHeadings": [], "confidence": "high", "reason": "开头没有章节标题"}`
