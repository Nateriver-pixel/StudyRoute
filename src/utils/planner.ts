/**
 * AIの応答に対するデータ駆動（linkedHomeworkId ベース）のペア配置・孤立インプット移動の補正処理
 * - linkedHomeworkId を持つインプットタスクと、対応する homeworkId を持つ宿題タスクを同じ日付に揃える
 * - 対応する宿題が無い日にインプットだけ孤立して残っている場合は、最も近い宿題のある日へ移動させる
 */
function getTaskMaterialKey(t: {
  homeworkId?: string;
  materialId?: string;
  title: string;
}): string {
  if (t.homeworkId) return `hw_${t.homeworkId}`;
  if (t.materialId) return `mat_${t.materialId}`;

  // 「宿題: XXX」や「教材名: セクション名」などの親教材名を抽出
  const cleaned = t.title
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s*（[^）]*）\s*$/, "")
    .trim();
  const colonIdx = cleaned.indexOf(":");
  if (colonIdx !== -1) {
    const afterColon = cleaned.slice(colonIdx + 1).trim();
    // 「宿題: 教材名」のようにコロンが2つある場合などにも対応
    const secondColonIdx = afterColon.indexOf(":");
    if (secondColonIdx !== -1) {
      return afterColon.slice(0, secondColonIdx).trim();
    }
    return afterColon || cleaned.slice(0, colonIdx).trim();
  }
  return cleaned;
}
/**
 * タスクタイトル内の分数表記（例: "(1/3)", "（2／3）"）を解析するヘルパー
 */
function parseFractionChunkInfo(
  title: string,
): { baseTitle: string; index: number; total: number } | null {
  const match = title.match(
    /^(.*?)\s*[(（]\s*([0-9０-９]+)\s*[/／]\s*([0-9０-９]+)\s*[)）]\s*$/,
  );
  if (!match) return null;
  const toHalfNum = (s: string) =>
    parseInt(
      s.replace(/[０-９]/g, (ch) =>
        String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
      ),
      10,
    );
  const index = toHalfNum(match[2]);
  const total = toHalfNum(match[3]);
  if (!Number.isFinite(index) || !Number.isFinite(total) || total <= 1) {
    return null;
  }
  return {
    baseTitle: match[1].trim(),
    index,
    total,
  };
}

/**
 * 日付昇順 → タイトル内の分割番号（1/3, 2/3, 3/3 等）またはページ・例題番号昇順 でソートするための比較関数
 */
function compareByDateThenSplitOrder(a: StudyTask, b: StudyTask): number {
  const dateCmp = a.date.localeCompare(b.date);
  if (dateCmp !== 0) return dateCmp;

  const fracA = parseFractionChunkInfo(a.title);
  const fracB = parseFractionChunkInfo(b.title);
  if (fracA && fracB && fracA.baseTitle === fracB.baseTitle) {
    if (fracA.index !== fracB.index) return fracA.index - fracB.index;
  } else if (fracA && !fracB) {
    return -1;
  } else if (!fracA && fracB) {
    return 1;
  }

  const numA = extractTaskNumberKey(a.title);
  const numB = extractTaskNumberKey(b.title);
  if (numA !== numB) return numA - numB;

  return a.title.localeCompare(b.title, "ja");
}

/**
 * 同じベースタイトルを持つ分割タスク（(1/3), (2/3), (3/3) 等）の日付スロットが番号昇順になるよう再正規化する
 */
function normalizeSplitTaskDateOrder(tasks: StudyTask[]): void {
  const groups = new Map<
    string,
    Array<{ task: StudyTask; index: number }>
  >();

  for (const task of tasks) {
    if (task.isCompleted) continue;
    const frac = parseFractionChunkInfo(task.title);
    if (!frac) continue;
    const groupKey = `${task.subject}__${task.homeworkId ?? ""}__${task.sectionId ?? ""}__${frac.baseTitle}`;
    const list = groups.get(groupKey) ?? [];
    list.push({ task, index: frac.index });
    groups.set(groupKey, list);
  }

  for (const list of groups.values()) {
    if (list.length <= 1) continue;
    const sortedDates = list
      .map((entry) => entry.task.date)
      .sort((a, b) => a.localeCompare(b));
    const sortedByIndex = [...list].sort((a, b) => a.index - b.index);
    for (let i = 0; i < sortedByIndex.length; i++) {
      sortedByIndex[i].task.date = sortedDates[i];
    }
  }
}

