#!/usr/bin/env python3
"""武戏导演成稿机械检查。

用法：
    python scripts/check_prompt.py 稿件.md            # 长片中间段（结尾是钩子）
    python scripts/check_prompt.py 稿件.md --final    # 单篇或长片最后一段

检查：字数、段数与时间码、开头里的设计项、每段音效、禁用说法、液体形状词、旧台词格式、IP专名、镜头朝向、每段镜头方位、代词、参考图描述与再@、结尾。
“不是一条带子”这类否定句会被放过；其余命中逐条看上下文再改。
退出码：有必须改的问题时为 1，只有提醒时为 0。
"""
import argparse
import re
import sys
from pathlib import Path

CHAR_LIMIT = 5000
CHAR_FLOOR = 1400
SUBTITLE_ENDING = "严禁画面生成字幕"
# 用户 2026-10-01：“最后镜头落回定型”很容易把视频模型引回开场画面，全文不写
OLD_ENDING = "落回定型"

# 必须改：会直接生成出问题的说法（出处见 references/lessons.md）
BANNED_PHRASES = [
    # 套路
    "擦鼻尖", "差一毫米", "切断发丝", "离眉心一寸", "双向弹开", "对视再出手", "蓄力停顿", "后仰闪避",
    # 形状类能量：会生成满屏光棒、网格
    "X形", "十字斩", "刀网", "剑网", "刀墙", "剑墙", "刀阵", "剑阵",
    "四面八方",
    # 抓能量
    "攥住", "攥碎",
    # 停住和慢放
    "慢动作", "慢慢", "缓推", "定格", "定在", "静止", "持续约", "骤然的寂静",
    # 化作：会生成一团黑影
    "化作残影", "化作烟雾", "化作一道光",
]

# 提醒：要看上下文
WARN_PHRASES = {
    "抓住": "只有抓住能量才要改；抓住自己的兵器、衣物可以",
    "缓缓": "只能用在高潮后那一拍安静里",
    "浮现": "前面必须有触发动作和过程",
    "显出": "前面必须有触发动作和过程",
    "俯视": "确认不是“拉开看全局”的局势图段；巨物斗法的俯视可以",
    "一圈接一圈": "可能生成同心圆；改成“由近到远一路推开”",
    "一圈圈": "可能生成同心圆；改成“由近到远一路推开”",
    "飞出去": "刀光、剑气离开兵器飞出去才要改（会生成满屏光棒）；人被打飞可以",
    "扫出去": "刀光、剑气离开兵器扫出去才要改；人扫出一腿可以",
    "斩向": "刀光远程斩向谁才要改；人持刀斩向对手可以",
}

# 镜头朝向（SKILL.md 第3节“朝向”）：防他朝着镜头出手，但全局不写“背对镜头”，否则整片都是背影（用户 2026-10-01）
FACING_SENTENCE = re.compile(r"不做正对镜头的摆拍|侧后方拍")
ALWAYS_BACK = re.compile(r"(始终|全程|全片)[^，；。]{0,8}背对")
ORIENTATION_WARNINGS = [
    (re.compile(r"迎着[^。；，]{0,8}(后退|急退|倒退)|逼近一步[^。；]{0,8}镜头|镜头被(他|她)[^。；，]{0,8}逼"
                r"|(走|冲|扑|逼)(向|近)镜头|朝镜头(走|冲|扑|逼)"), "镜头在谁对面",
     "交锋时朝镜头来的、把镜头逼退的应该是对手；是主角的话，主角就在朝着镜头出手"),
]

# 开头只写“是什么样”，不写会发生什么；不限长度（出处见 references/lessons.md“雷叩龙瀑”）
DESIGN_ONLY = ["因果链", "空间关系", "镜头远近", "声音只有", "声音清单", "碰撞分三级"]

# 特效写成成片的体积，不写成线；终结照天王“镇山一拳”（出处见 references/lessons.md“雷叩龙瀑”）
LINE_WORDS = re.compile(r"一线|亮线|细线|白线|斩击线|刃线|口子|一分为二|劈为二|裂成两半|切成两半|切两半")
FINAL_LINE_WORDS = re.compile(r"犁")

IP_NAMES = ["哪吒", "火尖枪", "混天绫", "风火轮", "乾坤圈", "孙悟空", "金箍棒", "二郎神", "敖丙", "黑神话"]

LIQUID_WORDS = "河|水|墨潮|浪|潮|岩浆|江|海"
SHAPE_STRIP = re.compile(rf"(一条|整条|那条|这条)(?=.{{0,3}}({LIQUID_WORDS}))")
SHAPE_BODY = re.compile(r"河身|河头|河尾")
SHAPE_WRAP = re.compile(r"裹|包住|包进|缠住|缠上|拧成")

# 称呼：叙述里写名字，不写他／她／它；台词和引号里的话不查（用户 2026-10-01：“谁是谁就写好名字”）
PRONOUN = re.compile(r"[他她它]")
PRONOUN_SAFE = re.compile(r"其他|其它|吉他")
QUOTED = re.compile(r"“[^”]*”|‘[^’]*’|「[^」]*」")

