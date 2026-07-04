import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";

/* ============================================================
   TYPES
   ============================================================ */

type Todo = {
  id: number;
  title: string;
  description: string;
  dueDate: string;
  done: boolean;
  parentId: number | null;
  completedAt: string | null; // "YYYY-MM-DD HH:MM:SS" | null
};

type Filter = "all" | "todo" | "done";
type ViewMode = "tree" | "calendar";

type EditState = {
  title: string;
  description: string;
  dueDate: string;
};

type CreateModalState = {
  open: boolean;
  parentId: number | null;
  title: string;
  description: string;
  dueDate: string;
};

type KoTier = 1 | 2 | 3 | 4;

type KoEffectState = {
  key: number;
  count: number;
  tier: KoTier;
  label: string;
  sub: string;
};

type DayStat = { date: string; count: number };

/* ============================================================
   THEME
   すべての色・余白・角丸をここに集約する。
   デザインを調整する際はこのオブジェクトだけ触れば良い。
   ============================================================ */

const theme = {
  color: {
    bg: "#F6F5F1",
    surface: "#FFFFFF",
    surfaceAlt: "#FBFAF7",
    border: "#E4E1DA",
    borderStrong: "#D3CFC2",
    text: "#24262B",
    textMuted: "#6B6F76",
    textFaint: "#A3A6AC",
    accent: "#2F6F5E",
    accentSoft: "#E4EFEC",
    danger: "#B3261E",
    dangerSoft: "#F7E6E4",
    overlay: "rgba(24, 26, 22, 0.45)",
  },
  radius: { sm: 6, md: 10, lg: 16 },
  shadow: {
    sm: "0 1px 2px rgba(20,20,15,0.05)",
    md: "0 8px 24px rgba(20,20,15,0.12)",
  },
  font:
    "-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Yu Gothic UI', 'Segoe UI', sans-serif",
} as const;

/* 見た目のホバー等、インラインstyleでは書けない部分だけCSSで補う */
const GLOBAL_CSS = `
  * { text-align: left; }

  .ta-btn { cursor: pointer; border: none; transition: background 0.15s ease, opacity 0.15s ease; }
  .ta-btn:active { transform: translateY(1px); }
  .ta-btn:disabled { opacity: 0.5; cursor: not-allowed; }

  .ta-row:hover { background: ${theme.color.surfaceAlt}; }
  .ta-row { transition: background 0.12s ease; }

  .ta-cal-cell:hover { background: ${theme.color.accentSoft} !important; }

  .ta-input, .ta-textarea {
    font-family: ${theme.font};
    border: 1px solid ${theme.color.border};
    border-radius: ${theme.radius.sm}px;
    padding: 6px 8px;
    font-size: 13px;
    color: ${theme.color.text};
    background: ${theme.color.surface};
    outline: none;
  }
  .ta-input:focus, .ta-textarea:focus {
    border-color: ${theme.color.accent};
    box-shadow: 0 0 0 2px ${theme.color.accentSoft};
  }

  .ta-scroll::-webkit-scrollbar { width: 10px; }
  .ta-scroll::-webkit-scrollbar-thumb { background: ${theme.color.borderStrong}; border-radius: 8px; }

  /* ---------- 完了操作そのものの手触り ----------
     毎回のタスク完了で使われるのはこれだけ。全画面演出は節目のみ。 */

  .ta-row-pulse {
    animation: ta-row-pulse-anim 0.55s ease-out;
  }
  @keyframes ta-row-pulse-anim {
    0%   { background: ${theme.color.accentSoft}; }
    100% { background: transparent; }
  }

  /* 完了操作でリストから消えていく行の「退場」演出（今日/未完了タブなど） */
  .ta-row-exit {
    animation: ta-row-exit-anim 0.42s ease forwards;
  }
  @keyframes ta-row-exit-anim {
    0%   { opacity: 1; transform: translateX(0); }
    100% { opacity: 0; transform: translateX(14px); }
  }

  /* カスタムチェックボックス：チェックが「にゅるっ」と描かれる */
  .ta-check {
    width: 18px;
    height: 18px;
    border-radius: 5px;
    border: 1.5px solid ${theme.color.borderStrong};
    background: ${theme.color.surface};
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    box-sizing: border-box;
    transition: background 0.18s ease, border-color 0.18s ease;
  }
  .ta-check.done {
    background: ${theme.color.accent};
    border-color: ${theme.color.accent};
  }
  .ta-check svg { width: 12px; height: 12px; overflow: visible; }
  .ta-check path {
    fill: none;
    stroke: #fff;
    stroke-width: 3;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: 20;
    stroke-dashoffset: 0;
  }
  .ta-check:not(.done) path { stroke-dashoffset: 20; }
  .ta-check.just-checked path {
    stroke-dashoffset: 20;
    animation: ta-check-draw-anim 0.3s ease-out forwards;
  }
  @keyframes ta-check-draw-anim {
    to { stroke-dashoffset: 0; }
  }

  /* タイトルの取り消し線が「描かれていく」演出（完了した瞬間だけ再生） */
  .ta-strike-wrap { position: relative; display: inline-block; }
  .ta-strike-wrap.ta-strike-active::after {
    content: "";
    position: absolute;
    left: 0;
    top: 52%;
    height: 2px;
    width: 0;
    background: currentColor;
    animation: ta-strike-draw-anim 0.32s ease-out forwards;
  }
  @keyframes ta-strike-draw-anim {
    from { width: 0; }
    to   { width: 100%; }
  }

  /* ---------- 節目のみに発火する大きめ演出 ---------- */

  .ta-shake { animation: ta-shake-anim 0.4s ease-in-out; }
  @keyframes ta-shake-anim {
    0%, 100% { transform: translate(0, 0); }
    20% { transform: translate(-6px, 2px); }
    40% { transform: translate(6px, -2px); }
    60% { transform: translate(-4px, 2px); }
    80% { transform: translate(4px, -1px); }
  }

  .ta-ko-overlay {
    position: fixed;
    inset: 0;
    z-index: 200;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .ta-ko-flash {
    position: absolute;
    inset: 0;
    background: #fff;
    opacity: 0;
    animation: ta-ko-flash-anim 0.45s ease-out forwards;
  }
  @keyframes ta-ko-flash-anim {
    0% { opacity: 0.5; }
    100% { opacity: 0; }
  }

  .ta-ko-text {
    display: inline-block;
    font-weight: 900;
    font-style: italic;
    font-size: 56px;
    letter-spacing: 2px;
    color: #fff;
    -webkit-text-stroke: 2px #1a1a1a;
    text-shadow: 4px 4px 0 rgba(0,0,0,0.25);
    transform: scale(3) rotate(-10deg);
    opacity: 0;
    animation: ta-ko-pop 0.9s cubic-bezier(.2,1.4,.4,1) forwards;
  }
  @keyframes ta-ko-pop {
    0%   { transform: scale(3) rotate(-10deg); opacity: 0; }
    35%  { transform: scale(1) rotate(-4deg); opacity: 1; }
    55%  { transform: scale(1.08) rotate(2deg); }
    70%  { transform: scale(1) rotate(0deg); }
    85%  { opacity: 1; }
    100% { transform: scale(1) translateY(-40px); opacity: 0; }
  }

  .ta-ko-combo {
    margin-top: 10px;
    font-size: 13px;
    font-weight: 700;
    color: #fff;
    background: rgba(0,0,0,0.55);
    padding: 4px 14px;
    border-radius: 999px;
    opacity: 0;
    animation: ta-ko-combo-anim 1.4s ease-out 0.15s forwards;
  }
  @keyframes ta-ko-combo-anim {
    0%   { opacity: 0; transform: translateY(6px); }
    20%  { opacity: 1; transform: translateY(0); }
    80%  { opacity: 1; }
    100% { opacity: 0; transform: translateY(-6px); }
  }

  .ta-ko-tier-1 .ta-ko-text { color: #fff; }
  .ta-ko-tier-2 .ta-ko-text { color: #FFD447; }
  .ta-ko-tier-3 .ta-ko-text { color: #FF7A45; font-size: 68px; }
  .ta-ko-tier-4 .ta-ko-text {
    font-size: 80px;
    background: linear-gradient(90deg, #FF5F6D, #FFC371, #6BD98A, #4F9BFF, #C77DFF);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }

  /* ---------- 今日できたことパネル ---------- */

  .ta-achv-item {
    animation: ta-achv-in-anim 0.3s ease-out;
  }
  @keyframes ta-achv-in-anim {
    0%   { opacity: 0; transform: translateX(-6px); }
    100% { opacity: 1; transform: translateX(0); }
  }
`;