export function applyForcedPairingCorrection(tasks: StudyTask[]): StudyTask[] {
  const cloned = tasks.map((t) => ({ ...t }));

  // linkedHomeworkId ごとに未完了インプットタスクをグループ化
  const inputsByHomeworkId = new Map<string, StudyTask[]>();
  for (const t of cloned) {
    if (t.isCompleted || !t.linkedHomeworkId || t.homeworkId) continue;
    const list = inputsByHomeworkId.get(t.linkedHomeworkId) ?? [];
    list.push(t);
    inputsByHomeworkId.set(t.linkedHomeworkId, list);
  }

  for (const [linkedHwId, inputList] of inputsByHomeworkId.entries()) {
    const sortedInputs = inputList.sort(compareByDateThenSplitOrder);
    const sortedOutputs = cloned
      .filter((t) => !t.isCompleted && t.homeworkId === linkedHwId)
      .sort(compareByDateThenSplitOrder);

    if (sortedInputs.length === 0 || sortedOutputs.length === 0) continue;

    // 1. 先頭から順に日付昇順・分割番号昇順でインプットと宿題を同一日に揃える
    for (
      let i = 0;
      i < Math.min(sortedInputs.length, sortedOutputs.length);
      i++
    ) {
      const inTask = sortedInputs[i];
      const outTask = sortedOutputs[i];
      if (inTask.date !== outTask.date) {
        outTask.date = inTask.date;
      }
    }

    // 2. 対応する宿題が無い日にインプットだけ孤立している場合は、最も近い宿題のある日へ移動させる
    for (const inTask of sortedInputs) {
      const hasOutputOnSameDate = sortedOutputs.some(
        (o) => o.date === inTask.date && o.id !== inTask.id,
      );
      if (!hasOutputOnSameDate) {
        const candidates = [...sortedOutputs].sort((o1, o2) => {
          const count1 = sortedOutputs.filter((t) => t.date === o1.date).length;
          const count2 = sortedOutputs.filter((t) => t.date === o2.date).length;
          const dist1 = Math.abs(
            new Date(o1.date).getTime() - new Date(inTask.date).getTime(),
          );
          const dist2 = Math.abs(
            new Date(o2.date).getTime() - new Date(inTask.date).getTime(),
          );
          if (count1 >= 2 && count2 < 2) return 1;
          if (count2 >= 2 && count1 < 2) return -1;
          return dist1 - dist2;
        });
        inTask.date = candidates[0].date;
      }
    }
  }

  return cloned;
}
/**
 * AIが作成したスケジュール（Before/After プレビューに表示する直前）に対して、
 * 以下の3つの処理を行うハイブリッド方式の後処理関数:
 * 1. 形式の正規化（絶対ルール）：
 *    - すべてのタスクの estimatedMinutes を5分単位に丸める（最小5分）。
 *    - ページ範囲を持つタスクが50ページを超えている場合、1タスク50ページ以下になるよう分割する（時間も比例配分して5分単位に丸める）。
 * 2. インプット・アウトプットのペア配置補正（linkedHomeworkId ベース）：
 *    - linkedHomeworkId で紐づいたインプットと宿題（アウトプット）を同一日に揃える。
 *    - 宿題が無い日にインプットだけ孤立して残っている場合は、最も近い宿題のある日へ移動させる。
 * 3. 足りない分の自動補充（Fill）：
 *    - 対象日ごとにユーザー設定のキャパシティ（getRawDayCapacity(date)）を取得し、AIが生成したその日の合計時間と比較する。
 *    - すでにキャパの85%以上埋まっている日はAIの配分を尊重して触らない。
 *    - 残り時間が60分以上大きく余っている日のみ、未配置の優先タスクまたは既存の復習・模試対策タスクを、remainingMinutes >= task.estimatedMinutes の範囲で while ループにて補充する。
 */
