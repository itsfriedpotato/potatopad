/**
 * Uniswap v3 tick/price helpers for the range picker. Display + snapping only —
 * the actual mint amounts (the money path) go through @uniswap/v3-sdk's Position
 * in the deposit flow, which does full-precision Q96 math. These floats are for
 * the UI: converting a dragged handle to a price and back, and snapping to the
 * pool's tick spacing.
 */

/** Uniswap v3 tick bounds (a tick outside this can't exist on-chain). */
export const MIN_TICK = -887272;
export const MAX_TICK = 887272;

/** Decimal-adjusted price (token1 per token0) at a tick. */
export function tickToPrice(tick: number, dec0: number, dec1: number): number {
  return Math.pow(1.0001, tick) * Math.pow(10, dec0 - dec1);
}

/** Inverse of tickToPrice: the (unsnapped) tick for a decimal-adjusted price. */
export function priceToTick(price: number, dec0: number, dec1: number): number {
  if (price <= 0) return MIN_TICK;
  return Math.round(Math.log(price * Math.pow(10, dec1 - dec0)) / Math.log(1.0001));
}

/** Snap a tick to the pool's spacing, clamped to the valid tick range. */
export function nearestUsableTick(tick: number, tickSpacing: number): number {
  const rounded = Math.round(tick / tickSpacing) * tickSpacing;
  if (rounded < MIN_TICK) return rounded + tickSpacing;
  if (rounded > MAX_TICK) return rounded - tickSpacing;
  return rounded;
}

/** Snap a price to the nearest usable tick, returning both the tick and its price. */
export function snapPrice(
  price: number,
  tickSpacing: number,
  dec0: number,
  dec1: number,
): { tick: number; price: number } {
  const tick = nearestUsableTick(priceToTick(price, dec0, dec1), tickSpacing);
  return { tick, price: tickToPrice(tick, dec0, dec1) };
}

/** Lowest/highest usable ticks (full-range positions mint at these). */
export function fullRangeTicks(tickSpacing: number): { lower: number; upper: number } {
  return {
    lower: Math.ceil(MIN_TICK / tickSpacing) * tickSpacing,
    upper: Math.floor(MAX_TICK / tickSpacing) * tickSpacing,
  };
}

/** Apply a +/- percent step to a price, then snap to a usable tick. */
export function stepPrice(
  price: number,
  pctDelta: number,
  tickSpacing: number,
  dec0: number,
  dec1: number,
): { tick: number; price: number } {
  return snapPrice(price * (1 + pctDelta), tickSpacing, dec0, dec1);
}
