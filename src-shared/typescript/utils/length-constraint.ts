/** A length constraint, as an op's spec gives it */
export type LengthConstraint = number | number[] | { min?: number; max?: number };

/** Whether a length meets the constraint (no constraint: any) */
export function lengthOk(length: number, constraint: LengthConstraint | undefined): boolean {
  if (constraint === undefined) return true;
  if (typeof constraint === 'number') return length === constraint;
  if (Array.isArray(constraint)) return constraint.includes(length);
  return (
    (constraint.min === undefined || length >= constraint.min) &&
    (constraint.max === undefined || length <= constraint.max)
  );
}