export function normalizeAndEnforcePlan(
  tasks: StudyTask[],
  capacity: DayCapacity,
  unallocatedPool?: StudyTask[],
): StudyTask[] {
  // 1. 形式の正規化（絶対ルール）
  const normalizedTasks: StudyTask[] = [];
  let seq = 1;

  for (const t of tasks) {
    const cloned = { ...t };
    cloned.estimatedMinutes = roundMinutes(cloned.estimatedMinutes);

    // ページ範囲チェック（例: P1〜80 や 1〜100 のような範囲を解析）
    const rangeMatch = cloned.title.match(
      /(?:P\.?|ページ)?\s*([0-9０-９]+)\s*[〜〜〜\-ー〜～]\s*([0-9０-９]+)/i,
    );
    if (rangeMatch) {
      const startNum = parseInt(
        rangeMatch[1].replace(/[０-９]/g, (s) =>
          String.fromCharCode(s.charCodeAt(0) - 0xfee0),
        ),
        10,
      );
      const endNum = parseInt(
        rangeMatch[2].replace(/[０-９]/g, (s) =>
          String.fromCharCode(s.charCodeAt(0) - 0xfee0),
        ),
        10,
      );
      if (
        Number.isFinite(startNum) &&
        Number.isFinite(endNum) &&
        endNum > startNum
      ) {
        const totalPages = endNum - startNum + 1;
        if (totalPages > 50) {
          // 50ページ以下に分割
          const numChunks = Math.ceil(totalPages / 50);
          const minutesPerChunk = roundMinutes(
            cloned.estimatedMinutes / numChunks,
          );
          const baseTitleClean = cloned.title
            .replace(
              /\s*[\(（]\s*[0-9０-９]+\s*[\/／]\s*[0-9０-９]+\s*[\)）]\s*$/,
              "",
            )
            .replace(/\s*\([^)]+\)\s*$/, "")
            .replace(/\s*（[^）]+）\s*$/, "")
            .trim();

          for (let c = 0; c < numChunks; c++) {
            const chunkStart = startNum + c * 50;
            const chunkEnd = Math.min(endNum, chunkStart + 49);
            const chunkPages = chunkEnd - chunkStart + 1;
            const isLast = c === numChunks - 1;
            const chunkMins = isLast
              ? Math.max(
                  5,
                  cloned.estimatedMinutes - minutesPerChunk * (numChunks - 1),
                )
              : minutesPerChunk;

            normalizedTasks.push({
              ...cloned,
              id: `${cloned.id}_split_${c}`,
              title: `${baseTitleClean} (P${chunkStart}〜${chunkEnd})`,
              estimatedMinutes: roundMinutes(chunkMins),
              plannedAmount: chunkPages,
            });
          }
          continue;
        }
      }
    }

    normalizedTasks.push(cloned);
  }

  // 2. インプット・アウトプットのペア配置強制（既存の applyForcedPairingCorrection をベースに拡張・統合）
  const pairedTasks = applyForcedPairingCorrection(normalizedTasks);

  // 3. 足りない分の自動補充（Fill）
  // 日付ごとにグループ化してキャパと比較
  const tasksByDate = new Map<string, StudyTask[]>();
  for (const t of pairedTasks) {
    if (!tasksByDate.has(t.date)) {
      tasksByDate.set(t.date, []);
    }
    tasksByDate.get(t.date)!.push(t);
  }

  // 補充用プール（未割り当てプールを活用、架空のダミータスクは絶対に生成しない）
  const pool = unallocatedPool ? [...unallocatedPool] : [];

  // ① 提出必須の宿題 → ② 期限が近いミニ目標に紐づく未配置タスク → ③ 英検・模試対策 → ④ その他 の順に明示的にソート
  pool.sort((a, b) => {
    const getPriorityRank = (t: StudyTask) => {
      // ① 提出必須の宿題
      if (t.homeworkId || t.title.includes("宿題")) return 1;
      // ② ミニ目標に紐づく未配置タスク
      if (t.title.includes("ミニ目標") || t.title.includes("目標")) return 2;
      // ③ 英検・模試対策
      if (
        t.title.includes("模試") ||
        t.title.includes("英検") ||
        t.title.includes("共通テスト")
      )
        return 3;
      // ④ その他
      return 4;
    };
    const rankA = getPriorityRank(a);
    const rankB = getPriorityRank(b);
    if (rankA !== rankB) return rankA - rankB;
    return 0;
  });

  for (const [dateKey, dayTasks] of tasksByDate.entries()) {
    const dayCap = getRawDayCapacity(capacity, dateKey);
    if (dayCap <= 0) continue;

    const totalAssignedMinutes = dayTasks.reduce(
      (sum, t) => sum + t.estimatedMinutes,
      0,
    );
    const fillThreshold = dayCap * 0.85;

    // すでにキャパの85%以上埋まっている日はAIの配分を尊重して触らない
    if (totalAssignedMinutes >= fillThreshold) continue;

    // 残り時間が60分以上大きく余っている日のみ補充
    let remainingCapacity = dayCap - totalAssignedMinutes;
    while (remainingCapacity >= 60 && pool.length > 0) {
      // その日に既に存在する教材キーのセット
      const existingKeys = new Set(dayTasks.map(getTaskMaterialKey));

      // 1. まず「その日にまだ存在しない教材」を最優先で探索（プールは優先順位順にソート済み）
      let candidateIdx = pool.findIndex(
        (item) =>
          item.estimatedMinutes <= remainingCapacity &&
          !existingKeys.has(getTaskMaterialKey(item)),
      );

      // 2. 他の教材がすべて埋まっていて、どうしても枠が空いている場合のみ、同一教材の追加をフォールバックとして許可
      // （ただし「演習ノート」等の同じ教材が1日に3つ以上固まらないよう、同日上限2個までに制限）
      if (candidateIdx === -1) {
        candidateIdx = pool.findIndex((item) => {
          if (item.estimatedMinutes > remainingCapacity) return false;
          const k = getTaskMaterialKey(item);
          const count = dayTasks.filter(
            (t) => getTaskMaterialKey(t) === k,
          ).length;
          return count < 2;
        });
      }

      // それでも候補がなければ終了
      if (candidateIdx === -1) break;

      const [candidate] = pool.splice(candidateIdx, 1);
      dayTasks.push({
        ...candidate,
        id: `fill_${dateKey}_${seq++}`,
        date: dateKey,
        estimatedMinutes: roundMinutes(candidate.estimatedMinutes),
      });
      remainingCapacity -= roundMinutes(candidate.estimatedMinutes);
    }
  }

  // 再びフラットな配列に戻し、同じベースタイトルを持つ分割タスク（(1/3), (2/3), (3/3) 等）の日付スロットを番号昇順に再正規化してからソート
  const finalTasks: StudyTask[] = [];
  for (const [, dayTasks] of tasksByDate.entries()) {
    finalTasks.push(...dayTasks);
  }
  normalizeSplitTaskDateOrder(finalTasks);
  finalTasks.sort(compareStudyTasks);

  return finalTasks;
}

import type {
  DayCapacity,
  Homework,
  Material,
  StudyBreak,
  StudyEvent,
  StudyTask,
  Understanding,
} from "../types/schemas";
import type { PlanMode } from "../store/useStudyStore";
import { normalizeSubjectName } from "./subjects";
import {
  parseRangeUnits,
  parseSectionRange,
  formatUnitsToRange,
  type ParsedRange,
} from "./rangeParser";
import { getRawDayCapacity } from "../lib/planner/dateAndTypes";
import { generateStudyPlanWithEngine } from "../lib/planner/adapter";
import type { PlanDiffSummary } from "../lib/planner/dateAndTypes";
export type {
  PlanDiffSummary,
  PlanDiffMovedItem,
  PlanDiffUnscheduledItem,
  PlanDiffUnscheduledReason,
} from "../lib/planner/dateAndTypes";

