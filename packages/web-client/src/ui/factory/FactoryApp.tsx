import { Theme } from '@radix-ui/themes';
import type { HGRPFactoryCatalog } from '@hgrp/formats/factory';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import type {
  FactoryInspection,
  FactorySession,
  FactoryTool,
  FactoryUIState,
  FactoryView,
} from '../../stages/factory/session';

const ITEM_ICON_PX = 28;

const BLOCKED_TEXT: Record<NonNullable<FactoryUIState['blocked']>, string> = {
  occupied: '位置被占用',
  noResource: '采矿机需放在矿点上',
  unknownBuilding: '未知建筑',
};

const VIEW_HINT: Record<FactoryView, string> = {
  normal:
    '左键拖动 旋转 · 右键拖动 / W A S D 平移 · Space / C 升降 · 滚轮 远近 · 左键点击 使用工具',
  build: '右键拖动 / W A S D 平移 · 滚轮 高度 · 左键点击 使用工具',
};

const STATUS_TEXT: Record<FactoryInspection['status'], string> = {
  idle: '空闲',
  working: '运行中',
  blocked: '堵塞',
};

export function FactoryApp({ session }: { session: FactorySession }) {
  const ready = useStore(session.store, (s) => s.ready);
  const error = useStore(session.store, (s) => s.error);
  return (
    <Theme appearance="dark" accentColor="amber" hasBackground={false}>
      {error ? (
        <div className="factory-panel factory-status">工厂加载失败：{error}</div>
      ) : !ready ? (
        <div className="factory-panel factory-status">正在加载工厂…</div>
      ) : (
        // A clicked button never keeps the focus: Space and Tab are the scene's keys, and a
        // focused button would take them
        <div className="factory-ui" onMouseDown={keepFocusOff}>
          <ModeBar session={session} />
          <Toolbar session={session} />
          <Inspector session={session} />
        </div>
      )}
    </Theme>
  );
}

function keepFocusOff(event: React.MouseEvent): void {
  if ((event.target as HTMLElement).closest('button')) event.preventDefault();
}

function useImage(session: FactorySession, path: string | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!path) return;
    let live = true;
    session.imageUrl(path).then(
      (next) => live && setUrl(next),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [session, path]);
  return url;
}

function sameTool(a: FactoryTool, b: FactoryTool): boolean {
  return a.kind === b.kind && (a.kind !== 'build' || a.building === (b as typeof a).building);
}

function ModeBar({ session }: { session: FactorySession }) {
  const editing = useStore(session.store, (s) => s.editing);
  const view = useStore(session.store, (s) => s.view);
  const paused = useStore(session.store, (s) => s.paused);
  return (
    <div className="factory-modebar">
      <div className="factory-panel factory-tools">
        <button
          className="factory-tool"
          data-active={!editing}
          onClick={() => session.setEditing(false)}
        >
          查看
        </button>
        <button
          className="factory-tool"
          data-active={editing}
          onClick={() => session.setEditing(true)}
        >
          编辑
          <kbd>Tab</kbd>
        </button>
        <span className="factory-divider" />
        <button
          className="factory-tool"
          data-active={view === 'normal'}
          onClick={() => session.setView('normal')}
        >
          普通视角
        </button>
        <button
          className="factory-tool"
          data-active={view === 'build'}
          onClick={() => session.setView('build')}
        >
          建造视角
          <kbd>Caps</kbd>
        </button>
        <span className="factory-divider" />
        <button className="factory-tool" data-active={paused} onClick={() => session.togglePause()}>
          {paused ? '继续' : '暂停'}
        </button>
      </div>
      <div className="factory-panel factory-hint">{VIEW_HINT[view]}</div>
    </div>
  );
}

function Toolbar({ session }: { session: FactorySession }) {
  const editing = useStore(session.store, (s) => s.editing);
  if (!editing) return null;
  return <EditToolbar session={session} />;
}

