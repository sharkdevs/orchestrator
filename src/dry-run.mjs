import { serializeContract } from './contract.mjs';
import { normalizeInventory } from './intake.mjs';
import { selectFrontier } from './policy.mjs';

/**
 * Compose synthetic observations only. Results contain private identities
 * and do not authenticate claims, reserve resources, or authorize actions.
 * @param {import('./intake.mjs').Inventory} inventory
 * @param {import('./policy.mjs').Reservation[]} reservations
 * @param {unknown} control
 * @param {import('./policy.mjs').PlannedFootprint[]} footprints
 * @returns {ReturnType<typeof selectFrontier>}
 */
export function dryRun(inventory, reservations, control, footprints) {
  const config = /** @type {{paused: boolean, maxActive: number}} */ (
    JSON.parse(serializeContract('control', control))
  );
  const { items } = normalizeInventory(inventory);
  const result = selectFrontier(items, reservations, {
    maxActive: config.maxActive, footprints
  });
  if (!config.paused) return result;
  return {
    ...result,
    selected: [],
    remainingSlots: config.maxActive - result.activeCount,
    decisions: result.decisions.map((decision) => ({
      ...decision, status: 'held', reasons: [...decision.reasons, 'paused']
    }))
  };
}
