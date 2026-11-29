// 技能检查器的执行器（COCO-40）。
//
// 规则写在技能的 checks.json 里，声明式，不执行任何第三方脚本。
// 分两种：字段类（数量、求和、白名单）与文本类（禁用说法、代词、镜头方位）。
//
// 关键区分：
//   must —— 必须改掉才能写库（镜数不对、时长对不上）
//   warn —— 可以写库，但界面要把问题摆出来（写了「他」、特效写成一条线）
//
// 纯 JS、不依赖 Electron：scripts/test/test-checks.mjs 可离线验证。
// 放在 platform/render：装载器要按这份清单校验技能声明，不属于任何业务域。

export const KNOWN_CHECKS = new Set([
  // 字段类
  'arrayLengthEq',
  'sumEq',
  'subsetOf',
  'eachIn',
  // 文本类
  'noPhrases',
  'charRange',
  'noPronoun',
  'cameraSide',
  'shotDurationRange',
  'sfxShape',
]);

const NEGATION = /(不是|不写|不会|不用|不要|禁止|没有|别)[^。；，]{0,6}$/;
const QUOTED = /“[^”]*”|‘[^’]*’|「[^」]*」/g;
const PRONOUN_SAFE = /其他|其它|吉他/g;

function isNegated(text, at) {
  return NEGATION.test(text.slice(Math.max(0, at - 10), at));
}

function textOf(shot, field) {
  const value = shot[field];
  return typeof value === 'string' ? value : '';
}

/** `shots` 取整个数组，`shots[].action` 摊平成每镜的该字段（值是数组时继续摊平） */
function valuesAt(subject, path) {
  if (path === 'shots') return subject.shots;
  const match = /^shots\[\]\.(\w+)$/.exec(path);
  if (match) {
    return subject.shots.flatMap((shot) => {
      const value = shot[match[1]];
      return Array.isArray(value) ? value : [value];
    });
  }
  return [subject[path]];
}

function refOf(context, name) {
  if (!name) return undefined;
  return context[name];
}

function say(rule, fallback, shotSeq) {
  return (rule.message ?? fallback).replace(/\{\{shot\}\}/g, String(shotSeq ?? ''));
}

/**
 * 跑一遍规则。返回的问题去重后按镜号排序，界面直接照着列。
 *
 * @param {import('./skill-checks.mjs').CheckRule[] | null | undefined} rules
 * @param {import('./skill-checks.mjs').CheckSubject} subject
 * @param {import('./skill-checks.mjs').CheckContext} [context]
 * @returns {import('./skill-checks.mjs').CheckIssue[]}
 */
