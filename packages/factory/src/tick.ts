import {
  type FactoryGraph,
  NODE_CRAFTER,
  NODE_DEPOT,
  NODE_DEPOT_DOOR,
  NODE_LINE,
  NODE_MINER,
  NODE_STORAGE,
} from './graph';
import { type FactoryState, STATUS_BLOCKED, STATUS_IDLE, STATUS_WORKING } from './state';

/**
 * One fixed step. Three phases over all nodes, each phase reading only what the previous phases
 * wrote: a node writes its own state and its own links' fields, so the phases run node-parallel
 * on the GPU and give the same result in any order.
 *
 * 1. produce + offer: machines advance; every source port offers one item on its link.
 * 2. accept: every node takes the offers on its input links, in port order, while it has room.
 * 3. commit: every node removes what was taken from it; belts advance.
 */
export function tick(graph: FactoryGraph, state: FactoryState): void {
  for (let node = 0; node < graph.nodeCount; node++) produceAndOffer(graph, state, node);
  for (let node = 0; node < graph.nodeCount; node++) accept(graph, state, node);
  for (let node = 0; node < graph.nodeCount; node++) commit(graph, state, node);
  state.tick++;
}

function produceAndOffer(g: FactoryGraph, s: FactoryState, node: number): void {
  const outStart = g.outLinkStart[node];
  const outCount = g.outLinkCount[node];
  if (g.nodeKind[node] === NODE_LINE) {
    if (outCount === 0) return;
    const link = g.outLinks[outStart];
    const head = g.lineItemStart[node] + s.lineHead[node];
    const ready = s.lineItems[node] > 0 && s.itemPos[head] === 0;
    s.offer[link] = ready ? s.itemId[head] : -1;
    s.accepted[link] = 0;
    return;
  }
  const kind = g.nodeKind[node];
  if (kind === NODE_DEPOT) {
    offerFromDepot(g, s, node);
    return;
  }
  if (kind === NODE_DEPOT_DOOR) return;
  const b = node - g.lineCount;
  if (kind === NODE_CRAFTER) craft(g, s, b);
  else if (kind === NODE_MINER) mine(g, s, b);

  // Offer from the slots that hold output: a crafter's / miner's output slots, any storage slot.
  const first = g.slotStart[b] + (kind === NODE_STORAGE ? 0 : g.inSlotCount[b]);
  const slots = kind === NODE_STORAGE ? g.inSlotCount[b] : g.outSlotCount[b];
  for (let k = 0; k < outCount; k++) {
    const link = g.outLinks[outStart + k];
    s.offer[link] = -1;
    s.offerSlot[link] = -1;
    s.accepted[link] = 0;
    for (let j = 0; j < slots; j++) {
      const slot = first + ((s.cursor[b] + k + j) % slots);
      if (s.slotItem[slot] < 0) continue;
      let reserved = 0;
      for (let e = 0; e < k; e++) if (s.offerSlot[g.outLinks[outStart + e]] === slot) reserved++;
      if (s.slotCount[slot] - reserved <= 0) continue;
      s.offer[link] = s.slotItem[slot];
      s.offerSlot[link] = slot;
      break;
    }
  }
  s.cursor[b]++;
}

/** Every depot output link offers its item while the depot holds more than earlier links took. */
function offerFromDepot(g: FactoryGraph, s: FactoryState, node: number): void {
  const outStart = g.outLinkStart[node];
  for (let k = 0; k < g.outLinkCount[node]; k++) {
    const link = g.outLinks[outStart + k];
    const item = g.linkItem[link];
    s.offer[link] = -1;
    s.offerSlot[link] = -1;
    s.accepted[link] = 0;
    if (item < 0) continue;
    let reserved = 0;
    for (let e = 0; e < k; e++) if (g.linkItem[g.outLinks[outStart + e]] === item) reserved++;
    if (s.depot[item] - reserved > 0) s.offer[link] = item;
  }
}