// re-export range parser utilities for backwards compatibility
export {
  parseRangeUnits,
  parseSectionRange,
  formatUnitsToRange,
  type ParsedRange,
};

/**
 * イベント種別ごとの階層優先度（数値が小さいほど高優先）
 * 1. homework: 宿題・提出物
 * 2. mock_exam: 模試（例: 1月の河合模試など）
 * 3. regular_exam: 定期考査（Phase 1〜5の先行度ルールを適用）
 * 4. common_test: 共通テスト・長期ゴール（未指定やその他イベントを含む）
 */
export type EventPriorityLevel = 1 | 2 | 3 | 4;

export const EVENT_PRIORITY = {
  HOMEWORK: 1,
  MOCK_EXAM: 2,
  REGULAR_EXAM: 3,
  COMMON_TEST: 4,
} as const satisfies Record<string, EventPriorityLevel>;

/**
 * StudyEvent の type（および未指定）から階層優先度（1〜4）を解決する。
 */
export function resolveEventPriority(
  event?: StudyEvent | null,
): EventPriorityLevel {
  if (!event) return EVENT_PRIORITY.COMMON_TEST;
  switch (event.type) {
    case "mock":
      return EVENT_PRIORITY.MOCK_EXAM;
    case "exam":
      return EVENT_PRIORITY.REGULAR_EXAM;
    case "admission":
    case "eiken":
    case "vacation_end":
    case "other":
    default:
      return EVENT_PRIORITY.COMMON_TEST;
  }
}

/**
 * 考査先行度 Phase 1〜5（同一イベント内の教科順。数値が小さいほど先行）
 */
export function resolveExamPhaseRank(rawSubjectName?: string | null): number {
  const normalized = normalizeSubjectName(rawSubjectName);
  switch (normalized) {
    case "数C":
      return 1;
    case "数IIB探求":
    case "物理基礎":
    case "化学":
      return 2;
    case "生物基礎":
      return 3;
    case "論国":
    case "保健":
    case "古典":
    case "論表":
      return 4;
    case "公共":
    case "英コミュ":
      return 5;
    default:
      return 3;
  }
}

/**
 * 単元理解度の順位（ng ＞ shaky ＞ ok ＞ perfect。数値が小さいほど高優先）
 */
export function resolveUnderstandingRank(u?: Understanding): number {
  switch (u) {
    case "ng":
      return 1;
    case "shaky":
      return 2;
    case "ok":
      return 3;
    case "perfect":
      return 4;
    default:
      return 2.5;
  }
}

/**
 * 端数時間を5分刻み（最小5分）に丸めるヘルパー（エクスポートしてAI適用処理等でも利用）
 */
export function roundMinutes(mins: number): number {
  return Math.max(5, Math.round(mins / 5) * 5);
}

/**
 * 過去の実績データ（tasksの actualMinutes と estimatedMinutes）から
 * 教材または教科ごとの補正係数を計算し、0.7〜1.5 の範囲にクランプする（サンプル2件以上のみ適用）。
 */
export function calculatePaceCorrectionFactor(
  completedTasks: StudyTask[],
  materialId?: string,
  subject?: string,
): number {
  const matched = completedTasks.filter((t) => {
    if (
      !t.isCompleted ||
      typeof t.actualMinutes !== "number" ||
      t.estimatedMinutes <= 0
    ) {
      return false;
    }
    if (materialId && t.materialId === materialId) return true;
    if (subject && t.subject === subject) return true;
    return false;
  });

  if (matched.length < 2) return 1.0;

  const ratios = matched.map(
    (t) => (t.actualMinutes as number) / t.estimatedMinutes,
  );
  const avgRatio = ratios.reduce((sum, r) => sum + r, 0) / ratios.length;

  return Math.min(1.5, Math.max(0.7, avgRatio));
}

/**
 * タスクタイトルやレンジテキストから数値（例題番号・ページ番号等）を抽出し、ソート用の数値を返すヘルパー
 */
