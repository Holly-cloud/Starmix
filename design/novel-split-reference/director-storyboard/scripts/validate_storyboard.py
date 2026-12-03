#!/usr/bin/env python3
"""Validate the fixed director-storyboard Markdown contract.

This checks structure and measurable invariants. It deliberately does not judge
whether the dramatic content is good; the continuity and viewing experience
still require human review.
Delivery modes: 30 seconds/10 shots, 20 seconds/7 shots or 15 seconds/5 shots, each shot 2–4 seconds.
Novel and adapted screenplay modes permit grounded dialogue adaptation.
Verbatim screenplay mode preserves every utterance; adapted mode locks designated lines.
Screenplay segments expand according to the adopted speech and action plan.
Adjacent editing handles are checked separately.
"""
from __future__ import annotations

import re
import sys
import argparse
import json
import math
import unicodedata
from pathlib import Path

ERRORS: list[str] = []
WARNINGS: list[str] = []
SECONDS = r"\d+(?:\.\d+)?"
SHOT_RE = re.compile(rf"^\|\s*(\d{{2,}})\s*\|\s*({SECONDS})秒\s*\|(.+)\|\s*$")
TOTAL_RE = re.compile(rf"^总时长：\s*({SECONDS})秒\s*$", re.M)
MODE_SHOTS = {30: 10, 20: 7, 15: 5}
NARRATION_LABEL_RE = re.compile(r"旁白|解说(?:员|者)?|叙述者|讲述者|\b(?:narrator|narration)\b", re.I)
SOUND_LABEL_RE = re.compile(r"^(?:环境声|音效|动作声|背景声|静默|无对白|无台词|声音桥|SFX|BGM)$", re.I)
NON_SPEECH_LINE_RE = re.compile(
    r"^(?:△|▲|【|#{1,6}\s|第[\d一二三四五六七八九十百]+[集章场]|\d+[.．-]\d+|"
    r"(?:人物|角色|出场人物|出场角色|地点|时间|场景|场次|镜头|字幕|备注|服装|道具|转场|音效|环境声)[：:])"
)

def screenplay_mode(requirements: dict | None) -> bool:
    return (requirements or {}).get("source_mode", "novel") == "screenplay"

def screenplay_adapted_mode(requirements: dict | None) -> bool:
    return screenplay_mode(requirements) and (requirements or {}).get("screenplay_dialogue_mode", "verbatim") == "adapted"

MESSAGE_VOICE_CHANNELS = {
    "文字消息演绎": ("phone", "phone-chibi"),
    "公屏消息演绎": ("public", "public-channel"),
    "私聊消息朗读": ("private", "private-chat"),
}
MESSAGE_CHANNEL_MODULES = {channel: module for channel, module in MESSAGE_VOICE_CHANNELS.values()}

def selected_creative_modules(requirements: dict | None) -> set[str] | None:
    """Optional local evidence, never a new generation or save requirement."""
    config = (requirements or {}).get("creative_config")
    if config is None:
        return None
    if not isinstance(config, dict) or not isinstance(config.get("modules", []), list):
        fail("可选creative_config须为含modules数组的对象")
        return set()
    return {value for value in config.get("modules", []) if isinstance(value, str)}

def message_voice_key(label: str) -> str | None:
    match = re.fullmatch(r"\s*(.+?)（(文字消息演绎|公屏消息演绎|私聊消息朗读)）\s*", label)
    if not match:
        return None
    sender, voice_type = match.groups()
    channel, _ = MESSAGE_VOICE_CHANNELS[voice_type]
    return f"message:{channel}:{compact_speech(sender)}"

def ordinary_turns(turns: list[tuple[str, str]]) -> list[tuple[str, str]]:
    return [(key, words) for key, words in turns if not key.startswith("message:")]

def compact_speech(value: str) -> str:
    # Ignore layout whitespace only: punctuation and repeated words are data.
    return re.sub(r"\s+", "", value)

def unwrap_speech(value: str) -> str:
    value = value.strip()
    pairs = {"“": "”", "「": "」", "『": "』", '"': '"'}
    return value[1:-1] if len(value) >= 2 and pairs.get(value[0]) == value[-1] else value

def speaker_key(label: str) -> str:
    virtual = message_voice_key(label)
    if virtual is not None:
        return virtual
    name = re.sub(r"（[^）]*）|\([^)]*\)", "", label.replace("**", ""))
    name = compact_speech(name)
    suffix = re.search(r"(OS|VO)$", name, re.I)
    mode = suffix.group(1).upper() if suffix else (
        "OS" if re.search(r"\bOS\b|内心独白|心声", label, re.I) else
        "VO" if re.search(r"\bVO\b", label, re.I) else ""
    )
    if suffix:
        name = name[:suffix.start()]
    return name + mode

def screenplay_source_turns(source: str, *, allow_prose: bool = False) -> list[tuple[str, str]]:
    turns: list[list[str]] = []
    active: list[str] | None = None
    for number, raw in enumerate(source.splitlines(), 1):
        line = raw.strip()
        if not line or NON_SPEECH_LINE_RE.match(line):
            active = None
            continue
        match = re.match(r"^(.+?)[：:]\s*(.*)$", line)
        if match:
            label, words = match.groups()
            bare = re.sub(r"（[^）]*）|\([^)]*\)", "", label.replace("**", ""))
            # A joint label is one speech event; validate every participant.
            # Strip directions first so their punctuation cannot split names.
            participants = re.split(r"[、，,/／&＆+＋]", bare)
            if any(not name.strip() or not all(c.isalnum() or c.isspace() or c in "·・-—_" for c in name)
                   for name in participants):
                fail(f"剧本模式第{number}行说话人无法识别，请使用角色：台词格式")
                active = None
                continue
            active = [speaker_key(label), words]
            turns.append(active)
        elif active is not None:
            active[1] += "\n" + line
        elif line.startswith(('“', '"', '「', '『')):
            fail(f"剧本模式第{number}行台词缺少说话人")
        elif not allow_prose:
            fail(f"剧本模式第{number}行未标明来源类型，动作请用△开头，台词请注明角色")
    return [(speaker, unwrap_speech(re.sub(r"^(?:（[^）]*）|\([^)]*\))\s*", "", words)))
            for speaker, words in turns if words.strip()]

def screenplay_sound_turns(sound: str, location: str) -> list[tuple[str, str]]:
    turns = []
    for part in re.split(r"<br\s*/?\s*>", sound, flags=re.I):
        match = re.match(r"^\s*(.+?)[：:]\s*(.*)$", part)
        if not match:
            fail(f"{location}剧本模式每条声音须注明角色或环境声标签，多条声音用<br>分隔")
            continue
        label, words = match.groups()
        if SOUND_LABEL_RE.fullmatch(label.strip()):
            continue
        words = re.sub(r"\\([\\|*_`])", r"\1", words)
        turns.append((speaker_key(label), unwrap_speech(words)))
    return turns

def dialogue_runs(turns: list[tuple[str, str]]) -> list[tuple[str, str]]:
    runs: list[tuple[str, str]] = []
    for speaker, words in turns:
        words = compact_speech(words)
        if not words:
            continue
        if runs and runs[-1][0] == speaker:
            runs[-1] = (speaker, runs[-1][1] + words)
        else:
            runs.append((speaker, words))
    return runs

def speech_characters(words: str) -> int:
    words = unicodedata.normalize("NFKC", re.sub(r"（[^）]*）|\([^)]*\)", "", words))
    return sum(c.isalnum() for c in words)

SPEECH_KINDS = ("dialogue", "os", "vo", "narration")

def screenplay_unit_speaker(unit: dict, *, adapted: bool = False) -> str:
    kind = unit.get("adapted_kind", unit.get("kind")) if adapted else unit.get("kind")
    label = unit.get("adapted_speaker", unit.get("speaker", "")) if adapted else unit.get("speaker", "")
    key = speaker_key(str(label))
    if kind in ("os", "vo") and not key.endswith(kind.upper()):
        key += kind.upper()
    return key

def screenplay_planned_turn(unit: dict) -> tuple[str, str] | None:
    kind = unit.get("adapted_kind", unit.get("kind"))
    disposition = unit.get("disposition", "retain")
    words = unit.get("adapted_text", unit.get("text", ""))
    changed = ("adapted_text" in unit or "adapted_kind" in unit or "adapted_speaker" in unit
               or disposition != "retain")
    if changed and not str(unit.get("edit_reason", "")).strip():
        fail(f"剧本模式来源{unit.get('id')}改编缺少edit_reason，须说明原文依据及取舍")
    if unit.get("preserve_verbatim") is True and (
        words != unit.get("text") or disposition != "retain"
        or kind != unit.get("kind")
        or screenplay_unit_speaker(unit, adapted=True) != screenplay_unit_speaker(unit)
    ):
        fail(f"剧本模式来源{unit.get('id')}已逐字锁定，不得删改、转移声音身份或视觉化")
    if disposition in ("omit", "visualize"):
        if unit.get("adapted_text"):
            fail(f"剧本模式来源{unit.get('id')}不发声时adapted_text须为空")
        return None
    if kind not in SPEECH_KINDS:
        return None
    label = unit.get("adapted_speaker", unit.get("speaker"))
    if not isinstance(words, str) or not words.strip() or not isinstance(label, str) or not label.strip():
        fail(f"剧本模式来源{unit.get('id')}采用的发声内容须有非空text和speaker")
        return None
    if unit.get("kind") not in SPEECH_KINDS and kind not in ("dialogue", "os"):
        fail(f"剧本模式来源{unit.get('id')}新增声音只允许有据角色台词或OS")
    return screenplay_unit_speaker(unit, adapted=True), words

