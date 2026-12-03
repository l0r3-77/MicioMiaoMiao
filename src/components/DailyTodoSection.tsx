import React, { useRef, useState } from 'react';
import { ListChecks, Undo2 } from 'lucide-react';
import type {
  DayPhaseKey,
  OrganizeNoteItem,
  TodoBlockKey,
  TodoNoteItem,
} from '../types/dailyTodo';
import type { DailyNote } from '../types/note';
import { DAY_PHASE_MAP } from '../utils/dailyTodoStorage';
import { resolveCatEmoticonId } from '../utils/catEmoticonLibrary';
import { formatItalianDateShort } from '../utils/dateUtils';
import type { LayoutSectionKey, SectionLayoutState } from '../utils/layoutPreferences';
import { DaFareSubsection } from './DaFareSubsection';
import { OrganizzaSubsection } from './OrganizzaSubsection';

export type TodoSubTab = 'da_fare' | 'organizza';

export interface DuplicateSourcePayload {
  text: string;
  details?: string;
  emoji?: string;
  done: boolean;
  source: 'voice' | 'text';
  reminderDate?: string;
  reminderTime?: string;
  blockHint?: TodoBlockKey;
}

const MAX_UNDO_HISTORY = 30;

interface DailyTodoSectionProps {
  subTab: TodoSubTab;
  focusTodaySignal?: number;
  dailyNotes?: DailyNote[];
  todoItems: TodoNoteItem[];
  organizeItems: OrganizeNoteItem[];
  todoLayout: SectionLayoutState;
  organizeLayout: SectionLayoutState;
  onChangeLayout: (section: LayoutSectionKey, next: SectionLayoutState) => void;
  onResetLayout: (section: LayoutSectionKey) => void;
  onSetTodoItems: React.Dispatch<React.SetStateAction<TodoNoteItem[]>>;
  onSetOrganizeItems: React.Dispatch<React.SetStateAction<OrganizeNoteItem[]>>;
  onNotify: (msg: string) => void;
}

