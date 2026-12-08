import { Theme } from '@radix-ui/themes';
import { HGRP_ITEM_PHASE, type HGRPFactoryCatalog } from '@hgrp/formats/factory';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { ITEM_GROUPS, itemGroup } from '../../stages/factory/items';
import type { FactoryInspection, FactoryOutputPort, FactorySlot } from '@factory/index';
import type {
  FactorySession,
  FactoryStack,
  FactoryTool,
  FactoryUIState,
  FactoryView,
} from '../../stages/factory/session';

const ITEM_ICON_PX = 28;

const BLOCKED_TEXT: Record<NonNullable<FactoryUIState['blocked']>, string> = {
  occupied: '位置被占用',
  unknownBuilding: '未知建筑',
};

// In the build view the mouse is the tools' only: while editing, a left drag frames a selection
const VIEW_HINT: Record<FactoryView, Record<'viewing' | 'editing', string>> = {
  normal: {
    viewing: '左键拖动 旋转 · 右键拖动 / W A S D 平移 · Space / C 升降 · 滚轮 远近 · 左键点击 选中',
    editing:
      '左键拖动 旋转 · 右键拖动 / W A S D 平移 · 滚轮 远近 · 左键点击 使用工具 · 右键点击 取消 · Caps 进入建造视角框选',
  },
  build: {
    viewing: 'W A S D 平移 · 滚轮 高度 · 左键点击 选中',
    editing: '左键拖动 框选 · W A S D 平移 · 滚轮 高度 · 左键点击 使用工具 · 右键点击 取消',
  },
};

const STATUS_TEXT: Record<FactoryInspection['status'], string> = {
  idle: '空闲',
  working: '运行中',
  blocked: '堵塞',
  unpowered: '未供电',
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
          <ItemMenu session={session} />
          <div className="factory-side">
            <SaveBar session={session} />
            <Inspector session={session} />
          </div>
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
        <button className="factory-tool" onClick={() => session.resetCamera()}>
          重置相机
          <kbd>Home</kbd>
        </button>
        <span className="factory-divider" />
        <button className="factory-tool" data-active={paused} onClick={() => session.togglePause()}>
          {paused ? '继续' : '暂停'}
        </button>
      </div>
      <SpeedPanel session={session} />
      <div className="factory-panel factory-hint">
        {VIEW_HINT[view][editing ? 'editing' : 'viewing']}
      </div>
      <DepotPanel session={session} />
    </div>
  );
}

const SPEED_STEPS = [0.5, 1, 2, 4, 8] as const;

