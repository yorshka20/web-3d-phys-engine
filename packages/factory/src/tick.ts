import {
  type FactoryGraph,
  LINK_ANY,
  LINK_SOLID,
  NODE_CRAFTER,
  NODE_DEPOT,
  NODE_DEPOT_DOOR,
  NODE_GENERATOR,
  NODE_LINE,
  NODE_MINER,
  NODE_STORAGE,
} from './graph';
import {
  type FactoryState,
  STATUS_BLOCKED,
  STATUS_IDLE,
  STATUS_UNPOWERED,
  STATUS_WORKING,
} from './state';

/**
 * One fixed step. A power phase over the grids, then three phases over all nodes, each phase
 * reading only what the previous phases wrote: a grid writes its own sums, a node its own state
 * and its own links' fields, so the phases run parallel on the GPU and give the same result in
 * any order.
 *
 * 0. power: every grid sums what its members give and what its working members draw.
 * 1. produce + offer: machines advance; every source port offers one item on its link.
 * 2. accept: every node takes the offers on its input links, in port order, while it has room.
 * 3. commit: every node removes what was taken from it; belts advance.
 */
export function tick(graph: FactoryGraph, state: FactoryState): void {
  for (let grid = 0; grid < graph.gridCount; grid++) power(graph, state, grid);
  for (let node = 0; node < graph.nodeCount; node++) produceAndOffer(graph, state, node);
  for (let node = 0; node < graph.nodeCount; node++) accept(graph, state, node);
  for (let node = 0; node < graph.nodeCount; node++) commit(graph, state, node);
  state.tick++;
}

function power(g: FactoryGraph, s: FactoryState, grid: number): void {
  let supply = 0;
  let demand = 0;
  const start = g.gridMemberStart[grid];
  for (let m = 0; m < g.gridMemberCount[grid]; m++) {
    const b = g.gridMembers[start + m];
    supply += g.powerSupply[b];
    if (s.fuel[b] >= 0) supply += g.fuelPower[s.fuel[b]];
    if (s.status[b] === STATUS_WORKING) demand += g.powerUse[b];
  }
  s.gridSupply[grid] = supply;
  s.gridDemand[grid] = demand;
}

/** The time a powered building works this tick: all of it, or its grid's share when short. */
function workMs(g: FactoryGraph, s: FactoryState, b: number): number {
  if (g.powerUse[b] === 0) return g.tickMs;
  const grid = g.gridOf[b];
  const supply = s.gridSupply[grid];
  const demand = s.gridDemand[grid];
  return demand <= supply ? g.tickMs : Math.floor((g.tickMs * supply) / demand);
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
    s.offerCount[link] = ready ? 1 : 0;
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
  if ((kind === NODE_CRAFTER || kind === NODE_MINER) && g.powerUse[b] > 0 && g.gridOf[b] < 0) {
    s.status[b] = STATUS_UNPOWERED;
  } else if (kind === NODE_CRAFTER) craft(g, s, b, workMs(g, s, b));
  else if (kind === NODE_MINER) mine(g, s, b, workMs(g, s, b));
  else if (kind === NODE_GENERATOR) burn(g, s, b);

  // The transfer component comes due; it lasts until the building holds nothing for output
  const transfer = g.transferMs[b];
  if (transfer > 0 && s.transferTimer[b] < transfer) s.transferTimer[b] += g.tickMs;
  const sending = transfer > 0 && s.transferTimer[b] >= transfer;

  // Offer from the slots that hold output: a crafter's / miner's output slots, any storage slot.
  // A belt port offers only solids, a pipe port only fluids, a port set to one item only that.
  // A link into the depot takes a whole stack; the transfer link offers only while sending.
  const first = outputSlotStart(g, b);
  const slots = outputSlotCount(g, b);
  let sent = false;
  for (let k = 0; k < outCount; k++) {
    const link = g.outLinks[outStart + k];
    const toDepot = g.linkDstNode[link] === g.depotNode;
    const transferring = link === g.transferLink[b];
    s.offer[link] = -1;
    s.offerCount[link] = 0;
    s.offerSlot[link] = -1;
    s.accepted[link] = 0;
    if (transferring && !sending) continue;
    const phase = g.linkPhase[link];
    const only = g.linkItem[link];
    for (let j = 0; j < slots; j++) {
      const slot = first + ((s.cursor[b] + k + j) % slots);
      const item = s.slotItem[slot];
      if (item < 0 || (only >= 0 && item !== only)) continue;
      if (phase !== LINK_ANY && g.itemSolid[item] !== (phase === LINK_SOLID ? 1 : 0)) continue;
      let reserved = 0;
      for (let e = 0; e < k; e++) {
        const earlier = g.outLinks[outStart + e];
        if (s.offerSlot[earlier] === slot) reserved += s.offerCount[earlier];
      }
      const free = s.slotCount[slot] - reserved;
      if (free <= 0) continue;
      s.offer[link] = item;
      s.offerCount[link] = toDepot ? free : 1;
      s.offerSlot[link] = slot;
      if (transferring) sent = true;
      break;
    }
  }
  if (sending && !sent) s.transferTimer[b] = 0;
  s.cursor[b]++;
}