export const DailyTodoSection: React.FC<DailyTodoSectionProps> = ({
  subTab,
  focusTodaySignal,
  dailyNotes = [],
  todoItems,
  organizeItems,
  todoLayout,
  organizeLayout,
  onChangeLayout,
  onResetLayout,
  onSetTodoItems,
  onSetOrganizeItems,
  onNotify,
}) => {
  const [todoUndoStack, setTodoUndoStack] = useState<TodoNoteItem[][]>([]);
  const [organizeUndoStack, setOrganizeUndoStack] = useState<OrganizeNoteItem[][]>([]);

  const todoItemsRef = useRef(todoItems);
  todoItemsRef.current = todoItems;
  const organizeItemsRef = useRef(organizeItems);
  organizeItemsRef.current = organizeItems;

  const pushTodoUndo = () => {
    const snapshot = todoItemsRef.current;
    setTodoUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), snapshot]);
  };

  const pushOrganizeUndo = () => {
    const snapshot = organizeItemsRef.current;
    setOrganizeUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), snapshot]);
  };

  const handleUndoTodo = () => {
    if (todoUndoStack.length === 0) return;
    const previous = todoUndoStack[todoUndoStack.length - 1];
    setTodoUndoStack((prev) => prev.slice(0, -1));
    onSetTodoItems(previous);
    onNotify('Ultima azione annullata in «Da Fare»');
  };

  const handleUndoOrganize = () => {
    if (organizeUndoStack.length === 0) return;
    const previous = organizeUndoStack[organizeUndoStack.length - 1];
    setOrganizeUndoStack((prev) => prev.slice(0, -1));
    onSetOrganizeItems(previous);
    onNotify('Ultima azione annullata in «Organizza»');
  };

  const handleAddTodo = (item: TodoNoteItem) => {
    pushTodoUndo();
    onSetTodoItems((prev) => [...prev, item]);
  };

  const handleAddManyTodos = (items: TodoNoteItem[]) => {
    if (items.length === 0) return;
    pushTodoUndo();
    onSetTodoItems((prev) => [...prev, ...items]);
  };

  const handleUpdateTodo = (
    id: string,
    patch: Partial<TodoNoteItem>,
    options?: { skipUndo?: boolean }
  ) => {
    if (!options?.skipUndo) pushTodoUndo();
    onSetTodoItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const handleDeleteTodo = (id: string) => {
    pushTodoUndo();
    onSetTodoItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleMoveOrReorderTodo = (
    draggedId: string,
    targetBlock: TodoBlockKey,
    targetItemId?: string | null
  ) => {
    if (targetItemId === draggedId) return;
    pushTodoUndo();
    onSetTodoItems((prev) => {
      const dragged = prev.find((i) => i.id === draggedId);
      if (!dragged) return prev;

      const nowIso = new Date().toISOString();
      const withoutDragged = prev.filter((i) => i.id !== draggedId);
      const targetList = withoutDragged
        .filter((i) => i.block === targetBlock)
        .sort((a, b) => a.order - b.order);

      let insertIdx = targetList.length;
      if (targetItemId) {
        const foundIdx = targetList.findIndex((i) => i.id === targetItemId);
        if (foundIdx >= 0) insertIdx = foundIdx;
      }

      const updatedDragged: TodoNoteItem = {
        ...dragged,
        block: targetBlock,
        updatedAt: nowIso,
      };
      const nextTargetList = [...targetList];
      nextTargetList.splice(insertIdx, 0, updatedDragged);

      const reindexedTarget = nextTargetList.map((item, idx) => ({
        ...item,
        order: idx,
      }));

      const otherItems = withoutDragged.filter((i) => i.block !== targetBlock);
      if (dragged.block !== targetBlock) {
        const srcList = otherItems
          .filter((i) => i.block === dragged.block)
          .sort((a, b) => a.order - b.order)
          .map((item, idx) => ({ ...item, order: idx }));
        const remaining = otherItems.filter((i) => i.block !== dragged.block);
        return [...remaining, ...srcList, ...reindexedTarget];
      }

      return [...otherItems, ...reindexedTarget];
    });
  };


  const handleMoveTodoStep = (id: string, delta: -1 | 1) => {
    pushTodoUndo();
    onSetTodoItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (!target) return prev;
      const blockList = prev
        .filter((i) => i.block === target.block)
        .sort((a, b) => a.order - b.order);
      const idx = blockList.findIndex((i) => i.id === id);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= blockList.length) return prev;

      const swapped = [...blockList];
      const [moved] = swapped.splice(idx, 1);
      swapped.splice(nextIdx, 0, moved);
      const reindexed = swapped.map((item, i) => ({
        ...item,
        order: i,
        updatedAt: new Date().toISOString(),
      }));
      return [...prev.filter((i) => i.block !== target.block), ...reindexed];
    });
  };

  const handleAddOrganizeItem = (item: OrganizeNoteItem) => {
    pushOrganizeUndo();
    onSetOrganizeItems((prev) => [...prev, item]);
  };

  const handleAddManyOrganizeItems = (items: OrganizeNoteItem[]) => {
    if (items.length === 0) return;
    pushOrganizeUndo();
    onSetOrganizeItems((prev) => [...prev, ...items]);
  };

  const handleUpdateOrganizeItem = (
    id: string,
    patch: Partial<OrganizeNoteItem>,
    options?: { skipUndo?: boolean }
  ) => {
    if (!options?.skipUndo) pushOrganizeUndo();
    onSetOrganizeItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const handleDeleteOrganizeItem = (id: string) => {
    pushOrganizeUndo();
    onSetOrganizeItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleMoveOrReorderOrganizeItem = (
    draggedId: string,
    targetDate: string,
    targetPhase: DayPhaseKey,
    targetItemId?: string | null
  ) => {
    if (targetItemId === draggedId) return;
    pushOrganizeUndo();
    onSetOrganizeItems((prev) => {
      const dragged = prev.find((i) => i.id === draggedId);
      if (!dragged) return prev;

      const nowIso = new Date().toISOString();
      const withoutDragged = prev.filter((i) => i.id !== draggedId);
      const slotList = withoutDragged
        .filter((i) => i.date === targetDate && i.phase === targetPhase)
        .sort((a, b) => a.order - b.order);

      let insertIdx = slotList.length;
      if (targetItemId) {
        const foundIdx = slotList.findIndex((i) => i.id === targetItemId);
        if (foundIdx >= 0) insertIdx = foundIdx;
      }

      const updatedDragged: OrganizeNoteItem = {
        ...dragged,
        date: targetDate,
        phase: targetPhase,
        updatedAt: nowIso,
      };
      const nextSlot = [...slotList];
      nextSlot.splice(insertIdx, 0, updatedDragged);
      const reindexedTarget = nextSlot.map((item, idx) => ({ ...item, order: idx }));

      const others = withoutDragged.filter(
        (i) => !(i.date === targetDate && i.phase === targetPhase)
      );
      return [...others, ...reindexedTarget];
    });
  };


  const handleMoveOrganizeStep = (id: string, delta: -1 | 1) => {
    pushOrganizeUndo();
    onSetOrganizeItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (!target) return prev;
      const slotList = prev
        .filter((i) => i.date === target.date && i.phase === target.phase)
        .sort((a, b) => a.order - b.order);
      const idx = slotList.findIndex((i) => i.id === id);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= slotList.length) return prev;

      const swapped = [...slotList];
      const [moved] = swapped.splice(idx, 1);
      swapped.splice(nextIdx, 0, moved);
      const reindexed = swapped.map((item, i) => ({
        ...item,
        order: i,
        updatedAt: new Date().toISOString(),
      }));
      return [
        ...prev.filter((i) => !(i.date === target.date && i.phase === target.phase)),
        ...reindexed,
      ];
    });
  };

  const handleSendTodoToOrganize = (
    todo: TodoNoteItem,
    date: string,
    phase: DayPhaseKey,
    removeFromTodo: boolean
  ) => {
    pushOrganizeUndo();
    const newOrgId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    onSetOrganizeItems((prev) => {
      const existing = prev.filter((i) => i.date === date && i.phase === phase);
      const maxOrder =
        existing.length > 0 ? Math.max(...existing.map((i) => i.order)) + 1 : 0;
      const created: OrganizeNoteItem = {
        id: newOrgId,
        date,
        phase,
        text: todo.text,
        ...(todo.details?.trim() ? { details: todo.details.trim() } : {}),
        emoji: resolveCatEmoticonId(todo.emoji, todo.text, todo.block),
        color: 'none',
        done: false,
        order: maxOrder,
        source: todo.source,
        linkedTodoId: removeFromTodo ? undefined : todo.id,
        ...(todo.reminderDate ? { reminderDate: todo.reminderDate } : {}),
        ...(todo.reminderTime ? { reminderTime: todo.reminderTime } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return [...prev, created];
    });

    if (removeFromTodo) {
      pushTodoUndo();
      onSetTodoItems((prev) => prev.filter((t) => t.id !== todo.id));
    }

    onNotify(
      `${removeFromTodo ? 'Spostata' : 'Aggiunta'} in Organizza (${formatItalianDateShort(
        date
      )} · ${DAY_PHASE_MAP[phase].title})`
    );
  };

  const handleDuplicateToOrganize = (
    sourceNote: DuplicateSourcePayload,
    dates: string | string[],
    phase: DayPhaseKey
  ) => {
    const rawList = Array.isArray(dates) ? dates : [dates];
    const targetDates = Array.from(new Set(rawList.map((d) => d.trim()).filter(Boolean)));
    if (targetDates.length === 0) return;

    pushOrganizeUndo();
    const nowIso = new Date().toISOString();
    const resolvedEmoji = resolveCatEmoticonId(
      sourceNote.emoji,
      sourceNote.text,
      sourceNote.blockHint
    );

    onSetOrganizeItems((prev) => {
      const next = [...prev];
      for (const date of targetDates) {
        const existing = next.filter((i) => i.date === date && i.phase === phase);
        const maxOrder =
          existing.length > 0 ? Math.max(...existing.map((i) => i.order)) + 1 : 0;
        const duplicateItem: OrganizeNoteItem = {
          id: crypto.randomUUID(),
          date,
          phase,
          text: sourceNote.text,
          ...(sourceNote.details?.trim() ? { details: sourceNote.details.trim() } : {}),
          emoji: resolvedEmoji,
          color: 'none',
          done: sourceNote.done,
          order: maxOrder,
          source: sourceNote.source,
          ...(sourceNote.reminderDate ? { reminderDate: sourceNote.reminderDate } : {}),
          ...(sourceNote.reminderTime ? { reminderTime: sourceNote.reminderTime } : {}),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        next.push(duplicateItem);
      }
      return next;
    });

    if (targetDates.length === 1) {
      onNotify(
        `Nota duplicata in ${formatItalianDateShort(targetDates[0])} · ${DAY_PHASE_MAP[phase].title}`
      );
    } else {
      onNotify(
        `Nota duplicata in ${targetDates.length} giornate · ${DAY_PHASE_MAP[phase].title}`
      );
    }
  };

  return (
    <div
      style={{
        background:
          'linear-gradient(135deg, var(--todo-shell-from), var(--todo-shell-via), var(--todo-shell-to))',
      }}
      className="rounded-[26px] border border-[var(--todo-shell-border)] p-3 sm:p-4 space-y-3 shadow-sm"
    >
      {/* Compact Section Title Bar (full-width readable title) */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 min-w-0">
          <div
            style={{
              background: 'linear-gradient(135deg, var(--todo-accent), var(--todo-accent-dark))',
            }}
            className="h-7 w-7 rounded-xl text-white flex items-center justify-center shrink-0 shadow-xs"
          >
            <ListChecks className="h-4 w-4" aria-hidden="true" />
          </div>
          <h2 className="text-sm sm:text-base font-bold text-[var(--todo-text)] truncate">
            Da fare giornaliero ·{' '}
            <span className="text-[var(--todo-text-muted)]">
              {subTab === 'da_fare' ? 'Da Fare' : 'Organizza'}
            </span>
          </h2>
        </div>
      </div>

      {subTab === 'da_fare' ? (
        <DaFareSubsection
          todoItems={todoItems}
          sectionLayout={todoLayout}
          onChangeLayout={onChangeLayout}
          onResetLayout={onResetLayout}
          onAddTodo={handleAddTodo}
          onAddManyTodos={handleAddManyTodos}
          onUpdateTodo={handleUpdateTodo}
          onDeleteTodo={handleDeleteTodo}
          onMoveOrReorderTodo={handleMoveOrReorderTodo}
          onMoveTodoStep={handleMoveTodoStep}
          onSendTodoToOrganize={handleSendTodoToOrganize}
          onDuplicateTodoToOrganize={handleDuplicateToOrganize}
          onNotify={onNotify}
        />
      ) : (
        <OrganizzaSubsection
          focusTodaySignal={focusTodaySignal}
          dailyNotes={dailyNotes}
          todoItems={todoItems}
          organizeItems={organizeItems}
          sectionLayout={organizeLayout}
          onChangeLayout={onChangeLayout}
          onResetLayout={onResetLayout}
          onAddOrganizeItem={handleAddOrganizeItem}
          onAddManyOrganizeItems={handleAddManyOrganizeItems}
          onUpdateOrganizeItem={handleUpdateOrganizeItem}
          onDeleteOrganizeItem={handleDeleteOrganizeItem}
          onMoveOrReorderOrganizeItem={handleMoveOrReorderOrganizeItem}
          onMoveOrganizeStep={handleMoveOrganizeStep}
          onPickTodoForOrganize={handleSendTodoToOrganize}
          onDuplicateOrganizeItem={handleDuplicateToOrganize}
          onNotify={onNotify}
        />
      )}

      {/* Fixed Bottom-Right Undo Button cleanly above mobile nav */}
      {(() => {
        const canUndo =
          subTab === 'da_fare' ? todoUndoStack.length > 0 : organizeUndoStack.length > 0;
        return (
          <button
            type="button"
            onClick={subTab === 'da_fare' ? handleUndoTodo : handleUndoOrganize}
            disabled={!canUndo}
            aria-label="Annulla ultima azione"
            title={canUndo ? 'Annulla ultima azione' : 'Nessuna azione da annullare'}
            className={`fixed bottom-[calc(62px+env(safe-area-inset-bottom,0px))] lg:bottom-6 right-4 z-[45] h-11 w-11 inline-flex items-center justify-center rounded-2xl border bg-[var(--todo-card)] shadow-lg transition-all ${
              canUndo
                ? 'border-[var(--todo-accent)] text-[var(--todo-accent)] hover:bg-[var(--todo-accent-soft)] active:scale-95'
                : 'border-[var(--todo-card-border)] text-[var(--todo-text-muted)] cursor-default'
            }`}
          >
            <Undo2
              className={`h-5 w-5 ${
                canUndo ? 'text-[var(--todo-accent)]' : 'text-[var(--todo-text-muted)]/60'
              }`}
              aria-hidden="true"
            />
          </button>
        );
      })()}
    </div>
  );
};