function SpeedPanel({ session }: { session: FactorySession }) {
  const speed = useStore(session.store, (s) => s.speed);
  const rows: { key: keyof typeof speed; label: string }[] = [
    { key: 'belt', label: '传送带速度' },
    { key: 'craft', label: '生产速度' },
  ];
  return (
    <div className="factory-panel factory-speed">
      {rows.map((row) => (
        <div key={row.key} className="factory-speed-row">
          <span className="factory-speed-label">{row.label}</span>
          <div className="factory-segmented">
            {SPEED_STEPS.map((step) => (
              <button
                key={step}
                data-active={speed[row.key] === step}
                onClick={() => session.setSpeed({ [row.key]: step })}
              >
                ×{step}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Toolbar({ session }: { session: FactorySession }) {
  const editing = useStore(session.store, (s) => s.editing);
  const menu = useStore(session.store, (s) => s.menu);
  if (!editing) return null;
  return (
    <>
      <EditToolbar session={session} />
      {menu && <BuildingMenu session={session} slot={menu.slot} />}
    </>
  );
}

function EditToolbar({ session }: { session: FactorySession }) {
  const tool = useStore(session.store, (s) => s.tool);
  const rotation = useStore(session.store, (s) => s.rotation);
  const blocked = useStore(session.store, (s) => s.blocked);
  const hotbar = useStore(session.store, (s) => s.hotbar);
  const selectionSize = useStore(session.store, (s) => s.selectionSize);
  const clipboardSize = useStore(session.store, (s) => s.clipboardSize);
  const tools: { tool: FactoryTool; label: string; key: string }[] = [
    { tool: { kind: 'select' }, label: '选择', key: 'Esc' },
    { tool: { kind: 'belt' }, label: '传送带', key: 'E' },
    { tool: { kind: 'pipe' }, label: '管道', key: 'Q' },
    { tool: { kind: 'erase' }, label: '拆除', key: 'X' },
  ];
  const held =
    tool.kind === 'build'
      ? session.catalog!.buildings[tool.building].name
      : tool.kind === 'paste'
        ? `粘贴 ${clipboardSize} 项`
        : undefined;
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
        <span className="factory-divider" />
        <button className="factory-tool" onClick={() => session.rotate()}>
          旋转 {rotation * 90}°<kbd>R</kbd>
        </button>
        <button className="factory-tool" onClick={() => session.openMenu()}>
          全部建筑
          <kbd>M</kbd>
        </button>
        <button
          className="factory-tool"
          disabled={selectionSize === 0}
          onClick={() => session.copy()}
        >
          复制{selectionSize > 0 && ` ${selectionSize} 项`}
          <kbd>⌘C</kbd>
        </button>
        <button
          className="factory-tool"
          data-active={tool.kind === 'paste'}
          disabled={clipboardSize === 0}
          onClick={() => session.paste()}
        >
          粘贴
          <kbd>⌘V</kbd>
        </button>
        <button
          className="factory-tool"
          disabled={selectionSize === 0}
          onClick={() => session.removeSelectedOrErase()}
        >
          删除所选
          <kbd>X</kbd>
        </button>
        {(held || blocked) && <span className="factory-divider" />}
        {held && <span className="factory-held">{held}</span>}
        {blocked && <span className="factory-blocked">{BLOCKED_TEXT[blocked]}</span>}
      </div>
      <div className="factory-panel factory-hotbar">
        {hotbar.map((id, slot) => (
          <HotbarSlot
            key={slot}
            session={session}
            slot={slot}
            id={id}
            active={id !== null && tool.kind === 'build' && tool.building === id}
          />
        ))}
      </div>
    </div>
  );
}

function HotbarSlot({
  session,
  slot,
  id,
  active,
}: {
  session: FactorySession;
  slot: number;
  id: string | null;
  active: boolean;
}) {
  const building = id ? session.catalog!.buildings[id] : undefined;
  return (
    <button
      className="factory-slot"
      data-active={active}
      data-empty={!id}
      title={building ? `${building.name}（右键更换）` : '点击选择建筑'}
      onClick={() => session.useSlot(slot)}
      onContextMenu={(event) => {
        event.preventDefault();
        session.openMenu(slot);
      }}
    >
      <span className="factory-slot-key">{slot + 1}</span>
      {id ? (
        <BuildingIcon session={session} id={id} />
      ) : (
        <span className="factory-slot-plus">+</span>
      )}
    </button>
  );
}

function BuildingIcon({ session, id }: { session: FactorySession; id: string }) {
  const building = session.catalog!.buildings[id];
  const icon = useImage(session, building?.icon);
  return icon ? (
    <img className="factory-building-icon" src={icon} alt="" />
  ) : (
    <span className="factory-building-icon">{(building?.name || id).slice(0, 2)}</span>
  );
}

// The catalog's building categories, in the menu's order; anything else goes under the last
const CATEGORIES: readonly { id: string; label: string }[] = [
  { id: 'source_machine', label: '采集' },
  { id: 'basic_machine', label: '基础加工' },
  { id: 'assemble_machine', label: '合成加工' },
  { id: 'storage', label: '仓储与物流' },
  { id: 'extra_machine', label: '辅助' },
  { id: '', label: '其他' },
];

function categoryOf(category: string): string {
  return CATEGORIES.some((c) => c.id === category) ? category : '';
}

function BuildingMenu({ session, slot }: { session: FactorySession; slot?: number }) {
  const catalog = session.catalog!;
  const tool = useStore(session.store, (s) => s.tool);
  const hotbar = useStore(session.store, (s) => s.hotbar);
  const [buildings] = useState(() => session.placeable());
  const groups = CATEGORIES.map((category) => ({
    ...category,
    ids: buildings.filter(
      (id) => categoryOf(catalog.buildings[id]?.category ?? '') === category.id,
    ),
  })).filter((group) => group.ids.length > 0);
  const [open, setOpen] = useState(() => {
    const current = tool.kind === 'build' ? catalog.buildings[tool.building]?.category : undefined;
    return categoryOf(current ?? groups[0]?.id ?? '');
  });
  const shown = groups.find((group) => group.id === open) ?? groups[0];
  return (
    <div className="factory-panel factory-menu">
      <div className="factory-menu-head">
        <strong>{slot === undefined ? '全部建筑' : `为快捷栏 ${slot + 1} 选择建筑`}</strong>
        {slot !== undefined && hotbar[slot] && (
          <button
            className="factory-tool"
            onClick={() => {
              session.clearSlot(slot);
              session.closeMenu();
            }}
          >
            清空此格
          </button>
        )}
        <button className="factory-tool" onClick={() => session.closeMenu()}>
          关闭
          <kbd>Esc</kbd>
        </button>
      </div>
      <div className="factory-menu-body">
        <div className="factory-menu-tabs">
          {groups.map((group) => (
            <button
              key={group.id}
              className="factory-tool"
              data-active={group.id === shown?.id}
              onClick={() => setOpen(group.id)}
            >
              {group.label}
              <span className="factory-muted">{group.ids.length}</span>
            </button>
          ))}
        </div>
        <div className="factory-menu-grid">
          {shown?.ids.map((id) => {
            const building = catalog.buildings[id];
            return (
              <button
                key={id}
                className="factory-card"
                data-active={tool.kind === 'build' && tool.building === id}
                onClick={() => session.pick(id)}
              >
                <BuildingIcon session={session} id={id} />
                <span className="factory-card-name">{building?.name || id}</span>
                <span className="factory-muted">
                  {building ? `${building.footprint[0]}×${building.footprint[1]}` : ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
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

function itemName(catalog: HGRPFactoryCatalog, item: string): string {
  return catalog.items[item]?.name || item;
}

function DepotPanel({ session }: { session: FactorySession }) {
  const depot = useStore(session.store, (s) => s.depot);
  const [open, setOpen] = useState(true);
  const catalog = session.catalog!;
  // The depot list is in the items' fixed order, so a group's stacks are already together
  const groups: { group: number; stacks: FactoryStack[] }[] = [];
  for (const stack of depot) {
    const group = itemGroup(catalog, stack.item);
    if (groups.at(-1)?.group !== group) groups.push({ group, stacks: [] });
    groups.at(-1)!.stacks.push(stack);
  }
  return (
    <div className="factory-panel factory-depot">
      <div className="factory-depot-head">
        <button className="factory-tool" onClick={() => setOpen(!open)}>
          仓库 · {depot.length} 种{open ? '' : ' ▸'}
        </button>
        <button className="factory-tool" onClick={() => session.openItemMenu()}>
          获取物品
        </button>
      </div>
      {open && (
        <div className="factory-depot-list">
          {depot.length === 0 ? (
            <span className="factory-muted">空</span>
          ) : (
            groups.map(({ group, stacks }) => (
              <div key={group} className="factory-depot-group">
                <span className="factory-muted">{ITEM_GROUPS[group].label}</span>
                <div className="factory-contents">
                  {stacks.map((stack) => (
                    <span key={stack.item} className="factory-stack">
                      <ItemIcon session={session} item={stack.item} />
                      {stack.count}
                    </span>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

const GIVE_COUNTS = [1, 10, 100, 1000];

/** Any item into the depot: the first seed of a planter, what nothing makes yet. */
function ItemMenu({ session }: { session: FactorySession }) {
  const open = useStore(session.store, (s) => s.itemMenu);
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(10);
  const [tab, setTab] = useState(0);
  if (!open) return null;
  const catalog = session.catalog!;
  const ids = [...session.itemRanks.keys()];
  const groups = ITEM_GROUPS.map((group, index) => ({
    ...group,
    index,
    ids: ids.filter((id) => itemGroup(catalog, id) === index),
  })).filter((group) => group.ids.length > 0);
  const search = query.trim();
  const shown = search
    ? ids.filter((id) => itemName(catalog, id).includes(search) || id.includes(search))
    : ((groups.find((group) => group.index === tab) ?? groups[0])?.ids ?? []);
  return (
    <div className="factory-panel factory-menu">
      <div className="factory-menu-head">
        <strong>获取物品（放进仓库）</strong>
        <input
          className="factory-search"
          placeholder="搜索物品"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="factory-segmented">
          {GIVE_COUNTS.map((n) => (
            <button
              key={n}
              className="factory-tool"
              data-active={n === count}
              onClick={() => setCount(n)}
            >
              ×{n}
            </button>
          ))}
        </div>
        <button className="factory-tool" onClick={() => session.closeItemMenu()}>
          关闭
        </button>
      </div>
      <div className="factory-menu-body">
        {!search && (
          <div className="factory-menu-tabs">
            {groups.map((group) => (
              <button
                key={group.index}
                className="factory-tool"
                data-active={
                  group.index === (groups.find((g) => g.index === tab) ?? groups[0]).index
                }
                onClick={() => setTab(group.index)}
              >
                {group.label}
                <span className="factory-muted">{group.ids.length}</span>
              </button>
            ))}
          </div>
        )}
        <div className="factory-menu-grid">
          {shown.map((id) => (
            <button key={id} className="factory-card" onClick={() => session.give(id, count)}>
              <ItemIcon session={session} item={id} />
              <span className="factory-card-name">{itemName(catalog, id)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * What an output port gives: a depot door's, one of the belt items the depot holds; any other
 * building's, one of what it makes that the port carries, or anything.
 */
function OutputPicker({
  session,
  index,
  port,
  depotDoor,
}: {
  session: FactorySession;
  index: number;
  port: FactoryOutputPort;
  depotDoor: boolean;
}) {
  const catalog = session.catalog!;
  const editing = useStore(session.store, (s) => s.editing);
  const depot = useStore(session.store, (s) => s.depot);
  const choices = depotDoor
    ? depot
        .map((stack) => stack.item)
        .filter((id) => catalog.items[id]?.phase === HGRP_ITEM_PHASE.solid)
    : [...port.choices];
  if (port.item !== null && !choices.includes(port.item)) choices.unshift(port.item);
  const label = `出口 ${index + 1}${port.pipe ? '（管道）' : ''}`;
  return (
    <select
      className="factory-select"
      disabled={!editing}
      value={port.item ?? ''}
      onChange={(event) => session.setOutputItem(index, event.target.value || null)}
    >
      <option value="">
        {label}：{depotDoor ? '不出货' : '任意产物'}
      </option>
      {choices.map((id) => (
        <option key={id} value={id}>
          {label}：只出 {itemName(catalog, id)}
        </option>
      ))}
    </select>
  );
}

function recipeLabel(catalog: HGRPFactoryCatalog, recipe: string): string {
  const def = catalog.recipes[recipe];
  if (!def) return recipe;
  const names = (stacks: { item: string; count: number }[]) =>
    stacks.map((s) => `${catalog.items[s.item]?.name ?? s.item}×${s.count}`).join(' + ');
  return `${names(def.inputs)} → ${names(def.outputs)}`;
}

function SaveBar({ session }: { session: FactorySession }) {
  const savedAt = useStore(session.store, (s) => s.savedAt);
  return (
    <div className="factory-panel factory-tools">
      <span className="factory-saved">
        {savedAt === undefined
          ? '未保存'
          : `已保存 ${new Date(savedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`}
      </span>
      <button className="factory-tool" onClick={() => session.save()}>
        保存
      </button>
      <button
        className="factory-tool"
        disabled={savedAt === undefined}
        onClick={() => session.load()}
      >
        读档
      </button>
      <button className="factory-tool" onClick={() => session.reset()}>
        重置
      </button>
    </div>
  );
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
      {inspection.role === 'miner' && (
        <>
          <div className="factory-recipe">
            产出 {inspection.mined ? itemName(catalog, inspection.mined) : ''}
          </div>
          <div className="factory-progress">
            <div style={{ width: `${inspection.progress * 100}%` }} />
          </div>
          {inspection.yields.length > 1 && (
            <select
              className="factory-select"
              disabled={!editing}
              value={inspection.mined}
              onChange={(event) => session.setMinedItem(event.target.value)}
            >
              {inspection.yields.map((item) => (
                <option key={item} value={item}>
                  {itemName(catalog, item)}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      {inspection.role === 'generator' && (
        <>
          <div className="factory-recipe">
            燃烧 {inspection.fuel ? itemName(catalog, inspection.fuel) : '无'}
          </div>
          <div className="factory-progress">
            <div style={{ width: `${inspection.progress * 100}%` }} />
          </div>
        </>
      )}
      {inspection.transfer !== undefined && (
        <>
          <div className="factory-recipe">传送至仓库</div>
          <div className="factory-progress">
            <div style={{ width: `${Math.min(1, inspection.transfer) * 100}%` }} />
          </div>
        </>
      )}
      {inspection.grid && (
        <div className="factory-recipe">
          电网 用电 {inspection.grid.demand} / 发电 {inspection.grid.supply}
        </div>
      )}
      {(inspection.role === 'depot' ||
        (inspection.outputs.length > 1 && inspection.outputs.some((p) => p.choices.length > 0))) &&
        inspection.outputs.map((port, index) => (
          <OutputPicker
            key={index}
            session={session}
            index={index}
            port={port}
            depotDoor={inspection.role === 'depot'}
          />
        ))}
      {inspection.role === 'crafter' && (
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
      <SlotRow session={session} slots={inspection.slots} input />
      <SlotRow session={session} slots={inspection.slots} input={false} />
    </div>
  );
}

/**
 * A building's input or output slots. A click on an input with a fixed item fills it from the
 * depot; a click on any other slot, or a right click on any, empties it into the depot.
 */
function SlotRow({
  session,
  slots,
  input,
}: {
  session: FactorySession;
  slots: readonly FactorySlot[];
  input: boolean;
}) {
  const depot = useStore(session.store, (s) => s.depot);
  const catalog = session.catalog!;
  const indexed = slots
    .map((slot, index) => ({ slot, index }))
    .filter((s) => s.slot.input === input);
  if (indexed.length === 0) return null;
  return (
    <div className="factory-slots">
      <span className="factory-muted">{input ? '输入' : '输出'}</span>
      <div className="factory-contents">
        {indexed.map(({ slot, index }) => {
          const inDepot = slot.item ? (depot.find((s) => s.item === slot.item)?.count ?? 0) : 0;
          const fills = slot.fillable;
          const name = slot.item ? itemName(catalog, slot.item) : '空槽';
          return (
            <button
              key={index}
              className="factory-slot-button"
              disabled={fills ? inDepot === 0 && slot.count === 0 : slot.count === 0}
              title={
                fills
                  ? `${name}：点击从仓库放入（仓库 ${inDepot}），右键收回仓库`
                  : `${name}：点击收入仓库`
              }
              onClick={() => (fills ? session.fillSlot(index) : session.collectSlot(index))}
              onContextMenu={(event) => {
                event.preventDefault();
                session.collectSlot(index);
              }}
            >
              {slot.item ? (
                <ItemIcon session={session} item={slot.item} />
              ) : (
                <span className="factory-item-icon" />
              )}
              {slot.count}/{slot.limit || '–'}
            </button>
          );
        })}
      </div>
    </div>
  );
}
