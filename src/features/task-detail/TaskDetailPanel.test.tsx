import { fireEvent, render as rtlRender, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { LatestDecomposeLog } from "../../entities/action-log/gateway";
import type { Event } from "../../entities/event/types";
import type { Project } from "../../entities/project/types";
import { ProjectsProvider } from "../../entities/project/ProjectsContext";
import { CorrectionFactorsProvider } from "../../entities/task/CorrectionFactorsContext";
import type { CorrectionFactor } from "../../entities/task/correction";
import type { Task } from "../../entities/task/types";
import { TaskDetailPanel, type TaskDetailPanelProps } from "./TaskDetailPanel";

// 依存イベント表示は現在時刻依存。テストは固定時刻 2026-04-11T09:00 で評価する。
const FIXED_NOW = new Date("2026-04-11T09:00:00");
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const projects: Project[] = [
  { id: "slo", name: "SLO推進", color: "#2D9F45", isPrimary: true, createdAt: "" },
];
const render = (ui: React.ReactElement, options: { factors?: readonly CorrectionFactor[] } = {}) =>
  rtlRender(
    <ProjectsProvider projects={projects}>
      <CorrectionFactorsProvider factors={options.factors ?? []}>{ui}</CorrectionFactorsProvider>
    </ProjectsProvider>,
  );

const baseTask: Task = {
  id: "t1",
  projectId: "slo",
  title: "Test Task",
  body: "## Test body\n\n本文",
  estimatedMinutes: 45,
  status: "idle",
  stackOrder: 0,
  dependsOnEventId: null,
  isInterruption: false,
  parentTaskId: null,
  decomposeStatus: "none",
  taskCategory: null,
  taskSize: null,
  deliverable: "",
  done: "",
  firstStep: "",
  createdAt: "2026-04-11T00:00:00",
  completedAt: null,
};

const noop = () => {};

function renderPanel(
  overrides: Partial<TaskDetailPanelProps> = {},
  options: { factors?: readonly CorrectionFactor[] } = {},
) {
  const props: TaskDetailPanelProps = {
    task: baseTask,
    events: [],
    onClose: noop,
    onUpdate: noop,
    onToggleDone: noop,
    ...overrides,
  };
  return render(<TaskDetailPanel {...props} />, options);
}

describe("TaskDetailPanel", () => {
  test("タスクタイトルとプロジェクト名を表示する", () => {
    const { getByText } = renderPanel();
    expect(getByText("Test Task")).toBeTruthy();
    expect(getByText("SLO推進")).toBeTruthy();
  });

  test("未完了時は「完了にする」ボタン", () => {
    const { getByText } = renderPanel();
    expect(getByText("完了にする")).toBeTruthy();
  });

  test("完了済みは「未完了に戻す」ボタン", () => {
    const { getByText } = renderPanel({
      task: { ...baseTask, status: "done" },
    });
    expect(getByText("未完了に戻す")).toBeTruthy();
  });

  test("編集ボタン押下で保存・キャンセルボタンに切り替わる", () => {
    const { getByText, queryByText } = renderPanel();
    fireEvent.click(getByText("編集"));
    expect(getByText("保存")).toBeTruthy();
    expect(getByText("キャンセル")).toBeTruthy();
    expect(queryByText("編集")).toBeNull();
  });

  test("編集→textarea更新→保存で onUpdate(taskId, draft) が呼ばれる", () => {
    const onUpdate = vi.fn();
    const { getByText, getByPlaceholderText } = renderPanel({ onUpdate });
    fireEvent.click(getByText("編集"));
    const textarea = getByPlaceholderText(/Markdown/);
    fireEvent.change(textarea, { target: { value: "## Updated" } });
    fireEvent.click(getByText("保存"));
    expect(onUpdate).toHaveBeenCalledWith("t1", "## Updated");
  });

  test("キャンセルで編集モード解除（onUpdate は呼ばれない）", () => {
    const onUpdate = vi.fn();
    const { getByText } = renderPanel({ onUpdate });
    fireEvent.click(getByText("編集"));
    fireEvent.click(getByText("キャンセル"));
    expect(getByText("編集")).toBeTruthy();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  test("完了ボタンで onToggleDone(taskId) と onClose が呼ばれる", () => {
    const onToggleDone = vi.fn();
    const onClose = vi.fn();
    const { getByText } = renderPanel({ onToggleDone, onClose });
    fireEvent.click(getByText("完了にする"));
    expect(onToggleDone).toHaveBeenCalledWith("t1");
    expect(onClose).toHaveBeenCalled();
  });

  test("dependsOnEventId がある場合、依存イベントの相対時刻 + タイトルバッジを表示", () => {
    const events: Event[] = [
      {
        id: "e1",
        title: "MTG",
        startTime: "2026-04-11T14:00:00",
        endTime: "2026-04-11T15:00:00",
        projectId: "slo",
        meetUrl: null,
        hasAttachments: false,
        description: "",
        source: "manual",
        externalId: null,
        externalCalendarId: "manual",
        visibilityOverride: "none",
        recurringEventId: null,
        createdAt: "2026-04-11T00:00:00",
      },
    ];
    const { getByText } = renderPanel({
      task: { ...baseTask, dependsOnEventId: "e1" },
      events,
    });
    expect(getByText(/今日 14:00 MTG/)).toBeTruthy();
  });

  test("onChangeDependency 未指定なら依存編集 UI を表示しない", () => {
    const { queryByText } = renderPanel();
    expect(queryByText("依存イベント")).toBeNull();
  });

  test("onChangeDependency 指定時は依存編集ボタンを表示する", () => {
    const { getByText } = renderPanel({ onChangeDependency: vi.fn() });
    expect(getByText("依存イベント")).toBeTruthy();
    expect(getByText(/なし.*を変更/)).toBeTruthy();
  });

  test("依存編集 → 未来イベントを選択すると onChangeDependency(taskId, eventId) を呼ぶ", () => {
    const onChangeDependency = vi.fn();
    const events: Event[] = [
      {
        id: "e1",
        title: "MTG",
        startTime: "2026-04-11T14:00:00",
        endTime: "2026-04-11T15:00:00",
        projectId: "slo",
        meetUrl: null,
        hasAttachments: false,
        description: "",
        source: "manual",
        externalId: null,
        externalCalendarId: "manual",
        visibilityOverride: "none",
        recurringEventId: null,
        createdAt: "2026-04-11T00:00:00",
      },
    ];
    const { getByText, getByRole } = renderPanel({
      events,
      onChangeDependency,
    });
    fireEvent.click(getByText(/なし.*を変更/));
    fireEvent.change(getByRole("combobox"), { target: { value: "e1" } });
    expect(onChangeDependency).toHaveBeenCalledWith("t1", "e1");
  });

  test("依存設定済 → 「なし」を選ぶと onChangeDependency(taskId, null) を呼ぶ", () => {
    const onChangeDependency = vi.fn();
    const events: Event[] = [
      {
        id: "e1",
        title: "MTG",
        startTime: "2026-04-11T14:00:00",
        endTime: "2026-04-11T15:00:00",
        projectId: "slo",
        meetUrl: null,
        hasAttachments: false,
        description: "",
        source: "manual",
        externalId: null,
        externalCalendarId: "manual",
        visibilityOverride: "none",
        recurringEventId: null,
        createdAt: "2026-04-11T00:00:00",
      },
    ];
    const { getByText, getByRole } = renderPanel({
      task: { ...baseTask, dependsOnEventId: "e1" },
      events,
      onChangeDependency,
    });
    fireEvent.click(getByText(/MTG.*を変更/));
    fireEvent.change(getByRole("combobox"), { target: { value: "" } });
    expect(onChangeDependency).toHaveBeenCalledWith("t1", null);
  });

  test("依存先未設定の編集候補に過去イベントは出ない", () => {
    const past: Event = {
      id: "past",
      title: "過去MTG",
      startTime: "2026-04-10T14:00:00",
      endTime: "2026-04-10T15:00:00",
      projectId: "slo",
      meetUrl: null,
      hasAttachments: false,
      description: "",
      source: "manual",
      externalId: null,
      externalCalendarId: "manual",
      visibilityOverride: "none",
      recurringEventId: null,
      createdAt: "2026-04-09T00:00:00",
    };
    const future: Event = {
      id: "future",
      title: "未来MTG",
      startTime: "2026-04-12T10:00:00",
      endTime: "2026-04-12T11:00:00",
      projectId: "slo",
      meetUrl: null,
      hasAttachments: false,
      description: "",
      source: "manual",
      externalId: null,
      externalCalendarId: "manual",
      visibilityOverride: "none",
      recurringEventId: null,
      createdAt: "2026-04-09T00:00:00",
    };
    const { getByText, queryByText } = renderPanel({
      events: [past, future],
      onChangeDependency: vi.fn(),
    });
    fireEvent.click(getByText(/なし.*を変更/));
    expect(queryByText(/過去MTG/)).toBeNull();
    expect(getByText(/未来MTG/)).toBeTruthy();
  });

  test("依存先が過去イベント (削除されず残ってる) の場合は候補に保持される", () => {
    const past: Event = {
      id: "past",
      title: "過去MTG",
      startTime: "2026-04-10T14:00:00",
      endTime: "2026-04-10T15:00:00",
      projectId: "slo",
      meetUrl: null,
      hasAttachments: false,
      description: "",
      source: "manual",
      externalId: null,
      externalCalendarId: "manual",
      visibilityOverride: "none",
      recurringEventId: null,
      createdAt: "2026-04-09T00:00:00",
    };
    const future: Event = {
      id: "future",
      title: "未来MTG",
      startTime: "2026-04-12T10:00:00",
      endTime: "2026-04-12T11:00:00",
      projectId: "slo",
      meetUrl: null,
      hasAttachments: false,
      description: "",
      source: "manual",
      externalId: null,
      externalCalendarId: "manual",
      visibilityOverride: "none",
      recurringEventId: null,
      createdAt: "2026-04-09T00:00:00",
    };
    const { getByText, getAllByRole } = renderPanel({
      task: { ...baseTask, dependsOnEventId: "past" },
      events: [past, future],
      onChangeDependency: vi.fn(),
    });
    fireEvent.click(getByText(/過去MTG.*を変更/));
    const options = getAllByRole("option");
    const labels = options.map((o) => o.textContent ?? "");
    expect(labels.some((l) => l.includes("過去MTG"))).toBe(true);
    expect(labels.some((l) => l.includes("未来MTG"))).toBe(true);
  });

  test("dependsOnEventId が events に無い (削除済) 場合は依存表示を出さない", () => {
    const { queryByText } = renderPanel({
      task: { ...baseTask, dependsOnEventId: "missing" },
      events: [],
    });
    // ヘッダの依存バッジは出ない (event 解決失敗 → null)
    expect(queryByText(/MTG/)).toBeNull();
  });

  test("body が空なら「詳細を追加...」プレースホルダー", () => {
    const { getByText } = renderPanel({ task: { ...baseTask, body: "" } });
    expect(getByText("詳細を追加...")).toBeTruthy();
  });

  test("estimatedMinutes を fmtDuration で表示", () => {
    const { getByText } = renderPanel({
      task: { ...baseTask, estimatedMinutes: 90 },
    });
    expect(getByText("1h30m")).toBeTruthy();
  });
});

// ADR 0015 / #90: タスク種類 override UI。AI 初期ラベルに対する人間の override で、
// 暗黙フィードバック (task_category_changed) の起点となる。logging 自体は呼び出し側
// (AppShell) の責務なので、ここではコールバックの引数だけを担保する。
//
// 体験は依存イベントと揃える: 通常はボタンに現在値 + 「を変更」、押すと <select> に
// 切り替わり、選ぶと閉じる (onBlur でも閉じる)。
describe("TaskDetailPanel - task_category override (P3-5)", () => {
  test("onChangeCategory 未指定なら category 編集 UI を出さない (旧呼び出し互換)", () => {
    const { queryByText } = renderPanel();
    expect(queryByText("タスク種類")).toBeNull();
    expect(queryByText(/未分類\s+を変更/)).toBeNull();
  });

  test("onChangeCategory 指定時、デフォルトは「<現在値> を変更」ボタン", () => {
    const { getByText, queryByRole } = renderPanel({ onChangeCategory: vi.fn() });
    expect(getByText(/未分類\s+を変更/)).toBeTruthy();
    expect(queryByRole("combobox")).toBeNull();
  });

  test("AI 初期ラベルがある場合はボタン文言にその表示ラベルが入る", () => {
    const { getByText } = renderPanel({
      task: { ...baseTask, taskCategory: "coding" },
      onChangeCategory: vi.fn(),
    });
    expect(getByText(/コーディング\s+を変更/)).toBeTruthy();
  });

  test("ボタン押下で <select> に切り替わり、現在値が反映されている", () => {
    const { getByText, getByRole } = renderPanel({
      task: { ...baseTask, taskCategory: "coding" },
      onChangeCategory: vi.fn(),
    });
    fireEvent.click(getByText(/コーディング\s+を変更/));
    const select = getByRole("combobox") as HTMLSelectElement;
    expect(select.value).toBe("coding");
  });

  test("値変更で onChangeCategory(taskId, value) を呼び、編集モードを抜ける", () => {
    const onChangeCategory = vi.fn();
    const { getByText, getByRole, queryByRole } = renderPanel({
      task: { ...baseTask, taskCategory: "coding" },
      onChangeCategory,
    });
    fireEvent.click(getByText(/コーディング\s+を変更/));
    fireEvent.change(getByRole("combobox"), { target: { value: "doc" } });
    expect(onChangeCategory).toHaveBeenCalledWith("t1", "doc");
    // 編集モード解除 (再びボタンに戻る)
    expect(queryByRole("combobox")).toBeNull();
  });

  test("「未分類」(空文字) を選ぶと onChangeCategory(taskId, null) を呼ぶ", () => {
    const onChangeCategory = vi.fn();
    const { getByText, getByRole } = renderPanel({
      task: { ...baseTask, taskCategory: "coding" },
      onChangeCategory,
    });
    fireEvent.click(getByText(/コーディング\s+を変更/));
    fireEvent.change(getByRole("combobox"), { target: { value: "" } });
    expect(onChangeCategory).toHaveBeenCalledWith("t1", null);
  });

  test("同じ値が選ばれた場合は onChangeCategory を呼ばないが編集モードは抜ける", () => {
    const onChangeCategory = vi.fn();
    const { getByText, getByRole, queryByRole } = renderPanel({
      task: { ...baseTask, taskCategory: "coding" },
      onChangeCategory,
    });
    fireEvent.click(getByText(/コーディング\s+を変更/));
    fireEvent.change(getByRole("combobox"), { target: { value: "coding" } });
    expect(onChangeCategory).not.toHaveBeenCalled();
    expect(queryByRole("combobox")).toBeNull();
  });

  test("blur-sm で編集モードを抜ける (selecter 確定せずに閉じる)", () => {
    const onChangeCategory = vi.fn();
    const { getByText, getByRole, queryByRole } = renderPanel({
      task: { ...baseTask, taskCategory: "coding" },
      onChangeCategory,
    });
    fireEvent.click(getByText(/コーディング\s+を変更/));
    fireEvent.blur(getByRole("combobox"));
    expect(onChangeCategory).not.toHaveBeenCalled();
    expect(queryByRole("combobox")).toBeNull();
  });

  test("値域が UI に揃っている (coding / doc / research / admin / other + 未分類)", () => {
    const { getByText, getByRole } = renderPanel({ onChangeCategory: vi.fn() });
    fireEvent.click(getByText(/未分類\s+を変更/));
    const select = getByRole("combobox") as HTMLSelectElement;
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toEqual(["", "coding", "doc", "research", "admin", "other"]);
  });
});

// #170 / ADR 0038: 主観サイズ (task_size) の override UI。AI が初期値を入れた / 入れなかった
// に関わらず、ユーザーが詳細パネルから上書きできる。logging は呼び出し側 (AppShell + mutation) の
// 責務なので、ここでは callback 引数だけを担保する。category と同じ button → select パターン。
describe("TaskDetailPanel - task_size override (#170 / ADR 0038)", () => {
  test("onChangeSize 未指定なら size 編集 UI を出さない (旧呼び出し互換)", () => {
    const { queryByText } = renderPanel();
    expect(queryByText("サイズ")).toBeNull();
    expect(queryByText(/未設定\s+を変更/)).toBeNull();
  });

  test("onChangeSize 指定時、デフォルトは「未設定 を変更」ボタン (taskSize=null)", () => {
    const { getByText, queryByRole } = renderPanel({ onChangeSize: vi.fn() });
    expect(getByText(/未設定\s+を変更/)).toBeTruthy();
    expect(queryByRole("combobox")).toBeNull();
  });

  test("taskSize がある場合はボタン文言にその表示ラベルが入る", () => {
    const { getByText } = renderPanel({
      task: { ...baseTask, taskSize: "1h" },
      onChangeSize: vi.fn(),
    });
    expect(getByText(/1時間\s+を変更/)).toBeTruthy();
  });

  test("ボタン押下で <select> に切り替わり、現在値が反映されている", () => {
    const { getByText, getByRole } = renderPanel({
      task: { ...baseTask, taskSize: "1h" },
      onChangeSize: vi.fn(),
    });
    fireEvent.click(getByText(/1時間\s+を変更/));
    const select = getByRole("combobox") as HTMLSelectElement;
    expect(select.value).toBe("1h");
  });

  test("値変更で onChangeSize(taskId, value) を呼び、編集モードを抜ける", () => {
    const onChangeSize = vi.fn();
    const { getByText, getByRole, queryByRole } = renderPanel({
      task: { ...baseTask, taskSize: "1h" },
      onChangeSize,
    });
    fireEvent.click(getByText(/1時間\s+を変更/));
    fireEvent.change(getByRole("combobox"), { target: { value: "2h" } });
    expect(onChangeSize).toHaveBeenCalledWith("t1", "2h");
    expect(queryByRole("combobox")).toBeNull();
  });

  test("「未設定」(空文字) を選ぶと onChangeSize(taskId, null) を呼ぶ", () => {
    const onChangeSize = vi.fn();
    const { getByText, getByRole } = renderPanel({
      task: { ...baseTask, taskSize: "1h" },
      onChangeSize,
    });
    fireEvent.click(getByText(/1時間\s+を変更/));
    fireEvent.change(getByRole("combobox"), { target: { value: "" } });
    expect(onChangeSize).toHaveBeenCalledWith("t1", null);
  });

  test("同じ値が選ばれた場合は onChangeSize を呼ばないが編集モードは抜ける", () => {
    const onChangeSize = vi.fn();
    const { getByText, getByRole, queryByRole } = renderPanel({
      task: { ...baseTask, taskSize: "1h" },
      onChangeSize,
    });
    fireEvent.click(getByText(/1時間\s+を変更/));
    fireEvent.change(getByRole("combobox"), { target: { value: "1h" } });
    expect(onChangeSize).not.toHaveBeenCalled();
    expect(queryByRole("combobox")).toBeNull();
  });

  test("blur-sm で編集モードを抜ける", () => {
    const onChangeSize = vi.fn();
    const { getByText, getByRole, queryByRole } = renderPanel({
      task: { ...baseTask, taskSize: "1h" },
      onChangeSize,
    });
    fireEvent.click(getByText(/1時間\s+を変更/));
    fireEvent.blur(getByRole("combobox"));
    expect(onChangeSize).not.toHaveBeenCalled();
    expect(queryByRole("combobox")).toBeNull();
  });

  test("値域が UI に揃っている (15m / 30m / 1h / 2h / 4h / 1d / large + 未設定)", () => {
    const { getByText, getByRole } = renderPanel({ onChangeSize: vi.fn() });
    fireEvent.click(getByText(/未設定\s+を変更/));
    const select = getByRole("combobox") as HTMLSelectElement;
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toEqual(["", "15m", "30m", "1h", "2h", "4h", "1d", "large"]);
  });
});

// Issue #171 / ADR 0039: project 編集 UI と親→子 / 子→兄弟+親 への伝播確認 dialog。
// 体験は category と揃える: ボタン → select → 値選択。
// ただし伝播ありのとき (子持ち親 / 子) は select 後に確認 dialog を経由してから callback が呼ばれる。
// 単独タスクは dialog なしで即発火。
describe("TaskDetailPanel - project edit (Issue #171 / ADR 0039)", () => {
  const multipleProjects: Project[] = [
    { id: "slo", name: "SLO推進", color: "#2D9F45", isPrimary: true, createdAt: "" },
    { id: "career", name: "転職活動", color: "#E85D04", isPrimary: false, createdAt: "" },
  ];

  function renderWithProjects(overrides: Partial<TaskDetailPanelProps>) {
    const props: TaskDetailPanelProps = {
      task: baseTask,
      events: [],
      onClose: noop,
      onUpdate: noop,
      onToggleDone: noop,
      ...overrides,
    };
    return rtlRender(
      <ProjectsProvider projects={multipleProjects}>
        <CorrectionFactorsProvider factors={[]}>
          <TaskDetailPanel {...props} />
        </CorrectionFactorsProvider>
      </ProjectsProvider>,
    );
  }

  test("onChangeProject 未指定なら project 編集 UI を出さない (旧呼び出し互換)", () => {
    const { queryByText } = renderPanel();
    expect(queryByText("プロジェクト")).toBeNull();
  });

  test("onChangeProject 指定時、デフォルトは「<現在 project> を変更」ボタン", () => {
    const { getByText } = renderWithProjects({ onChangeProject: vi.fn() });
    expect(getByText(/SLO推進\s+を変更/)).toBeTruthy();
  });

  test("project 未設定 (空文字) なら「未設定 を変更」ボタン", () => {
    const { getByText } = renderWithProjects({
      task: { ...baseTask, projectId: "" },
      onChangeProject: vi.fn(),
    });
    expect(getByText(/未設定\s+を変更/)).toBeTruthy();
  });

  test("ボタン押下で <select> に切り替わり、現在値が反映されている", () => {
    const { getByText, getAllByRole } = renderWithProjects({ onChangeProject: vi.fn() });
    fireEvent.click(getByText(/SLO推進\s+を変更/));
    // 依存イベント / category / size と並ぶので select が複数になる前提。
    // project は最初に出るので getAllByRole("combobox")[0] が project select。
    const project = getAllByRole("combobox")[0] as HTMLSelectElement;
    expect(project.value).toBe("slo");
    const values = Array.from(project.options).map((o) => o.value);
    expect(values).toEqual(["", "slo", "career"]);
  });

  test("単独タスク (tasks 未指定) で別 project を選ぶと dialog 出ずに即 onChangeProject を呼ぶ", () => {
    const onChangeProject = vi.fn();
    const { getByText, getAllByRole, queryByRole } = renderWithProjects({ onChangeProject });
    fireEvent.click(getByText(/SLO推進\s+を変更/));
    fireEvent.change(getAllByRole("combobox")[0], { target: { value: "career" } });
    expect(onChangeProject).toHaveBeenCalledWith("t1", "career");
    expect(queryByRole("dialog", { name: "プロジェクト変更の確認" })).toBeNull();
  });

  test("「未設定」(空文字) を選ぶと onChangeProject(taskId, null) を呼ぶ", () => {
    const onChangeProject = vi.fn();
    const { getByText, getAllByRole } = renderWithProjects({ onChangeProject });
    fireEvent.click(getByText(/SLO推進\s+を変更/));
    fireEvent.change(getAllByRole("combobox")[0], { target: { value: "" } });
    expect(onChangeProject).toHaveBeenCalledWith("t1", null);
  });

  test("同値選択は onChangeProject を呼ばない", () => {
    const onChangeProject = vi.fn();
    const { getByText, getAllByRole } = renderWithProjects({ onChangeProject });
    fireEvent.click(getByText(/SLO推進\s+を変更/));
    fireEvent.change(getAllByRole("combobox")[0], { target: { value: "slo" } });
    expect(onChangeProject).not.toHaveBeenCalled();
  });

  test("親タスク (子あり) で別 project を選ぶと dialog が出て onChangeProject はまだ呼ばれない", () => {
    const onChangeProject = vi.fn();
    const parent: Task = { ...baseTask, id: "parent" };
    const child1: Task = { ...baseTask, id: "c1", parentTaskId: "parent" };
    const child2: Task = { ...baseTask, id: "c2", parentTaskId: "parent" };
    const { getByText, getAllByRole, getByRole } = renderWithProjects({
      task: parent,
      tasks: [parent, child1, child2],
      onChangeProject,
    });
    fireEvent.click(getByText(/SLO推進\s+を変更/));
    fireEvent.change(getAllByRole("combobox")[0], { target: { value: "career" } });
    expect(onChangeProject).not.toHaveBeenCalled();
    expect(getByRole("dialog", { name: "プロジェクト変更の確認" })).toBeTruthy();
    // 件数文言: 子タスクが 2 件
    expect(getByText(/2 件の子タスクも.*転職活動/)).toBeTruthy();
  });

  test("親タスク dialog: confirm で onChangeProject を呼んで dialog を閉じる", () => {
    const onChangeProject = vi.fn();
    const parent: Task = { ...baseTask, id: "parent" };
    const child: Task = { ...baseTask, id: "c1", parentTaskId: "parent" };
    const { getByText, getAllByRole, getByRole, queryByRole } = renderWithProjects({
      task: parent,
      tasks: [parent, child],
      onChangeProject,
    });
    fireEvent.click(getByText(/SLO推進\s+を変更/));
    fireEvent.change(getAllByRole("combobox")[0], { target: { value: "career" } });
    fireEvent.click(getByRole("button", { name: "変更する" }));
    expect(onChangeProject).toHaveBeenCalledWith("parent", "career");
    expect(queryByRole("dialog", { name: "プロジェクト変更の確認" })).toBeNull();
  });

  test("親タスク dialog: cancel で onChangeProject は呼ばれず dialog を閉じる", () => {
    const onChangeProject = vi.fn();
    const parent: Task = { ...baseTask, id: "parent" };
    const child: Task = { ...baseTask, id: "c1", parentTaskId: "parent" };
    const { getByText, getAllByRole, getByRole, queryByRole } = renderWithProjects({
      task: parent,
      tasks: [parent, child],
      onChangeProject,
    });
    fireEvent.click(getByText(/SLO推進\s+を変更/));
    fireEvent.change(getAllByRole("combobox")[0], { target: { value: "career" } });
    fireEvent.click(getByRole("button", { name: "キャンセル" }));
    expect(onChangeProject).not.toHaveBeenCalled();
    expect(queryByRole("dialog", { name: "プロジェクト変更の確認" })).toBeNull();
  });

  test("子タスクで別 project を選ぶと「親タスクと N 件の兄弟タスクも...」文言を表示する", () => {
    const onChangeProject = vi.fn();
    const parent: Task = { ...baseTask, id: "parent" };
    const target: Task = { ...baseTask, id: "child-target", parentTaskId: "parent" };
    const sibling: Task = { ...baseTask, id: "sibling", parentTaskId: "parent" };
    const { getByText, getAllByRole, getByRole } = renderWithProjects({
      task: target,
      tasks: [parent, target, sibling],
      onChangeProject,
    });
    fireEvent.click(getByText(/SLO推進\s+を変更/));
    fireEvent.change(getAllByRole("combobox")[0], { target: { value: "career" } });
    // 兄弟は target を除いて 1 件
    expect(getByText(/親タスクと 1 件の兄弟タスクも.*転職活動/)).toBeTruthy();
    fireEvent.click(getByRole("button", { name: "変更する" }));
    expect(onChangeProject).toHaveBeenCalledWith("child-target", "career");
  });
});

// AI 分解情報エリア (P3-15 / ADR 0021 §3)。
// 親が `latestDecomposeLog` か `onTriggerDecompose` を渡したときだけセクションが描画される。
describe("TaskDetailPanel - AI 分解情報エリア (P3-15)", () => {
  test("latestDecomposeLog / onTriggerDecompose 未指定なら AI 分解情報エリアを描画しない (旧呼び出し互換)", () => {
    const { queryByText } = renderPanel();
    expect(queryByText("AI 分解")).toBeNull();
    expect(queryByText("AI 分解未試行")).toBeNull();
  });

  test("decomposeStatus=none + onTriggerDecompose 指定: 「AI 分解未試行」と「AI 分解を実行」ボタンを表示する", () => {
    const onTriggerDecompose = vi.fn();
    const { getByRole, getByText } = renderPanel({
      task: { ...baseTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
      onTriggerDecompose,
    });
    expect(getByText("AI 分解未試行")).toBeTruthy();
    const btn = getByRole("button", { name: "AI 分解を実行" });
    expect(btn).toBeTruthy();
    expect((btn as HTMLButtonElement).disabled).toBe(false);
  });

  test("AI 分解を実行ボタン押下で onTriggerDecompose(taskId) を呼ぶ", () => {
    const onTriggerDecompose = vi.fn();
    const { getByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
      onTriggerDecompose,
    });
    fireEvent.click(getByRole("button", { name: "AI 分解を実行" }));
    expect(onTriggerDecompose).toHaveBeenCalledWith("t1");
  });

  test("aiEnabled=false なら「AI 分解を実行」ボタンが disabled", () => {
    const onTriggerDecompose = vi.fn();
    const { getByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
      aiEnabled: false,
      onTriggerDecompose,
    });
    const btn = getByRole("button", { name: "AI 分解を実行" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  test("decomposeStatus=decomposing は「分解中…」を表示し、再実行ボタンは出さない", () => {
    const { getByText, queryByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "decomposing" },
      latestDecomposeLog: null,
      onTriggerDecompose: vi.fn(),
    });
    expect(getByText("分解中…")).toBeTruthy();
    expect(queryByRole("button", { name: "AI 分解を実行" })).toBeNull();
    expect(queryByRole("button", { name: "再実行" })).toBeNull();
  });

  test("decomposeStatus=decomposed: 子タスク件数を表示し、再実行ボタンは出さない", () => {
    const log: LatestDecomposeLog = {
      action_type: "task_decomposed",
      metadata: { task_id: "t1", child_ids: ["c1", "c2", "c3"], raw_response: "raw" },
      created_at: "2026-04-11T00:30:00.000Z",
    };
    const { getByText, queryByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "decomposed" },
      latestDecomposeLog: log,
      onTriggerDecompose: vi.fn(),
    });
    expect(getByText("分解完了（子タスク 3 件）")).toBeTruthy();
    expect(queryByRole("button", { name: "再実行" })).toBeNull();
    expect(queryByRole("button", { name: "AI 分解を実行" })).toBeNull();
  });

  test("decomposeStatus=skipped: 「AI が分解不要と判断」を表示し、再実行ボタンは出さない", () => {
    const log: LatestDecomposeLog = {
      action_type: "task_decompose_skipped",
      metadata: { task_id: "t1", raw_response: "small task, not splitting" },
      created_at: "2026-04-11T00:30:00.000Z",
    };
    const { getByText, queryByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "skipped" },
      latestDecomposeLog: log,
      onTriggerDecompose: vi.fn(),
    });
    expect(getByText("AI が分解不要と判断")).toBeTruthy();
    expect(queryByRole("button", { name: "再実行" })).toBeNull();
  });

  test("decomposeStatus=failed (quota_exhausted): reason 文言と「再実行」ボタンを表示する", () => {
    const log: LatestDecomposeLog = {
      action_type: "task_decompose_failed",
      metadata: { task_id: "t1", reason: "quota_exhausted", error_message: "429" },
      created_at: "2026-04-11T00:30:00.000Z",
    };
    const onTriggerDecompose = vi.fn();
    const { getByText, getByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "failed" },
      latestDecomposeLog: log,
      onTriggerDecompose,
    });
    expect(getByText(/分解失敗 — AI のクォータ上限に達しました/)).toBeTruthy();
    const btn = getByRole("button", { name: "再実行" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
  });

  test("再実行ボタン押下で onTriggerDecompose(taskId) を呼ぶ", () => {
    const log: LatestDecomposeLog = {
      action_type: "task_decompose_failed",
      metadata: { task_id: "t1", reason: "upstream_unavailable" },
      created_at: "2026-04-11T00:30:00.000Z",
    };
    const onTriggerDecompose = vi.fn();
    const { getByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "failed" },
      latestDecomposeLog: log,
      onTriggerDecompose,
    });
    fireEvent.click(getByRole("button", { name: "再実行" }));
    expect(onTriggerDecompose).toHaveBeenCalledWith("t1");
  });

  test("failed + aiEnabled=false: 「再実行」ボタンは disabled", () => {
    const log: LatestDecomposeLog = {
      action_type: "task_decompose_failed",
      metadata: { task_id: "t1", reason: "internal_error" },
      created_at: "2026-04-11T00:30:00.000Z",
    };
    const { getByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "failed" },
      latestDecomposeLog: log,
      aiEnabled: false,
      onTriggerDecompose: vi.fn(),
    });
    expect((getByRole("button", { name: "再実行" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("decomposed: raw_response が <details>/<summary> で折りたたみ表示されている", () => {
    const log: LatestDecomposeLog = {
      action_type: "task_decomposed",
      metadata: {
        task_id: "t1",
        child_ids: ["c1"],
        raw_response: "[{title:'準備', estimated:30}]",
      },
      created_at: "2026-04-11T00:30:00.000Z",
    };
    const { getByText, container } = renderPanel({
      task: { ...baseTask, decomposeStatus: "decomposed" },
      latestDecomposeLog: log,
      onTriggerDecompose: vi.fn(),
    });
    const summary = getByText("AI 応答を表示");
    expect(summary.tagName.toLowerCase()).toBe("summary");
    const details = container.querySelector("details") as HTMLDetailsElement;
    expect(details).toBeTruthy();
    // 初期状態は閉じている
    expect(details.open).toBe(false);
    // raw response が DOM 内に存在 (details が閉じていても content は描画される)
    expect(getByText(/準備/)).toBeTruthy();
  });

  test("isDecomposeLogLoading=true: spinner (読み込み中) を表示し、raw response は出さない", () => {
    const { getByText, queryByText } = renderPanel({
      task: { ...baseTask, decomposeStatus: "decomposed" },
      latestDecomposeLog: null,
      isDecomposeLogLoading: true,
      onTriggerDecompose: vi.fn(),
    });
    expect(getByText("読み込み中…")).toBeTruthy();
    expect(queryByText("AI 応答を表示")).toBeNull();
    expect(queryByText("履歴なし")).toBeNull();
  });

  test("decomposed だが action_log が無い (legacy data) → 「履歴なし」", () => {
    const { getByText, queryByText } = renderPanel({
      task: { ...baseTask, decomposeStatus: "decomposed" },
      latestDecomposeLog: null,
      onTriggerDecompose: vi.fn(),
    });
    expect(getByText("履歴なし")).toBeTruthy();
    expect(queryByText("AI 応答を表示")).toBeNull();
  });

  test("failed で raw_response が無い (generate 自体が throw) ケースは AI 応答なし表示", () => {
    const log: LatestDecomposeLog = {
      action_type: "task_decompose_failed",
      metadata: { task_id: "t1", reason: "upstream_unavailable", error_message: "ETIMEDOUT" },
      created_at: "2026-04-11T00:30:00.000Z",
    };
    const { getByText } = renderPanel({
      task: { ...baseTask, decomposeStatus: "failed" },
      latestDecomposeLog: log,
      onTriggerDecompose: vi.fn(),
    });
    expect(getByText("AI 応答なし")).toBeTruthy();
  });

  test("AI 分解情報エリアは role=region (aria-label='AI 分解情報') として scope できる", () => {
    const { getByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
      onTriggerDecompose: vi.fn(),
    });
    // <section aria-label="..."> は ARIA で region として扱われる
    const section = getByRole("region", { name: "AI 分解情報" });
    expect(section).toBeTruthy();
  });
});

describe("TaskDetailPanel: 見積もり補正 (P3-9 / #93、ADR 0026)", () => {
  test("補正なし (category null) は元値だけを faint で出し、自然文は出さない", () => {
    const { getByText, queryByText } = renderPanel(
      { task: { ...baseTask, estimatedMinutes: 30, taskCategory: null } },
      {
        factors: [{ taskCategory: "doc", factor: 2.2, sampleCount: 7 }],
      },
    );
    expect(getByText("30m")).toBeTruthy();
    expect(queryByText(/同じ種類のタスク/)).toBeNull();
    expect(queryByText(/あなたの見積もり/)).toBeNull();
  });

  test("補正適用時はヘッダに補正後を出し、title 下の自然文に元値と倍率を添える", () => {
    const { getByText, queryByText } = renderPanel(
      {
        task: { ...baseTask, estimatedMinutes: 30, taskCategory: "doc" },
      },
      {
        factors: [{ taskCategory: "doc", factor: 2.2, sampleCount: 7 }],
      },
    );
    // ヘッダに補正後の値 (30 * 2.2 = 66 → 1h06m)
    expect(getByText("1h06m")).toBeTruthy();
    // 自然文ライン (補正の存在は明言しない、ADR 0026)
    expect(getByText(/あなたの見積もり 30m/)).toBeTruthy();
    expect(getByText(/同じ種類のタスクは平均 2\.2 倍かかっています/)).toBeTruthy();
    // ADR 0026: 「補正係数」「補正済み」「元」「確保」等のラベルは出さない
    expect(queryByText(/補正/)).toBeNull();
    expect(queryByText(/^元 /)).toBeNull();
  });

  test("最小サンプル数閾値未満は補正なし扱い (元値のみ + 自然文なし)", () => {
    const { getByText, queryByText } = renderPanel(
      {
        task: { ...baseTask, estimatedMinutes: 30, taskCategory: "doc" },
      },
      {
        factors: [{ taskCategory: "doc", factor: 2.2, sampleCount: 2 }],
      },
    );
    expect(getByText("30m")).toBeTruthy();
    expect(queryByText(/同じ種類のタスク/)).toBeNull();
  });

  test("estimatedMinutes が null なら見積もり関連の表示は一切出ない", () => {
    const { queryByText } = renderPanel(
      { task: { ...baseTask, estimatedMinutes: null, taskCategory: "doc" } },
      { factors: [{ taskCategory: "doc", factor: 2.2, sampleCount: 7 }] },
    );
    expect(queryByText(/30m/)).toBeNull();
    expect(queryByText(/あなたの見積もり/)).toBeNull();
  });
});

// 子タスクの再分解 (Issue #121 / ADR 0027): 親 (parentTaskId=null) と子 (parentTaskId 有り) で
// 同じ AI 分解情報スロットを共用しつつ、ボタン文言と handler が切り替わる。
const childTask: Task = {
  ...baseTask,
  id: "child-B",
  parentTaskId: "parent-1",
  title: "本文を書く",
};

describe("TaskDetailPanel - 子タスクの再分解 (Issue #121 / ADR 0027)", () => {
  test("子タスク + onTriggerResplit 指定: 「もっと細かく」ボタンを表示する", () => {
    const onTriggerResplit = vi.fn();
    const { getByRole, queryByRole } = renderPanel({
      task: { ...childTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
      onTriggerResplit,
    });
    const btn = getByRole("button", { name: "もっと細かく" });
    expect(btn).toBeTruthy();
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    // 親側の文言は出ない
    expect(queryByRole("button", { name: "AI 分解を実行" })).toBeNull();
  });

  test("「もっと細かく」押下で onTriggerResplit(taskId) を呼ぶ", () => {
    const onTriggerResplit = vi.fn();
    const { getByRole } = renderPanel({
      task: { ...childTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
      onTriggerResplit,
    });
    fireEvent.click(getByRole("button", { name: "もっと細かく" }));
    expect(onTriggerResplit).toHaveBeenCalledWith("child-B");
  });

  test("子タスク + decomposeStatus=failed: 「もっと細かく」が引き続き出てリトライを兼ねる", () => {
    const log: LatestDecomposeLog = {
      action_type: "task_decompose_failed",
      metadata: { task_id: "child-B", reason: "upstream_unavailable" },
      created_at: "2026-04-30T09:30:00.000Z",
    };
    const onTriggerResplit = vi.fn();
    const { getByRole, queryByRole } = renderPanel({
      task: { ...childTask, decomposeStatus: "failed" },
      latestDecomposeLog: log,
      onTriggerResplit,
    });
    expect(getByRole("button", { name: "もっと細かく" })).toBeTruthy();
    // 親側の「再実行」文言は出ない (子は 1 つのボタンで初回 / リトライを兼ねる)
    expect(queryByRole("button", { name: "再実行" })).toBeNull();
  });

  test("子タスク + onTriggerResplit 未指定: ボタンを出さない (旧呼び出し互換)", () => {
    const { queryByRole } = renderPanel({
      task: { ...childTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
    });
    expect(queryByRole("button", { name: "もっと細かく" })).toBeNull();
    expect(queryByRole("button", { name: "AI 分解を実行" })).toBeNull();
  });

  test("子タスクで onTriggerDecompose のみ渡されてもボタンは出ない (親の handler は子に流用しない)", () => {
    const onTriggerDecompose = vi.fn();
    const { queryByRole } = renderPanel({
      task: { ...childTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
      onTriggerDecompose,
    });
    expect(queryByRole("button", { name: "もっと細かく" })).toBeNull();
    expect(queryByRole("button", { name: "AI 分解を実行" })).toBeNull();
  });

  test("子タスク + aiEnabled=false: 「もっと細かく」が disabled", () => {
    const onTriggerResplit = vi.fn();
    const { getByRole } = renderPanel({
      task: { ...childTask, decomposeStatus: "none" },
      latestDecomposeLog: null,
      aiEnabled: false,
      onTriggerResplit,
    });
    expect((getByRole("button", { name: "もっと細かく" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  test("子タスク + decomposeStatus=decomposing: ボタンを出さず「分解中…」のみ", () => {
    const { getByText, queryByRole } = renderPanel({
      task: { ...childTask, decomposeStatus: "decomposing" },
      latestDecomposeLog: null,
      onTriggerResplit: vi.fn(),
    });
    expect(getByText("分解中…")).toBeTruthy();
    expect(queryByRole("button", { name: "もっと細かく" })).toBeNull();
  });

  test("親タスク (parentTaskId=null) + onTriggerResplit のみ: 「もっと細かく」は出ない (親は decompose 経路)", () => {
    const onTriggerResplit = vi.fn();
    const { queryByRole } = renderPanel({
      task: { ...baseTask, decomposeStatus: "none" }, // baseTask は parentTaskId: null
      latestDecomposeLog: null,
      onTriggerResplit,
    });
    expect(queryByRole("button", { name: "もっと細かく" })).toBeNull();
    expect(queryByRole("button", { name: "AI 分解を実行" })).toBeNull();
  });
});

// 完了条件 (deliverable / done / first_step) の表示・編集 (#246 / ADR 0061 / 0066)。
// AI 分解が初期値を入れ、user が詳細パネルで上書きする。3 項目はまとめて編集し、
// callback には trim 済みの値が渡る。section は role=region で scope できる。
describe("TaskDetailPanel - 完了条件 (#246 / ADR 0061 / 0066)", () => {
  test("onChangeCompletionCriteria 未指定なら完了条件 UI を出さない (旧呼び出し互換)", () => {
    const { queryByRole } = renderPanel();
    expect(queryByRole("region", { name: "完了条件" })).toBeNull();
  });

  test("onChangeCompletionCriteria 指定時、3 項目を表示する (値あり / 未設定の出し分け)", () => {
    const { getByRole } = renderPanel({
      task: { ...baseTask, deliverable: "API クライアント", done: "", firstStep: "" },
      onChangeCompletionCriteria: vi.fn(),
    });
    const section = getByRole("region", { name: "完了条件" });
    expect(within(section).getByText("API クライアント")).toBeTruthy();
    // done / firstStep は空文字 → 「未設定」表示
    expect(within(section).getAllByText("未設定")).toHaveLength(2);
  });

  test("「完了条件を編集」押下で入力欄 + 保存 / キャンセルに切り替わる", () => {
    const { getByRole } = renderPanel({ onChangeCompletionCriteria: vi.fn() });
    const section = getByRole("region", { name: "完了条件" });
    fireEvent.click(within(section).getByRole("button", { name: "完了条件を編集" }));
    expect(within(section).getByLabelText("成果物")).toBeTruthy();
    expect(within(section).getByLabelText("完了の判定")).toBeTruthy();
    expect(within(section).getByLabelText("最初の一歩")).toBeTruthy();
    expect(within(section).getByRole("button", { name: "保存" })).toBeTruthy();
    expect(within(section).getByRole("button", { name: "キャンセル" })).toBeTruthy();
  });

  test("編集 → 入力 → 保存で onChangeCompletionCriteria(taskId, 3 項目) を呼ぶ (前後空白は trim)", () => {
    const onChangeCompletionCriteria = vi.fn();
    const { getByRole } = renderPanel({ onChangeCompletionCriteria });
    const section = getByRole("region", { name: "完了条件" });
    fireEvent.click(within(section).getByRole("button", { name: "完了条件を編集" }));
    fireEvent.change(within(section).getByLabelText("成果物"), {
      target: { value: "  成果物 X  " },
    });
    fireEvent.change(within(section).getByLabelText("完了の判定"), {
      target: { value: "条件 Y" },
    });
    fireEvent.change(within(section).getByLabelText("最初の一歩"), {
      target: { value: "一手 Z" },
    });
    fireEvent.click(within(section).getByRole("button", { name: "保存" }));
    expect(onChangeCompletionCriteria).toHaveBeenCalledWith("t1", {
      deliverable: "成果物 X",
      done: "条件 Y",
      firstStep: "一手 Z",
    });
  });

  test("保存後は display モードに戻り、入力欄は消える", () => {
    const { getByRole } = renderPanel({ onChangeCompletionCriteria: vi.fn() });
    const section = getByRole("region", { name: "完了条件" });
    fireEvent.click(within(section).getByRole("button", { name: "完了条件を編集" }));
    fireEvent.click(within(section).getByRole("button", { name: "保存" }));
    expect(within(section).queryByLabelText("成果物")).toBeNull();
    expect(within(section).getByRole("button", { name: "完了条件を編集" })).toBeTruthy();
  });

  test("キャンセルで onChangeCompletionCriteria は呼ばれず display モードに戻る", () => {
    const onChangeCompletionCriteria = vi.fn();
    const { getByRole } = renderPanel({ onChangeCompletionCriteria });
    const section = getByRole("region", { name: "完了条件" });
    fireEvent.click(within(section).getByRole("button", { name: "完了条件を編集" }));
    fireEvent.change(within(section).getByLabelText("成果物"), {
      target: { value: "破棄される" },
    });
    fireEvent.click(within(section).getByRole("button", { name: "キャンセル" }));
    expect(onChangeCompletionCriteria).not.toHaveBeenCalled();
    expect(within(section).getByRole("button", { name: "完了条件を編集" })).toBeTruthy();
  });

  test("編集開始時、入力欄には現在の完了条件値が入っている", () => {
    const { getByRole } = renderPanel({
      task: { ...baseTask, deliverable: "既存成果物", done: "既存完了", firstStep: "既存一手" },
      onChangeCompletionCriteria: vi.fn(),
    });
    const section = getByRole("region", { name: "完了条件" });
    fireEvent.click(within(section).getByRole("button", { name: "完了条件を編集" }));
    expect((within(section).getByLabelText("成果物") as HTMLInputElement).value).toBe("既存成果物");
    expect((within(section).getByLabelText("完了の判定") as HTMLInputElement).value).toBe(
      "既存完了",
    );
    expect((within(section).getByLabelText("最初の一歩") as HTMLInputElement).value).toBe(
      "既存一手",
    );
  });
});
