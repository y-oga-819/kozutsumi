import type { DecomposeStatus } from "@/entities/task/types";

/**
 * 親の AI 分解状態を示す pill (ADR 0016 §4 / ADR 0021 §3)。
 * Stack 行 / Top カード下ゾーン Row 3 右詰の「分解状態スロット」で
 * `ParallelogramProgress` と同じ位置に配置される。
 *
 * - `decomposing`: AI 分解中。`role=status` + `aria-live=polite` で読み上げる。
 * - `skipped`: AI が分解不要と判断。
 * - `failed`: AI 分解失敗。reason は詳細パネルに譲る (ADR 0021 §3)。
 * - `none`: 分解未試行 (`AI_ENABLED=false` 等)。
 * - `decomposed`: pill は出さない (進捗バーが代わりに出る)。
 */
type StatusPillProps = {
  status: DecomposeStatus;
};

export function StatusPill({ status }: StatusPillProps) {
  if (status === "decomposing") {
    return (
      <span
        role="status"
        aria-live="polite"
        className="bg-accent-blue/15 font-jp text-accent-blue inline-flex items-center gap-1 rounded-[3px] px-1.5 py-px text-[8px]"
      >
        <span className="bg-accent-blue h-1 w-1 animate-pulse rounded-full" aria-hidden="true" />
        AI 分解中
      </span>
    );
  }
  if (status === "skipped") {
    return (
      <span className="bg-fg-weak/15 font-jp text-fg-weak rounded-[3px] px-1.5 py-px text-[8px]">
        分解不要
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="bg-accent-red/15 font-jp text-accent-red rounded-[3px] px-1.5 py-px text-[8px]">
        分解失敗
      </span>
    );
  }
  if (status === "none") {
    return (
      <span className="bg-fg-weak/10 font-jp text-fg-faint rounded-[3px] px-1.5 py-px text-[8px]">
        未分解
      </span>
    );
  }
  return null;
}
