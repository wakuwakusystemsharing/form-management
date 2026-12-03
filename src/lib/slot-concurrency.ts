/**
 * 「同時刻に埋まるイベント数」の数え方（純粋ロジック。Vitest 対象）。
 *
 * 予約の時間 [slotStart, slotEnd) の中で、**同時に重なっている予定の数の最大値**を返す。
 *
 * 以前は「予約の時間に少しでも重なる予定の数」を数えていたため、時間がずれている予定
 * （18:30〜18:50 と 19:00〜19:20）も別々に 1 件ずつ数え、同時には 2 件しか無いのに
 * 上限 3 で ✕ になっていた。
 *
 *   - 終わりと始まりが同じ時刻の予定（〜13:30 と 13:30〜）は、同時とは数えない
 *   - 予約の時間の外でだけ重なっている予定は、同時とは数えない
 *   - 1 件でも重なれば 1 以上になる = 上限 1 のフォームは、以前とまったく同じ結果
 *   - 重なる予定の数を超えない = 以前より ✕ が増えることは無い
 *
 * 使っている所: 予約フォームの 〇△✕（埋め込み JS）/ 予約 API の送信時の再確認 /
 * LINE の「予約を変更」・メニュー変更フォーム・空き待ち・自動配信（`isSlotFreeByEvents`）。
 *
 * 静的 HTML には `SLOT_CONCURRENCY_RUNTIME_JS`（同じ実装の `scPeak`）を埋め込む。**直すときは両方**
 */

/** 予定の [開始, 終了)（ミリ秒） */
export type TimeRange = [number, number];

export function peakOverlapCount(ranges: TimeRange[], slotStartMs: number, slotEndMs: number): number {
  const hits: TimeRange[] = [];
  for (const range of ranges) {
    if (range[0] < slotEndMs && slotStartMs < range[1]) hits.push(range);
  }
  // 同時に重なる数がいちばん多くなるのは、どれかの予定が始まった瞬間（枠より前に始まった予定は枠の始まり）
  let peak = 0;
  for (let i = 0; i < hits.length; i += 1) {
    const point = Math.max(hits[i][0], slotStartMs);
    let n = 0;
    for (let j = 0; j < hits.length; j += 1) {
      if (j === i || (hits[j][0] <= point && point < hits[j][1])) n += 1;
    }
    if (n > peak) peak = n;
  }
  return peak;
}

/** 静的 HTML に埋め込む JS（TS 版と同じ実装。バッククォート・バックスラッシュ不使用） */
export const SLOT_CONCURRENCY_RUNTIME_JS = `
// ========== 同時に重なる予定の数の最大値 ==========
function scPeak(ranges, slotStartMs, slotEndMs) {
    var hits = [];
    var i, j;
    for (i = 0; i < ranges.length; i++) {
        if (ranges[i][0] < slotEndMs && slotStartMs < ranges[i][1]) hits.push(ranges[i]);
    }
    var peak = 0;
    for (i = 0; i < hits.length; i++) {
        var point = Math.max(hits[i][0], slotStartMs);
        var n = 0;
        for (j = 0; j < hits.length; j++) {
            if (j === i || (hits[j][0] <= point && point < hits[j][1])) n++;
        }
        if (n > peak) peak = n;
    }
    return peak;
}
// ========== 同時に重なる予定の数ここまで ==========
`;