def validate_screenplay_segment_count(requirements: dict, video_count: int) -> None:
    requested = requirements.get("requested_segment_count")
    if requested == "unlimited":
        return
    if isinstance(requested, bool) or not isinstance(requested, int) or requested < 1:
        fail("剧本模式requested_segment_count必须是正整数固定片段数或unlimited")
    elif video_count != requested:
        fail(f"剧本模式固定要求{requested}个片段，实际{video_count}个；需要自动增段时请选择无上限")


def validate_verbatim_screenplay(requirements: dict, shots: list[dict], video_count: int, duration: int) -> None:
    source = requirements.get("source_text")
    if not isinstance(source, str) or not source.strip():
        fail("剧本模式必须保存完整source_text原文快照")
        return
    expected = ordinary_turns(screenplay_source_turns(source))
    actual = []
    for shot in shots:
        if shot["role"] != "主体":
            continue
        location = f"视频{shot['video']:02d}镜头{shot['local_id']:02d}"
        turns = screenplay_sound_turns(shot["sound"], location)
        actual.extend(ordinary_turns(turns))
        if sum(speech_characters(words) for _, words in turns) > shot["duration"] * 4.5 + 1e-6:
            fail(f"{location}台词超出自然语速规划容量，请跨镜续接；固定数量无法容纳时建议选择无上限，不得删改台词")
    if dialogue_runs(expected) != dialogue_runs(actual):
        fail("剧本模式台词逐字/说话人/OS/VO/顺序校验失败：须保留标点与每次重复；附录不能代替主体镜头声音栏")
    validate_screenplay_segment_count(requirements, video_count)
    estimate = math.ceil(sum(speech_characters(words) for _, words in expected) / (55 if duration == 15 else 110))
    if video_count < estimate:
        WARNINGS.append(f"完整台词粗估至少需要{estimate}个片段，实际{video_count}个；固定数量有冲突时建议选择无上限，不删改台词或加速")
    ledger = []
    for unit in requirements.get("source_units", []) if isinstance(requirements.get("source_units"), list) else []:
        if not isinstance(unit, dict) or unit.get("kind") not in ("dialogue", "os", "vo", "narration"):
            continue
        words, label = unit.get("text"), unit.get("speaker")
        if not isinstance(words, str) or not isinstance(label, str) or not label.strip():
            fail("剧本模式每个发声来源须登记原文text及speaker")
            continue
        key = speaker_key(label)
        if unit.get("kind") in ("os", "vo") and not key.endswith(unit["kind"].upper()):
            key += unit["kind"].upper()
        if not key.startswith("message:"):
            ledger.append((key, words))
        if unit.get("preserve_verbatim") is not True or unit.get("adapted_text", words) != words or unit.get("disposition", "retain") != "retain":
            fail(f"剧本模式发声来源{unit.get('id')}必须逐字锁定并retain，不得删并、视觉化或省略")
    if dialogue_runs(expected) != dialogue_runs(ledger):
        fail("剧本模式source_units未按顺序完整登记原文发声内容，不能用不完整来源清单绕过原文核对")

def validate_screenplay(requirements: dict, shots: list[dict], video_count: int, duration: int) -> None:
    if not screenplay_adapted_mode(requirements):
        validate_verbatim_screenplay(requirements, shots, video_count, duration)
        return
    source = requirements.get("source_text")
    if not isinstance(source, str) or not source.strip():
        fail("剧本模式必须保存完整source_text原文快照")
        return
    expected = ordinary_turns(screenplay_source_turns(source, allow_prose=True))
    ledger, planned = [], []
    units = requirements.get("source_units", [])
    for unit in units if isinstance(units, list) else []:
        if not isinstance(unit, dict):
            continue
        if unit.get("kind") in SPEECH_KINDS and unit.get("speaker"):
            key = screenplay_unit_speaker(unit)
            if not key.startswith("message:"):
                ledger.append((key, str(unit.get("text", ""))))
        turn = screenplay_planned_turn(unit)
        if turn is not None and not turn[0].startswith("message:"):
            planned.append(turn)
    # Keep the original ledger complete, even when the adopted speech changes.
    # Narration recorded as prose without a voice label is not an original turn.
    if dialogue_runs(expected) != dialogue_runs(ledger):
        fail("剧本模式source_units未按顺序完整登记原文发声内容，不能用不完整来源清单绕过原文核对")
    actual = []
    for shot in shots:
        if shot["role"] != "主体":
            continue
        location = f"视频{shot['video']:02d}镜头{shot['local_id']:02d}"
        turns = screenplay_sound_turns(shot["sound"], location)
        actual.extend(ordinary_turns(turns))
        if sum(speech_characters(words) for _, words in turns) > shot["duration"] * 4.5 + 1e-6:
            WARNINGS.append(f"{location}台词超出自然语速规划容量，请复核采用对白与声画安排；固定数量无法容纳时建议选择无上限")
    if dialogue_runs(planned) != dialogue_runs(actual):
        fail("剧本模式台词逐字/说话人/OS/VO/顺序校验失败：主体声音须对应实际采用稿，指定原话逐字保留；附录不能代替主体镜头声音栏")
    validate_screenplay_segment_count(requirements, video_count)
    estimate = math.ceil(sum(speech_characters(words) for _, words in planned) / (55 if duration == 15 else 110))
    if video_count < estimate:
        WARNINGS.append(f"改编后声音粗估约需{estimate}个片段，实际{video_count}个；按实际声画复核，不按原稿字数强制增段")

def validate_message_readings(requirements: dict | None, shots: list[dict]) -> None:
    """Compare optional original-message evidence without granting new speech.

    Missing typed evidence is explicitly unverified. Original spoken dialogue
    is still checked separately; neither screen text nor a genre grants speech.
    """
    actual: list[tuple[str, str]] = []
    for shot in shots:
        if shot["role"] != "主体":
            continue
        for part in re.split(r"<br\s*/?\s*>", shot["sound"], flags=re.I):
            match = re.match(r"^\s*(.+?)[：:]\s*(.*)$", part)
            if match and (key := message_voice_key(match.group(1))) is not None:
                actual.append((key, unwrap_speech(match.group(2))))
    req = requirements or {}
    source = req.get("source_text", "")
    source = source if isinstance(source, str) else ""
    original_voices = [turn for turn in screenplay_source_turns(source, allow_prose=True)
                       if turn[0].startswith("message:")] if screenplay_mode(requirements) else []
    units = req.get("source_units", [])
    message_units = [unit for unit in units if isinstance(unit, dict) and unit.get("kind") == "message"] if isinstance(units, list) else []
    if not actual and not original_voices and not any(unit.get("read_aloud") is True for unit in message_units):
        return
    selected = selected_creative_modules(requirements)
    if selected is None:
        WARNINGS.append("文字消息演绎的模块授权未核对：缺少可选creative_config选项快照")
    original_keys = {key for key, _ in original_voices}
    if selected is not None:
        for key, _ in actual:
            channel = key.split(":", 2)[1]
            if key not in original_keys and MESSAGE_CHANNEL_MODULES[channel] not in selected:
                fail(f"文字消息演绎未获本次模块授权：{channel}；screen-text或题材不授予配音")
    if actual and not message_units and not original_voices:
        WARNINGS.append("文字消息演绎的原文、署名、顺序与次数未核对：未提供可选message来源记录；须人工复核")
        return
    expected: list[tuple[int, str, str]] = []
    compact_source = compact_speech(source)
    for entries in (original_voices, [
        (f"message:{unit.get('channel')}:{compact_speech(str(unit.get('sender', '')))}", str(unit.get("text", "")))
        for unit in message_units if unit.get("read_aloud") is True
    ]):
        cursor = 0
        for key, words in entries:
            channel = key.split(":", 2)[1]
            if channel not in MESSAGE_CHANNEL_MODULES or not key.rsplit(":", 1)[-1] or not words:
                fail("可选message来源须有有效channel、sender和原文text")
                continue
            position = compact_source.find(compact_speech(words), cursor)
            if position < 0:
                fail("文字消息来源不在原文中或来源次序不一致")
                continue
            cursor = position + len(compact_speech(words))
            if (position, key, words) not in expected:
                expected.append((position, key, words))
    expected_turns = [(key, words) for _, key, words in sorted(expected)]
    if dialogue_runs(expected_turns) != dialogue_runs(actual):
        fail("文字消息演绎与原文来源逐字/署名/渠道/顺序/次数不一致；不得新增或改作现场/OS")
    WARNINGS.append("消息文本匹配不证明实际渠道、署名归属、头像绑定或配音通过；这些仍需人工复核")