export function extractTaskNumberKey(title: string): number {
  // 1. (n/m) / （n／m） 形式の分割表記がある場合は、タイトル内の別数字より優先して n を返す
  const frac = parseFractionChunkInfo(title);
  if (frac) return frac.index;

  // 2. 例: 「例題 2」や「P92」「(P92〜106)」などの最初の数字を抽出
  const match = title.match(/(?:例題|問題|問|P\.?|ページ)?\s*([0-9０-９]+)/i);
  if (match) {
    const numStr = match[1].replace(/[０-９]/g, (s) =>
      String.fromCharCode(s.charCodeAt(0) - 0xfee0),
    );
    const n = parseInt(numStr, 10);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

/**
 * 同一日のタスクリスト、および再生成時の割り当てで、自然なソート順序を決定する共通比較関数
 */
export function compareStudyTasks(
  a: {
    title: string;
    subject: string;
    date?: string;
    estimatedMinutes?: number;
    orderInDay?: number;
    chunkIndex?: number;
    category?: StudyTask["category"];
    homeworkId?: string;
    linkedHomeworkId?: string;
  },
  b: {
    title: string;
    subject: string;
    date?: string;
    estimatedMinutes?: number;
    orderInDay?: number;
    chunkIndex?: number;
    category?: StudyTask["category"];
    homeworkId?: string;
    linkedHomeworkId?: string;
  },
): number {
  // 1. まず日付順（もし日付があれば）
  if (a.date && b.date && a.date !== b.date) {
    return a.date.localeCompare(b.date);
  }
  // 2. 同日内で紐づく paired_input と homework が揃っている場合は、常にインプットを宿題より先に並べる
  if (
    a.linkedHomeworkId &&
    b.homeworkId &&
    a.linkedHomeworkId === b.homeworkId
  ) {
    return -1;
  }
  if (
    b.linkedHomeworkId &&
    a.homeworkId &&
    b.linkedHomeworkId === a.homeworkId
  ) {
    return 1;
  }
  // 3. planAllocator が算出した同日内の順序（orderInDay / chunkIndex）があればそれを最優先で比較
  if (
    typeof a.orderInDay === "number" &&
    typeof b.orderInDay === "number" &&
    a.orderInDay !== b.orderInDay
  ) {
    return a.orderInDay - b.orderInDay;
  }
  if (
    typeof a.chunkIndex === "number" &&
    typeof b.chunkIndex === "number" &&
    a.chunkIndex !== b.chunkIndex
  ) {
    return a.chunkIndex - b.chunkIndex;
  }
  // 4. 同一教科（またはサブジェクト名）のグループ化
  const normSubA = normalizeSubjectName(a.subject) ?? "other";
  const normSubB = normalizeSubjectName(b.subject) ?? "other";
  if (normSubA !== normSubB) {
    const phaseA = resolveExamPhaseRank(normSubA);
    const phaseB = resolveExamPhaseRank(normSubB);
    if (phaseA !== phaseB) return phaseA - phaseB;
    return normSubA.localeCompare(normSubB, "ja");
  }
  // 5. 教材名・タイトルベースのソート（例題番号・ページ番号・分割番号の昇順）
  // タイトルから純粋なベース部分（括弧前など）を比較
  const baseA = a.title.split("(")[0].trim();
  const baseB = b.title.split("(")[0].trim();
  if (baseA !== baseB) {
    const cmpBase = baseA.localeCompare(baseB, "ja");
    if (cmpBase !== 0) return cmpBase;
  }
  const fracA = parseFractionChunkInfo(a.title);
  const fracB = parseFractionChunkInfo(b.title);
  if (fracA && fracB && fracA.index !== fracB.index) {
    return fracA.index - fracB.index;
  }
  // 6. 番号（例題番号やページ番号）の数値昇順
  const numA = extractTaskNumberKey(a.title);
  const numB = extractTaskNumberKey(b.title);
  if (numA !== numB) {
    return numA - numB;
  }
  // 7. フルタイトル文字列の比較
  return a.title.localeCompare(b.title, "ja");
}

/**
 * 実在の未完了データから、AIリスケや計画補充用の unallocatedPool を構築する。
 * 優先順位：
 * ① 提出必須の宿題（未完了、filteredTasksToAdd 未登録分）
 * ② 期限が近いミニ目標（isMiniGoal が有効なセクション）
 * ③ 英検・模試対策（関連する未完了セクション）
 * ④ その他の未完了セクション（およびセクションなし教材）
 */
export function buildUnallocatedPool(params: {
  homeworks: Homework[];
  materials: Material[];
  events: StudyEvent[];
  todayKey: string;
  excludeTasks?: StudyTask[];
}): StudyTask[] {
  const { homeworks, materials, events, todayKey, excludeTasks = [] } = params;
  const eventMap = new Map(events.map((e) => [e.id, e]));

  const addedHwIds = new Set(
    excludeTasks.map((t) => t.homeworkId).filter(Boolean),
  );
  const addedSecIds = new Set(
    excludeTasks.map((t) => t.sectionId).filter(Boolean),
  );
  const addedTitles = new Set(
    excludeTasks.map((t) => t.title.trim().toLowerCase()),
  );

  const isExcluded = (hwId?: string, secId?: string, title?: string) => {
    if (hwId && addedHwIds.has(hwId)) return true;
    if (secId && addedSecIds.has(secId)) return true;
    if (title && addedTitles.has(title.trim().toLowerCase())) return true;
    return false;
  };

  const pool: StudyTask[] = [];
  let seq = 1;

  // ① 提出必須の宿題（未完了、未登録分、締切日順）
  const pendingHws = homeworks
    .filter((h) => !h.isDone && !isExcluded(h.id, undefined, h.title))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  for (const hw of pendingHws) {
    const mins =
      hw.estimatedMinutes && hw.estimatedMinutes > 0
        ? roundMinutes(hw.estimatedMinutes)
        : 30;
    const parsedRange = hw.rangeText ? parseRangeUnits(hw.rangeText) : null;
    const units = parsedRange?.units ?? [];
    const prefix = parsedRange?.prefix ?? "P";
    const numChunks = Math.ceil(mins / 60);
    const chunkMins = roundMinutes(mins / numChunks);

    let chunkUnitSlices: number[][] | null = null;
    if (units.length >= numChunks && numChunks > 1) {
      chunkUnitSlices = [];
      const unitsPerChunk = Math.ceil(units.length / numChunks);
      let sIdx = 0;
      for (let c = 0; c < numChunks; c++) {
        const isLast = c === numChunks - 1;
        const eIdx = isLast
          ? units.length
          : Math.min(units.length, sIdx + unitsPerChunk);
        chunkUnitSlices.push(units.slice(sIdx, eIdx));
        sIdx = eIdx;
      }
    }

    const cleanTitle = hw.title
      .replace(
        /\s*[\(（]\s*[0-9０-９]+\s*[\/／]\s*[0-9０-９]+\s*[\)）]\s*$/,
        "",
      )
      .replace(/\s*\([^)]*\)\s*$/, "")
      .replace(/\s*（[^）]*）\s*$/, "")
      .trim();
    const basePrefix = cleanTitle.startsWith("宿題:")
      ? cleanTitle
      : `宿題: ${cleanTitle}`;

    for (let c = 0; c < numChunks; c++) {
      const isLast = c === numChunks - 1;
      const m = isLast
        ? Math.max(5, mins - chunkMins * (numChunks - 1))
        : chunkMins;

      let chunkTitle = basePrefix;
      if (
        chunkUnitSlices &&
        chunkUnitSlices[c] &&
        chunkUnitSlices[c].length > 0
      ) {
        const sliceRangeStr = formatUnitsToRange(chunkUnitSlices[c], prefix);
        chunkTitle = `${basePrefix} (${sliceRangeStr})`;
      } else if (hw.rangeText?.trim()) {
        chunkTitle = `${basePrefix} (${hw.rangeText.trim()})`;
      }

      pool.push({
        id: `pool_hw_${hw.id}_${c}`,
        date: hw.dueDate >= todayKey ? hw.dueDate : todayKey,
        title: chunkTitle,
        subject: hw.subject,
        homeworkId: hw.id,
        materialId: hw.materialId,
        estimatedMinutes: roundMinutes(m),
        isCompleted: false,
        isBufferSlot: false,
      });
    }
  }

  // ② 期限が近いミニ目標（materials 内で isMiniGoal が有効なセクション）
  type MiniGoalEntry = {
    mat: Material;
    sec: Material["sections"][0];
    targetDate: string;
  };
  const miniGoals: MiniGoalEntry[] = [];
  for (const mat of materials) {
    for (const sec of mat.sections) {
      if (!sec.isMiniGoal) continue;
      if (isExcluded(undefined, sec.id, sec.title)) continue;
      const targetDate =
        sec.miniGoalTargetDate?.trim() ||
        (sec.miniGoalEventId
          ? eventMap.get(sec.miniGoalEventId)?.targetDate
          : undefined) ||
        "9999-99-99";
      miniGoals.push({ mat, sec, targetDate });
    }
  }
  miniGoals.sort((a, b) => a.targetDate.localeCompare(b.targetDate));

  for (const { mat, sec, targetDate } of miniGoals) {
    const mins =
      sec.estimatedMinutes && sec.estimatedMinutes > 0
        ? roundMinutes(sec.estimatedMinutes)
        : 30;
    const parsedRange = parseSectionRange(
      sec.rangeText,
      sec.startUnit,
      sec.endUnit,
    );
    const units = parsedRange?.units ?? [];
    const prefix = parsedRange?.prefix ?? "P";
    const numChunks = Math.ceil(mins / 60);
    const chunkMins = roundMinutes(mins / numChunks);

    let chunkUnitSlices: number[][] | null = null;
    if (units.length >= numChunks && numChunks > 1) {
      chunkUnitSlices = [];
      const unitsPerChunk = Math.ceil(units.length / numChunks);
      let sIdx = 0;
      for (let c = 0; c < numChunks; c++) {
        const isLast = c === numChunks - 1;
        const eIdx = isLast
          ? units.length
          : Math.min(units.length, sIdx + unitsPerChunk);
        chunkUnitSlices.push(units.slice(sIdx, eIdx));
        sIdx = eIdx;
      }
    }

    const cleanSecTitle = sec.title
      .replace(
        /\s*[\(（]\s*[0-9０-９]+\s*[\/／]\s*[0-9０-９]+\s*[\)）]\s*$/,
        "",
      )
      .replace(/\s*\([^)]*\)\s*$/, "")
      .replace(/\s*（[^）]*）\s*$/, "")
      .trim();

    const baseTitle = cleanSecTitle.includes("目標")
      ? cleanSecTitle.includes(mat.name)
        ? cleanSecTitle
        : `${mat.name}: ${cleanSecTitle}`
      : `${mat.name}: [ミニ目標] ${cleanSecTitle}`;

    for (let c = 0; c < numChunks; c++) {
      const isLast = c === numChunks - 1;
      const m = isLast
        ? Math.max(5, mins - chunkMins * (numChunks - 1))
        : chunkMins;

      let chunkTitle = baseTitle;
      if (
        chunkUnitSlices &&
        chunkUnitSlices[c] &&
        chunkUnitSlices[c].length > 0
      ) {
        const sliceRangeStr = formatUnitsToRange(chunkUnitSlices[c], prefix);
        chunkTitle = `${baseTitle} (${sliceRangeStr})`;
      } else if (sec.rangeText?.trim()) {
        chunkTitle = `${baseTitle} (${sec.rangeText.trim()})`;
      }

      pool.push({
        id: `pool_mg_${mat.id}_${sec.id}_${c}`,
        date:
          targetDate !== "9999-99-99" && targetDate >= todayKey
            ? targetDate
            : todayKey,
        title: chunkTitle,
        subject: mat.subject,
        materialId: mat.id,
        sectionId: sec.id,
        estimatedMinutes: roundMinutes(m),
        isCompleted: false,
        isBufferSlot: false,
      });
    }
  }

  // ③ 英検・模試対策（関連する未完了セクション）
  type ExamMockEntry = {
    mat: Material;
    sec: Material["sections"][0];
    targetDate: string;
  };
  const examMockSections: ExamMockEntry[] = [];
  for (const mat of materials) {
    const matHasMockKeyword =
      mat.name.includes("模試") ||
      mat.name.includes("英検") ||
      mat.name.includes("共通テスト");
    const matLinkedMockEvent = mat.eventIds.some((eid) => {
      const ev = eventMap.get(eid);
      return (
        ev &&
        (ev.type === "mock" ||
          ev.type === "eiken" ||
          ev.title.includes("模試") ||
          ev.title.includes("英検") ||
          ev.title.includes("共通テスト"))
      );
    });

    for (const sec of mat.sections) {
      if (sec.isMiniGoal) continue;
      if (isExcluded(undefined, sec.id, sec.title)) continue;
      const secHasMockKeyword =
        sec.title.includes("模試") ||
        sec.title.includes("英検") ||
        sec.title.includes("共通テスト");
      const secLinkedMockEvent = sec.eventIds.some((eid) => {
        const ev = eventMap.get(eid);
        return (
          ev &&
          (ev.type === "mock" ||
            ev.type === "eiken" ||
            ev.title.includes("模試") ||
            ev.title.includes("英検") ||
            ev.title.includes("共通テスト"))
        );
      });

      if (
        matHasMockKeyword ||
        matLinkedMockEvent ||
        secHasMockKeyword ||
        secLinkedMockEvent
      ) {
        const allEventIds = [...sec.eventIds, ...mat.eventIds];
        const linkedEvent = allEventIds
          .map((id) => eventMap.get(id))
          .filter((e): e is StudyEvent => Boolean(e))
          .sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
        examMockSections.push({
          mat,
          sec,
          targetDate: linkedEvent?.targetDate || "9999-99-99",
        });
      }
    }
  }
  examMockSections.sort((a, b) => a.targetDate.localeCompare(b.targetDate));

  for (const { mat, sec, targetDate } of examMockSections) {
    const mins =
      sec.estimatedMinutes && sec.estimatedMinutes > 0
        ? roundMinutes(sec.estimatedMinutes)
        : 30;
    const parsedRange = parseSectionRange(
      sec.rangeText,
      sec.startUnit,
      sec.endUnit,
    );
    const units = parsedRange?.units ?? [];
    const prefix = parsedRange?.prefix ?? "P";
    const numChunks = Math.ceil(mins / 60);
    const chunkMins = roundMinutes(mins / numChunks);

    let chunkUnitSlices: number[][] | null = null;
    if (units.length >= numChunks && numChunks > 1) {
      chunkUnitSlices = [];
      const unitsPerChunk = Math.ceil(units.length / numChunks);
      let sIdx = 0;
      for (let c = 0; c < numChunks; c++) {
        const isLast = c === numChunks - 1;
        const eIdx = isLast
          ? units.length
          : Math.min(units.length, sIdx + unitsPerChunk);
        chunkUnitSlices.push(units.slice(sIdx, eIdx));
        sIdx = eIdx;
      }
    }

    const cleanSecTitle = sec.title
      .replace(
        /\s*[\(（]\s*[0-9０-９]+\s*[\/／]\s*[0-9０-９]+\s*[\)）]\s*$/,
        "",
      )
      .replace(/\s*\([^)]*\)\s*$/, "")
      .replace(/\s*（[^）]*）\s*$/, "")
      .trim();

    const baseTitle = cleanSecTitle.includes(mat.name)
      ? cleanSecTitle
      : `${mat.name}: ${cleanSecTitle}`;

    for (let c = 0; c < numChunks; c++) {
      const isLast = c === numChunks - 1;
      const m = isLast
        ? Math.max(5, mins - chunkMins * (numChunks - 1))
        : chunkMins;

      let chunkTitle = baseTitle;
      if (
        chunkUnitSlices &&
        chunkUnitSlices[c] &&
        chunkUnitSlices[c].length > 0
      ) {
        const sliceRangeStr = formatUnitsToRange(chunkUnitSlices[c], prefix);
        chunkTitle = `${baseTitle} (${sliceRangeStr})`;
      } else if (sec.rangeText?.trim()) {
        chunkTitle = `${baseTitle} (${sec.rangeText.trim()})`;
      }

      pool.push({
        id: `pool_mock_${mat.id}_${sec.id}_${c}`,
        date:
          targetDate !== "9999-99-99" && targetDate >= todayKey
            ? targetDate
            : todayKey,
        title: chunkTitle,
        subject: mat.subject,
        materialId: mat.id,
        sectionId: sec.id,
        estimatedMinutes: roundMinutes(m),
        isCompleted: false,
        isBufferSlot: false,
      });
    }
  }

  // ④ その他の未完了セクション（およびセクションなし教材）
  const alreadyPooledSecIds = new Set(
    pool.map((t) => t.sectionId).filter(Boolean),
  );
  for (const mat of materials) {
    if (mat.sections.length > 0) {
      for (const sec of mat.sections) {
        if (sec.isMiniGoal) continue;
        if (alreadyPooledSecIds.has(sec.id)) continue;
        if (isExcluded(undefined, sec.id, sec.title)) continue;

        const mins =
          sec.estimatedMinutes && sec.estimatedMinutes > 0
            ? roundMinutes(sec.estimatedMinutes)
            : 30;
        const parsedRange = parseSectionRange(
          sec.rangeText,
          sec.startUnit,
          sec.endUnit,
        );
        const units = parsedRange?.units ?? [];
        const prefix = parsedRange?.prefix ?? "P";
        const numChunks = Math.ceil(mins / 60);
        const chunkMins = roundMinutes(mins / numChunks);

        let chunkUnitSlices: number[][] | null = null;
        if (units.length >= numChunks && numChunks > 1) {
          chunkUnitSlices = [];
          const unitsPerChunk = Math.ceil(units.length / numChunks);
          let sIdx = 0;
          for (let c = 0; c < numChunks; c++) {
            const isLast = c === numChunks - 1;
            const eIdx = isLast
              ? units.length
              : Math.min(units.length, sIdx + unitsPerChunk);
            chunkUnitSlices.push(units.slice(sIdx, eIdx));
            sIdx = eIdx;
          }
        }

        const cleanSecTitle = sec.title
          .replace(
            /\s*[\(（]\s*[0-9０-９]+\s*[\/／]\s*[0-9０-９]+\s*[\)）]\s*$/,
            "",
          )
          .replace(/\s*\([^)]*\)\s*$/, "")
          .replace(/\s*（[^）]*）\s*$/, "")
          .trim();

        const baseTitle = cleanSecTitle.includes(mat.name)
          ? cleanSecTitle
          : `${mat.name}: ${cleanSecTitle}`;

        const allEventIds = [...sec.eventIds, ...mat.eventIds];
        const linkedEvent = allEventIds
          .map((id) => eventMap.get(id))
          .filter((e): e is StudyEvent => Boolean(e))
          .sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
        const targetDate = linkedEvent?.targetDate || todayKey;

        for (let c = 0; c < numChunks; c++) {
          const isLast = c === numChunks - 1;
          const m = isLast
            ? Math.max(5, mins - chunkMins * (numChunks - 1))
            : chunkMins;

          let chunkTitle = baseTitle;
          if (
            chunkUnitSlices &&
            chunkUnitSlices[c] &&
            chunkUnitSlices[c].length > 0
          ) {
            const sliceRangeStr = formatUnitsToRange(
              chunkUnitSlices[c],
              prefix,
            );
            chunkTitle = `${baseTitle} (${sliceRangeStr})`;
          } else if (sec.rangeText?.trim()) {
            chunkTitle = `${baseTitle} (${sec.rangeText.trim()})`;
          }

          pool.push({
            id: `pool_sec_${mat.id}_${sec.id}_${c}`,
            date: targetDate >= todayKey ? targetDate : todayKey,
            title: chunkTitle,
            subject: mat.subject,
            materialId: mat.id,
            sectionId: sec.id,
            estimatedMinutes: roundMinutes(m),
            isCompleted: false,
            isBufferSlot: false,
          });
        }
      }
    } else {
      const remaining = Math.max(0, mat.totalAmount - mat.completedAmount);
      if (remaining > 0 && !isExcluded(undefined, undefined, mat.name)) {
        const mins = roundMinutes(
          Math.min(60, Math.max(15, mat.minutesPerUnit || 30)),
        );
        const linkedEvent = mat.eventIds
          .map((id) => eventMap.get(id))
          .filter((e): e is StudyEvent => Boolean(e))
          .sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
        pool.push({
          id: `pool_mat_${mat.id}_${seq++}`,
          date:
            linkedEvent?.targetDate && linkedEvent.targetDate >= todayKey
              ? linkedEvent.targetDate
              : todayKey,
          title: mat.name,
          subject: mat.subject,
          materialId: mat.id,
          estimatedMinutes: mins,
          isCompleted: false,
          isBufferSlot: false,
        });
      }
    }
  }

  return pool;
}

export interface UnallocatedItem {
  kind: "homework" | "material" | "section" | "mini_goal";
  id: string;
  materialId?: string;
  sectionId?: string;
  homeworkId?: string;
  title: string;
  totalMinutes: number;
  allocatedMinutes: number;
  unallocatedMinutes: number;
  deadlineKey: string;
  unallocatedUnits?: number[];
  unallocatedRangeText?: string;
}

export interface GenerateStudyPlanInput {
  materials: Material[];
  events: StudyEvent[];
  breaks?: StudyBreak[];
  homeworks: Homework[];
  capacity: DayCapacity;
  vacationCapacity?: DayCapacity;
  planMode: PlanMode;
  todayKey: string;
  startDateKey?: string;
  plannerOverrides?: import("../types/schemas").PlannerOverrides;
  unallocatedPool?: StudyTask[];
  previousTasks?: StudyTask[];
}

export interface GenerateStudyPlanOutput {
  tasks: StudyTask[];
  warnings: string[];
  unallocated: UnallocatedItem[];
  diffSummary?: PlanDiffSummary;
}

export function generateStudyPlan(
  input: GenerateStudyPlanInput,
): GenerateStudyPlanOutput {
  return generateStudyPlanWithEngine(input);
}