/** Every depot output link offers its item while the depot holds more than earlier links took. */
function offerFromDepot(g: FactoryGraph, s: FactoryState, node: number): void {
  const outStart = g.outLinkStart[node];
  for (let k = 0; k < g.outLinkCount[node]; k++) {
    const link = g.outLinks[outStart + k];
    const item = g.linkItem[link];
    s.offer[link] = -1;
    s.offerCount[link] = 0;
    s.offerSlot[link] = -1;
    s.accepted[link] = 0;
    if (item < 0) continue;
    let reserved = 0;
    for (let e = 0; e < k; e++) if (g.linkItem[g.outLinks[outStart + e]] === item) reserved++;
    if (s.depot[item] - reserved > 0) {
      s.offer[link] = item;
      s.offerCount[link] = 1;
    }
  }
}

/** Burns the current fuel out, then the first fuel it holds, while its grid draws power. */
function burn(g: FactoryGraph, s: FactoryState, b: number): void {
  if (s.fuel[b] >= 0) {
    s.progress[b] += g.tickMs;
    if (s.progress[b] >= g.fuelMs[s.fuel[b]]) {
      s.fuel[b] = -1;
      s.progress[b] = 0;
    }
  }
  const grid = g.gridOf[b];
  if (s.fuel[b] < 0 && grid >= 0 && s.gridDemand[grid] > 0) {
    for (let j = 0; j < g.fuelCount[b]; j++) {
      const slot = g.slotStart[b] + j;
      if (s.slotCount[slot] === 0) continue;
      s.slotCount[slot]--;
      s.fuel[b] = g.fuelStart[b] + j;
      s.progress[b] = 0;
      break;
    }
  }
  s.status[b] = s.fuel[b] >= 0 ? STATUS_WORKING : STATUS_IDLE;
}

