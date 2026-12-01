import { Decimal } from 'decimal.js';

export type Money = string;

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

/** Convert any monetary input to a canonical 2dp string. Never use JS floats for storage. */
export function money(value: string | number | Decimal): Money {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function addMoney(...values: Array<string | number | Decimal>): Money {
  return values.reduce<Decimal>((sum, value) => sum.plus(value), new Decimal(0)).toFixed(2);
}

export function subMoney(a: string | number, b: string | number): Money {
  return new Decimal(a).minus(b).toFixed(2);
}

export function mulMoney(a: string | number, b: string | number): Money {
  return new Decimal(a).times(b).toFixed(2);
}

export function minMoney(a: string, b: string): Money {
  return Decimal.min(a, b).toFixed(2);
}

export function compareMoney(a: string, b: string): number {
  return new Decimal(a).comparedTo(b);
}

export function isPositiveMoney(value: string): boolean {
  return new Decimal(value).greaterThan(0);
}

export function isZeroMoney(value: string): boolean {
  return new Decimal(value).isZero();
}

/** Percentage of an amount, rounded once at the end. */
export function percentOf(amount: string, rate: string): Money {
  return new Decimal(amount).times(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export { Decimal };
