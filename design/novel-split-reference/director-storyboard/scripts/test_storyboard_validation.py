#!/usr/bin/env python3
"""Regression cases for fixed per-video shot counts, source coverage and handles."""
from __future__ import annotations

import contextlib
import copy
import io
import json
import tempfile
import unittest
from pathlib import Path

import validate_chapter_delivery as chapters
import validate_storyboard as storyboard


def fixture(count: int = 10, duration: float = 3) -> tuple[list[dict], dict]:
    shots = []
    units = []
    plans = []
    original = []
    for index in range(1, count + 1):
        speech = f"第{index}步，钥匙留在桌上。"
        action = f"甲在门侧完成第{index}次核对，钥匙留在桌上。"
        shots.append({"duration": duration, "spec": "甲中景", "visual": action, "sound": f"甲：{speech}"})
        original.extend((f"甲：{speech}", f"△{action}"))
        units.extend((
            {"id": f"D{index:03d}", "kind": "dialogue", "speaker": "甲", "text": speech},
            {"id": f"A{index:03d}", "kind": "action", "text": action},
        ))
        plans.append({"shot_id": f"S{index:03d}", "source_ids": [f"D{index:03d}", f"A{index:03d}"], "purpose": f"核对第{index}项并维持钥匙位置", "min_duration_sec": min(2, duration)})
    return shots, {
        "source_text": "\n".join(original), "source_units": units, "shot_sources": plans,
        "required_shot_terms": ["钥匙"], "incoming_state_terms": ["钥匙"], "outgoing_state_terms": ["钥匙"],
    }