function craft(g: FactoryGraph, s: FactoryState, b: number, ms: number): void {
  if (s.activeRecipe[b] < 0) startRecipe(g, s, b, 0);
  const recipe = s.activeRecipe[b];
  if (recipe >= 0) {
    s.progress[b] += ms;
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

function mine(g: FactoryGraph, s: FactoryState, b: number, ms: number): void {
  const consume = g.minerConsume[b];
  const input = g.slotStart[b];
  const slot = input + g.inSlotCount[b];
  const yieldCount = g.minerYield[b];
  if (yieldCount === 0) {
    s.status[b] = STATUS_IDLE;
    return;
  }
  const period = g.minerPeriod[b];
  s.progress[b] = Math.min(s.progress[b] + ms, period);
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
    s.accepted[link] = take(g, s, node, item, s.offerCount[link]);
  }
}

/** Takes up to `count` of `item` (more than one only into the depot); how many it took. */
function take(g: FactoryGraph, s: FactoryState, node: number, item: number, count: number): number {
  const kind = g.nodeKind[node];
  if (kind === NODE_LINE) {
    const items = s.lineItems[node];
    const capacity = g.lineCapacity[node];
    const entry = g.lineLength[node] - g.beltSpacing;
    if (items >= capacity) return 0;
    const base = g.lineItemStart[node];
    if (
      items > 0 &&
      s.itemPos[base + ((s.lineHead[node] + items - 1) % capacity)] + g.beltSpacing > entry
    )
      return 0;
    const slot = base + ((s.lineHead[node] + items) % capacity);
    s.itemPos[slot] = entry;
    s.itemId[slot] = item;
    s.lineItems[node] = items + 1;
    return 1;
  }
  if (kind === NODE_DEPOT) {
    const taken = Math.min(count, g.depotLimit - s.depot[item]);
    if (taken <= 0) return 0;
    s.depot[item] += taken;
    return taken;
  }
  const b = node - g.lineCount;
  if (kind === NODE_CRAFTER || kind === NODE_MINER || kind === NODE_GENERATOR) {
    const slot = inputSlot(g, s, b, item);
    if (slot < 0 || s.slotCount[slot] >= g.stackLimit[item]) return 0;
    const pinned = kind === NODE_CRAFTER ? s.pinnedRecipe[b] : -1;
    if (pinned >= 0 && !recipeUses(g, pinned, item)) return 0;
    s.slotCount[slot]++;
    return 1;
  }
  if (kind === NODE_STORAGE) {
    const start = g.slotStart[b];
    const limit = g.slotLimit[b] > 0 ? g.slotLimit[b] : g.stackLimit[item];
    let free = -1;
    for (let i = 0; i < g.inSlotCount[b]; i++) {
      const slot = start + i;
      if (s.slotItem[slot] === item && s.slotCount[slot] < limit) {
        s.slotCount[slot]++;
        return 1;
      }
      if (free < 0 && s.slotItem[slot] < 0) free = slot;
    }
    if (free < 0) return 0;
    s.slotItem[free] = item;
    s.slotCount[free] = 1;
    return 1;
  }
  return 0;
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
    if (outCount > 0 && s.accepted[g.outLinks[outStart]] > 0) {
      s.lineHead[node] = (s.lineHead[node] + 1) % capacity;
      s.lineItems[node]--;
    }
    // Items move toward the head, never closer than one spacing to the item ahead.
    const base = g.lineItemStart[node];
    let limit = 0;
    for (let i = 0; i < s.lineItems[node]; i++) {
      const slot = base + ((s.lineHead[node] + i) % capacity);
      const pos = Math.max(s.itemPos[slot] - g.lineSpeed[node], limit);
      s.itemPos[slot] = pos;
      limit = pos + g.beltSpacing;
    }
    return;
  }
  if (g.nodeKind[node] === NODE_DEPOT) {
    for (let k = 0; k < outCount; k++) {
      const link = g.outLinks[outStart + k];
      s.depot[g.linkItem[link]] -= s.accepted[link];
    }
    return;
  }
  const storage = g.nodeKind[node] === NODE_STORAGE;
  for (let k = 0; k < outCount; k++) {
    const link = g.outLinks[outStart + k];
    if (s.accepted[link] === 0) continue;
    const slot = s.offerSlot[link];
    s.slotCount[slot] -= s.accepted[link];
    if (storage && s.slotCount[slot] === 0) s.slotItem[slot] = -1;
  }
  // A transfer that emptied the building ends; the next period starts with this tick
  const b = node - g.lineCount;
  const transferLink = g.transferLink[b];
  if (transferLink >= 0 && s.accepted[transferLink] > 0 && holdsNoOutput(g, s, b)) {
    s.transferTimer[b] = 0;
  }
}

/** A building's slots that hold output: a crafter's / miner's output slots, every storage slot. */
function outputSlotStart(g: FactoryGraph, b: number): number {
  return g.slotStart[b] + (g.nodeKind[g.lineCount + b] === NODE_STORAGE ? 0 : g.inSlotCount[b]);
}

function outputSlotCount(g: FactoryGraph, b: number): number {
  return g.nodeKind[g.lineCount + b] === NODE_STORAGE ? g.inSlotCount[b] : g.outSlotCount[b];
}

function holdsNoOutput(g: FactoryGraph, s: FactoryState, b: number): boolean {
  const first = outputSlotStart(g, b);
  for (let j = 0; j < outputSlotCount(g, b); j++) if (s.slotCount[first + j] > 0) return false;
  return true;
}