/* ============================================================
   SOUND
   `src/assets/se/` フォルダ内の *.wav をビルド時に自動収集し、
   完了操作のたびにその中からランダムに1つ再生する。
   ============================================================ */

const seModules = import.meta.glob("./assets/se/*.wav", { eager: true }) as Record<
  string,
  { default: string }
>;

const SE_FILES: string[] = Object.values(seModules).map((m) => m.default);

let lastSeIndex = -1;

function playRandomSE(volume = 1) {
  if (SE_FILES.length === 0) {
    console.warn("SE用のwavファイルが見つかりません（src/assets/se/ を確認してください）");
    return;
  }

  let index = Math.floor(Math.random() * SE_FILES.length);
  if (SE_FILES.length > 1 && index === lastSeIndex) {
    index = (index + 1) % SE_FILES.length;
  }
  lastSeIndex = index;

  try {
    const audio = new Audio(SE_FILES[index]);
    audio.volume = Math.min(1, Math.max(0, volume));
    audio.play().catch(() => {});
  } catch {
    // 再生できない環境では黙って無視する
  }
}

/* ============================================================
   DATE HELPERS
   ============================================================ */

const pad2 = (n: number) => String(n).padStart(2, "0");

const formatDateKey = (year: number, month: number, day: number) =>
  `${year}-${pad2(month + 1)}-${pad2(day)}`;

const getTodayKey = () => {
  const d = new Date();
  return formatDateKey(d.getFullYear(), d.getMonth(), d.getDate());
};

const isSameCalendarDay = (date: Date, year: number, month: number, day: number) =>
  date.getFullYear() === year && date.getMonth() === month && date.getDate() === day;

function sortByDueDate(a: Todo, b: Todo) {
  const aEmpty = !a.dueDate;
  const bEmpty = !b.dueDate;
  if (aEmpty && !bEmpty) return -1;
  if (!aEmpty && bEmpty) return 1;
  if (!aEmpty && !bEmpty) {
    return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
  }
  return a.id - b.id;
}

/** "YYYY-MM-DD HH:MM:SS" から "HH:MM" だけ取り出す（今日できたことパネル用） */
function formatTimeOnly(completedAt: string) {
  const parts = completedAt.split(" ");
  if (parts.length < 2) return completedAt;
  return parts[1].slice(0, 5);
}

/* ============================================================
   節目判定 & 演出テキスト
   毎回ではなく「意味のある瞬間」だけ大きな演出を出すことで、
   派手さに慣れて効果が薄れるのを防ぐ（可変報酬に近い設計）。
   ============================================================ */

const MILESTONE_MESSAGES = [
  "ナイス！",
  "いいね、その調子",
  "積み上がってる",
  "着実に進行中",
];