# 每段镜头小字先写镜头在主角哪一侧；非交锋段（升空、举兵器、变身）不写，主角多半正对镜头（海滨魔铠一剑）
CAMERA_SIDE = re.compile(r"侧面|侧后|侧前|身后|肩头|肩背|肩后|背后|背影|背对|侧影|侧下|侧上")
FORM_REFERENCE = re.compile(r"形态(和构图)?参考|构图参考")

# 参考图：@旁边写清图里是什么；形态、构图参考图在正文出现的那一段再@，写在过程的终点
REF_SENTENCE = re.compile(r"使用@图片(\d+)作为([^。]*?参考)([^。]*)。")

NEGATION = re.compile(r"(不是|不写|不会|不用|不要|禁止|没有|别)[^。；，]{0,6}$")
TIMECODE = re.compile(r"【(\d+):(\d{2})\s*[-—–]\s*(\d+):(\d{2})】")


def split_title(text):
    lines = text.splitlines()
    if lines and (lines[0].startswith("**") or lines[0].startswith("#")):
        return lines[0], "\n".join(lines[1:])
    return "", text


def count_chars(body):
    return len(re.sub(r"\s", "", body))


def context(body, start, end, width=12):
    return body[max(0, start - width):end + width].replace("\n", " ")


def is_negated(body, start):
    return bool(NEGATION.search(body[max(0, start - 10):start]))


def find_phrases(body, phrases):
    hits = []
    for phrase in phrases:
        for match in re.finditer(re.escape(phrase), body):
            if not is_negated(body, match.start()):
                hits.append((phrase, context(body, match.start(), match.end())))
    return hits


def sentence_around(body, start):
    left = max(body.rfind(mark, 0, start) for mark in "。；\n")
    right_candidates = [body.find(mark, start) for mark in "。；\n"]
    right = min([pos for pos in right_candidates if pos != -1] or [len(body)])
    return body[left + 1:right]


def find_shape_words(body):
    hits = []
    for match in SHAPE_STRIP.finditer(body):
        if not is_negated(body, match.start()):
            hits.append(("一条/整条+液体", context(body, match.start(), match.end())))
    for match in SHAPE_BODY.finditer(body):
        hits.append((match.group(), context(body, match.start(), match.end())))
    for match in SHAPE_WRAP.finditer(body):
        sentence = sentence_around(body, match.start())
        if re.search(LIQUID_WORDS, sentence) and not is_negated(body, match.start()):
            hits.append((match.group() + "（液体句）", context(body, match.start(), match.end())))
    return hits


def parse_segments(body):
    marks = list(TIMECODE.finditer(body))
    segments = []
    for index, mark in enumerate(marks):
        start = int(mark.group(1)) * 60 + int(mark.group(2))
        end = int(mark.group(3)) * 60 + int(mark.group(4))
        text_end = marks[index + 1].start() if index + 1 < len(marks) else len(body)
        segments.append({"start": start, "end": end, "label": mark.group(), "text": body[mark.start():text_end]})
    return segments


def check_segments(segments):
    problems, notes = [], []
    if not segments:
        return ["没有找到【0:00-0:03】格式的时间码"], notes
    if segments[0]["start"] != 0:
        problems.append(f"第一段不是从0秒开始：{segments[0]['label']}")
    for previous, current in zip(segments, segments[1:]):
        if current["start"] != previous["end"]:
            problems.append(f"时间码不连续：{previous['label']} → {current['label']}")
    for segment in segments:
        length = segment["end"] - segment["start"]
        if length <= 0:
            problems.append(f"时长不对：{segment['label']}")
        elif length > 6:
            notes.append(f"这一段超过6秒：{segment['label']}")
        if "音效：" not in segment["text"]:
            problems.append(f"缺音效：{segment['label']}")
    total = segments[-1]["end"]
    count = len(segments)
    if total == 30 and count not in (7, 8):
        notes.append(f"30秒写了{count}段，默认8段（内容特别满时7段）")
    return problems, notes


