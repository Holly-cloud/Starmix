#!/usr/bin/env python3
"""Validate a directory of chapter storyboard files as one delivery.

Standard delivery: one file per chapter, content-driven video counts, and mode-specific
fixed shot counts: 30 seconds/10 shots, 20 seconds/7 shots or 15 seconds/5 shots.
Each chapter requires its source, dialogue adaptation evidence and shot budgets.
Use --allow-video-count only for an explicitly fixed novel-mode chapter size. Per-chapter requirements JSON files
turn user supplied重点/角色限制 into executable checks.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

FILENAME_RE = re.compile(r"^第(.+?)章-分镜-v(\d+)\.md$")
VIDEO_RE = re.compile(r"^## 视频编号(\d{2,})｜", re.M)
TOTAL_RE = re.compile(r"^总时长：\s*(\d+(?:\.\d+)?)秒\s*$", re.M)
MODE_SHOTS = {30: 10, 20: 7, 15: 5}
GENERIC_CONTINUITY_PHRASES = ("上一段动作留下的可见状态", "下一段从当前状态继续", "上一段动作继续", "当前状态继续")


def validate(directory: Path, expected_video_count: int | None = None, requirements_dir: Path | None = None, video_duration: int = 30) -> int:
    errors: list[str] = []
    if video_duration not in MODE_SHOTS:
        print("FAIL: 片段模式只能选择30秒10镜、20秒7镜或15秒5镜")
        return 1
    if not directory.is_dir():
        print(f"FAIL: not a directory: {directory}")
        return 1
    files = sorted(directory.glob("第*章-分镜-v*.md"))
    if not files:
        errors.append("没有找到符合“第XX章-分镜-v1.md”的章节文件")

    chapters: set[str] = set()
    chapter_state_terms: list[tuple[str, list[str], list[str]]] = []
    for path in files:
        source_mode = "novel"
        match = FILENAME_RE.match(path.name)
        if not match:
            errors.append(f"文件名不符合章节交付格式：{path.name}")
            continue
        chapter = match.group(1)
        if chapter in chapters:
            errors.append(f"章节文件重复：第{chapter}章")
        chapters.add(chapter)

        command = [sys.executable, str(Path(__file__).with_name("validate_storyboard.py")), str(path), "--video-duration", str(video_duration)]
        requirement_file = (requirements_dir or directory) / f"{path.stem}.requirements.json"
        if not requirement_file.is_file():
            errors.append(f"{path.name}: 缺少原文重点验收清单 {requirement_file.name}")
        else:
            command.extend(["--requirements", str(requirement_file)])
            try:
                requirements = json.loads(requirement_file.read_text(encoding="utf-8"))
                if not isinstance(requirements, dict):
                    raise ValueError("清单必须是JSON对象")
                source_mode = requirements.get("source_mode", "novel")
                if source_mode == "screenplay" and expected_video_count is not None:
                    errors.append(f"{path.name}: 剧本模式不能使用--allow-video-count覆盖数量选择，请在requirements登记固定数量或unlimited的requested_segment_count")
                chapter_state_terms.append((path.name, requirements.get("incoming_state_terms", []), requirements.get("outgoing_state_terms", [])))
            except (OSError, ValueError) as exc:
                errors.append(f"{path.name}: 验收清单无法读取：{exc}")
        result = subprocess.run(
            command,
            text=True,
            capture_output=True,
        )
        if result.returncode != 0:
            failures = [line[5:].strip() for line in result.stdout.splitlines() if line.startswith("FAIL:")]
            errors.extend(f"{path.name}: {message}" for message in failures)
            if not failures:
                errors.append(f"{path.name}: 验收脚本退出码{result.returncode}，{result.stderr.strip() or '未返回结构化错误'}")
        for line in result.stdout.splitlines():
            if line.startswith("WARN:"):
                print(f"WARN: {path.name}: {line[5:].strip()}")

        text = path.read_text(encoding="utf-8")
        video_matches = list(VIDEO_RE.finditer(text))
        ids = [int(match.group(1)) for match in video_matches]
        count = expected_video_count if expected_video_count is not None and source_mode != "screenplay" else len(ids)
        if not ids or ids != list(range(1, count + 1)):
            errors.append(f"{path.name}: 视频编号应从01连续递增至实际或指定数量{count}，实际为{ids}")
        for index, match in enumerate(video_matches):
            end = video_matches[index + 1].start() if index + 1 < len(video_matches) else text.find("## 自检", match.start())
            block = text[match.start():end if end >= 0 else len(text)]
            total = TOTAL_RE.search(block)
            if not total or abs(float(total.group(1)) - video_duration) > 1e-6:
                actual = total.group(1) if total else "缺失"
                errors.append(f"{path.name}: 视频 {int(match.group(1)):02d} 总时长必须恰好{video_duration}秒，实际为{actual}")
            if index > 0 and not re.search(r"^←承上.+：.+", block, re.M):
                errors.append(f"{path.name}: 视频 {int(match.group(1)):02d} 缺少具体承上状态")
            if index > 0:
                carry = next((line for line in block.splitlines() if line.startswith("←承上")), "")
                if any(phrase in carry for phrase in GENERIC_CONTINUITY_PHRASES):
                    errors.append(f"{path.name}: 视频 {int(match.group(1)):02d} 承上句使用泛化状态，必须写明人物/道具/空间具体状态")

        if video_matches:
            last = video_matches[-1]
            last_end = text.find("## 自检", last.start())
            last_block = text[last.start():last_end if last_end >= 0 else len(text)]
            last_shot = next((line for line in reversed(last_block.splitlines()) if re.match(r"^\|\s*\d{2}\s*\|\s*\d+秒\s*\|", line)), "")
            if any(phrase in last_shot for phrase in ("主体完成第", "可剪辑落点", "动作落点")):
                errors.append(f"{path.name}: 最后一个视频的最后一镜缺少可继承的具体末帧状态")

    for previous, current in zip(chapter_state_terms, chapter_state_terms[1:]):
        previous_name, _, outgoing = previous
        current_name, incoming, _ = current
        if not outgoing:
            errors.append(f"{previous_name}: 缺少交给下一集的 outgoing_state_terms")
        if not incoming:
            errors.append(f"{current_name}: 缺少接收上一集的 incoming_state_terms")
        missing = [term for term in outgoing if term not in incoming]
        if missing:
            errors.append(f"{previous_name} → {current_name}: 上一集末帧状态未列入下一集承接清单：{', '.join(missing)}")

    if errors:
        for error in errors:
            print(f"FAIL: {error}")
        return 1
    count_label = f"{expected_video_count} videos per file" if expected_video_count is not None else "content-driven video counts"
    print(f"PASS: chapter delivery ({len(files)} files, {count_label}, {MODE_SHOTS[video_duration]} shots/video, exactly {video_duration}s each; source records and explicit budgets checked; speech estimates need review, performance is unverified)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("--video-duration", type=int, choices=(15, 20, 30), default=30, help="片段模式：30秒10镜、20秒7镜或15秒5镜")
    parser.add_argument("--allow-video-count", type=int, help="仅当用户明确指定每章固定片段数时使用")
    parser.add_argument("--requirements-dir", type=Path, help="每章同名 .requirements.json 验收清单所在目录")
    args = parser.parse_args()
    if args.allow_video_count is not None and args.allow_video_count < 1:
        parser.error("--allow-video-count must be positive")
    return validate(args.directory, args.allow_video_count, args.requirements_dir, args.video_duration)


if __name__ == "__main__":
    raise SystemExit(main())