// ★変動報酬用の“激レア”テキスト。節目とは無関係に、ごく低確率（既定2%）で
//   通常の完了操作にだけ紛れ込ませる。派手さより「たまに出る」希少性が肝。
const RARE_MESSAGES = ["神業！", "冴えてる！", "今日のベストプレー"];
const RARE_EFFECT_CHANCE = 0.02;

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * 今日の完了数と「オールクリアかどうか」から、大きな演出を出すべき節目か判定する。
 * - 本日1個目
 * - 5個ごとの区切り
 * - オールクリア（呼び出し側で「今日までが期限のタスクをすべて終えたか」を判定して渡す。
 *   期限のないタスクや、明日以降が期限のタスクは対象に含めない）
 */
function evaluateMilestone(
  countToday: number,
  allClear: boolean
): { isMilestone: boolean; tier: KoTier; label: string; sub: string } {
  if (allClear) {
    return {
      isMilestone: true,
      tier: 4,
      label: "ALL CLEAR!!",
      sub: "今日が期限のタスクをすべて達成",
    };
  }
  if (countToday === 1) {
    return {
      isMilestone: true,
      tier: 1,
      label: "K.O.!!",
      sub: "本日1個目のタスク完了",
    };
  }
  if (countToday % 5 === 0) {
    const tier: KoTier = countToday >= 15 ? 3 : 2;
    return {
      isMilestone: true,
      tier,
      label: countToday >= 15 ? "MEGA K.O.!!" : "K.O.!!",
      sub: `本日 ${countToday} 個目のタスク完了`,
    };
  }
  return { isMilestone: false, tier: 1, label: "", sub: "" };
}

/* ============================================================
   SMALL UI ATOMS
   ============================================================ */

function Button({
  children,
  onClick,
  variant = "secondary",
  style,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  style?: React.CSSProperties;
  title?: string;
}) {
  const base: React.CSSProperties = {
    fontFamily: theme.font,
    fontSize: 13,
    fontWeight: 600,
    borderRadius: theme.radius.sm,
    padding: "7px 14px",
    ...style,
  };

  const variants: Record<string, React.CSSProperties> = {
    primary: { background: theme.color.accent, color: "#fff" },
    secondary: {
      background: theme.color.surface,
      color: theme.color.text,
      border: `1px solid ${theme.color.border}`,
    },
    ghost: { background: "transparent", color: theme.color.textMuted },
    danger: { background: theme.color.dangerSoft, color: theme.color.danger },
  };

  return (
    <button
      className="ta-btn"
      onClick={onClick}
      title={title}
      style={{ ...base, ...variants[variant] }}
    >
      {children}
    </button>
  );
}

function DueBadge({ dueDate }: { dueDate: string }) {
  if (!dueDate) {
    return (
      <span style={{ fontSize: 11, color: theme.color.textFaint }}>
        期限未設定
      </span>
    );
  }

  const overdue = new Date(dueDate).getTime() < new Date().setHours(0, 0, 0, 0);

  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 600,
        padding: "2px 8px",
        borderRadius: 999,
        background: overdue ? theme.color.dangerSoft : theme.color.accentSoft,
        color: overdue ? theme.color.danger : theme.color.accent,
      }}
    >
      {dueDate}
    </span>
  );
}

/** 節目のときだけ表示するスマブラ風オーバーレイ */
function KoOverlay({ effect }: { effect: KoEffectState | null }) {
  if (!effect) return null;

  return (
    <div key={effect.key} className={`ta-ko-overlay ta-ko-tier-${effect.tier}`}>
      <div className="ta-ko-flash" />
      <span className="ta-ko-text">{effect.label}</span>
      <span className="ta-ko-combo">{effect.sub}</span>
    </div>
  );
}

/** 完了/未完了を切り替えるカスタムチェックボックス。チェックが描かれるように見せる */
function CompletionCheckbox({
  done,
  justChecked,
  onToggle,
}: {
  done: boolean;
  justChecked: boolean;
  onToggle: () => void;
}) {
  return (
    <label
      style={{ position: "relative", marginTop: 2, display: "inline-flex", cursor: "pointer" }}
      title={done ? "未完了に戻す" : "完了にする"}
    >
      <input
        type="checkbox"
        checked={done}
        onChange={onToggle}
        style={{
          position: "absolute",
          opacity: 0,
          width: 18,
          height: 18,
          margin: 0,
          cursor: "pointer",
        }}
      />
      <span className={`ta-check${done ? " done" : ""}${justChecked ? " just-checked" : ""}`}>
        <svg viewBox="0 0 24 24">
          <path d="M4 12l6 6L20 6" />
        </svg>
      </span>
    </label>
  );
}

/** 今週の完了数の推移だけを見せる小さなミニチャート。ランキングや数値の主張はしない */
function WeeklyMiniChart({ data }: { data: DayStat[] }) {
  if (data.length === 0) return null;

  const max = Math.max(1, ...data.map((d) => d.count));
  const dayLabels = ["月", "火", "水", "木", "金", "土", "日"];
  const todayKey = getTodayKey();

  return (
    <div
      style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 26 }}
      title="今週の完了数の推移"
    >
      {data.map((d, i) => {
        const h = Math.max(3, Math.round((d.count / max) * 22));
        const isToday = d.date === todayKey;
        return (
          <div
            key={d.date}
            title={`${dayLabels[i] ?? ""} ${d.date}：${d.count}件`}
            style={{
              width: 6,
              height: h,
              borderRadius: 2,
              background: isToday ? theme.color.accent : theme.color.borderStrong,
              opacity: d.count === 0 ? 0.4 : 1,
            }}
          />
        );
      })}
    </div>
  );
}

/* ============================================================
   DATA LAYER: useTodos
   ============================================================ */