function craft(g: FactoryGraph, s: FactoryState, b: number): void {
  if (s.activeRecipe[b] < 0) startRecipe(g, s, b, 0);
  const recipe = s.activeRecipe[b];
  if (recipe >= 0) {
    s.progress[b] += g.tickMs;
    const duration = g.recipeDuration[recipe];
    if (s.progress[b] >= duration) {
      for (let i = 0; i < g.recipeOutCount[recipe]; i++) {
        const stack = g.recipeOutStart[recipe] + i;
        s.slotCount[outputSlot(g, s, b, g.stackItem[stack])] += g.stackCount[stack];
      }
      const leftover = s.progress[b] - duration;
      s.activeRecipe[b] = -1;
      s.progress[b] = 0;
      startRecipe(g, s, b, leftover);
    }
  }
  // When nothing runs, startRecipe has set idle / blocked.
  if (s.activeRecipe[b] >= 0) s.status[b] = STATUS_WORKING;
}

/** Starts the pinned recipe, or the first of the building's recipes that has its inputs and room for its outputs. */
function startRecipe(g: FactoryGraph, s: FactoryState, b: number, progress: number): void {
  let blocked = false;
  const pinned = s.pinnedRecipe[b];
  const count = pinned >= 0 ? 1 : g.recipeListCount[b];
  for (let c = 0; c < count; c++) {
    const recipe = pinned >= 0 ? pinned : g.recipeList[g.recipeListStart[b] + c];
    if (!hasInputs(g, s, b, recipe)) continue;
    if (!outputsFit(g, s, b, recipe)) {
      blocked = true;
      continue;
    }
    for (let i = 0; i < g.recipeInCount[recipe]; i++) {
      const stack = g.recipeInStart[recipe] + i;
      s.slotCount[inputSlot(g, s, b, g.stackItem[stack])] -= g.stackCount[stack];
    }
    s.activeRecipe[b] = recipe;
    s.lastRecipe[b] = recipe;
    s.progress[b] = progress;
    return;
  }
  s.status[b] = blocked ? STATUS_BLOCKED : STATUS_IDLE;
}

function hasInputs(g: FactoryGraph, s: FactoryState, b: number, recipe: number): boolean {
  for (let i = 0; i < g.recipeInCount[recipe]; i++) {
    const stack = g.recipeInStart[recipe] + i;
    if (s.slotCount[inputSlot(g, s, b, g.stackItem[stack])] < g.stackCount[stack]) return false;
  }
  return true;
}

function outputsFit(g: FactoryGraph, s: FactoryState, b: number, recipe: number): boolean {
  for (let i = 0; i < g.recipeOutCount[recipe]; i++) {
    const stack = g.recipeOutStart[recipe] + i;
    const item = g.stackItem[stack];
    if (s.slotCount[outputSlot(g, s, b, item)] + g.stackCount[stack] > g.stackLimit[item])
      return false;
  }
  return true;
}

function inputSlot(g: FactoryGraph, s: FactoryState, b: number, item: number): number {
  const start = g.slotStart[b];
  for (let i = 0; i < g.inSlotCount[b]; i++) if (s.slotItem[start + i] === item) return start + i;
  return -1;
}

function outputSlot(g: FactoryGraph, s: FactoryState, b: number, item: number): number {
  const start = g.slotStart[b] + g.inSlotCount[b];
  for (let i = 0; i < g.outSlotCount[b]; i++) if (s.slotItem[start + i] === item) return start + i;
  return -1;
}

function mine(g: FactoryGraph, s: FactoryState, b: number): void {
  const consume = g.minerConsume[b];
  const input = g.slotStart[b];
  const slot = input + g.inSlotCount[b];
  const yieldCount = g.minerYield[b];
  if (yieldCount === 0) {
    s.status[b] = STATUS_IDLE;
    return;
  }
  const period = g.minerPeriod[b];
  s.progress[b] = Math.min(s.progress[b] + g.tickMs, period);
  if (s.progress[b] < period) {
    s.status[b] = STATUS_WORKING;
  } else if (consume > 0 && s.slotCount[input] < consume) {
    s.status[b] = STATUS_IDLE;
  } else if (s.slotCount[slot] + yieldCount <= g.stackLimit[s.slotItem[slot]]) {
    if (consume > 0) s.slotCount[input] -= consume;
    s.slotCount[slot] += yieldCount;
    s.progress[b] = 0;
    s.status[b] = STATUS_WORKING;
  } else {
    s.status[b] = STATUS_BLOCKED;
  }
}