function EditToolbar({ session }: { session: FactorySession }) {
  const tool = useStore(session.store, (s) => s.tool);
  const rotation = useStore(session.store, (s) => s.rotation);
  const blocked = useStore(session.store, (s) => s.blocked);
  const catalog = session.catalog!;
  const [buildings] = useState(() => session.placeable());
  const tools: { tool: FactoryTool; label: string; key: string }[] = [
    { tool: { kind: 'select' }, label: '选择', key: 'Esc' },
    { tool: { kind: 'belt' }, label: '传送带', key: 'B' },
    { tool: { kind: 'erase' }, label: '拆除', key: 'X' },
  ];
  return (
    <div className="factory-toolbar">
      <div className="factory-panel factory-tools">
        {tools.map((entry) => (
          <button
            key={entry.tool.kind}
            className="factory-tool"
            data-active={sameTool(tool, entry.tool)}
            onClick={() => session.setTool(entry.tool)}
          >
            {entry.label}
            <kbd>{entry.key}</kbd>
          </button>
        ))}
        <button className="factory-tool" onClick={() => session.rotate()}>
          旋转 {rotation * 90}°<kbd>T</kbd>
        </button>
        {blocked && <span className="factory-blocked">{BLOCKED_TEXT[blocked]}</span>}
      </div>
      <div className="factory-panel factory-buildings">
        {buildings.map((id) => (
          <BuildingButton
            key={id}
            session={session}
            catalog={catalog}
            id={id}
            active={tool.kind === 'build' && tool.building === id}
          />
        ))}
      </div>
    </div>
  );
}

function BuildingButton({
  session,
  catalog,
  id,
  active,
}: {
  session: FactorySession;
  catalog: HGRPFactoryCatalog;
  id: string;
  active: boolean;
}) {
  const building = catalog.buildings[id];
  const icon = useImage(session, building?.icon);
  return (
    <button
      className="factory-building"
      data-active={active}
      title={building?.name ?? id}
      onClick={() => session.setTool({ kind: 'build', building: id })}
    >
      {icon ? <img src={icon} alt="" /> : <span>{(building?.name ?? id).slice(0, 2)}</span>}
    </button>
  );
}

function ItemIcon({ session, item }: { session: FactorySession; item: string }) {
  const catalog = session.catalog!;
  const atlas = useImage(session, catalog.iconAtlas.file);
  const cell = catalog.items[item]?.iconCell;
  const columns = catalog.iconAtlas.columns;
  const style =
    atlas && cell !== undefined
      ? {
          backgroundImage: `url(${atlas})`,
          backgroundSize: `${columns * ITEM_ICON_PX}px auto`,
          backgroundPosition: `${-(cell % columns) * ITEM_ICON_PX}px ${-Math.floor(cell / columns) * ITEM_ICON_PX}px`,
        }
      : undefined;
  return (
    <span className="factory-item-icon" style={style} title={catalog.items[item]?.name ?? item} />
  );
}

function recipeLabel(catalog: HGRPFactoryCatalog, recipe: string): string {
  const def = catalog.recipes[recipe];
  if (!def) return recipe;
  const names = (stacks: { item: string; count: number }[]) =>
    stacks.map((s) => `${catalog.items[s.item]?.name ?? s.item}×${s.count}`).join(' + ');
  return `${names(def.inputs)} → ${names(def.outputs)}`;
}

function Inspector({ session }: { session: FactorySession }) {
  const inspection = useStore(session.store, (s) => s.inspection);
  const editing = useStore(session.store, (s) => s.editing);
  if (!inspection) return null;
  const catalog = session.catalog!;
  const building = catalog.buildings[inspection.building];
  return (
    <div className="factory-panel factory-inspector">
      <div className="factory-inspector-head">
        <strong>{building?.name ?? inspection.building}</strong>
        <span className="factory-state" data-status={inspection.status}>
          {STATUS_TEXT[inspection.status]}
        </span>
      </div>
      {inspection.role !== 'storage' && (
        <>
          <div className="factory-recipe">
            {inspection.recipe ? recipeLabel(catalog, inspection.recipe) : '无配方'}
          </div>
          <div className="factory-progress">
            <div style={{ width: `${inspection.progress * 100}%` }} />
          </div>
        </>
      )}
      {inspection.recipes.length > 1 && (
        <select
          className="factory-select"
          disabled={!editing}
          value={inspection.pinned ?? ''}
          onChange={(event) => session.setRecipe(event.target.value || null)}
        >
          <option value="">自动选择配方</option>
          {inspection.recipes.map((recipe) => (
            <option key={recipe} value={recipe}>
              {recipeLabel(catalog, recipe)}
            </option>
          ))}
        </select>
      )}
      <div className="factory-contents">
        {inspection.contents.length === 0 ? (
          <span className="factory-muted">空</span>
        ) : (
          inspection.contents.map((stack) => (
            <span key={stack.item} className="factory-stack">
              <ItemIcon session={session} item={stack.item} />
              {stack.count}
            </span>
          ))
        )}
      </div>
    </div>
  );
}
