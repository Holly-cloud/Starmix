// 剧本台词容量统计，只给阅读与改编提供参考，不划分拆镜任务。
export const DIALOGUE_CAPACITY = { 8: 29, 10: 37, 12: 44, 15: 55, 20: 73, 30: 110 };

export function capacityOf(target) {
  return DIALOGUE_CAPACITY[target] ?? Math.max(1, Math.round(DIALOGUE_CAPACITY[30] * Number(target || 30) / 30));
}

export function recommendSegments(dialogueChars, targetSeconds) {
  return Math.max(1, Math.ceil(dialogueChars / capacityOf(targetSeconds)));
}