function accept(g: FactoryGraph, s: FactoryState, node: number): void {
  const start = g.inLinkStart[node];
  const count = g.inLinkCount[node];
  for (let k = 0; k < count; k++) {
    const link = g.inLinks[start + k];
    const item = s.offer[link];
    if (item < 0) continue;
    if (take(g, s, node, item)) s.accepted[link] = 1;
  }
}

function take(g: FactoryGraph, s: FactoryState, node: number, item: number): boolean {
  const kind = g.nodeKind[node];
  if (kind === NODE_LINE) {
    const items = s.lineItems[node];
    const capacity = g.lineCapacity[node];
    const entry = g.lineLength[node] - g.beltSpacing;
    if (items >= capacity) return false;
    const base = g.lineItemStart[node];
    if (
      items > 0 &&
      s.itemPos[base + ((s.lineHead[node] + items - 1) % capacity)] + g.beltSpacing > entry
    )
      return false;
    const slot = base + ((s.lineHead[node] + items) % capacity);
    s.itemPos[slot] = entry;
    s.itemId[slot] = item;
    s.lineItems[node] = items + 1;
    return true;
  }
  if (kind === NODE_DEPOT) {
    if (s.depot[item] >= g.depotLimit) return false;
    s.depot[item]++;
    return true;
  }
  const b = node - g.lineCount;
  if (kind === NODE_CRAFTER || kind === NODE_MINER) {
    const slot = inputSlot(g, s, b, item);
    if (slot < 0 || s.slotCount[slot] >= g.stackLimit[item]) return false;
    const pinned = kind === NODE_CRAFTER ? s.pinnedRecipe[b] : -1;
    if (pinned >= 0 && !recipeUses(g, pinned, item)) return false;
    s.slotCount[slot]++;
    return true;
  }
  if (kind === NODE_STORAGE) {
    const start = g.slotStart[b];
    let free = -1;
    for (let i = 0; i < g.inSlotCount[b]; i++) {
      const slot = start + i;
      if (s.slotItem[slot] === item && s.slotCount[slot] < g.stackLimit[item]) {
        s.slotCount[slot]++;
        return true;
      }
      if (free < 0 && s.slotItem[slot] < 0) free = slot;
    }
    if (free < 0) return false;
    s.slotItem[free] = item;
    s.slotCount[free] = 1;
    return true;
  }
  return false;
}

function recipeUses(g: FactoryGraph, recipe: number, item: number): boolean {
  for (let i = 0; i < g.recipeInCount[recipe]; i++)
    if (g.stackItem[g.recipeInStart[recipe] + i] === item) return true;
  return false;
}

function commit(g: FactoryGraph, s: FactoryState, node: number): void {
  const outStart = g.outLinkStart[node];
  const outCount = g.outLinkCount[node];
  if (g.nodeKind[node] === NODE_LINE) {
    const capacity = g.lineCapacity[node];
    if (outCount > 0 && s.accepted[g.outLinks[outStart]]) {
      s.lineHead[node] = (s.lineHead[node] + 1) % capacity;
      s.lineItems[node]--;
    }
    // Items move toward the head, never closer than one spacing to the item ahead.
    const base = g.lineItemStart[node];
    let limit = 0;
    for (let i = 0; i < s.lineItems[node]; i++) {
      const slot = base + ((s.lineHead[node] + i) % capacity);
      const pos = Math.max(s.itemPos[slot] - g.beltSpeed, limit);
      s.itemPos[slot] = pos;
      limit = pos + g.beltSpacing;
    }
    return;
  }
  if (g.nodeKind[node] === NODE_DEPOT) {
    for (let k = 0; k < outCount; k++) {
      const link = g.outLinks[outStart + k];
      if (s.accepted[link]) s.depot[g.linkItem[link]]--;
    }
    return;
  }
  const storage = g.nodeKind[node] === NODE_STORAGE;
  for (let k = 0; k < outCount; k++) {
    const link = g.outLinks[outStart + k];
    if (!s.accepted[link]) continue;
    const slot = s.offerSlot[link];
    s.slotCount[slot]--;
    if (storage && s.slotCount[slot] === 0) s.slotItem[slot] = -1;
  }
}