function useTodos() {
  const [todos, setTodos] = useState<Todo[]>([]);

  const load = useCallback(async () => {
    const data = await invoke<Todo[]>("get_todos");
    setTodos(Array.isArray(data) ? data : []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const create = useCallback(
    async (input: { title: string; description: string; dueDate: string; parentId: number | null }) => {
      if (!input.title.trim()) return;
      await invoke("add_todo", {
        title: input.title,
        description: input.description,
        dueDate: input.dueDate,
        parentId: input.parentId,
      });
      await load();
    },
    [load]
  );

  const toggle = useCallback(
    async (t: Todo) => {
      await invoke("toggle_todo", { id: t.id, done: !t.done });
      await load();
    },
    [load]
  );

  const update = useCallback(
    async (id: number, patch: EditState) => {
      await invoke("update_todo", {
        id,
        title: patch.title,
        description: patch.description,
        dueDate: patch.dueDate,
      });
      await load();
    },
    [load]
  );

  const remove = useCallback(
    async (id: number) => {
      await invoke("delete_todo", { id });
      await load();
    },
    [load]
  );

  return { todos, create, toggle, update, remove };
}

/* ============================================================
   TREE ITEM (再帰)
   ============================================================ */

function TreeItem({
  todo,
  depth,
  childrenByParent,
  collapsedMap,
  editingId,
  editMap,
  pulseId,
  exitingIds,
  progressByParent,
  onToggleCollapse,
  onToggleDone,
  onStartEdit,
  onEditChange,
  onCommitEdit,
  onDelete,
  onAddChild,
}: {
  todo: Todo;
  depth: number;
  childrenByParent: Map<number | null, Todo[]>;
  collapsedMap: Record<number, boolean>;
  editingId: number | null;
  editMap: Record<number, EditState>;
  pulseId: number | null;
  exitingIds: Set<number>;
  progressByParent: Map<number, { done: number; total: number }>;
  onToggleCollapse: (id: number) => void;
  onToggleDone: (t: Todo) => void;
  onStartEdit: (id: number) => void;
  onEditChange: (id: number, patch: Partial<EditState>) => void;
  onCommitEdit: () => void;
  onDelete: (id: number) => void;
  onAddChild: (parentId: number) => void;
}) {
  const children = childrenByParent.get(todo.id) ?? [];
  const collapsed = !!collapsedMap[todo.id];
  const editing = editingId === todo.id;
  const e = editMap[todo.id] ?? { title: todo.title, description: todo.description, dueDate: todo.dueDate };
  const pulsing = pulseId === todo.id;
  const exiting = exitingIds.has(todo.id);
  const childProgress = progressByParent.get(todo.id);

  const handleEditKeyDown = (
    ev: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    if (ev.key !== "Enter") return;
    if (ev.target instanceof HTMLTextAreaElement && ev.shiftKey) return;
    ev.preventDefault();
    onCommitEdit();
  };

  return (
    <li
      style={{ listStyle: "none", marginLeft: depth * 20 }}
      className={exiting ? "ta-row-exit" : undefined}
    >
      <div
        className={`ta-row${pulsing ? " ta-row-pulse" : ""}`}
        style={{
          display: "flex",
          gap: 10,
          alignItems: "flex-start",
          padding: "10px 12px",
          borderRadius: theme.radius.sm,
        }}
      >
        <CompletionCheckbox
          done={todo.done}
          justChecked={pulsing}
          onToggle={() => onToggleDone(todo)}
        />

        {children.length > 0 ? (
          <button
            className="ta-btn"
            onClick={() => onToggleCollapse(todo.id)}
            style={{
              background: "transparent",
              color: theme.color.textMuted,
              fontSize: 11,
              width: 18,
              marginTop: 2,
            }}
          >
            {collapsed ? "▶" : "▼"}
          </button>
        ) : (
          <span style={{ width: 18 }} />
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          {editing ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="ta-input"
                  value={e.title}
                  autoFocus
                  onChange={(ev) => onEditChange(todo.id, { title: ev.target.value })}
                  onKeyDown={handleEditKeyDown}
                  style={{ flex: 1, fontWeight: 600 }}
                />
                <input
                  className="ta-input"
                  type="date"
                  value={e.dueDate}
                  onChange={(ev) => onEditChange(todo.id, { dueDate: ev.target.value })}
                  onKeyDown={handleEditKeyDown}
                  style={{ width: 150 }}
                />
              </div>
              <textarea
                className="ta-textarea"
                value={e.description}
                onChange={(ev) => onEditChange(todo.id, { description: ev.target.value })}
                onKeyDown={handleEditKeyDown}
                rows={2}
              />
            </div>
          ) : (
            <div onClick={() => onStartEdit(todo.id)} style={{ cursor: "text" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span
                  className={`ta-strike-wrap${pulsing ? " ta-strike-active" : ""}`}
                  style={{
                    fontWeight: 600,
                    fontSize: 14,
                    color: theme.color.text,
                    textDecoration: todo.done && !pulsing ? "line-through" : "none",
                    opacity: todo.done ? 0.45 : 1,
                  }}
                >
                  {todo.title}
                </span>
                <DueBadge dueDate={todo.dueDate} />
                {childProgress && (
                  <span style={{ fontSize: 11, color: theme.color.textMuted }}>
                    {childProgress.done}/{childProgress.total} 完了
                  </span>
                )}
              </div>
              {todo.description && (
                <div
                  style={{
                    marginTop: 2,
                    fontSize: 12,
                    color: theme.color.textMuted,
                    opacity: todo.done ? 0.45 : 1,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {todo.description}
                </div>
              )}
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 6 }}>
          <Button variant="ghost" onClick={() => onAddChild(todo.id)} title="子タスクを追加">
            + 子
          </Button>
          <Button variant="danger" onClick={() => onDelete(todo.id)} title="削除">
            削除
          </Button>
        </div>
      </div>

      {!collapsed &&
        children.map((c) => (
          <TreeItem
            key={c.id}
            todo={c}
            depth={depth + 1}
            childrenByParent={childrenByParent}
            collapsedMap={collapsedMap}
            editingId={editingId}
            editMap={editMap}
            pulseId={pulseId}
            exitingIds={exitingIds}
            progressByParent={progressByParent}
            onToggleCollapse={onToggleCollapse}
            onToggleDone={onToggleDone}
            onStartEdit={onStartEdit}
            onEditChange={onEditChange}
            onCommitEdit={onCommitEdit}
            onDelete={onDelete}
            onAddChild={onAddChild}
          />
        ))}
    </li>
  );
}

/* ============================================================
   TODAY ACHIEVEMENTS PANEL
   ゲージやスコアではなく「今日やったこと」をそのまま並べて見せる。
   振り返るだけで満足感が出るので、演出に頼らない達成感の柱にする。
   ============================================================ */

function TodayAchievements({
  todos,
  open,
  onToggleOpen,
}: {
  todos: Todo[];
  open: boolean;
  onToggleOpen: () => void;
}) {
  const todayKey = getTodayKey();

  const items = useMemo(
    () =>
      todos
        .filter((t) => t.done && t.completedAt && t.completedAt.startsWith(todayKey))
        .sort((a, b) => (a.completedAt! < b.completedAt! ? 1 : -1)),
    [todos, todayKey]
  );

  if (items.length === 0) return null;

  return (
    <div
      style={{
        margin: "0 18px",
        border: `1px solid ${theme.color.border}`,
        borderRadius: theme.radius.md,
        background: theme.color.surface,
        overflow: "hidden",
      }}
    >
      <button
        className="ta-btn"
        onClick={onToggleOpen}
        style={{
          width: "100%",
          background: "transparent",
          padding: "10px 14px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: 13,
          fontWeight: 700,
          color: theme.color.text,
        }}
      >
        <span>今日できたこと（{items.length}件）</span>
        <span style={{ color: theme.color.textMuted, fontSize: 11 }}>
          {open ? "閉じる ▲" : "見る ▼"}
        </span>
      </button>

      {open && (
        <div
          className="ta-scroll"
          style={{
            padding: "0 14px 12px",
            maxHeight: 180,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {items.map((t) => (
            <div
              key={t.id}
              className="ta-achv-item"
              style={{
                display: "flex",
                alignItems: "baseline",
                gap: 8,
                fontSize: 12,
              }}
            >
              <span style={{ color: theme.color.textFaint, minWidth: 40 }}>
                {formatTimeOnly(t.completedAt!)}
              </span>
              <span style={{ color: theme.color.text }}>✓ {t.title}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ============================================================
   CALENDAR VIEW
   ============================================================ */

function CalendarView({
  currentMonth,
  onChangeMonth,
  mapByDate,
  onCellClick,
  onTaskClick,
}: {
  currentMonth: Date;
  onChangeMonth: (d: Date) => void;
  mapByDate: Record<string, Todo[]>;
  onCellClick: (dateKey: string) => void;
  onTaskClick: (id: number) => void;
}) {
  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();

  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 0);
  const startDay = start.getDay();
  const totalDays = end.getDate();

  const cells: (number | null)[] = [
    ...Array(startDay).fill(null),
    ...Array.from({ length: totalDays }, (_, i) => i + 1),
  ];

  const today = new Date();

  return (
    <div style={{ padding: 16 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 12,
        }}
      >
        <Button variant="ghost" onClick={() => onChangeMonth(new Date(year, month - 1, 1))}>
          ◀ 前月
        </Button>
        <div style={{ fontWeight: 700, fontSize: 15, color: theme.color.text }}>
          {year}年 {month + 1}月
        </div>
        <Button variant="ghost" onClick={() => onChangeMonth(new Date(year, month + 1, 1))}>
          翌月 ▶
        </Button>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(7, 1fr)",
          gap: 6,
        }}
      >
        {["日", "月", "火", "水", "木", "金", "土"].map((d) => (
          <div
            key={d}
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: theme.color.textMuted,
              paddingBottom: 4,
            }}
          >
            {d}
          </div>
        ))}

        {cells.map((d, i) => {
          if (!d) return <div key={i} />;

          const dateKey = formatDateKey(year, month, d);
          const tasks = mapByDate[dateKey] ?? [];
          const todayCell = isSameCalendarDay(today, year, month, d);

          return (
            <div
              key={i}
              className="ta-cal-cell"
              onClick={() => onCellClick(dateKey)}
              style={{
                border: `1px solid ${theme.color.border}`,
                borderRadius: theme.radius.sm,
                minHeight: 92,
                padding: 6,
                background: todayCell ? theme.color.accentSoft : theme.color.surface,
                cursor: "pointer",
              }}
            >
              <div
                style={{
                  fontSize: 12,
                  fontWeight: todayCell ? 800 : 600,
                  color: todayCell ? theme.color.accent : theme.color.text,
                  marginBottom: 4,
                }}
              >
                {d}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {tasks.map((t) => (
                  <div
                    key={t.id}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onTaskClick(t.id);
                    }}
                    style={{
                      fontSize: 11,
                      padding: "2px 6px",
                      borderRadius: 4,
                      background: theme.color.surfaceAlt,
                      color: theme.color.text,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={t.title}
                  >
                    {t.title}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================
   CREATE MODAL
   ============================================================ */

function CreateModal({
  state,
  onChange,
  onSubmit,
  onClose,
}: {
  state: CreateModalState;
  onChange: (patch: Partial<CreateModalState>) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  if (!state.open) return null;

  // タイトル・詳細欄ともに Enter だけで送信、Shift+Enter で改行（詳細欄のみ意味を持つ）
  const handleSubmitKeyDown = (
    ev: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    if (ev.key !== "Enter" || ev.shiftKey) return;
    ev.preventDefault();
    onSubmit();
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: theme.color.overlay,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        zIndex: 50,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: theme.color.surface,
          borderRadius: theme.radius.lg,
          boxShadow: theme.shadow.md,
          padding: 20,
          width: 380,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 15, color: theme.color.text }}>
          {state.parentId ? "子タスクを追加" : "新規タスク"}
        </div>

        <input
          className="ta-input"
          placeholder="タイトル"
          value={state.title}
          autoFocus
          onChange={(e) => onChange({ title: e.target.value })}
          onKeyDown={handleSubmitKeyDown}
        />

        <input
          className="ta-input"
          type="date"
          value={state.dueDate}
          onChange={(e) => onChange({ dueDate: e.target.value })}
        />

        <textarea
          className="ta-textarea"
          placeholder="詳細（Shift+Enterで改行）"
          rows={3}
          value={state.description}
          onChange={(e) => onChange({ description: e.target.value })}
          onKeyDown={handleSubmitKeyDown}
        />

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <Button variant="ghost" onClick={onClose}>
            キャンセル
          </Button>
          <Button variant="primary" onClick={onSubmit}>
            作成
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   APP
   ============================================================ */

function App() {
  const { todos, create, toggle, update, remove } = useTodos();

  const [filter, setFilter] = useState<Filter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("tree");

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editMap, setEditMap] = useState<Record<number, EditState>>({});

  const [collapsedMap, setCollapsedMap] = useState<Record<number, boolean>>({});

  const [createModal, setCreateModal] = useState<CreateModalState>({
    open: false,
    parentId: null,
    title: "",
    description: "",
    dueDate: "",
  });

  const [currentMonth, setCurrentMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const [todayCount, setTodayCount] = useState<number>(0);
  // ★「連続日数」ではなく「今週やった日数」。途切れても0に戻る演出をしないための指標。
  const [weekActiveDays, setWeekActiveDays] = useState<number>(0);
  const [weekStats, setWeekStats] = useState<DayStat[]>([]);
  const [koEffect, setKoEffect] = useState<KoEffectState | null>(null);
  const koTimeoutRef = useRef<number | null>(null);

  // 通常完了時の小さな行ハイライト演出用
  const [pulseId, setPulseId] = useState<number | null>(null);
  const pulseTimeoutRef = useRef<number | null>(null);

  // 完了操作でリストから消える行に、退場アニメーションの猶予を与えるためのID集合
  const [completingIds, setCompletingIds] = useState<Set<number>>(new Set());
  const exitTimeoutsRef = useRef<Map<number, number>>(new Map());

  const [showAchievements, setShowAchievements] = useState(true);

  // ★派手な演出（全画面フラッシュ・画面シェイク）はオフにできる。
  //   常に静かな行ハイライト演出だけは残る。
  const [flashyEffectsEnabled, setFlashyEffectsEnabled] = useState(true);

  const appRef = useRef<HTMLDivElement>(null);

  // 起動時にSQLiteから本日の撃破数・今週の活動状況を読み込む
  useEffect(() => {
    (async () => {
      try {
        const count = await invoke<number>("get_daily_ko_count", { date: getTodayKey() });
        setTodayCount(count);
      } catch (err) {
        console.error("本日の撃破数の取得に失敗しました", err);
      }
      try {
        const days = await invoke<number>("get_week_active_days", { today: getTodayKey() });
        setWeekActiveDays(days);
      } catch (err) {
        console.error("今週の活動日数の取得に失敗しました", err);
      }
      try {
        const stats = await invoke<DayStat[]>("get_week_stats", { today: getTodayKey() });
        setWeekStats(stats);
      } catch (err) {
        console.error("週次の完了数統計の取得に失敗しました", err);
      }
    })();
  }, []);

  useEffect(() => {
    setEditMap((prev) => {
      const map: Record<number, EditState> = {};
      for (const t of todos) {
        map[t.id] = prev[t.id] ?? {
          title: t.title ?? "",
          description: t.description ?? "",
          dueDate: t.dueDate ?? "",
        };
      }
      return map;
    });
  }, [todos]);

  useEffect(() => {
    return () => {
      if (koTimeoutRef.current) window.clearTimeout(koTimeoutRef.current);
      if (pulseTimeoutRef.current) window.clearTimeout(pulseTimeoutRef.current);
      exitTimeoutsRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  /* ---------- FILTER ---------- */

  // 「未完了」タブでも、たった今完了したタスクは退場アニメーションが終わるまで残す
  const filtered = useMemo(() => {
    return todos.filter((t) => {
      if (filter === "todo") return !t.done || completingIds.has(t.id);
      if (filter === "done") return t.done;
      return true;
    });
  }, [todos, filter, completingIds]);

  // 実際に退場アニメーションを見せるべき行（「未完了」タブで完了直後のもの）
  const exitingIds = useMemo(() => {
    if (filter !== "todo") return new Set<number>();
    const s = new Set<number>();
    for (const id of completingIds) {
      const t = todos.find((x) => x.id === id);
      if (t?.done) s.add(id);
    }
    return s;
  }, [filter, completingIds, todos]);

  /* ---------- TREE INDEX ---------- */

  const childrenByParent = useMemo(() => {
    const map = new Map<number | null, Todo[]>();
    for (const t of filtered) {
      const key = t.parentId;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(t);
    }
    for (const list of map.values()) list.sort(sortByDueDate);
    return map;
  }, [filtered]);

  const roots = childrenByParent.get(null) ?? [];

  // 親タスクの「3/5 完了」表示用。フィルタの影響を受けないよう、全タスクから集計する
  const progressByParent = useMemo(() => {
    const map = new Map<number, { done: number; total: number }>();
    for (const t of todos) {
      if (t.parentId == null) continue;
      const entry = map.get(t.parentId) ?? { done: 0, total: 0 };
      entry.total += 1;
      if (t.done) entry.done += 1;
      map.set(t.parentId, entry);
    }
    return map;
  }, [todos]);

  /* ---------- CALENDAR INDEX ---------- */

  const mapByDate = useMemo(() => {
    const m: Record<string, Todo[]> = {};
    for (const t of filtered) {
      if (t.done || !t.dueDate) continue;
      (m[t.dueDate] ??= []).push(t);
    }
    for (const list of Object.values(m)) list.sort((a, b) => a.title.localeCompare(b.title));
    return m;
  }, [filtered]);

  /* ---------- 演出トリガー ---------- */

  const triggerMilestoneEffect = useCallback(
    (tier: KoTier, label: string, sub: string) => {
      setKoEffect((prev) => ({ key: (prev?.key ?? 0) + 1, count: 0, tier, label, sub }));

      if (koTimeoutRef.current) window.clearTimeout(koTimeoutRef.current);
      koTimeoutRef.current = window.setTimeout(() => setKoEffect(null), 1500);

      if (tier >= 2 && appRef.current) {
        const el = appRef.current;
        el.classList.remove("ta-shake");
        void el.offsetWidth; // 強制リフロー
        el.classList.add("ta-shake");
      }
    },
    []
  );

  const triggerRowPulse = useCallback((id: number) => {
    setPulseId(id);
    if (pulseTimeoutRef.current) window.clearTimeout(pulseTimeoutRef.current);
    pulseTimeoutRef.current = window.setTimeout(() => setPulseId(null), 550);
  }, []);

  const scheduleExit = useCallback((id: number) => {
    setCompletingIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    const existing = exitTimeoutsRef.current.get(id);
    if (existing) window.clearTimeout(existing);

    const timeoutId = window.setTimeout(() => {
      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      exitTimeoutsRef.current.delete(id);
    }, 450);

    exitTimeoutsRef.current.set(id, timeoutId);
  }, []);

  /**
   * チェックのON/OFFハンドラ。
   * 完了(ON)にした時、常に静かな行ハイライト・チェック描画・SEを鳴らす。
   * 大きなKO演出は節目（1個目・5個ごと・オールクリア）の時だけ、
   * さらにごく低確率で節目以外にも「激レア」演出が紛れ込む。
   */
  const handleToggleDone = useCallback(
    async (t: Todo) => {
      const willBeDone = !t.done;
      await toggle(t);

      if (!willBeDone) return;

      triggerRowPulse(t.id);
      scheduleExit(t.id);
      playRandomSE(flashyEffectsEnabled ? 1 : 0.6);

      try {
        const count = await invoke<number>("increment_daily_ko_count", { date: getTodayKey() });
        setTodayCount(count);

        const days = await invoke<number>("get_week_active_days", { today: getTodayKey() });
        setWeekActiveDays(days);

        const stats = await invoke<DayStat[]>("get_week_stats", { today: getTodayKey() });
        setWeekStats(stats);

        if (!flashyEffectsEnabled) return;

        // 更新後の todos はまだ古いクロージャの可能性があるため、
        // 最新一覧をサーバーから読み直して判定する。
        // 「オールクリア」は残タスクが0になったかではなく、
        // 「今日が期限（today以前が期限）のタスクを全部終えたか」で判定する。
        const todayKey = getTodayKey();
        const latest = await invoke<Todo[]>("get_todos");
        const dueByToday = latest.filter((x) => x.dueDate && x.dueDate <= todayKey);
        const allClear = dueByToday.length > 0 && dueByToday.every((x) => x.done);

        const milestone = evaluateMilestone(count, allClear);
        if (milestone.isMilestone) {
          const label =
            milestone.tier === 1 ? pickRandom(MILESTONE_MESSAGES) : milestone.label;
          triggerMilestoneEffect(milestone.tier, milestone.tier === 1 ? label : milestone.label, milestone.sub);
        } else if (Math.random() < RARE_EFFECT_CHANCE) {
          // 節目でなくても、ごく稀に変動報酬的な演出を挟む
          triggerMilestoneEffect(1, pickRandom(RARE_MESSAGES), "");
        }
      } catch (err) {
        console.error("本日の撃破数の更新に失敗しました", err);
      }
    },
    [toggle, flashyEffectsEnabled, triggerRowPulse, scheduleExit, triggerMilestoneEffect]
  );

  /* ---------- EDIT CONTROL ---------- */

  const startEdit = useCallback((id: number) => {
    setEditMap((p) => ({
      ...p,
      [id]: p[id] ?? { title: "", description: "", dueDate: "" },
    }));
    setEditingId(id);
  }, []);

  const changeEdit = useCallback((id: number, patch: Partial<EditState>) => {
    setEditMap((p) => ({ ...p, [id]: { ...p[id], ...patch } }));
  }, []);

  const commitEdit = useCallback(async () => {
    setEditingId((current) => {
      if (current !== null) {
        const draft = editMap[current];
        if (draft) update(current, draft);
      }
      return null;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMap, update]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!appRef.current) return;
      if (appRef.current.contains(e.target as Node)) return;
      commitEdit();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [commitEdit]);

  /* ---------- CREATE MODAL ---------- */

  const openCreateModal = useCallback((parentId: number | null = null, dueDate = "") => {
    setCreateModal({ open: true, parentId, title: "", description: "", dueDate });
  }, []);

  const submitCreate = useCallback(async () => {
    await create({
      title: createModal.title,
      description: createModal.description,
      dueDate: createModal.dueDate,
      parentId: createModal.parentId,
    });
    setCreateModal((p) => ({ ...p, open: false }));
  }, [create, createModal]);

  /* ---------- KEYBOARD SHORTCUTS ----------
     Ctrl+N（Macは Cmd+N も許容）: 「+ 新規タスク」ボタンと同じ動作
     Ctrl+K（Macは Cmd+K も許容）: ツリー / カレンダー表示の切り替え
     ブラウザ標準のCtrl+N（新規ウィンドウ）やCtrl+K（アドレスバー検索）を
     上書きするため、必ず preventDefault する。 */

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;

      const key = e.key.toLowerCase();

      if (key === "n") {
        e.preventDefault();
        openCreateModal(null);
      } else if (key === "k") {
        e.preventDefault();
        setViewMode((v) => (v === "tree" ? "calendar" : "tree"));
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [openCreateModal]);

  /* ---------- RENDER ---------- */

  return (
    <div
      ref={appRef}
      style={{
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        fontFamily: theme.font,
        background: theme.color.bg,
        color: theme.color.text,
        textAlign: "left",
      }}
    >
      <style>{GLOBAL_CSS}</style>

      {/* HEADER */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "14px 18px",
          borderBottom: `1px solid ${theme.color.border}`,
          background: theme.color.surface,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>タスク</div>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: theme.color.accent,
              background: theme.color.accentSoft,
              padding: "3px 10px",
              borderRadius: 999,
            }}
            title="本日完了したタスクの数"
          >
            本日 {todayCount} 撃破
          </span>
          {weekActiveDays > 0 && (
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: theme.color.textMuted,
              }}
              title="今週、1個以上タスクを完了した日数"
            >
              🗓 今週 {weekActiveDays}日
            </span>
          )}
          <WeeklyMiniChart data={weekStats} />
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Button
            variant="ghost"
            onClick={() => setFlashyEffectsEnabled((v) => !v)}
            title="大きな演出（全画面フラッシュ・画面シェイク）のON/OFF"
          >
            {flashyEffectsEnabled ? "演出: ON" : "演出: 控えめ"}
          </Button>
          <Button variant="primary" onClick={() => openCreateModal(null)} title="Ctrl+N">
            + 新規タスク
          </Button>
          <div
            style={{
              display: "flex",
              border: `1px solid ${theme.color.border}`,
              borderRadius: theme.radius.sm,
              overflow: "hidden",
            }}
            title="Ctrl+K で切り替え"
          >
            <Button
              variant={viewMode === "tree" ? "primary" : "ghost"}
              onClick={() => setViewMode("tree")}
              style={{ borderRadius: 0 }}
            >
              ツリー
            </Button>
            <Button
              variant={viewMode === "calendar" ? "primary" : "ghost"}
              onClick={() => setViewMode("calendar")}
              style={{ borderRadius: 0 }}
            >
              カレンダー
            </Button>
          </div>
        </div>
      </div>

      {/* TODAY ACHIEVEMENTS */}
      <div style={{ paddingTop: 12 }}>
        <TodayAchievements
          todos={todos}
          open={showAchievements}
          onToggleOpen={() => setShowAchievements((v) => !v)}
        />
      </div>

      {/* FILTER BAR */}
      <div style={{ display: "flex", gap: 6, padding: "10px 18px" }}>
        {(["all", "todo", "done"] as Filter[]).map((f) => (
          <Button
            key={f}
            variant={filter === f ? "primary" : "secondary"}
            onClick={() => setFilter(f)}
          >
            {f === "all" ? "すべて" : f === "todo" ? "未完了" : "完了"}
          </Button>
        ))}
      </div>

      {/* MAIN */}
      <div className="ta-scroll" style={{ flex: 1, overflow: "auto" }}>
        {viewMode === "tree" ? (
          roots.length === 0 ? (
            <div style={{ padding: 40, textAlign: "center", color: theme.color.textFaint, fontSize: 13 }}>
              タスクがありません。「+ 新規タスク」から追加してください。
            </div>
          ) : (
            <ul style={{ padding: "0 12px", margin: 0 }}>
              {roots.map((t) => (
                <TreeItem
                  key={t.id}
                  todo={t}
                  depth={0}
                  childrenByParent={childrenByParent}
                  collapsedMap={collapsedMap}
                  editingId={editingId}
                  editMap={editMap}
                  pulseId={pulseId}
                  exitingIds={exitingIds}
                  progressByParent={progressByParent}
                  onToggleCollapse={(id) => setCollapsedMap((p) => ({ ...p, [id]: !p[id] }))}
                  onToggleDone={handleToggleDone}
                  onStartEdit={startEdit}
                  onEditChange={changeEdit}
                  onCommitEdit={commitEdit}
                  onDelete={remove}
                  onAddChild={(parentId) => openCreateModal(parentId)}
                />
              ))}
            </ul>
          )
        ) : (
          <CalendarView
            currentMonth={currentMonth}
            onChangeMonth={setCurrentMonth}
            mapByDate={mapByDate}
            onCellClick={(dateKey) => openCreateModal(null, dateKey)}
            onTaskClick={startEdit}
          />
        )}
      </div>

      <CreateModal
        state={createModal}
        onChange={(patch) => setCreateModal((p) => ({ ...p, ...patch }))}
        onSubmit={submitCreate}
        onClose={() => setCreateModal((p) => ({ ...p, open: false }))}
      />

      {flashyEffectsEnabled && <KoOverlay effect={koEffect} />}
    </div>
  );
}

export default App;