def main():
    parser = argparse.ArgumentParser(description="武戏导演成稿机械检查")
    parser.add_argument("path", type=Path)
    parser.add_argument("--final", action="store_true", help="单篇或长片最后一段：检查结尾")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    title, body = split_title(args.path.read_text(encoding="utf-8"))
    problems, notes = [], []

    chars = count_chars(body)
    if chars > CHAR_LIMIT:
        problems.append(f"字数 {chars}，超过 {CHAR_LIMIT}")
    elif chars < CHAR_FLOOR:
        notes.append(f"字数 {chars}，少于 {CHAR_FLOOR}")

    segments = parse_segments(body)
    if segments:
        head = body[:body.index(segments[0]["label"])]
        for word in DESIGN_ONLY:
            if word in head:
                notes.append(f"开头写了「{word}」：这是设计时自己用的，不写进提示词")
    segment_problems, segment_notes = check_segments(segments)
    problems += segment_problems
    notes += segment_notes

    problems += [f"禁用说法「{p}」：…{c}…" for p, c in find_phrases(body, BANNED_PHRASES)]
    problems += [f"液体形状词「{p}」：…{c}…" for p, c in find_shape_words(body)]
    problems += [f"IP专名「{p}」：…{c}…" for p, c in find_phrases(body, IP_NAMES)]
    if not FACING_SENTENCE.search(body):
        notes.append("没写朝向句：全局补“交锋时男主面朝对手打，镜头多从侧面、侧后方拍，出招时可以露出正脸和侧脸，不做正对镜头的摆拍”")
    first_mark = TIMECODE.search(body)
    head_text = body[:first_mark.start()] if first_mark else body
    if "背对镜头" in head_text:
        problems.append("开头（全局）写了“背对镜头”：整片会都是背影；全局改成朝向句，背影只在需要的段落里写")
    for match in ALWAYS_BACK.finditer(body):
        problems.append(f"写成了始终背对：…{context(body, match.start(), match.end())}…；背影只在需要的段落里写")
    for pattern, label, hint in ORIENTATION_WARNINGS:
        for match in pattern.finditer(body):
            if not is_negated(body, match.start()):
                notes.append(f"{label}「{match.group()}」{hint}：…{context(body, match.start(), match.end())}…")
    stripped = PRONOUN_SAFE.sub("", QUOTED.sub("", body))
    pronoun_hits = [context(stripped, m.start(), m.end(), 8) for m in PRONOUN.finditer(stripped)]
    if pronoun_hits:
        sample = "；".join(f"…{c}…" for c in pronoun_hits[:5])
        problems.append(f"代词他／她／它 {len(pronoun_hits)} 处，叙述里每处写名字（男主、巨兽……）：{sample}")

    for segment in segments:
        camera_sentences = [s for s in segment["text"].split("。") if "镜头" in s]
        if not any(CAMERA_SIDE.search(s) for s in camera_sentences):
            notes.append(f"{segment['label']} 没写镜头在主角哪一侧：镜头小字先写侧面、侧后或身后越过肩头；升空、举兵器、变身这些段不写，主角多半正对镜头")

    body_text = "".join(segment["text"] for segment in segments)
    for match in REF_SENTENCE.finditer(head_text):
        number, role, rest = match.group(1), match.group(2), match.group(3)
        tag = f"@图片{number}"
        described = len(rest.lstrip("，：:；")) >= 15 or head_text.count(tag) >= 2
        if not described:
            notes.append(f"{tag} 只挂了名，没写图里是什么：在@旁边写清，或在场景段开头写“{tag}的场景是……”")
        if FORM_REFERENCE.search(role):
            if tag not in body_text:
                problems.append(f"形态参考图{tag}在正文里没有再@：在它出现的那一段写“画面正好成了{tag}的样子”")
            for segment in segments:
                position = segment["text"].find(tag)
                if position != -1 and position < len(segment["text"]) * 0.35:
                    notes.append(f"{segment['label']} 在段首就@了{tag}：会瞬间切到那张图；先写从斩中到那张图的过程，退到位时再@")

    if "台词（" in body:
        problems.append("旧台词格式「台词（谁，语气）」，改成叙述句：谁 + 怎么说：“……”")

    for phrase, hint in WARN_PHRASES.items():
        for match in re.finditer(phrase, body):
            if phrase == "俯视" and "镜头" not in sentence_around(body, match.start()):
                continue
            if is_negated(body, match.start()):
                continue
            notes.append(f"「{phrase}」{hint}：…{context(body, match.start(), match.end())}…")

    for match in LINE_WORDS.finditer(body):
        if not is_negated(body, match.start()):
            notes.append(f"线式写法「{match.group()}」：特效写成团、蓬、片、层、浪，不写成线：…{context(body, match.start(), match.end())}…")
    if args.final and segments:
        for match in FINAL_LINE_WORDS.finditer(segments[-1]["text"]):
            notes.append(f"终结段「{match.group()}」：终结照天王“镇山一拳”写成成片压下来的相撞和扩散，不写成一条线：…{context(segments[-1]['text'], match.start(), match.end())}…")
    last_line = body.rstrip().splitlines()[-1].strip() if body.strip() else ""
    if not last_line.startswith(SUBTITLE_ENDING):
        problems.append(f"全文最后一行不是“{SUBTITLE_ENDING}。”：单独一行写在最末尾")
    if OLD_ENDING in body:
        problems.append("写了“最后镜头落回定型”：删掉，它会把视频模型引回开场画面；最后一段写完扩散就结束")

    print(f"稿件：{args.path.name}  {title.strip('*# ')}")
    print(f"字数：{chars}    段数：{len(segments)}    总时长：{segments[-1]['end'] if segments else 0}秒")
    print(f"\n必须改（{len(problems)}）：")
    for item in problems or ["无"]:
        print(f"  - {item}")
    print(f"\n提醒（{len(notes)}）：")
    for item in notes or ["无"]:
        print(f"  - {item}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