export function runChecks(rules, subject, context = {}) {
  if (!Array.isArray(rules) || rules.length === 0) return [];
  const issues = [];
  const push = (rule, message, shotSeq) => {
    issues.push({ rule: rule.type, level: rule.level === 'must' ? 'must' : 'warn', message, shotSeq });
  };

  for (const rule of rules) {
    switch (rule.type) {
      case 'arrayLengthEq': {
        const list = valuesAt(subject, rule.path ?? 'shots');
        const want = Number(refOf(context, rule.ref));
        if (Number.isFinite(want) && list.length !== want) {
          push(rule, say(rule, `镜数 ${list.length}，应为 ${want}`, null), null);
        }
        break;
      }
      case 'sumEq': {
        const list = valuesAt(subject, rule.path ?? 'shots[].durationMs');
        const total = list.reduce((n, value) => n + (Number(value) || 0), 0);
        const want = Number(refOf(context, rule.ref));
        if (Number.isFinite(want) && total !== want) {
          push(rule, say(rule, `时长合计 ${total}，应为 ${want}`, null), null);
        }
        break;
      }
      case 'subsetOf': {
        const allow = new Set(refOf(context, rule.ref) ?? []);
        const seen = new Set();
        subject.shots.forEach((shot) => {
          for (const name of valuesAt({ title: '', shots: [shot] }, rule.path ?? 'shots[].cast')) {
            if (typeof name !== 'string' || !name || allow.has(name) || seen.has(name)) continue;
            seen.add(name);
            push(rule, say(rule, `不在白名单：${name}`, shot.seq), shot.seq);
          }
        });
        break;
      }
      case 'eachIn': {
        const allow = new Set(refOf(context, rule.ref) ?? []);
        if (allow.size === 0) break;
        subject.shots.forEach((shot) => {
          for (const value of valuesAt({ title: '', shots: [shot] }, rule.path ?? 'shots[].shotSize')) {
            if (typeof value !== 'string' || !value || allow.has(value)) continue;
            push(rule, say(rule, `越界取值：${value}`, shot.seq), shot.seq);
          }
        });
        break;
      }
      case 'noPhrases': {
        const phrases = rule.phrases ?? [];
        if (phrases.length === 0) break;
        const fields = rule.fields ?? ['action'];
        subject.shots.forEach((shot) => {
          for (const field of fields) {
            const text = textOf(shot, field);
            if (!text) continue;
            for (const phrase of phrases) {
              let from = 0;
              for (;;) {
                const at = text.indexOf(phrase, from);
                if (at < 0) break;
                from = at + phrase.length;
                if (rule.allowNegated !== false && isNegated(text, at)) continue;
                push(rule, say(rule, `第 ${shot.seq} 镜写了「${phrase}」`, shot.seq), shot.seq);
              }
            }
          }
        });
        break;
      }
      case 'charRange': {
        const fields = rule.fields ?? ['action'];
        subject.shots.forEach((shot) => {
          for (const field of fields) {
            const text = textOf(shot, field).trim();
            if (!text) continue;
            const min = Number(rule.min);
            const max = Number(rule.max);
            if (Number.isFinite(min) && text.length < min) {
              push(rule, say(rule, `第 ${shot.seq} 镜的${field}只有 ${text.length} 字，像是没写完`, shot.seq), shot.seq);
            }
            if (Number.isFinite(max) && text.length > max) {
              push(rule, say(rule, `第 ${shot.seq} 镜的${field} ${text.length} 字，超过 ${max}`, shot.seq), shot.seq);
            }
          }
        });
        break;
      }
      case 'noPronoun': {
        const fields = rule.fields ?? ['action'];
        subject.shots.forEach((shot) => {
          for (const field of fields) {
            const text = textOf(shot, field);
            if (!text) continue;
            // 引号里的台词不管：那是人物在说话，不是叙述
            const bare = text.replace(QUOTED, '').replace(PRONOUN_SAFE, '');
            const hit = /[他她它]/.exec(bare);
            if (hit) {
              const at = Math.max(0, hit.index - 6);
              push(
                rule,
                say(rule, `第 ${shot.seq} 镜用了代词「${hit[0]}」，叙述里写名字（…${bare.slice(at, hit.index + 6)}…）`, shot.seq),
                shot.seq,
              );
            }
          }
        });
        break;
      }
      case 'cameraSide': {
        const sides = rule.sides ?? ['侧面', '侧后', '侧前', '身后', '肩后', '肩头', '肩背', '背后', '背影', '侧影', '侧上', '侧下'];
        subject.shots.forEach((shot) => {
          const camera = (shot.camera ?? '').trim();
          if (!camera) {
            push(rule, say(rule, `第 ${shot.seq} 镜没写机位：先写镜头在主角哪一侧`, shot.seq), shot.seq);
            return;
          }
          if (!sides.some((side) => camera.includes(side))) {
            push(rule, say(rule, `第 ${shot.seq} 镜的机位没写方位（侧面 / 侧后 / 肩后）：模型会让主角正对镜头`, shot.seq), shot.seq);
          }
        });
        break;
      }
      case 'shotDurationRange': {
        const min = Number(rule.minMs ?? 2000);
        const max = Number(rule.maxMs ?? 4000);
        subject.shots.forEach((shot) => {
          if (shot.durationMs < min || shot.durationMs > max) {
            push(
              rule,
              say(rule, `第 ${shot.seq} 镜 ${shot.durationMs / 1000} 秒，必须在 ${min / 1000}–${max / 1000} 秒之间`, shot.seq),
              shot.seq,
            );
          }
        });
        break;
      }
      case 'sfxShape': {
        // 先看整段：一个声音都没有，说明音效被整段忽略了，这比某一镜写短了严重
        const filled = subject.shots.filter((shot) => (shot.sfx ?? '').trim());
        if (filled.length === 0) {
          push(rule, '整段没有写任何音效：至少关键的几镜要写', null);
          break;
        }
        subject.shots.forEach((shot) => {
          const sfx = (shot.sfx ?? '').trim();
          if (sfx && sfx.length < 4) {
            push(rule, say(rule, `第 ${shot.seq} 镜的音效太短：「${sfx}」`, shot.seq), shot.seq);
          }
        });
        break;
      }
      default:
        // 未知类型在加载期就被拦住了，这里静默跳过，不让一段稿子因为规则写错而失败
        break;
    }
  }

  // 同一镜同一条规则只留一条，否则十个禁用词能刷出几十行
  const seen = new Set();
  return issues
    .filter((item) => {
      const key = `${item.level}|${item.shotSeq ?? 0}|${item.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (a.shotSeq ?? 0) - (b.shotSeq ?? 0));
}