def document(shots: list[dict], groups: list[list[tuple[int, str]]], mapped: bool = True) -> str:
    sections = [
        "# 第一章《接镜测试》分镜 v1", "## 项目启动配置",
        "## 五维导演规划", "### 1. 绝对主体与动势", "### 2. 环境场与情绪",
        "### 3. 摄影调度", "### 4. 时间与情绪", "### 5. 美学与声音",
        "## 视觉与连续性锁定", "| 对象 | 固定状态 |", "| --- | --- |", "| 甲 | 站在门侧 |",
        "## 分镜大纲", "| 视频编号 | 段落标题 | 剧情功能 | 五维核心爆点 | 尾帧钩子 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for video, _ in enumerate(groups, 1):
        sections.append(f"| {video:02d} | 核对 | 确认钥匙位置 | 判断 | 下一步 |")
    sections.extend(("## B-ID / G-ID导演节拍封装摘要", "| 视频 | B-ID节拍 | T-EDIT | 主要主体与动作 | 生成建议 | 封装理由与回退 |", "| --- | --- | --- | --- | --- | --- |"))
    for video, group in enumerate(groups, 1):
        total = sum(shots[index - 1]["duration"] for index, _ in group)
        sections.append(f"| {video:02d} | B{video:02d}核对 | {total:g}秒 | 甲核对钥匙 | G{video:02d} LONG {total:g}秒 | 相邻核对；回退 B{video:02d} STANDARD |")
    for video, group in enumerate(groups, 1):
        total = sum(shots[index - 1]["duration"] for index, _ in group)
        before = sum(shots[index - 1]["duration"] for index, role in group if role == "前接柄")
        core = sum(shots[index - 1]["duration"] for index, role in group if role == "主体")
        sections.extend((f"## 视频编号{video:02d}｜核对", "←承上上一段：甲站在门侧，钥匙留在桌上。", "场景：门侧", "人物：甲", "道具：钥匙", f"总时长：{total:g}秒"))
        if mapped:
            sections.extend((f"剪辑采用：{before:g}–{before + core:g}秒", "镜头来源：" + "；".join(f"{local:02d}=S{index:03d}/{role}" for local, (index, role) in enumerate(group, 1))))
        sections.extend(("| 镜号 | 时长 | 景别 / 机位 / 运动 | 画面与动作 | 对白 / 音效 |", "| --- | --- | --- | --- | --- |"))
        for local, (index, _) in enumerate(group, 1):
            shot = shots[index - 1]
            sections.append(f"| {local:02d} | {shot['duration']:g}秒 | {shot['spec']} | {shot['visual']} | {shot['sound']} |")
        if video < len(groups):
            sections.append(f"←衔接至视频编号{video + 1:02d}：钥匙留在桌上，甲继续核对。")
    sections.extend(("## 自检", "- [x] 剧情重点：钥匙已落镜", "- [x] 道具归属连续", "- [x] 尾帧钥匙留在桌上", "- [x] 主体顺序检查", "- [x] 实际时长和剪辑采用检查"))
    return "\n".join(sections) + "\n"


CORE_30 = [[(index, "主体") for index in range(1, 11)]]
CORE_20 = [[(index, "主体") for index in range(1, 8)]]
CORE_15 = [[(index, "主体") for index in range(1, 6)]]
HANDLED_15 = [
    [(1, "主体"), (2, "主体"), (3, "后接柄")],
    [(2, "前接柄"), (3, "主体"), (4, "主体")],
]

def screenplay_fixture(count: int = 10, requested: int | str = "unlimited") -> tuple[list[dict], dict]:
    shots, requirements = fixture(count)
    requirements.update(source_mode="screenplay", requested_segment_count=requested)
    for unit in requirements["source_units"]:
        if unit["kind"] == "dialogue":
            unit.update(preserve_verbatim=True, disposition="retain")
    return shots, requirements

def long_screenplay_fixture() -> tuple[list[dict], dict]:
    shots, requirements = screenplay_fixture()
    speeches = [unit["text"] for unit in requirements["source_units"] if unit["kind"] == "dialogue"]
    actions = [unit for unit in requirements["source_units"] if unit["kind"] == "action"]
    speech = "".join(speeches)
    requirements["source_text"] = "甲：“" + speech + "”\n" + "\n".join("△" + unit["text"] for unit in actions)
    requirements["source_units"] = [{"id": "D001", "kind": "dialogue", "speaker": "甲", "text": speech, "preserve_verbatim": True, "disposition": "retain"}] + actions
    for plan in requirements["shot_sources"]:
        plan["source_ids"][0] = "D001"
    return shots, requirements


class StoryboardValidationTests(unittest.TestCase):
    def check(self, text: str, requirements: dict | None, ceiling: int = 30) -> tuple[int, str]:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "第一章-分镜-v1.md"
            path.write_text(text, encoding="utf-8")
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                status = storyboard.validate(path, requirements, ceiling)
            return status, output.getvalue()

    def test_screenplay_joint_speakers_remain_one_source_event(self):
        for separator in ('、', '，', ',', '/', '／', '&', '＆', '+', '＋'):
            for mode in ('', 'OS', 'VO'):
                with self.subTest(separator=separator, mode=mode):
                    storyboard.ERRORS.clear()
                    group = separator.join(('白薰', '李若曦', 'John Smith'))
                    source = f'**{group}（齐声，惊讶）{mode}**: “什么忙？！”'
                    self.assertEqual(storyboard.screenplay_source_turns(source), [
                        (group.replace(' ', '') + mode, '什么忙？！')
                    ])
                    self.assertEqual(storyboard.ERRORS, [])

    def test_screenplay_joint_speakers_require_each_name(self):
        for label in ('甲、', '、乙', '甲、、乙', '甲、[乙]', '甲、（齐声）'):
            with self.subTest(label=label):
                storyboard.ERRORS.clear()
                self.assertEqual(storyboard.screenplay_source_turns(label + '：别走！'), [])
                self.assertTrue(any('说话人无法识别' in error for error in storyboard.ERRORS))

    def test_screenplay_joint_speakers_validate_without_dropping_or_repeating_a_voice(self):
        shots, requirements = screenplay_fixture()
        unit = requirements['source_units'][0]
        original = '甲：' + unit['text']
        unit.update(speaker='白薰、李若曦', text='什么忙？')
        requirements['source_text'] = '\n'.join(['△白雨看向手机。'] * 47) + '\n' + requirements['source_text'].replace(original, '白薰、李若曦（齐声）："什么忙？"')
        shots[0]['sound'] = '白薰、李若曦（齐声）："什么忙？"'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        for sound in ('白薰："什么忙？"', '白薰："什么忙？"<br>李若曦："什么忙？"'):
            with self.subTest(sound=sound):
                shots[0]['sound'] = sound
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn('台词逐字/说话人/OS/VO/顺序校验失败', output)

    def test_screenplay_exact_dialogue_and_existing_novel_adaptation_are_independent(self):
        shots, requirements = screenplay_fixture()
        self.assertEqual(self.check(document(shots, CORE_30), requirements)[0], 0)
        for mode in ("novel", "screenplay"):
            with self.subTest(mode=mode):
                requirements["source_mode"] = mode
                unit = requirements["source_units"][0]
                unit.update(preserve_verbatim=False, adapted_text="钥匙在桌上。", edit_reason="合并重复确认")
                shots[0]["sound"] = "甲：钥匙在桌上。"
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 0 if mode == "novel" else 1, output)

    def test_screenplay_adapted_mode_accepts_grounded_rewriting_and_preserves_designated_lines(self):
        shots, requirements = screenplay_fixture()
        requirements['screenplay_dialogue_mode'] = 'adapted'
        unit = requirements['source_units'][0]
        unit.update(preserve_verbatim=False, adapted_text='钥匙在桌上。', edit_reason='合并重复确认，保留钥匙位置')
        shots[0]['sound'] = '甲：“钥匙在桌上。”'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        unit['preserve_verbatim'] = True
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn('已逐字锁定', output)

    def test_screenplay_adapted_mode_can_turn_source_psychology_into_dialogue_or_os(self):
        for voice_kind, suffix in (('dialogue', ''), ('os', 'OS')):
            with self.subTest(kind=voice_kind):
                shots, requirements = screenplay_fixture()
                requirements['screenplay_dialogue_mode'] = 'adapted'
                action = requirements['source_units'][1]
                original = action['text']
                action['text'] = '甲担心钥匙被拿走，低头看向桌面。'
                requirements['source_text'] = requirements['source_text'].replace(original, action['text'])
                action.update(adapted_kind=voice_kind, adapted_speaker='甲', adapted_text='钥匙还在吧？', edit_reason='将原文对钥匙的担忧转为甲当时的心理或确认问话')
                shots[0]['sound'] += f'<br>甲{suffix}：“钥匙还在吧？”'
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 0, output)
                del action['edit_reason']
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn('改编缺少edit_reason', output)

    def test_screenplay_adapted_mode_allows_visualization_but_requires_shot_evidence(self):
        shots, requirements = screenplay_fixture()
        requirements['screenplay_dialogue_mode'] = 'adapted'
        unit = requirements['source_units'][0]
        unit.update(preserve_verbatim=False, disposition='visualize', adapted_text='', edit_reason='钥匙在桌上由甲看向桌面及钥匙位置交付')
        shots[0]['sound'] = '环境声：钥匙轻响。'
        self.assertEqual(self.check(document(shots, CORE_30), requirements)[0], 0)
        requirements['shot_sources'][0]['source_ids'].remove(unit['id'])
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn('未落入主体镜头', output)

    def test_screenplay_adapted_mode_rejects_unrecorded_speech_and_fabricated_sources(self):
        shots, requirements = screenplay_fixture()
        requirements['screenplay_dialogue_mode'] = 'adapted'
        shots[0]['sound'] += '<br>甲OS：“钱已经到账了。”'
        self.assertEqual(self.check(document(shots, CORE_30), requirements)[0], 1)
        unit = {'id': 'X001', 'kind': 'action', 'text': '凭空新增的转账结果。', 'adapted_text': '钱已经到账了。', 'adapted_kind': 'os', 'adapted_speaker': '甲', 'edit_reason': '转成OS'}
        requirements['source_units'].insert(2, unit)
        requirements['shot_sources'][0]['source_ids'].append('X001')
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn('内容不在输入原文中', output)

    def test_screenplay_adapted_mode_budgets_adopted_speech_instead_of_the_original_length(self):
        shots, requirements = long_screenplay_fixture()
        requirements['screenplay_dialogue_mode'] = 'adapted'
        requirements['source_units'][0].update(preserve_verbatim=False, adapted_text='钥匙在桌上。', edit_reason='合并十次同功能确认')
        shots = shots[:5]
        shots[0]['sound'] = '甲：“钥匙在桌上。”'
        for shot in shots[1:]:
            shot['sound'] = '环境声：钥匙轻响。'
        requirements['source_units'] = requirements['source_units'][:6]
        requirements['shot_sources'] = requirements['shot_sources'][:5]
        status, output = self.check(document(shots, CORE_15), requirements, 15)
        self.assertEqual(status, 0, output)
        self.assertNotIn('至少需要2个片段', output)

    def test_screenplay_dialogue_mode_rejects_unknown_values(self):
        shots, requirements = screenplay_fixture()
        requirements['screenplay_dialogue_mode'] = 'unknown'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn('screenplay_dialogue_mode只能', output)

    def test_screenplay_long_turn_spans_two_fixed_fifteen_second_segments(self):
        shots, requirements = long_screenplay_fixture()
        groups = [[(i, "主体") for i in range(1, 6)], [(i, "主体") for i in range(6, 11)]]
        status, output = self.check(document(shots, groups, mapped=False), requirements, 15)
        self.assertEqual(status, 0, output)
        self.assertIn("30s core", output)
        status, output = self.check(document(shots[:5], CORE_15, mapped=False), requirements, 15)
        self.assertEqual(status, 1, output)
        self.assertIn("至少需要2个片段", output)

    def test_screenplay_rejects_missing_changed_added_reordered_or_deduplicated_dialogue(self):
        mutations = (
            lambda s: s[0].update(sound="环境声：钥匙轻响。"),
            lambda s: s[0].update(sound=s[0]["sound"].replace("钥匙", "门锁")),
            lambda s: s[0].update(sound=s[0]["sound"].replace("。", "！")),
            lambda s: s[0].update(sound=s[0]["sound"] + "等等。"),
            lambda s: s[0].update(sound=s[1]["sound"]),
            lambda s: s[0].update(sound=s[0]["sound"].replace("甲：", "乙：")),
            lambda s: s[0].update(sound=s[0]["sound"].replace("甲：", "甲OS：")),
        )
        for index, mutate in enumerate(mutations):
            with self.subTest(index=index):
                shots, requirements = screenplay_fixture()
                mutate(shots)
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn("台词逐字/说话人/OS/VO/顺序校验失败", output)

    def test_screenplay_preserves_repeated_turns_and_rejects_appendix_substitution(self):
        shots, requirements = screenplay_fixture()
        unit = requirements["source_units"][2]
        old = unit["text"]
        unit["text"] = requirements["source_units"][0]["text"]
        requirements["source_text"] = requirements["source_text"].replace(old, unit["text"])
        shots[1]["sound"] = shots[0]["sound"]
        self.assertEqual(self.check(document(shots, CORE_30), requirements)[0], 0)
        shots[1]["sound"] = "环境声：钥匙轻响。"
        text = document(shots, CORE_30) + "\n## 原文保留\n" + requirements["source_text"]
        status, output = self.check(text, requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("附录不能代替", output)

    def test_screenplay_cannot_hide_original_dialogue_by_deleting_or_reclassifying_ledger(self):
        for strategy in ("delete", "action", "omit", "visualize", "merge", "unlock"):
            with self.subTest(strategy=strategy):
                shots, requirements = screenplay_fixture()
                unit = requirements["source_units"][0]
                if strategy == "delete":
                    requirements["source_units"].pop(0)
                    requirements["shot_sources"][0]["source_ids"].remove("D001")
                elif strategy == "action":
                    unit["kind"] = "action"
                elif strategy == "unlock":
                    unit["preserve_verbatim"] = False
                else:
                    unit.update(disposition=strategy, edit_reason="已由动作替代")
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)

    def test_screenplay_preserves_os_vo_and_existing_narration(self):
        shots, requirements = screenplay_fixture()
        for index, label, kind, speaker in ((0, "甲OS", "os", "甲"), (1, "甲VO", "vo", "甲"), (2, "旁白", "narration", "旁白")):
            unit = requirements["source_units"][index * 2]
            words = unit["text"]
            requirements["source_text"] = requirements["source_text"].replace("甲：" + words, label + "：" + words)
            unit.update(kind=kind, speaker=speaker)
            shots[index]["sound"] = label + '：“' + words + '”'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        shots[1]["sound"] = shots[1]["sound"].replace("甲VO", "甲OS")
        self.assertEqual(self.check(document(shots, CORE_30), requirements)[0], 1)

    def test_screenplay_multiple_voices_and_sound_effects_in_one_cell(self):
        shots, requirements = screenplay_fixture()
        words = requirements["source_units"][0]["text"]
        requirements["source_text"] = requirements["source_text"].replace("甲：" + words, "甲：" + words + "\n乙：等等！", 1)
        requirements["source_units"].insert(1, {"id": "D011", "kind": "dialogue", "speaker": "乙", "text": "等等！", "preserve_verbatim": True})
        requirements["shot_sources"][0]["source_ids"].append("D011")
        shots[0]["sound"] = '甲：“' + words + '”<br>乙：“等等！”<br>环境声：钥匙轻响。'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)

    def test_screenplay_whitespace_and_markdown_escaping_do_not_change_spoken_text(self):
        shots, requirements = screenplay_fixture()
        unit = requirements["source_units"][0]
        speech = '先看A|B；再说“好”。'
        requirements["source_text"] = requirements["source_text"].replace(unit["text"], '“' + speech + '”')
        unit["text"] = speech
        shots[0]["sound"] = '甲：“先看A\\|B； 再说“好”。”'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        shots[0]["sound"] = shots[0]["sound"].replace('“好”', '好')
        self.assertEqual(self.check(document(shots, CORE_30), requirements)[0], 1)

    def test_screenplay_multiline_dialogue_is_not_lost(self):
        shots, requirements = screenplay_fixture()
        unit = requirements["source_units"][0]
        old = unit["text"]
        unit["text"] = "先别走。\n钥匙呢？"
        requirements["source_text"] = requirements["source_text"].replace(old, '“' + unit["text"] + '”')
        shots[0]["sound"] = '甲：“先别走。钥匙呢？”'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)

    def test_screenplay_rejects_ambiguous_source_and_invalid_mode(self):
        for extra in ('\n\n“别走！”', '\n甲/乙：别走！', '\n\n没有标明是动作还是声音。'):
            shots, requirements = screenplay_fixture()
            requirements["source_text"] += extra
            self.assertEqual(self.check(document(shots, CORE_30), requirements)[0], 1)
        shots, requirements = screenplay_fixture()
        requirements["source_mode"] = "unknown"
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("source_mode只能", output)

    def test_screenplay_requested_count_is_fixed_or_unlimited(self):
        shots, requirements = screenplay_fixture()
        for count in (0, -1, True, "1", 1.5, None):
            requirements["requested_segment_count"] = count
            status, output = self.check(document(shots, CORE_30), requirements)
            self.assertEqual(status, 1, output)
            self.assertIn("正整数固定片段数或unlimited", output)
        requirements["requested_segment_count"] = 12
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("固定要求12个片段", output)
        shots, requirements = screenplay_fixture(60, requested=12)
        groups = [[(i, "主体") for i in range(start, start + 5)] for start in range(1, 61, 5)]
        status, output = self.check(document(shots, groups, mapped=False), requirements, 15)
        self.assertEqual(status, 0, output)

    def test_screenplay_fixed_counts_and_unlimited_keep_the_selected_count_contract(self):
        for duration, shot_count in ((15, 5), (20, 7), (30, 10)):
            for mode in ("verbatim", "adapted"):
                for count in (1, 4, 8, 9):
                    with self.subTest(duration=duration, mode=mode, count=count):
                        shots, requirements = screenplay_fixture(count * shot_count)
                        if duration == 20:
                            for index in range(shot_count - 1, len(shots), shot_count):
                                shots[index]["duration"] = 2.5
                                shots[index - shot_count + 1]["duration"] = 2.5
                        requirements["screenplay_dialogue_mode"] = mode
                        groups = [[(i, "主体") for i in range(start, start + shot_count)]
                                  for start in range(1, len(shots) + 1, shot_count)]
                        text = document(shots, groups, mapped=False)
                        status, output = self.check(text, requirements, duration)
                        self.assertEqual(status, 0, output)
                        requirements["requested_segment_count"] = count
                        status, output = self.check(text, requirements, duration)
                        self.assertEqual(status, 0, output)
                        for other in (max(1, count - 1), count + 1):
                            if other == count:
                                continue
                            requirements["requested_segment_count"] = other
                            status, output = self.check(text, requirements, duration)
                            self.assertEqual(status, 1, output)
                            self.assertIn(f"固定要求{other}个片段", output)

    def test_screenplay_automatically_added_segments_must_also_have_outline_and_summary(self):
        shots, requirements = long_screenplay_fixture()
        groups = [[(i, "主体") for i in range(1, 6)], [(i, "主体") for i in range(6, 11)]]
        text = document(shots, groups, mapped=False)
        for needle in ("| 02 | 核对 | 确认钥匙位置 | 判断 | 下一步 |\n", "| 02 | B02核对 | 15秒 | 甲核对钥匙 | G02 LONG 15秒 | 相邻核对；回退 B02 STANDARD |\n"):
            status, output = self.check(text.replace(needle, ""), requirements, 15)
            self.assertEqual(status, 1, output)
            self.assertIn("自动补段后", output)

    def test_screenplay_rejects_cramming_long_dialogue_even_if_all_words_exist(self):
        shots, requirements = long_screenplay_fixture()
        shots[0]["sound"] = '甲：“' + requirements["source_units"][0]["text"] + '”'
        for shot in shots[1:]:
            shot["sound"] = "环境声：钥匙轻响。"
        requirements["speech_chars_per_second"] = 100
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("超出自然语速规划容量", output)

    def test_screenplay_batch_accepts_automatic_expansion_and_rejects_fixed_count_flag(self):
        shots, requirements = long_screenplay_fixture()
        groups = [[(i, "主体") for i in range(1, 6)], [(i, "主体") for i in range(6, 11)]]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "第01章-分镜-v1.md"
            path.write_text(document(shots, groups, mapped=False))
            path.with_suffix(".requirements.json").write_text(json.dumps(requirements, ensure_ascii=False))
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                status = chapters.validate(root, video_duration=15)
            self.assertEqual(status, 0, output.getvalue())
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                status = chapters.validate(root, expected_video_count=1, video_duration=15)
            self.assertEqual(status, 1, output.getvalue())
            self.assertIn("剧本模式不能使用--allow-video-count", output.getvalue())

    def test_novel_unlimited_delivery_accepts_content_driven_counts_and_keeps_duration(self):
        for duration, shot_count in ((15, 5), (20, 7), (30, 10)):
            for video_count in (1, 9):
                with self.subTest(duration=duration, video_count=video_count), tempfile.TemporaryDirectory() as folder:
                    shots, requirements = fixture(video_count * shot_count)
                    if duration == 20:
                        for index in range(shot_count - 1, len(shots), shot_count):
                            shots[index]["duration"] = 2.5
                            shots[index - shot_count + 1]["duration"] = 2.5
                    requirements.update(source_mode="novel", requested_segment_count="unlimited")
                    groups = [[(i, "主体") for i in range(start, start + shot_count)]
                              for start in range(1, len(shots) + 1, shot_count)]
                    root = Path(folder)
                    path = root / "第01章-分镜-v1.md"
                    path.write_text(document(shots, groups, mapped=False), encoding="utf-8")
                    path.with_suffix(".requirements.json").write_text(json.dumps(requirements, ensure_ascii=False), encoding="utf-8")
                    output = io.StringIO()
                    with contextlib.redirect_stdout(output):
                        status = chapters.validate(root, video_duration=duration)
                    self.assertEqual(status, 0, output.getvalue())
                    path.write_text(path.read_text().replace(f"总时长：{duration}秒", "总时长：60秒", 1), encoding="utf-8")
                    with contextlib.redirect_stdout(io.StringIO()):
                        self.assertEqual(chapters.validate(root, video_duration=duration), 1)

    def test_mode_specific_delivery_supports_thirty_twenty_and_fifteen(self):
        shots, requirements = fixture(10)
        status, output = self.check(document(shots, CORE_30), requirements, 30)
        self.assertEqual(status, 0, output)
        self.assertIn("10 unique core shots", output)
        self.assertIn("30s core", output)

        shots, requirements = fixture(7)
        shots[-1]["duration"] = 2
        status, output = self.check(document(shots, CORE_20), requirements, 20)
        self.assertEqual(status, 0, output)
        self.assertIn("7 unique core shots", output)
        self.assertIn("20s core", output)

        shots, requirements = fixture(5)
        status, output = self.check(document(shots, CORE_15), requirements, 15)
        self.assertEqual(status, 0, output)
        self.assertIn("5 unique core shots", output)
        self.assertIn("15s core", output)

    def test_fifteen_second_mode_keeps_its_own_shot_count_and_duration(self):
        shots, requirements = fixture(5, 2)
        status, output = self.check(document(shots, CORE_15), requirements, 15)
        self.assertEqual(status, 1, output)
        self.assertIn("总时长必须恰好15秒", output)

        shots, requirements = fixture(10, 3)
        status, output = self.check(document(shots, CORE_30), requirements, 15)
        self.assertEqual(status, 1, output)
        self.assertIn("必须固定5镜", output)

    def test_twenty_second_mode_keeps_seven_shots_and_exact_total(self):
        shots, requirements = fixture(7)
        status, output = self.check(document(shots, CORE_20), requirements, 20)
        self.assertEqual(status, 1, output)
        self.assertIn("总时长必须恰好20秒", output)
        for count, groups in ((5, CORE_15), (10, CORE_30)):
            shots, requirements = fixture(count)
            status, output = self.check(document(shots, groups), requirements, 20)
            self.assertEqual(status, 1, output)
            self.assertIn("必须固定7镜", output)

    def test_screenplay_twenty_second_delivery_keeps_seven_shots_in_both_modes(self):
        for mode in ("verbatim", "adapted"):
            with self.subTest(mode=mode):
                shots, requirements = screenplay_fixture(7, requested=1)
                requirements["screenplay_dialogue_mode"] = mode
                shots[-1]["duration"] = 2
                status, output = self.check(document(shots, CORE_20, mapped=False), requirements, 20)
                self.assertEqual(status, 0, output)

    def test_more_than_ten_shots_and_fractional_short_tail(self):
        shots, requirements = fixture(11, 2.5)
        status, output = self.check(document(shots, [[(index, "主体") for index in range(1, 12)]]), requirements, 30)
        self.assertEqual(status, 1)
        self.assertIn("必须固定10镜", output)

    def test_public_document_hides_internal_edit_metadata(self):
        shots, requirements = fixture()
        text = document(shots, CORE_30, mapped=False)
        self.assertNotIn("剪辑采用：", text)
        self.assertNotIn("镜头来源：", text)
        status, output = self.check(text, requirements, 30)
        self.assertEqual(status, 0, output)

    def test_output_rejects_narration_and_commentary_labels(self):
        for label in ("旁白", "旁白（低沉）", "解说", "叙述者", "Narrator", "Narration"):
            with self.subTest(label=label):
                shots, requirements = fixture()
                shots[0]["sound"] = f'{label}：“第1步，钥匙留在桌上。”'
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn("出现旁白或解说", output)

    def test_dialogue_os_and_offscreen_dialogue_are_accepted(self):
        for label in ("甲", "甲OS", "甲（画外对话）"):
            with self.subTest(label=label):
                shots, requirements = fixture()
                shots[0]["sound"] = f'{label}：“第1步，钥匙留在桌上。”；钥匙轻响。'
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 0, output)

    def test_q_expression_policy_accepts_one_low_risk_reaction(self):
        shots, requirements = fixture()
        shots[0]["visual"] += "；Q版表情expression-2-2细节落在尴尬反应的一拍。"
        requirements["q_expression_policy"] = {
            "requested": True,
            "scene_tone": {"01": "轻喜剧反差"},
            "video_cap": 1,
            "chapter_cap": 1,
            "shots": [{
                "shot_id": "S001", "video": "01", "local_shot": "01", "b_id": "B01",
                "expression_id": "expression-2-2", "tone_class": "comic_relief",
                "reason": "误会解除后的短促尴尬反应",
                "fallback_reason": "若主情绪变严肃则回退普通近景反应",
            }],
        }
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)

    def test_q_expression_policy_allows_zero_when_all_tones_are_serious(self):
        shots, requirements = fixture()
        requirements["q_expression_policy"] = {
            "requested": True,
            "scene_tone": {"01": "严肃对峙"},
            "video_cap": 1,
            "chapter_cap": 1,
            "shots": [],
        }
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)

    def test_q_expression_policy_rejects_serious_tone_class(self):
        shots, requirements = fixture()
        shots[0]["visual"] += "；Q版表情expression-2-4细节。"
        requirements["q_expression_policy"] = {
            "requested": True, "scene_tone": {"01": "真实恐惧"},
            "video_cap": 1, "chapter_cap": 1,
            "shots": [{
                "shot_id": "S001", "video": "01", "local_shot": "01", "b_id": "B01",
                "expression_id": "expression-2-4", "tone_class": "fear",
                "reason": "被危险吓到", "fallback_reason": "回退普通恐惧近景",
            }],
        }
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("tone_class", output)
        self.assertIn("回退STANDARD", output)

    def test_q_expression_policy_rejects_frequency_overuse(self):
        shots, requirements = fixture()
        for index in (0, 1):
            shots[index]["visual"] += f"；Q版表情expression-2-{index + 1}细节。"
        requirements["q_expression_policy"] = {
            "requested": True, "scene_tone": {"01": "轻喜剧反差"},
            "video_cap": 1, "chapter_cap": 1,
            "shots": [
                {"shot_id": "S001", "video": "01", "local_shot": "01", "b_id": "B01", "expression_id": "expression-2-1", "tone_class": "comic_relief", "reason": "笑点一", "fallback_reason": "回退普通反应"},
                {"shot_id": "S002", "video": "01", "local_shot": "02", "b_id": "B02", "expression_id": "expression-2-2", "tone_class": "comic_relief", "reason": "笑点二", "fallback_reason": "回退普通反应"},
            ],
        }
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("超过整章上限", output)
        self.assertIn("不能相邻", output)

    def test_character_can_mention_narration_in_dialogue(self):
        shots, requirements = fixture()
        speech = "别念旁白，钥匙在桌上。"
        requirements["source_text"] = requirements["source_text"].replace(requirements["source_units"][0]["text"], speech)
        requirements["source_units"][0]["text"] = speech
        shots[0]["sound"] = f'甲：“{speech}”'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)

    def performance_fixture(self, style="normal", duration=3, offset=0):
        shots, requirements = fixture()
        if style == "normal":
            shots[0]["visual"] += "甲抬眼望向门口，呼吸一顿，握钥匙的手指收紧，再接本镜实际台词。"
            requirements["performance_policy"] = {
                "version": 2, "default_style": "normal",
                "shots": [{"shot_id": "S001", "style": "normal", "duration_sec": duration}],
            }
            return shots, requirements
        if style == "rubber":
            points = [offset, offset + 0.5, offset + 1.5, offset + 2]
            labels = ["平静", "爆发", "定格"]
            control = "真人实拍底子+橡皮管动画变形+超现实漫画+短视频鬼畜，挤压拉伸，比例崩坏，荒诞搞笑；人物为甲，正面对镜头，近景面部特写；口型与台词/音效同步，动作表情随情绪同步递进，搭配漫画式视觉特效与镜头运镜，画面高清精细。负面限制：不要普通微表情，不要写实克制，不要恐怖畸形，不要血腥。"
            actions = ["甲平静看向门侧的钥匙。", "甲眼珠弹出、下巴拉长，身体后仰；速度线爆发，口型与本镜台词同步。", "镜头剧烈晃动后定格，甲保留荒诞变形余韵。"]
        else:
            points = [offset, offset + duration * 0.2, offset + duration * 0.6, offset + duration]
            labels = ["起势反应", "夸张爆发", "收束恢复"]
            control = f"传统3D动画电影风格，动漫写实融合，极致卡通夸张拉伸形变，口型与台词完全同步，动作表情随台词语气同步递进；人物为甲，角色外观、服装、发型完全以已确认参考图为准，不额外描述；门侧背景，中景构图完整呈现上半身动作，{duration:g}秒流畅关键帧动画，自带布料动力学与发丝动态，动作顿挫有力，夸张形变过渡丝滑，搭配漫画式视觉特效与镜头运镜，画面高清精细。"
            actions = ["甲眼神变亮，嘴角抿紧，已有衣料与发丝轻晃。", "甲目光锐利直视钥匙，金色光芒与放射线爆开；镜头推进，口型与本镜台词同步。", "光芒收拢，甲握拳，镜头拉回，钥匙仍留在桌上。"]
        item = {
            "shot_id": "S001", "style": style, "expression_id": "emotion-33",
            "duration_sec": duration,
            "phases": [{"start_sec": points[index], "end_sec": points[index + 1]} for index in range(3)],
        }
        if style == "disney":
            control += "迪士尼Q版只有头部/面部切换，身体大小、比例、服装与写实风格保持不变。"
            actions[1] += "只有头部/面部瞬间切换为迪士尼3D动画式夸张表情，头部微微放大，保留甲的辨识度。"
            actions[2] += "头部恢复参考图原图风格与正常比例，身体始终不变。"
            item.update(b_id="B01", deformation_scope="head_face", restore_head=True, body_proportions_unchanged=True, body_style_unchanged=True)
        shots[0]["visual"] += "；总控层：" + control + "<br>" + "<br>".join(
            f"{points[index]:g}–{points[index + 1]:g}秒{label}：{actions[index]}"
            for index, label in enumerate(labels)
        )
        requirements["performance_policy"] = {"version": 2, "default_style": style, "shots": [item]}
        if style == "disney":
            requirements["performance_policy"].update(video_cap=1, chapter_cap=1)
        return shots, requirements

    def test_natural_and_selected_animation_versions_fit_their_shots(self):
        for style, duration, offset in (("normal", 3, 0), ("normal", 2, 1), ("disney", 3, 0), ("rubber", 2, 0.5)):
            with self.subTest(style=style, duration=duration, offset=offset):
                shots, requirements = self.performance_fixture(style, duration, offset)
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 0, output)

    def test_normal_acting_needs_no_animation_control_emotion_id_or_phases(self):
        for record in ("omitted", "empty", "minimal"):
            with self.subTest(record=record):
                shots, requirements = self.performance_fixture()
                if record == "omitted":
                    del requirements["performance_policy"]
                elif record == "empty":
                    requirements["performance_policy"]["shots"] = []
                else:
                    del requirements["performance_policy"]["shots"][0]["duration_sec"]
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 0, output)

    def test_normal_acting_rejects_source_animation_template_injection(self):
        for mechanism in ("总控层：传统3D动画电影风格。", "弹簧眼球从眼眶弹出。", "进入橡皮管动画变形。", "进入迪士尼Q版。"):
            for registered in (True, False):
                with self.subTest(mechanism=mechanism, registered=registered):
                    shots, requirements = self.performance_fixture()
                    shots[0]["visual"] += mechanism
                    if not registered:
                        requirements["performance_policy"]["shots"] = []
                    status, output = self.check(document(shots, CORE_30), requirements)
                    self.assertEqual(status, 1, output)
                    self.assertIn("应为自然表演", output)

    def test_normal_acting_preserves_existing_art_style_and_grounded_scene_effects(self):
        for art in ("实拍", "2D", "3D"):
            with self.subTest(art=art):
                shots, requirements = self.performance_fixture()
                shots[0]["visual"] += f"沿用已确认的{art}画风与正常角色比例；门边已有灯光照亮甲的侧脸。"
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 0, output)

    def test_performance_rejects_five_seconds_and_overrunning_shorter_shots(self):
        for duration, expected in ((5, "不能超过4秒"), (4, "超出本镜")):
            with self.subTest(duration=duration):
                shots, requirements = self.performance_fixture(duration=duration)
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn(expected, output)

    def test_four_second_performance_fits_both_segment_modes(self):
        for groups, ceiling in ((CORE_15, 15), (CORE_30, 30)):
            for style in ("normal", "disney"):
                with self.subTest(ceiling=ceiling, style=style):
                    shots, requirements = self.performance_fixture(style, duration=4)
                    shots[0]["duration"] = 4
                    shots[1]["duration"] = 2
                    if ceiling == 15:
                        requirements["source_units"] = requirements["source_units"][:10]
                        requirements["shot_sources"] = requirements["shot_sources"][:5]
                        requirements["source_text"] = "\n".join(requirements["source_text"].splitlines()[:10])
                    status, output = self.check(document(shots, groups), requirements, ceiling)
                    self.assertEqual(status, 0, output)

    def test_full_performance_cannot_bypass_timing_checks_by_omitting_ledger(self):
        for missing in ("policy", "shot"):
            with self.subTest(missing=missing):
                shots, requirements = self.performance_fixture("disney")
                if missing == "policy":
                    del requirements["performance_policy"]
                else:
                    requirements["performance_policy"]["shots"] = []
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn("performance_policy", output)

    def test_performance_ledger_cannot_hide_missing_or_different_written_phases(self):
        for old, new in (("0.6–1.8秒夸张爆发：", "0.6–2秒夸张爆发："), ("1.8–3秒收束恢复：", "恢复：")):
            with self.subTest(new=new):
                shots, requirements = self.performance_fixture("disney")
                shots[0]["visual"] = shots[0]["visual"].replace(old, new)
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn("正文三段时间轴", output)

    def test_disney_keeps_body_and_restores_head_with_restored_quota(self):
        shots, requirements = self.performance_fixture("disney")
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        for field in ("restore_head", "body_proportions_unchanged", "body_style_unchanged"):
            with self.subTest(field=field):
                invalid = copy.deepcopy(requirements)
                invalid["performance_policy"]["shots"][0][field] = False
                status, output = self.check(document(shots, CORE_30), invalid)
                self.assertEqual(status, 1, output)
                self.assertIn(field, output)

    def test_disney_quota_rejects_video_event_chapter_and_adjacency_overuse(self):
        shots, requirements = self.performance_fixture("disney")
        second = copy.deepcopy(requirements["performance_policy"]["shots"][0])
        second["shot_id"] = "S002"
        requirements["performance_policy"]["shots"].append(second)
        shots[1]["visual"] = shots[0]["visual"]
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        for evidence in ("超过整章上限", "超过1个", "同一B-ID", "不能相邻"):
            self.assertIn(evidence, output)

    def test_disney_quota_accepts_spaced_reactions_in_different_videos(self):
        shots, requirements = fixture(20)
        q_shots, q_requirements = self.performance_fixture("disney")
        policy = copy.deepcopy(q_requirements["performance_policy"])
        policy.update(chapter_cap=2, shots=[])
        for index, b_id in ((0, "B01"), (10, "B02")):
            shots[index]["visual"] += "；总控层：" + q_shots[0]["visual"].split("；总控层：", 1)[1]
            item = copy.deepcopy(q_requirements["performance_policy"]["shots"][0])
            item.update(shot_id=f"S{index + 1:03d}", b_id=b_id)
            policy["shots"].append(item)
        requirements["performance_policy"] = policy
        groups = [[(index, "主体") for index in range(1, 11)], [(index, "主体") for index in range(11, 21)]]
        status, output = self.check(document(shots, groups), requirements)
        self.assertEqual(status, 0, output)
        # One reaction per video still cannot touch across a video boundary.
        shots[9]["visual"] = shots[0]["visual"]
        shots[0]["visual"] = fixture(20)[0][0]["visual"]
        policy["shots"][0]["shot_id"] = "S010"
        status, output = self.check(document(shots, groups), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("相邻视频的尾镜与首镜", output)

    def test_disney_quota_cannot_be_disabled_or_inflated(self):
        for field, value in (("video_cap", 2), ("video_cap", True), ("chapter_cap", 2), ("chapter_cap", 0)):
            with self.subTest(field=field, value=value):
                shots, requirements = self.performance_fixture("disney")
                requirements["performance_policy"][field] = value
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn(field, output)

    def test_rubber_uses_exact_two_seconds_and_cannot_merge_q_style(self):
        shots, requirements = self.performance_fixture("rubber", duration=3)
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("duration_sec不一致", output)
        shots, requirements = self.performance_fixture("rubber", duration=2)
        shots[0]["visual"] += "；同时全身变成Q版。"
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("不能叠加版本", output)

    def test_performance_rejects_gaps_duplicates_and_nonfinite_phase_values(self):
        for change in ("gap", "duplicate", "nan", "boolean", "missing_phase", "invalid_style"):
            with self.subTest(change=change):
                shots, requirements = self.performance_fixture("disney")
                policy = requirements["performance_policy"]
                item = policy["shots"][0]
                if change == "gap":
                    item["phases"][1]["start_sec"] = 0.7
                elif change == "duplicate":
                    policy["shots"].append(copy.deepcopy(item))
                elif change == "nan":
                    item["phases"][1]["end_sec"] = float("nan")
                elif change == "boolean":
                    item["phases"][0]["start_sec"] = False
                elif change == "missing_phase":
                    item["phases"].pop()
                else:
                    item["style"] = []
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)

    def test_input_narration_can_be_visualized_without_a_voice_track(self):
        shots, requirements = fixture()
        narrative = "甲捏紧钥匙，指尖发白。"
        requirements["source_text"] += f"\n旁白：{narrative}"
        requirements["source_units"].append({"id": "N001", "kind": "narration", "text": narrative})
        requirements["shot_sources"][0]["source_ids"].append("N001")
        shots[0]["visual"] += narrative
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        self.assertNotIn(narrative, shots[0]["sound"])

        requirements["shot_sources"][0]["source_ids"].remove("N001")
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("原文来源单元 N001 未落入主体镜头", output)

    def test_each_shot_must_stay_within_two_to_four_seconds(self):
        shots, requirements = fixture(1, 4.5)
        status, output = self.check(document(shots, [[(1, "主体")]]), requirements, 30)
        self.assertEqual(status, 1)
        self.assertIn("时长必须在2–4秒内", output)

    def test_cut_must_follow_whole_shot_boundary(self):
        shots, requirements = fixture()
        status, output = self.check(document(shots, HANDLED_15).replace("0–6秒", "0–5秒"), requirements)
        self.assertEqual(status, 1)
        self.assertIn("完整镜头边界", output)

    def test_duplicate_core_cannot_double_count_content(self):
        shots, requirements = fixture()
        groups = [[(1, "主体"), (2, "主体")], [(2, "主体"), (3, "主体"), (4, "主体")]]
        status, output = self.check(document(shots, groups), requirements)
        self.assertEqual(status, 1)
        self.assertIn("重复作为主体", output)

    def test_handle_requires_adjacent_owner(self):
        shots, requirements = fixture()
        groups = [[(1, "主体"), (2, "后接柄")], [(3, "主体")], [(2, "主体"), (4, "主体")]]
        status, output = self.check(document(shots, groups), requirements)
        self.assertEqual(status, 1)
        self.assertIn("必须来自相邻片段", output)

    def test_handle_cannot_change_action_or_dialogue(self):
        shots, requirements = fixture()
        text = document(shots, HANDLED_15).replace("甲在门侧完成第3次核对", "甲突然拿起新道具", 1)
        status, output = self.check(text, requirements)
        self.assertEqual(status, 1)
        self.assertIn("与相邻主体不一致", output)

    def test_handle_role_must_match_edit_interval(self):
        shots, requirements = fixture()
        status, output = self.check(document(shots, HANDLED_15).replace("03=S003/后接柄", "03=S003/主体"), requirements)
        self.assertEqual(status, 1)
        self.assertIn("来源角色与剪辑采用区间不一致", output)

    def test_same_shot_cannot_repeat_to_fill_a_block(self):
        shots, requirements = fixture(1)
        status, output = self.check(document(shots, [[(1, "主体"), (1, "后接柄"), (1, "后接柄")]]), requirements)
        self.assertEqual(status, 1)
        self.assertIn("不能重复同镜填时长", output)

    def test_unknown_source_and_source_not_in_original_are_rejected(self):
        shots, requirements = fixture()
        bad = copy.deepcopy(requirements)
        bad["shot_sources"][0]["source_ids"] = ["UNKNOWN"]
        bad["source_units"][0]["text"] = "这里出现了原文没有的新人物。"
        status, output = self.check(document(shots, CORE_30), bad, 30)
        self.assertEqual(status, 1)
        self.assertIn("未知原文来源", output)
        self.assertIn("内容不在输入原文", output)

    def test_omitted_dialogue_is_checked_against_original_even_if_ledger_omits_it(self):
        shots, requirements = fixture()
        requirements["source_text"] += "\n甲：还有一件关键的事没有说。"
        status, output = self.check(document(shots, CORE_30), requirements, 30)
        self.assertEqual(status, 1)
        self.assertIn("原文对白未按顺序完整", output)

    def test_missing_speaker_is_rejected(self):
        shots, requirements = fixture()
        shots[0]["sound"] = shots[0]["sound"].replace("甲：", "乙：")
        status, output = self.check(document(shots, CORE_30), requirements, 30)
        self.assertEqual(status, 1)
        self.assertIn("说话人未在对应声音栏保留", output)

    def test_planned_action_needs_enough_time(self):
        shots, requirements = fixture()
        requirements["shot_sources"][0]["min_duration_sec"] = 7
        status, output = self.check(document(shots, HANDLED_15), requirements)
        self.assertEqual(status, 1)
        self.assertIn("低于已登记", output)

    def test_serial_speakers_are_summed_in_estimate_without_failing_structure(self):
        shots, requirements = fixture()
        first_line = "甲：" + requirements["source_units"][0]["text"]
        requirements["source_text"] = requirements["source_text"].replace(first_line, first_line + "\n乙：第二句话。", 1)
        requirements["source_units"].insert(1, {"id": "D011", "kind": "dialogue", "speaker": "乙", "text": "第二句话。"})
        requirements["shot_sources"][0]["source_ids"].append("D011")
        shots[0]["sound"] += "；乙：第二句话。"
        status, output = self.check(document(shots, CORE_30).replace("人物：甲", "人物：甲、乙"), requirements)
        self.assertEqual(status, 0, output)
        self.assertIn("WARN: 视频01镜头01台词文本估算约3.25秒", output)
        self.assertNotIn("FAIL:", output)

    def test_missing_evidence_is_reported_as_unverified(self):
        shots, _ = fixture(5)
        status, output = self.check(document(shots, CORE_15, mapped=False), None, 15)
        self.assertEqual(status, 1, output)
        self.assertIn("WARN:", output)

    def test_invisible_visual_judgment_gets_shootability_review_warning(self):
        shots, requirements = fixture()
        shots[0]["visual"] = "甲脑中闪过过去的危险，正在衡量是否开门。"
        status, output = self.check(document(shots, CORE_30).replace(
            "甲在门侧完成第1次核对，钥匙留在桌上。",
            shots[0]["visual"],
            1,
        ), requirements)
        self.assertEqual(status, 0, output)
        self.assertIn("不可直接拍摄的心理/判断词", output)

    def test_vague_character_reference_fails_visual_check_but_dialogue_is_ignored(self):
        shots, requirements = fixture()
        shots[0]["visual"] = "那个男人抬手按住门把。"
        shots[0]["sound"] += "；甲：那个男人先别走。"
        text = document(shots, CORE_30).replace(
            "甲在门侧完成第1次核对，钥匙留在桌上。",
            shots[0]["visual"],
            1,
        )
        status, output = self.check(text, requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("画面描述使用模糊人物指代", output)

    def test_condensed_dialogue_retains_plot_function_and_passes(self):
        shots, requirements = fixture()
        unit=requirements["source_units"][0]
        unit.update(adapted_text="钥匙在桌上。",edit_reason="删除步骤编号和重复确认，保留钥匙位置。",retain_terms=["钥匙","桌上"])
        shots[0]["sound"]="甲：钥匙在桌上。"
        status, output=self.check(document(shots,CORE_30),requirements)
        self.assertEqual(status,0,output)

    def test_condensing_cannot_remove_required_fact(self):
        shots, requirements=fixture()
        requirements["source_units"][0].update(adapted_text="明白了。",edit_reason="缩短确认。",retain_terms=["五成雇佣费"])
        shots[0]["sound"]="甲：明白了。"
        status,output=self.check(document(shots,CORE_30),requirements)
        self.assertEqual(status,1)
        self.assertIn("必保信息未落镜",output)

    def test_condensing_requires_a_reason_and_the_actual_planned_line(self):
        shots, requirements=fixture()
        requirements["source_units"][0]["adapted_text"]="钥匙在桌上。"
        status,output=self.check(document(shots,CORE_30),requirements)
        self.assertEqual(status,1)
        self.assertIn("缺少edit_reason",output)
        self.assertIn("计划台词未进入",output)

    def test_redundant_line_can_be_omitted_with_explicit_reason(self):
        shots,requirements=fixture()
        requirements["source_units"][0].update(adapted_text="",edit_reason="钥匙位置已由本镜画面表达，删除重复确认。",retain_terms=["钥匙"])
        shots[0]["sound"]="衣料摩擦。"
        status,output=self.check(document(shots,CORE_30),requirements)
        self.assertEqual(status,0,output)

    def test_background_narrative_can_be_omitted_without_an_extra_shot(self):
        shots, requirements = fixture()
        background = "远处蓝天白云倒映在湖面上。"
        requirements["source_text"] += "\n" + background
        unit = {"id": "N001", "kind": "narration", "text": background,
                "disposition": "omit", "edit_reason": "背景景色不改变当前钥匙交接的因果，省略重复空间描写。"}
        requirements["source_units"].append(unit)
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        del unit["edit_reason"]
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("omit缺少edit_reason", output)

    def test_omission_cannot_use_unrelated_shots_to_cover_a_required_fact(self):
        shots, requirements = fixture()
        unit = requirements["source_units"][0]
        unit.update(disposition="omit", adapted_text="", edit_reason="删重复确认。", retain_terms=["钥匙"])
        requirements["shot_sources"][0]["source_ids"].remove(unit["id"])
        shots[0]["sound"] = "衣料摩擦。"
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("必保信息未落镜", output)

    def test_functionally_protected_speech_can_be_condensed_until_locked(self):
        shots, requirements = fixture()
        unit = requirements["source_units"][0]
        unit.update(protection_class="protected", adapted_text="钥匙留在桌上。",
                    edit_reason="保留决定和钥匙位置，去掉重复步骤编号。", retain_terms=["钥匙", "桌上"])
        shots[0]["sound"] = "甲：钥匙留在桌上。"
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        unit["preserve_verbatim"] = True
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("已逐字锁定", output)
        unit["adapted_text"] = unit["text"]
        shots[0]["sound"] = "甲：" + unit["text"]
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        unit.update(disposition="omit", edit_reason="删重复确认。")
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("已逐字锁定", output)

    def test_visualized_source_still_requires_a_matching_shot(self):
        shots, requirements = fixture()
        unit = requirements["source_units"][1]
        unit.update(disposition="visualize", edit_reason="钥匙位置通过动作交付。")
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        requirements["shot_sources"][0]["source_ids"].remove(unit["id"])
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("未落入主体镜头", output)

    def test_long_line_warns_but_declared_minimum_still_fails(self):
        shots,requirements=fixture()
        words="现有镖局急招临时镖师三单。两单都是京城往返，一趟酬劳一百六十银元。还有一单远差去往金陵，不过可乘坐火车，单趟两百二十银元！"
        unit=requirements["source_units"][0]
        requirements["source_text"]=requirements["source_text"].replace(unit["text"],words,1)
        unit["text"]=words
        shots[0]["sound"]="甲："+words
        status,output=self.check(document(shots,CORE_30),requirements)
        self.assertEqual(status,0,output)
        self.assertIn("WARN: 视频01镜头01台词文本估算约13.75秒",output)
        # The warning is not evidence that this line can actually be performed.
        # A separately declared timing budget remains a hard requirement.
        requirements["shot_sources"][0]["min_duration_sec"] = 13.75
        status,output=self.check(document(shots,CORE_30),requirements)
        self.assertEqual(status,1,output)
        self.assertIn("低于已登记的13.75秒时间预算",output)

    def test_ten_two_second_shots_cannot_form_a_short_segment(self):
        shots,requirements=fixture(10,2)
        status,output=self.check(document(shots,CORE_30),requirements)
        self.assertEqual(status,1)
        self.assertIn("总时长必须恰好30秒",output)

    def test_estimate_reads_actual_sound_independently_of_source_labels(self):
        shots,requirements=fixture()
        # Source omission remains a failure; mislabelling must not hide an
        # estimate based on the actual voice track.
        shots[0]["sound"]="甲：“"+"甲"*55+"”"
        for unit in requirements["source_units"]:unit["kind"]="action"
        status,output=self.check(document(shots,CORE_30),requirements)
        self.assertEqual(status,1)
        self.assertIn("WARN: 视频01镜头01台词文本估算约13.75秒",output)
        self.assertIn("原文对白未按顺序完整",output)

    def test_golden_condition_and_character_voice_are_not_rejected_by_rate(self):
        shots, requirements = fixture()
        words = (
            "头三年交租，交满房子和地契都归咱们。",
            "三年租金换地契，这不就是按揭买房吗？",
        )
        for index, speech in enumerate(words):
            unit = requirements["source_units"][index * 2]
            requirements["source_text"] = requirements["source_text"].replace(unit["text"], speech, 1)
            unit.update(text=speech, preserve_verbatim=True)
            shots[index]["sound"] = f'甲：“{speech}”'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        self.assertIn("WARN: 视频01镜头01台词文本估算约4秒", output)
        self.assertIn("WARN: 视频01镜头02台词文本估算约4秒", output)

    def test_full_sentence_can_continue_across_related_shots(self):
        shots, requirements = fixture()
        parts = ("还没谢你上次提醒我粮食涨价，", "这桶送你了。")
        speech = "".join(parts)
        unit = requirements["source_units"][0]
        requirements["source_text"] = requirements["source_text"].replace(unit["text"], speech, 1)
        unit.update(text=speech, preserve_verbatim=True, retain_terms=["提醒", "粮食涨价", "桶送你"])
        requirements["source_units"][2].update(disposition="omit", adapted_text="", edit_reason="删除测试背景的重复确认，改用赠桶对白覆盖听者反应。")
        requirements["shot_sources"][1]["source_ids"].remove("D002")
        requirements["shot_sources"][1]["source_ids"].append("D001")
        for index, part in enumerate(parts):
            shots[index]["sound"] = f'甲（画外对话）：“{part}”'
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        # Losing the gratitude cause must still fail source and term coverage.
        shots[0]["sound"] = "木桶轻响。"
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)
        self.assertIn("必保信息未落镜", output)
        self.assertIn("计划台词未进入", output)

    def test_estimate_rate_is_configurable_and_must_be_finite_positive(self):
        shots, requirements = fixture()
        requirements["speech_chars_per_second"] = 2
        status, output = self.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        self.assertIn("WARN: 视频01镜头01台词文本估算约4.5秒", output)
        for rate in (0, -1, True, "4", float("inf"), float("nan")):
            with self.subTest(rate=rate):
                requirements["speech_chars_per_second"] = rate
                status, output = self.check(document(shots, CORE_30), requirements)
                self.assertEqual(status, 1, output)
                self.assertIn("文本估算字速必须是有限正数", output)

    def test_same_name_requirements_are_discovered_without_extra_user_input(self):
        shots,requirements=fixture()
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"第01章-分镜-v1.md"
            path.write_text(document(shots,CORE_30,mapped=False))
            path.with_suffix('.requirements.json').write_text(json.dumps(requirements,ensure_ascii=False))
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(storyboard.validate(path),0)

    def test_batch_accepts_condensed_text_only_delivery(self):
        shots,requirements=fixture()
        requirements["source_units"][0].update(adapted_text="钥匙在桌上。",edit_reason="去掉重复确认。",retain_terms=["钥匙"])
        shots[0]["sound"]="甲：钥匙在桌上。"
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            for chapter in ('01','02'):
                path=root/f'第{chapter}章-分镜-v1.md'
                path.write_text(document(shots,CORE_30,mapped=False))
                path.with_suffix('.requirements.json').write_text(json.dumps(requirements,ensure_ascii=False))
            output=io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(chapters.validate(root),0,output.getvalue())

    def test_batch_accepts_fifteen_second_mode_with_five_shots(self):
        shots, requirements = fixture(5)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "第01章-分镜-v1.md"
            path.write_text(document(shots, CORE_15, mapped=False), encoding="utf-8")
            path.with_suffix(".requirements.json").write_text(json.dumps(requirements, ensure_ascii=False), encoding="utf-8")
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(chapters.validate(root, video_duration=15), 0, output.getvalue())
            self.assertIn("5 shots/video", output.getvalue())

    def test_batch_keeps_estimate_warning_without_claiming_performance_pass(self):
        shots, requirements = fixture()
        speech = "头三年交租，交满房子和地契都归咱们。"
        unit = requirements["source_units"][0]
        requirements["source_text"] = requirements["source_text"].replace(unit["text"], speech, 1)
        unit["text"] = speech
        shots[0]["sound"] = f'甲：“{speech}”'
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "第01章-分镜-v1.md"
            path.write_text(document(shots, CORE_30, mapped=False), encoding="utf-8")
            path.with_suffix(".requirements.json").write_text(json.dumps(requirements, ensure_ascii=False), encoding="utf-8")
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                status = chapters.validate(root)
            self.assertEqual(status, 0, output.getvalue())
            self.assertIn("WARN: 第01章-分镜-v1.md: 视频01镜头01台词文本估算约4秒", output.getvalue())
            self.assertIn("performance is unverified", output.getvalue())

    def test_validation_errors_do_not_leak_into_next_file(self):
        shots, requirements = fixture(6)
        self.assertEqual(self.check(document(shots, [[(index, "主体") for index in range(1, 7)]]), requirements, 15)[0], 1)
        status, output = self.check(document(shots, [[(index, "主体") for index in range(1, 7)]]), requirements, 30)
        self.assertEqual(status, 1)
        self.assertIn("必须固定10镜", output)

    def test_batch_rejects_non_fixed_shot_counts_and_keeps_explicit_count_constraint(self):
        shots, requirements = fixture()
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for chapter, groups in (("01", HANDLED_15), ("02", [[(1, "主体"), (2, "主体")], [(3, "主体")], [(4, "主体")]])):
                name = f"第{chapter}章-分镜-v1"
                (root / f"{name}.md").write_text(document(shots, groups), encoding="utf-8")
                (root / f"{name}.requirements.json").write_text(json.dumps(requirements, ensure_ascii=False), encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(chapters.validate(root, requirements_dir=root, video_duration=15), 1)
                self.assertEqual(chapters.validate(root, expected_video_count=5, requirements_dir=root, video_duration=15), 1)


class MessageModuleValidationTests(unittest.TestCase):
    def setUp(self):
        storyboard.ERRORS.clear()
        storyboard.WARNINGS.clear()
        self.requirements = {
            "source_text": '甲收到乙的文字“十分钟到”，随后乙又发“别下楼”。',
            "creative_config": {"modules": ["phone-chibi"]},
            "source_units": [
                {"kind": "message", "channel": "phone", "sender": "乙", "text": "十分钟到", "read_aloud": True},
                {"kind": "message", "channel": "phone", "sender": "乙", "text": "别下楼", "read_aloud": True},
            ],
        }
        self.shots = [{"role": "主体", "sound": '乙（文字消息演绎）：“十分钟到”<br>乙（文字消息演绎）：“别下楼”'}]

    def test_selected_message_voice_preserves_two_original_messages_once(self):
        storyboard.validate_message_readings(self.requirements, self.shots)
        self.assertEqual(storyboard.ERRORS, [])
        self.assertTrue(any("不证明实际渠道" in note for note in storyboard.WARNINGS))

    def test_text_permission_alone_cannot_authorize_message_voice(self):
        self.requirements["creative_config"]["modules"] = ["screen-text"]
        storyboard.validate_message_readings(self.requirements, self.shots)
        self.assertTrue(any("未获本次模块授权" in error for error in storyboard.ERRORS))

    def test_message_word_sender_channel_order_and_duplicates_are_checked(self):
        for sound in [
            '乙（文字消息演绎）：“五分钟到”<br>乙（文字消息演绎）：“别下楼”',
            '甲（文字消息演绎）：“十分钟到”<br>乙（文字消息演绎）：“别下楼”',
            '乙（公屏消息演绎）：“十分钟到”<br>乙（文字消息演绎）：“别下楼”',
            '乙（文字消息演绎）：“别下楼”<br>乙（文字消息演绎）：“十分钟到”',
            self.shots[0]["sound"] + '<br>乙（文字消息演绎）：“十分钟到”',
        ]:
            with self.subTest(sound=sound):
                storyboard.ERRORS.clear()
                storyboard.validate_message_readings(self.requirements, [{"role": "主体", "sound": sound}])
                self.assertTrue(storyboard.ERRORS)

    def test_missing_optional_source_is_reported_as_unverified(self):
        for missing in ("source_units", "creative_config"):
            with self.subTest(missing=missing):
                requirements = copy.deepcopy(self.requirements)
                requirements.pop(missing)
                storyboard.ERRORS.clear()
                storyboard.WARNINGS.clear()
                storyboard.validate_message_readings(requirements, self.shots)
                self.assertEqual(storyboard.ERRORS, [])
                self.assertTrue(any("未核对" in note for note in storyboard.WARNINGS))

    def test_message_voice_does_not_hide_a_missing_original_spoken_line(self):
        shots, requirements = screenplay_fixture()
        requirements.update(self.requirements)
        requirements["source_text"] = '甲：“不能走。”\n' + self.requirements["source_text"]
        requirements["source_units"] = [{"kind": "dialogue", "speaker": "甲", "text": "不能走。", "id": "D1", "preserve_verbatim": True}]
        actual = [{"role": "主体", "video": 1, "local_id": 1, "duration": 3, "sound": '乙（文字消息演绎）：“十分钟到”'}]
        storyboard.validate_verbatim_screenplay(requirements, actual, 1, 30)
        self.assertTrue(storyboard.ERRORS, "message演绎不得代替原现场对白")

    def test_screen_text_only_relaxes_necessary_text_not_general_subtitles(self):
        shots, requirements = fixture()
        requirements["creative_config"] = {"modules": ["screen-text"]}
        suite = StoryboardValidationTests()
        shots[0]["visual"] += ' 设备屏幕文字为原文已给出的状态。'
        status, output = suite.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 0, output)
        self.assertIn("人工复核", output)
        shots[0]["visual"] += ' 字幕出现。'
        status, output = suite.check(document(shots, CORE_30), requirements)
        self.assertEqual(status, 1, output)


if __name__ == "__main__":
    unittest.main()