FORBIDDEN_ONSCREEN_TEXT = (
    "字幕出现",
    "显示字幕",
    "字幕条",
    "对白气泡",
    "屏幕文字",
    "文字叠加",
)

# The metadata row is an inventory, not a prose field. These markers catch
# common failures where a creator puts an action or shot explanation in the
# 道具 row instead of tracking it in the shot table.
PROP_ACTION_MARKERS = (
    "拿出", "取出", "递给", "交给", "转交", "放下", "拿着", "握住", "举起",
    "使用", "投入", "收起", "推动", "推向", "搬运", "走向", "跑向", "捕鱼",
    "站起", "起身", "坐下", "检查", "持有者", "状态变化",
)
ACTION_LIMIT_MARKERS = ("站立", "站起", "起身", "行走", "走向", "奔跑", "下水捕鱼", "捕鱼")
GENERIC_CONTINUITY_PHRASES = ("上一段动作留下的可见状态", "下一段从当前状态继续", "上一段动作继续", "当前状态继续")
# These are review triggers, not an automatic semantic verdict. They often
# indicate that a writer put an invisible mental judgment in the visual cell;
# a concrete action may still make the line valid, so emit WARN rather than
# fail and leave the final gate to human review.
ABSTRACT_VISUAL_MARKERS = (
    "想起", "忆起", "回忆", "脑中", "心里", "内心", "意识到", "想到",
    "衡量", "判断", "感受到", "感知到", "认为", "知道", "看出", "年龄",
    "危险联想", "拼在一起", "联系起来", "记起", "明白", "理解", "担心", "怀疑",
    "决定", "截住他的感谢",
)
# Vague human references make the shot ambiguous even when the action itself
# is drawable. A role such as “牙人” is fine when it is listed in 人物; these
# markers are intentionally only review triggers because this validator does
# not infer the project's full name catalog.
AMBIGUOUS_CHARACTER_MARKERS = (
    "那个男人", "这个男人", "那个女人", "这个女人", "陌生男人", "陌生女人",
    "男人", "女人", "男子", "女子", "对方", "身影", "老人", "年轻人",
    "少年", "少女",
)
HARD_AMBIGUOUS_CHARACTER_MARKERS = (
    "那个男人", "这个男人", "那个女人", "这个女人", "陌生男人", "陌生女人", "对方", "身影",
)
Q_STYLE_MARKERS = ("Q版", "动漫表情", "动漫模板")
Q_EXPRESSION_ID_RE = re.compile(r"expression-\d+-\d+", re.I)
Q_B_ID_RE = re.compile(r"B\d+", re.I)
Q_ALLOWED_TONE_CLASSES = {"comic_relief", "light_reaction"}

def q_style_marked(visual: str, requirements: dict | None = None) -> bool:
    selected = selected_creative_modules(requirements)
    if selected is not None and "phone-chibi" in selected and "手机外框边缘" in visual:
        # Only this literal avatar noun is excluded. Real head/face changes,
        # other Q markers and full animation controls remain independently checked.
        visual = visual.replace("Q版小人", "消息小人")
    return any(marker in visual for marker in Q_STYLE_MARKERS) or bool(Q_EXPRESSION_ID_RE.search(visual))

def prop_value(block: str) -> str | None:
    match = re.search(r"^道具：\s*(.*?)\s*$", block, re.M)
    return match.group(1).strip() if match else None

def locked_limited_roles(text: str) -> list[str]:
    roles: list[str] = []
    for line in text.splitlines():
        match = re.match(r"^\|\s*([^|]+?)\s*\|\s*(.*?)\s*\|\s*$", line)
        if not match:
            continue
        role, state = match.groups()
        if re.search(r"坐轮椅|在轮椅|轮椅上|双腿无知觉|无法站立|不能站立|瘫痪", state):
            roles.append(role.strip())
    return roles

def contains_forbidden_action(action: str, marker: str) -> bool:
    if marker not in action:
        return False
    # A shot may explicitly document the restriction ("不能站立") as part of
    # a visible state. That is evidence of compliance, not a violation.
    for prefix in ("不", "不能", "不得", "禁止", "未", "没有", "无"):
        if f"{prefix}{marker}" in action:
            return False
    return True

def fail(message: str) -> None:
    ERRORS.append(message)

def same_time(left: float, right: float) -> bool:
    return math.isclose(left, right, rel_tol=0, abs_tol=1e-6)

def comparable(value: str) -> str:
    return re.sub(r"[\W_]+", "", value)

def spoken_fragments(sound: str) -> list[tuple[str, str]]:
    fragments = []
    pattern = r'([^；;\n：:]{1,80})[：:]\s*(?:“([^”]*)”|"([^"]*)"|([^；;\n]+))'
    for match in re.finditer(pattern, sound):
        speaker = match.group(1).strip()
        if re.search(r"环境声|动作声|音效|背景声|BGM|音乐", speaker, re.I):
            continue
        words = next((part for part in match.groups()[1:] if part is not None), "").strip()
        if comparable(words):
            fragments.append((speaker, words))
    return fragments

def validate_speech_types(shots: list[dict], requirements: dict | None = None) -> None:
    if screenplay_mode(requirements):
        return  # Original VO/narration may be retained or adapted with source evidence.
    for shot in shots:
        # Inspect labels/directions, not quoted words: a character may discuss
        # a narrator without introducing a narration track.
        labels = re.sub(r'“[^”]*”|"[^"]*"', "", shot["sound"])
        if NARRATION_LABEL_RE.search(labels):
            fail(f"视频{shot['video']:02d}镜头{shot['local_id']:02d}出现旁白或解说；台词只允许角色对话或角色OS，原文叙述须视觉化或按角色认知改编")

def validate_shot_speech(requirements: dict | None, shots: list[dict]) -> None:
    if screenplay_mode(requirements):
        WARNINGS.append("剧本模式来源、指定原话与规划容量核对不代表实测可演；配音、停顿和连续观看仍待验证")
        return
    rate = (requirements or {}).get("speech_chars_per_second", 4)
    rate = positive_budget(rate, "文本估算字速")
    if rate is None:
        return
    for shot in shots:
        words = "".join(text for _, text in spoken_fragments(shot["sound"]))
        estimate = len(comparable(words)) / rate
        if estimate > shot["duration"] + 1e-6:
            WARNINGS.append(f"视频{shot['video']:02d}镜头{shot['local_id']:02d}台词文本估算约{estimate:g}秒，镜头标{shot['duration']:g}秒；请复核正常口语、换人、停顿和动作，必要时重排声画，不按估算机械删字")
    WARNINGS.append(f"台词按{rate:g}字/秒作粗估，不是字数上限或实测；显式最低时长仍须满足，语义、自然对白和表演另行复核")

def validate_visualizability(shots: list[dict]) -> None:
    """Flag invisible mental summaries in visual/action cells for review.

    This intentionally remains a warning: the same word can be acceptable
    when paired with a concrete, drawable action or when it is part of a
    clearly marked flashback/subjective sequence.
    """
    for shot in shots:
        matched = [marker for marker in ABSTRACT_VISUAL_MARKERS if marker in shot["visual"]]
        if matched:
            markers = "、".join(dict.fromkeys(matched))
            WARNINGS.append(
                f"视频{shot['video']:02d}镜头{shot['local_id']:02d}画面描述含可能不可直接拍摄的心理/判断词（{markers}）；"
                "请补充可见动作、视线、表情、道具或环境证据，必要时明确标注闪回/主观画面"
            )

def validate_character_references(shots: list[dict]) -> None:
    """Flag vague person labels in visual cells; dialogue is deliberately ignored."""
    for shot in shots:
        matched = [marker for marker in AMBIGUOUS_CHARACTER_MARKERS if marker in shot["visual"]]
        if matched:
            markers = "、".join(dict.fromkeys(matched))
            hard = [marker for marker in HARD_AMBIGUOUS_CHARACTER_MARKERS if marker in shot["visual"]]
            if hard:
                fail(
                    f"视频{shot['video']:02d}镜头{shot['local_id']:02d}画面描述使用模糊人物指代（{markers}）；"
                    "必须改用人物字段中的规范姓名或已登记的稳定角色名，台词中的自然代词不受此检查影响"
                )
            else:
                WARNINGS.append(
                    f"视频{shot['video']:02d}镜头{shot['local_id']:02d}画面描述含可能模糊的人物称呼（{markers}）；"
                    "请优先改用人物字段中的规范姓名或已登记的稳定角色名，台词中的自然代词不受此提醒影响"
                )

PERFORMANCE_STYLES = {"normal", "disney", "rubber"}
PERFORMANCE_EXPRESSION_RE = re.compile(r"emotion-(?:0[1-9]|[1-3]\d|4[01]|new-[a-z0-9]+(?:-[a-z0-9]+)*)")
PERFORMANCE_PHASE_RE = re.compile(
    rf"({SECONDS})\s*[–—-]\s*({SECONDS})秒(起势反应|夸张爆发|收束恢复|平静|橡皮管爆发|爆发|定格)[：:]"
)
NORMAL_ANIMATION_MARKERS = (
    "总控层：", "流畅关键帧动画", "极致卡通夸张拉伸形变",
    "进入橡皮管动画", "弹簧眼球",
)


def validate_natural_performance(shot: dict, requirements: dict | None = None) -> None:
    # Do not reject a project's existing 2D/3D art style or grounded plot VFX.
    # These narrow markers identify the unwanted expression-template mechanism.
    if any(marker in shot["visual"] for marker in NORMAL_ANIMATION_MARKERS) or q_style_marked(shot["visual"], requirements):
        fail(f"正常版镜头{shot['global_id']}应为自然表演，不能启用动画总控、卡通形变或Q版机制")


def validate_performance_policy(requirements: dict | None, shots: list[dict]) -> set[str]:
    """Keep normal acting natural; check timelines only for selected animation.

    This proves time bounds and ledger/body agreement, not lip sync, emotional
    fidelity, or whether a generated character actually keeps its proportions.
    """
    policy = (requirements or {}).get("performance_policy")
    if policy is None:
        if any("总控层：" in shot["visual"] for shot in shots):
            fail("完整表演提示词缺少performance_policy，无法核对三段与本镜时长")
        return set()
    if not isinstance(policy, dict):
        fail("performance_policy必须是JSON对象")
        return set()
    if type(policy.get("version")) is not int or policy["version"] != 2:
        fail("performance_policy.version必须为2")
    if not isinstance(policy.get("default_style"), str) or policy["default_style"] not in PERFORMANCE_STYLES:
        fail("performance_policy.default_style必须为normal、disney或rubber")
    declared = policy.get("shots")
    if not isinstance(declared, list):
        fail("performance_policy.shots必须是数组")
        return set()
    legacy = (requirements or {}).get("q_expression_policy")
    if isinstance(legacy, dict) and legacy.get("requested"):
        fail("新performance_policy与旧q_expression_policy不能同时启用")
    core = {shot["global_id"]: shot for shot in shots if shot["role"] == "主体"}
    seen: set[str] = set()
    managed_q: set[str] = set()
    q_items: list[tuple[dict, dict]] = []
    for item in declared:
        if not isinstance(item, dict):
            fail("performance_policy.shots每项必须是对象")
            continue
        shot_id = item.get("shot_id")
        if not isinstance(shot_id, str) or shot_id in seen or shot_id not in core:
            fail(f"performance_policy引用不存在或重复的主体镜头：{shot_id}")
            continue
        seen.add(shot_id)
        shot = core[shot_id]
        style = item.get("style")
        if not isinstance(style, str) or style not in PERFORMANCE_STYLES:
            fail(f"表演镜头{shot_id}的style必须为normal、disney或rubber")
            continue
        if style == "normal":
            validate_natural_performance(shot, requirements)
            if "duration_sec" in item:
                duration = positive_budget(item["duration_sec"], f"表演镜头{shot_id}时长")
                if duration is not None and duration > 4 + 1e-6:
                    fail(f"表演镜头{shot_id}表演时长不能超过4秒")
                if duration is not None and duration > shot["duration"] + 1e-6:
                    fail(f"表演镜头{shot_id}时间安排超出本镜")
            # Natural acting needs neither an emotion-library ID nor animation
            # control text, fixed phases, an explosion, or restoration.
            continue
        if style == "disney":
            managed_q.add(shot_id)
            q_items.append((item, shot))
            if item.get("deformation_scope") != "head_face":
                fail(f"Q版镜头{shot_id}只能改变头部/面部")
            for field in ("restore_head", "body_proportions_unchanged", "body_style_unchanged"):
                if item.get(field) is not True:
                    fail(f"Q版镜头{shot_id}必须登记{field}: true")
        elif q_style_marked(shot["visual"], requirements):
            fail(f"表演镜头{shot_id}含Q版标记但style不是disney，不能叠加版本")
        expression = item.get("expression_id")
        if not isinstance(expression, str) or not PERFORMANCE_EXPRESSION_RE.fullmatch(expression):
            fail(f"表演镜头{shot_id}必须登记emotion-01至41或已入库emotion-new-*情绪ID")
        duration = positive_budget(item.get("duration_sec"), f"表演镜头{shot_id}时长")
        if duration is not None and duration > 4 + 1e-6:
            fail(f"表演镜头{shot_id}表演时长不能超过4秒")
        phases = item.get("phases")
        if not isinstance(phases, list) or len(phases) != 3:
            fail(f"表演镜头{shot_id}必须保留完整三段时间轴")
            continue
        bounds: list[tuple[float, float]] = []
        for phase in phases:
            values = (phase.get("start_sec"), phase.get("end_sec")) if isinstance(phase, dict) else (None, None)
            if any(isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) for value in values):
                fail(f"表演镜头{shot_id}阶段边界必须为有限数字")
                break
            begin, end = values
            if begin < 0 or end <= begin:
                fail(f"表演镜头{shot_id}阶段必须有非负起点及正时长")
                break
            bounds.append((begin, end))
        if len(bounds) != 3:
            continue
        if any(not same_time(left[1], right[0]) for left, right in zip(bounds, bounds[1:])):
            fail(f"表演镜头{shot_id}三段时间轴必须连续、无空档或重叠")
        elapsed = bounds[-1][1] - bounds[0][0]
        if duration is not None and not same_time(elapsed, duration):
            fail(f"表演镜头{shot_id}三段总长与duration_sec不一致")
        if bounds[-1][1] > shot["duration"] + 1e-6 or elapsed > 4 + 1e-6:
            fail(f"表演镜头{shot_id}时间轴超出本镜或4秒上限")
        expected = (0.5, 1, 0.5) if style == "rubber" else tuple(elapsed * ratio for ratio in (0.2, 0.4, 0.4))
        if any(not same_time(end - begin, expected[index]) for index, (begin, end) in enumerate(bounds)):
            fail(f"表演镜头{shot_id}阶段比例不符：Q版为1:2:2，橡皮管为0.5/1/0.5秒")
        if "总控层：" not in shot["visual"]:
            fail(f"表演镜头{shot_id}正文缺少总控层标记；总控内容完整性另行回读")
        written = PERFORMANCE_PHASE_RE.findall(shot["visual"])
        labels = ("平静", "爆发", "定格") if style == "rubber" else ("起势反应", "夸张爆发", "收束恢复")
        if len(written) != 3 or any(
            not same_time(float(begin), bounds[index][0])
            or not same_time(float(end), bounds[index][1])
            or label.removeprefix("橡皮管") != labels[index]
            for index, (begin, end, label) in enumerate(written[:3])
        ):
            fail(f"表演镜头{shot_id}正文三段时间轴与performance_policy不一致或缺段")
    for shot_id, shot in core.items():
        if "总控层：" in shot["visual"] and shot_id not in seen:
            fail(f"完整表演镜头{shot_id}未登记到performance_policy")
        if policy.get("default_style") == "normal" and shot_id not in seen:
            validate_natural_performance(shot, requirements)
    if q_items or policy.get("default_style") == "disney":
        if type(policy.get("video_cap")) is not int or policy["video_cap"] != 1:
            fail("performance_policy.video_cap必须固定为1：每个视频最多一个Q版主体镜头")
        default_cap = max(1, len(core) // 10)
        chapter_cap = policy.get("chapter_cap")
        if type(chapter_cap) is not int or not 1 <= chapter_cap <= default_cap:
            fail(f"performance_policy.chapter_cap必须为1至{default_cap}的整数，不超过主体镜头数10%的上限")
            chapter_cap = default_cap
        if len(q_items) > chapter_cap:
            fail(f"Q版主体镜头数{len(q_items)}超过整章上限{chapter_cap}")
        b_ids: set[str] = set()
        per_video: dict[int, int] = {}
        for item, shot in q_items:
            b_id = item.get("b_id")
            if not isinstance(b_id, str) or not Q_B_ID_RE.fullmatch(b_id):
                fail(f"Q版镜头{shot['global_id']}必须登记所属B-ID")
            elif b_id in b_ids:
                fail(f"同一B-ID只能调用一次Q版：{b_id}")
            else:
                b_ids.add(b_id)
            per_video[shot["video"]] = per_video.get(shot["video"], 0) + 1
        for video, count in per_video.items():
            if count > 1:
                fail(f"视频{video:02d}的Q版主体镜头超过1个")
        ordered_core = list(core)
        if any(left in managed_q and right in managed_q for left, right in zip(ordered_core, ordered_core[1:])):
            fail("Q版镜头不能相邻，包括相邻视频的尾镜与首镜")
    return managed_q


def validate_q_expression_policy(requirements: dict | None, shots: list[dict], *, managed_ids: set[str] | None = None) -> None:
    """Check the optional Q-expression ledger without guessing tone from prose.

    Tone remains a human/model judgement, so the validator only enforces that
    every declared Q shot is explicitly classified as a low-risk reaction and
    stays within the measurable frequency limits. If a public shot mentions Q
    styling without a ledger, reject it instead of silently accepting it.
    """
    marked = [shot for shot in shots if shot["role"] == "主体" and shot["global_id"] not in (managed_ids or set()) and q_style_marked(shot["visual"], requirements)]
    policy = (requirements or {}).get("q_expression_policy") if requirements else None
    if policy is None:
        if marked:
            fail("分镜正文出现Q版/动漫表情标记，但requirements缺少q_expression_policy；请登记主情绪、频次上限、expression ID和STANDARD回退理由")
        return
    if not isinstance(policy, dict):
        fail("q_expression_policy必须是JSON对象")
        return

    requested = policy.get("requested", False)
    if not isinstance(requested, bool):
        fail("q_expression_policy.requested必须是布尔值")
        requested = False
    declared = policy.get("shots", [])
    if not isinstance(declared, list):
        fail("q_expression_policy.shots必须是数组")
        declared = []
    if not requested and declared:
        fail("未调用Q版时，q_expression_policy.shots必须为空")
    if not requested and marked:
        fail("未调用Q版时，分镜正文不能出现Q版/动漫表情标记")
    if not requested:
        return

    scene_tone = policy.get("scene_tone")
    if not isinstance(scene_tone, dict) or not scene_tone:
        fail("q_expression_policy.scene_tone必须记录每个视频的主情绪")
    elif scene_tone:
        core = [shot for shot in shots if shot["role"] == "主体"]
        tone_keys = {str(key) for key in scene_tone}
        missing_tones = [f"{video:02d}" for video in sorted({shot["video"] for shot in core}) if f"{video:02d}" not in tone_keys and str(video) not in tone_keys]
        if missing_tones:
            fail(f"q_expression_policy.scene_tone缺少视频主情绪：{'、'.join(missing_tones)}")
    video_cap = policy.get("video_cap")
    if video_cap != 1:
        fail("q_expression_policy.video_cap必须固定为1：每个视频最多一个Q版主体镜头")
    chapter_cap = policy.get("chapter_cap")
    if isinstance(chapter_cap, bool) or not isinstance(chapter_cap, int) or chapter_cap < 1:
        fail("q_expression_policy.chapter_cap必须是正整数")
        chapter_cap = 1

    core = [shot for shot in shots if shot["role"] == "主体"]
    default_cap = max(1, len(core) // 10)
    if chapter_cap > default_cap and not str(policy.get("override_reason", "")).strip():
        fail(f"q_expression_policy.chapter_cap不得超过主体镜头数10%默认上限{default_cap}，放宽时必须填写override_reason")
    if len(declared) > chapter_cap:
        fail(f"Q版主体镜头数{len(declared)}超过整章上限{chapter_cap}")

    core_by_id = {shot["global_id"]: shot for shot in core}
    declared_ids: list[str] = []
    declared_b_ids: set[str] = set()
    per_video: dict[int, list[dict]] = {}
    for item in declared:
        if not isinstance(item, dict):
            fail("q_expression_policy.shots每项必须是对象")
            continue
        shot_id = item.get("shot_id")
        if not isinstance(shot_id, str) or shot_id in declared_ids:
            fail(f"q_expression_policy.shots缺少唯一shot_id或重复登记：{shot_id}")
            continue
        declared_ids.append(shot_id)
        shot = core_by_id.get(shot_id)
        if not shot:
            fail(f"q_expression_policy引用的主体镜头不存在：{shot_id}")
            continue
        expression_id = item.get("expression_id")
        if not isinstance(expression_id, str) or not Q_EXPRESSION_ID_RE.fullmatch(expression_id):
            fail(f"Q版镜头{shot_id}必须登记有效expression_id")
        b_id = item.get("b_id")
        if not isinstance(b_id, str) or not Q_B_ID_RE.fullmatch(b_id):
            fail(f"Q版镜头{shot_id}必须登记所属B-ID")
        elif b_id in declared_b_ids:
            fail(f"同一B-ID只能调用一次Q版：{b_id}")
        else:
            declared_b_ids.add(b_id)
        tone_class = item.get("tone_class")
        if tone_class not in Q_ALLOWED_TONE_CLASSES:
            fail(f"Q版镜头{shot_id}的tone_class={tone_class!r}不允许；严肃/战斗/危险/恐惧/惊慌等情绪必须回退STANDARD")
        for field in ("reason", "fallback_reason"):
            if not isinstance(item.get(field), str) or not item[field].strip():
                fail(f"Q版镜头{shot_id}缺少{field}")
        if item.get("video") not in {f"{shot['video']:02d}", shot["video"], int(shot["video"])}:
            fail(f"Q版镜头{shot_id}登记的视频编号与主体镜头不一致")
        if item.get("local_shot") not in {f"{shot['local_id']:02d}", shot["local_id"], int(shot["local_id"])}:
            fail(f"Q版镜头{shot_id}登记的局部镜号与主体镜头不一致")
        per_video.setdefault(shot["video"], []).append(shot)

    for video, video_shots in per_video.items():
        if len(video_shots) > 1:
            fail(f"视频{video:02d}的Q版主体镜头超过1个")
        local_ids = sorted(shot["local_id"] for shot in video_shots)
        if any(right - left == 1 for left, right in zip(local_ids, local_ids[1:])):
            fail(f"视频{video:02d}的Q版镜头不能相邻")

    declared_set = set(declared_ids)
    for shot in marked:
        if shot["global_id"] not in declared_set:
            fail(f"正文中的Q版标记未登记到q_expression_policy：{shot['global_id']}")

def positive_budget(value: object, label: str) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        fail(f"{label}必须是有限正数")
        return None
    return float(value)

def source_refs(block: str, video_id: int) -> dict[int, tuple[str, str]]:
    match = re.search(r"^镜头来源：\s*(.+)$", block, re.M)
    refs: dict[int, tuple[str, str]] = {}
    if not match:
        return refs
    for entry in re.split(r"[；;]", match.group(1)):
        parsed = re.fullmatch(r"\s*(\d{2,})\s*=\s*S(\d{3,})\s*/\s*(主体|前接柄|后接柄)\s*", entry)
        if not parsed or int(parsed.group(2)) < 1:
            fail(f"视频 {video_id:02d} 镜头来源格式无效：{entry}")
            continue
        local_id = int(parsed.group(1))
        if local_id in refs:
            fail(f"视频 {video_id:02d} 镜头来源重复登记局部镜号 {local_id:02d}")
        refs[local_id] = (f"S{int(parsed.group(2)):03d}", parsed.group(3))
    return refs

def validate_editing(shots: list[dict]) -> None:
    owners: dict[str, dict] = {}
    core_numbers: list[int] = []
    for shot in shots:
        if shot["role"] != "主体":
            continue
        global_id = shot["global_id"]
        if global_id in owners:
            fail(f"全局镜头 {global_id} 被重复作为主体采用")
        owners[global_id] = shot
        core_numbers.append(int(global_id[1:]))
    if core_numbers != list(range(1, len(core_numbers) + 1)):
        fail("主体全局镜号必须从S001按原计划连续推进，不得漏镜、倒序或重复")
    for shot in shots:
        if shot["role"] == "主体":
            continue
        owner = owners.get(shot["global_id"])
        expected_video = shot["video"] + (-1 if shot["role"] == "前接柄" else 1)
        if not owner or owner["video"] != expected_video:
            fail(f"视频 {shot['video']:02d} {shot['global_id']} 的{shot['role']}必须来自相邻片段的主体镜头")
            continue
        if any(shot[key] != owner[key] for key in ("spec", "visual", "sound")) or not same_time(shot["duration"], owner["duration"]):
            fail(f"接柄 {shot['global_id']} 的时长、镜头描述、动作或声音与相邻主体不一致")

def validate_source_coverage(requirements: dict | None, shots: list[dict]) -> None:
    core = [shot for shot in shots if shot["role"] == "主体"]
    if not requirements or not requirements.get("source_text"):
        fail("缺少完整原文快照，不能核对精简是否保留剧情重点")
        return
    original = requirements["source_text"]
    if not isinstance(original, str):
        fail("source_text必须是完整原文字符串")
        return
    # Check source dialogue independently of the model-authored coverage ledger.
    metadata = {"人物", "角色", "出场人物", "出场角色", "场景", "地点", "时间", "道具", "服装", "备注", "说明"}
    cursor = 0
    spoken_output = comparable("".join(words for shot in core for _, words in spoken_fragments(shot["sound"])))
    units_for_dialogue = requirements.get("source_units", [])
    adapted = any(isinstance(unit, dict) and ("adapted_text" in unit or unit.get("disposition") in ("merge", "visualize", "omit")) for unit in units_for_dialogue) if isinstance(units_for_dialogue, list) else False
    for line in ([] if screenplay_mode(requirements) else original.splitlines()):
        if line.lstrip().startswith("△"):
            continue
        match = re.match(r"^\s*([^：:\n]{1,80})[：:]\s*(.+)$", line)
        if not match:
            continue
        speaker = re.sub(r"[（(][^）)]*[）)]", "", match.group(1)).strip()
        speaker = re.sub(r"\s*(?:OS|VO|画外音|内心独白)$", "", speaker, flags=re.I).strip() or speaker
        if speaker in metadata or NARRATION_LABEL_RE.fullmatch(speaker):
            # Input narration remains in the source ledger and is checked for
            # shot coverage, but must not be forced into an output voice track.
            continue
        spoken = re.sub(r"[（(][^）)]*[）)]", "", match.group(2))
        needle = comparable(spoken)
        if adapted:
            sources = "".join(comparable(unit.get("text", "")) for unit in units_for_dialogue if isinstance(unit, dict) and unit.get("kind") in {"dialogue", "os", "narration"} and isinstance(unit.get("text"), str))
            if needle and needle not in sources:
                fail(f"原对白未登记来源，无法核对精简依据：{speaker}：{spoken}")
            continue
        found = spoken_output.find(needle, cursor) if needle else cursor
        if found < 0:
            fail(f"原文对白未按顺序完整进入主体声音栏：{speaker}：{spoken}")
        else:
            cursor = found + len(needle)

    units = requirements.get("source_units")
    plans = requirements.get("shot_sources")
    if not isinstance(units, list) or not isinstance(plans, list) or not units or not plans:
        fail("完整原文验收需要非空source_units和shot_sources清单")
        return
    unit_by_id: dict[str, dict] = {}
    for unit in units:
        if not isinstance(unit, dict) or not isinstance(unit.get("id"), str) or not isinstance(unit.get("text"), str):
            fail("source_units每项需要id和原文text字符串")
            continue
        unit_id = unit["id"]
        if unit_id in unit_by_id:
            fail(f"原文来源单元重复：{unit_id}")
        normalize = compact_speech if screenplay_mode(requirements) else comparable
        if not normalize(unit["text"]) or normalize(unit["text"]) not in normalize(original):
            fail(f"来源单元 {unit_id} 的内容不在输入原文中")
        unit_by_id[unit_id] = unit
    core_by_id = {shot["global_id"]: shot for shot in core}
    plan_ids: set[str] = set()
    uses: dict[str, list[dict]] = {unit_id: [] for unit_id in unit_by_id}
    for plan in plans:
        if not isinstance(plan, dict):
            fail("shot_sources每项必须是镜头来源对象")
            continue
        global_id = plan.get("shot_id")
        if not isinstance(global_id, str) or global_id in plan_ids:
            fail(f"全局镜头来源缺少编号或重复：{global_id}")
            continue
        plan_ids.add(global_id)
        shot = core_by_id.get(global_id)
        if not shot:
            fail(f"计划镜头 {global_id} 未作为主体采用")
            continue
        if not isinstance(plan.get("purpose"), str) or not plan["purpose"].strip():
            fail(f"镜头 {global_id} 缺少具体叙事、情绪、空间或节奏作用")
        source_ids = plan.get("source_ids")
        if not isinstance(source_ids, list) or not source_ids:
            fail(f"镜头 {global_id} 至少需要一个原文来源")
            continue
        for source_id in source_ids:
            if not isinstance(source_id, str) or source_id not in uses:
                fail(f"镜头 {global_id} 引用了未知原文来源：{source_id}")
            elif shot not in uses[source_id]:
                uses[source_id].append(shot)
        if "min_duration_sec" in plan:
            budget = positive_budget(plan["min_duration_sec"], f"镜头 {global_id} 时间预算")
            if budget is not None and shot["duration"] + 1e-6 < budget:
                fail(f"镜头 {global_id} 只有{shot['duration']:g}秒，低于已登记的{budget:g}秒时间预算")
    for global_id in core_by_id.keys() - plan_ids:
        fail(f"主体镜头 {global_id} 没有原文来源和作用记录")

    for unit_id, unit in unit_by_id.items():
        assigned = uses[unit_id]
        planned = unit.get("adapted_text", unit["text"])
        if not isinstance(planned, str):
            fail(f"来源 {unit_id} 的adapted_text必须是实际采用的文本字符串")
            continue
        disposition = unit.get("disposition", "retain")
        if disposition not in ("retain", "merge", "visualize", "omit"):
            fail(f"来源 {unit_id} 的disposition必须是retain/merge/visualize/omit")
            continue
        if unit.get("preserve_verbatim") is True and (planned != unit["text"] or disposition == "omit"):
            fail(f"来源 {unit_id} 已逐字锁定，不得精简或省略原话")
        if disposition != "retain" and (not isinstance(unit.get("edit_reason"), str) or not unit["edit_reason"].strip()):
            fail(f"来源 {unit_id} 的{disposition}缺少edit_reason，须说明取舍依据")
        for term in unit.get("retain_terms", []):
            evidence = "\n".join(shot["line"] for shot in assigned)
            if term not in evidence:
                fail(f"精简来源 {unit_id} 的必保信息未落镜：{term}")
        if disposition == "omit":
            # The reason remains a semantic review item; structural validation
            # must not force redundant scenery/explanation into a new shot.
            if "adapted_text" in unit and comparable(planned):
                fail(f"省略来源 {unit_id} 不得同时登记非空计划台词")
            continue
        if unit.get("kind") in {"dialogue", "os", "narration"} and "adapted_text" in unit:
            if not isinstance(unit.get("edit_reason"), str) or not unit["edit_reason"].strip():
                fail(f"精简来源 {unit_id} 缺少edit_reason，须说明保留功能与删并理由")
            if not comparable(planned) and disposition != "visualize":
                continue  # Explicitly justified omission of redundant speech.
        if not assigned:
            fail(f"原文来源单元 {unit_id} 未落入主体镜头，接柄不能代替剧情覆盖")
            continue
        if screenplay_mode(requirements):
            turn = screenplay_planned_turn(unit)
            if turn is not None:
                expected_speaker, adopted_words = turn
                words = "".join(words for shot in assigned for speaker, words in screenplay_sound_turns(shot["sound"], shot["global_id"]) if speaker == expected_speaker)
                if compact_speech(adopted_words) not in compact_speech(words):
                    fail(f"剧本模式来源{unit_id}实际采用的台词未进入对应主体镜头声音栏")
            continue
        if unit.get("kind") not in {"dialogue", "os"}:
            continue
        sound = "".join(words for shot in assigned for _, words in spoken_fragments(shot["sound"]))
        if comparable(planned) not in comparable(sound):
            fail(f"来源对白 {unit_id} 的计划台词未进入其对应主体镜头的声音栏")
        if unit.get("speaker") and not any(comparable(str(unit["speaker"])) in comparable(shot["sound"]) for shot in assigned):
            fail(f"来源对白 {unit_id} 的说话人未在对应声音栏保留")

def section_positions(text: str) -> list[tuple[str, int]]:
    return [(m.group(1), m.start()) for m in re.finditer(r"^(#{1,3})[ \t]+(.+?)\s*$", text, re.M)]

def table_header(text: str, header: str, label: str) -> None:
    if text.count(header) != 1:
        fail(f"{label}表头应出现 1 次，实际 {text.count(header)} 次")

def validate(path: Path, requirements: dict | None = None, video_duration: int = 30) -> int:
    ERRORS.clear()
    WARNINGS.clear()
    all_shots: list[dict] = []
    mapped_blocks = 0
    text = path.read_text(encoding="utf-8")
    expected_shots = MODE_SHOTS.get(video_duration)
    if expected_shots is None:
        fail("片段模式只能选择30秒10镜、20秒7镜或15秒5镜；每镜2–4秒")
        return finish()
    if requirements is None:
        sidecar = path.with_suffix(".requirements.json")
        if sidecar.is_file():
            try:
                requirements = json.loads(sidecar.read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                fail(f"验收清单无法读取：{exc}")
    if requirements is not None and not isinstance(requirements, dict):
        fail("验收清单必须是JSON对象")
        requirements = None
    if (requirements or {}).get("source_mode", "novel") not in ("novel", "screenplay"):
        fail("source_mode只能是novel或screenplay")
    if screenplay_mode(requirements) and requirements.get("screenplay_dialogue_mode", "verbatim") not in ("verbatim", "adapted"):
        fail("screenplay_dialogue_mode只能是verbatim或adapted")
    selected_modules = selected_creative_modules(requirements)
    for phrase in FORBIDDEN_ONSCREEN_TEXT:
        if phrase in text:
            if phrase in ("屏幕文字", "文字叠加") and selected_modules is not None and "screen-text" in selected_modules:
                WARNINGS.append(f"已授权必要画面文字，但原文、载体、范围与可读性仍需人工复核：{phrase}")
            else:
                fail(f"分镜正文缺少对应画面文字授权或使用了通用字幕／气泡：{phrase}")

    limited_roles = locked_limited_roles(text)
    if not text.startswith("# "):
        fail("文档必须以一级标题开头")

    required = [
        "## 项目启动配置",
        "## 五维导演规划",
        "### 1. 绝对主体与动势",
        "### 2. 环境场与情绪",
        "### 3. 摄影调度",
        "### 4. 时间与情绪",
        "### 5. 美学与声音",
        "## 视觉与连续性锁定",
        "## 分镜大纲",
        "## B-ID / G-ID导演节拍封装摘要",
        "## 自检",
    ]
    positions = {heading: text.find(heading) for heading in required}
    missing = [heading for heading, pos in positions.items() if pos < 0]
    for heading in missing:
        fail(f"缺少必需标题：{heading}")
    present_positions = [positions[h] for h in required if positions[h] >= 0]
    if present_positions != sorted(present_positions):
        fail("固定标题顺序不正确")

    table_header(text, "| 对象 | 固定状态 |", "视觉与连续性")
    table_header(text, "| 视频编号 | 段落标题 | 剧情功能 | 五维核心爆点 | 尾帧钩子 |", "分镜大纲")
    table_header(text, "| 视频 | B-ID节拍 | T-EDIT | 主要主体与动作 | 生成建议 | 封装理由与回退 |", "B-ID/G-ID")

    video_matches = list(re.finditer(r"^## 视频编号(\d{2,})｜(.+?)\s*$", text, re.M))
    if not video_matches:
        fail("至少需要一个“视频编号XX｜段落标题”视频块")
        return finish()
    ids = [int(m.group(1)) for m in video_matches]
    expected_ids = list(range(1, len(ids) + 1))
    if ids != expected_ids:
        fail(f"视频编号必须从 01 连续递增，实际为 {ids}")

    # Summary durations describe the actual planned block, including handles.
    summary_start = text.find("## B-ID / G-ID导演节拍封装摘要")
    summary_end = text.find("## 视频编号", summary_start + 1)
    summary = text[summary_start:summary_end if summary_end >= 0 else len(text)]
    g_pairs = [(int(video_id), int(g_id)) for video_id, g_id in re.findall(r"\|\s*(\d{2,})\s*\|[^\n]*?\|\s*G(\d{2,})\s+LONG", summary)]
    if screenplay_mode(requirements):
        outline = text[text.find("## 分镜大纲"):summary_start]
        outline_ids = [int(value) for value in re.findall(r"^\|\s*(\d{2,})\s*\|", outline, re.M)]
        if outline_ids != ids:
            fail("剧本模式自动补段后，分镜大纲必须与全部实际视频编号逐一对应")
        if g_pairs != [(video_id, video_id) for video_id in ids]:
            fail("剧本模式自动补段后，B-ID/G-ID摘要必须与全部实际视频编号逐一对应")
    if len(g_pairs) != len(ids):
        fail(f"B-ID/G-ID 摘要应有 {len(ids)} 个 G-ID 行，实际 {len(g_pairs)} 个")
    elif any(video_id != g_id for video_id, g_id in g_pairs):
        fail("G-ID 必须与视频编号一一对应")

    summary_rows = []
    for line in summary.splitlines():
        if not re.match(r"^\|\s*\d{2,}\s*\|", line) or "---" in line:
            continue
        cells = [cell.strip() for cell in re.split(r"(?<!\\)\|", line)]
        if len(cells) != 8:
            fail(f"B-ID/G-ID 摘要行必须有 6 个内容列：{line}")
            continue
        try:
            summary_video = int(cells[1])
        except ValueError:
            continue
        block_match = next((match for match in video_matches if int(match.group(1)) == summary_video), None)
        total = TOTAL_RE.search(text, block_match.start()) if block_match else None
        expected_time = f"{total.group(1)}秒" if total else "缺失"
        if cells[3] != expected_time:
            fail(f"视频 {summary_video:02d} 的 T-EDIT 应与实际总时长 {expected_time} 一致")
        if cells[5] != f"G{summary_video:02d} LONG {expected_time}":
            fail(f"视频 {summary_video:02d} 的生成建议应匹配编号和实际总时长")
        b_ids = [int(value) for value in re.findall(r"B(\d{2,})(?!\d)", cells[2])]
        fallback_ids = [int(value) for value in re.findall(r"B(\d{2,})(?!\d)", cells[6])]
        summary_rows.append((summary_video, b_ids, fallback_ids, cells[6].endswith("STANDARD")))
    if len(summary_rows) != len(ids):
        fail(f"B-ID/G-ID 摘要应有 {len(ids)} 个完整行，实际 {len(summary_rows)} 个")
    if len(summary_rows) == len(ids):
        expected_b = 1
        for summary_video, b_ids, fallback_ids, fallback_standard in summary_rows:
            if not b_ids:
                fail(f"视频 {summary_video:02d} 至少需要一个真实 B-ID 节拍")
            if b_ids != list(range(expected_b, expected_b + len(b_ids))):
                fail(f"视频 {summary_video:02d} 的 B-ID 未按全章连续递增")
            if fallback_ids != b_ids:
                fail(f"视频 {summary_video:02d} 的回退 B-ID 必须与本行节拍一致")
            if not fallback_standard:
                fail(f"视频 {summary_video:02d} 的回退列必须以 STANDARD 结尾")
            expected_b += len(b_ids)

    table_header_count = text.count("| 镜号 | 时长 | 景别 / 机位 / 运动 | 画面与动作 | 对白 / 音效 |")
    if table_header_count != len(video_matches):
        fail(f"镜头表应有 {len(video_matches)} 个，实际 {table_header_count} 个")

    for index, match in enumerate(video_matches):
        start = match.start()
        end = video_matches[index + 1].start() if index + 1 < len(video_matches) else text.find("## 自检", start)
        block = text[start:end if end >= 0 else len(text)]
        video_id = int(match.group(1))
        for field in ("场景：", "人物：", "道具：", "总时长："):
            if field not in block:
                fail(f"视频 {video_id:02d} 缺少字段：{field}")
        props = prop_value(block)
        if props is None or not props:
            fail(f"视频 {video_id:02d} 的道具栏不能为空")
        elif any(marker in props for marker in PROP_ACTION_MARKERS) or re.search(r"[。！？；]", props):
            fail(f"视频 {video_id:02d} 的道具栏只能写道具名称，不能写动作、用途或镜头说明：{props}")
        if not re.search(r"^←承上", block, re.M):
            fail(f"视频 {video_id:02d} 缺少承上句")
        elif index > 0:
            carry_line = next((line for line in block.splitlines() if line.startswith("←承上")), "")
            if any(phrase in carry_line for phrase in GENERIC_CONTINUITY_PHRASES):
                fail(f"视频 {video_id:02d} 的承上句缺少人物姿态、道具归属或空间位置等具体状态")
        if index < len(video_matches) - 1:
            if not re.search(r"^←衔接至视频编号\d{2}", block, re.M):
                fail(f"视频 {video_id:02d} 缺少衔接句")
        elif re.search(r"^←衔接至", block, re.M):
            fail(f"最后一个视频 {video_id:02d} 不应额外添加衔接句")

        shot_rows = []
        block_shots: list[dict] = []
        refs = source_refs(block, video_id)
        if re.search(r"^镜头来源：", block, re.M):
            mapped_blocks += 1
        for line in block.splitlines():
            m = SHOT_RE.match(line)
            if m:
                cells = [cell.strip() for cell in re.split(r"(?<!\\)\|", line)]
                # Leading and trailing pipes leave empty cells at both ends.
                if len(cells) != 7:
                    fail(f"视频 {video_id:02d} 镜头行必须有 5 个内容列：{line}")
                    continue
                visual = cells[4]
                sound = cells[5]
                for label, value in (("画面与动作", visual), ("对白 / 音效", sound)):
                    if not value or value in {"动作", "对白/音效", "<动作>", "<对白/音效>"} or value.startswith("<") or value.startswith("[待补"):
                        fail(f"视频 {video_id:02d} 镜头 {m.group(1)} 的 {label} 为空或仍是占位符")
                local_id = int(m.group(1))
                duration = float(m.group(2))
                global_id, role = refs.get(local_id, (f"S{len(all_shots) + len(block_shots) + 1:03d}", "主体"))
                shot_rows.append((local_id, duration))
                block_shots.append({
                    "video": video_id, "local_id": local_id, "duration": duration,
                    "global_id": global_id, "role": role, "spec": cells[3],
                    "visual": visual, "sound": sound, "line": line
                })
        if not shot_rows:
            fail(f"视频 {video_id:02d} 至少需要一个有效镜头")
            continue
        if len(shot_rows) != expected_shots:
            fail(f"视频 {video_id:02d} 在{video_duration}秒模式必须固定{expected_shots}镜，实际{len(shot_rows)}镜")
        if refs and set(refs) != {shot_id for shot_id, _ in shot_rows}:
            fail(f"视频 {video_id:02d} 镜头来源必须与局部镜号逐一对应")

        if limited_roles:
            for role in limited_roles:
                role_actions = []
                for line in block.splitlines():
                    if not line.startswith("|") or line.startswith("| 镜号") or "---" in line:
                        continue
                    cells = [cell.strip() for cell in re.split(r"(?<!\\)\|", line)]
                    if len(cells) == 7 and role in cells[4]:
                        role_actions.append(cells[4])
                for action in role_actions:
                    for marker in ACTION_LIMIT_MARKERS:
                        if contains_forbidden_action(action, marker):
                            fail(f"视频 {video_id:02d} 安排行动受限角色“{role}”执行禁止动作：{action}")
        shot_ids = [shot_id for shot_id, _ in shot_rows]
        if shot_ids != list(range(1, len(shot_ids) + 1)):
            fail(f"视频 {video_id:02d} 镜号必须从01连续递增，实际为 {shot_ids}")
        durations = [duration for _, duration in shot_rows]
        if any(not math.isfinite(duration) or duration <= 0 for duration in durations):
            fail(f"视频 {video_id:02d} 镜头时长必须为有限正数：{durations}")
        for local_id, duration in shot_rows:
            if math.isfinite(duration) and not 2 <= duration <= 4:
                fail(f"视频 {video_id:02d} 镜头 {local_id:02d} 时长必须在2–4秒内，实际为{duration:g}秒")
        total_match = TOTAL_RE.search(block)
        if not total_match:
            fail(f"视频 {video_id:02d} 缺少有效总时长")
        else:
            total_duration = float(total_match.group(1))
            if not math.isfinite(total_duration) or not same_time(total_duration, video_duration):
                fail(f"视频 {video_id:02d} 总时长必须恰好{video_duration}秒，实际为{total_duration:g}秒")
            if not same_time(sum(durations), total_duration):
                fail(f"视频 {video_id:02d} 镜头时长合计 {sum(durations)} 秒，不等于总时长 {total_duration} 秒")

        cut_match = re.search(rf"^剪辑采用：\s*({SECONDS})\s*[–—-]\s*({SECONDS})秒\s*$", block, re.M)
        if "剪辑采用：" in block and not cut_match:
            fail(f"视频 {video_id:02d} 剪辑采用区间格式无效")
        if refs and not cut_match:
            fail(f"视频 {video_id:02d} 记录镜头来源时必须写明剪辑采用区间")
        cut_start, cut_end = (float(cut_match.group(1)), float(cut_match.group(2))) if cut_match else (0, sum(durations))
        boundaries = [0.0]
        for duration in durations:
            boundaries.append(boundaries[-1] + duration)
        if not 0 <= cut_start < cut_end <= boundaries[-1] + 1e-6:
            fail(f"视频 {video_id:02d} 剪辑采用区间必须非空且在实际镜头范围内")
        if not all(any(same_time(value, boundary) for boundary in boundaries) for value in (cut_start, cut_end)):
            fail(f"视频 {video_id:02d} 剪辑采用区间必须对齐完整镜头边界")
        for shot, start, end in zip(block_shots, boundaries, boundaries[1:]):
            expected_role = "前接柄" if end <= cut_start + 1e-6 else "后接柄" if start >= cut_end - 1e-6 else "主体"
            if shot["role"] != expected_role:
                fail(f"视频 {video_id:02d} 镜头 {shot['local_id']:02d} 的来源角色与剪辑采用区间不一致")
        global_numbers = [int(shot["global_id"][1:]) for shot in block_shots]
        if global_numbers != list(range(global_numbers[0], global_numbers[0] + len(global_numbers))):
            fail(f"视频 {video_id:02d} 的全局镜头必须连续按原计划排序，不能重复同镜填时长")
        if not any(shot["role"] == "主体" for shot in block_shots):
            fail(f"视频 {video_id:02d} 不能只有接柄而没有主体剧情")
        all_shots.extend(block_shots)

        if index == len(video_matches) - 1:
            last_visual = next((shot["visual"] for shot in reversed(block_shots) if shot["role"] == "主体"), "")
            if any(phrase in last_visual for phrase in ("主体完成第", "可剪辑落点", "动作落点")):
                fail(f"最后一个视频 {video_id:02d} 的最后一镜没有写出可继承的具体末帧状态")

    if mapped_blocks and mapped_blocks != len(video_matches):
        fail("使用全局镜头来源时，每个视频块都必须记录镜头来源")
    validate_editing(all_shots)
    validate_speech_types(all_shots, requirements)
    if screenplay_mode(requirements):
        validate_screenplay(requirements, all_shots, len(ids), video_duration)
    validate_message_readings(requirements, all_shots)
    validate_visualizability(all_shots)
    validate_character_references(all_shots)
    managed_q = validate_performance_policy(requirements, all_shots)
    validate_q_expression_policy(requirements, all_shots, managed_ids=managed_q)
    validate_source_coverage(requirements, all_shots)
    validate_shot_speech(requirements, all_shots)

    if requirements:
        core_shots = [shot for shot in all_shots if shot["role"] == "主体"]
        shot_text = "\n".join(shot["line"] for shot in core_shots)
        for term in requirements.get("required_shot_terms", []):
            if term not in shot_text:
                fail(f"原文重点未落入镜头表：{term}")
        for role, terms in requirements.get("restricted_role_actions", {}).items():
            if role not in text:
                fail(f"受限角色未出现在分镜中：{role}")
            for line in shot_text.splitlines():
                cells = [cell.strip() for cell in re.split(r"(?<!\\)\|", line)]
                if len(cells) == 7 and role in cells[4] and any(contains_forbidden_action(cells[4], term) for term in terms):
                    fail(f"受限角色“{role}”出现禁止动作：{cells[4]}")

        if video_matches:
            first_block_end = video_matches[1].start() if len(video_matches) > 1 else text.find("## 自检", video_matches[0].start())
            first_block = text[video_matches[0].start():first_block_end if first_block_end >= 0 else len(text)]
            first_carry = next((line for line in first_block.splitlines() if line.startswith("←承上")), "")
            first_shot = core_shots[0]["line"] if core_shots else ""
            last_shot = core_shots[-1]["line"] if core_shots else ""
            for term in requirements.get("incoming_state_terms", []):
                if term not in first_carry and term not in first_shot:
                    fail(f"上一集状态未在本集开场承接：{term}")
            for term in requirements.get("outgoing_state_terms", []):
                if term not in last_shot:
                    fail(f"本集末帧未写出交给下一集的状态：{term}")

    self_check = text[text.find("## 自检") :]
    if requirements:
        for term in requirements.get("required_shot_terms", []):
            if term not in self_check:
                fail(f"自检未提及已要求核对的重点：{term}")
    checked = re.findall(r"^- \[x\] .+", self_check, re.M)
    if len(checked) < 5:
        fail(f"自检至少需要 5 条已勾选条目，实际 {len(checked)} 条")
    for keyword, label in (("剧情重点", "剧情重点"), ("道具", "道具"), ("尾帧", "尾帧")):
        if keyword not in self_check:
            fail(f"自检缺少可核对的{label}执行条目")
    return finish(all_shots)

def finish(shots: list[dict] | None = None) -> int:
    for warning in WARNINGS:
        print(f"WARN: {warning}")
    if ERRORS:
        for error in ERRORS:
            print(f"FAIL: {error}")
        return 1
    print("PASS: storyboard structure, source/adaptation records, required terms and explicit timing budgets; speech estimates need review, performance is unverified")
    if shots:
        core = [shot for shot in shots if shot["role"] == "主体"]
        print(f"INFO: {len(core)} unique core shots, {len(shots)} rendered rows; {sum(shot['duration'] for shot in core):g}s core, {sum(shot['duration'] for shot in shots):g}s including handles")
    return 0

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("path", type=Path)
    parser.add_argument("--video-duration", type=int, choices=(15, 20, 30), default=30, help="片段模式：30秒10镜、20秒7镜或15秒5镜")
    parser.add_argument("--requirements", type=Path, help="JSON: source_text, source_units, shot_sources, timing budgets and continuity requirements")
    args = parser.parse_args()
    requirements = json.loads(args.requirements.read_text(encoding="utf-8")) if args.requirements else None
    raise SystemExit(validate(args.path, requirements, args.video_duration))
