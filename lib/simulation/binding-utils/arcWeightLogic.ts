import { getDataClassKey } from "./helpers";

/**
 * Arc weights: instead of subset or exact synchronization, a variable arc from a place
 * to a transition can require a number of distinct values for its list variable within
 * a range, e.g. 2..5, 2..* or a fixed 3 (= 3..3).
 * As a marking is a set of tuples, this is the number of tokens the arc consumes.
 */

/** An arc weight range; `max` is undefined for no upper bound ("*"). */
export interface WeightRange {
  min: number;
  max?: number;
}

type SynchronizationType = "subset" | "exact" | "weight";

interface VariableSynchronization {
  variableName: string;
  type: SynchronizationType;
  range?: WeightRange;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/**
 * Returns the arc weight range of a variable, non-inhibitor arc, or `undefined` if it
 * has none or an invalid one. Whether the arc reads from a place is up to the caller.
 */
export function getArcWeightRange(
  arcObject: Arc["businessObject"],
): WeightRange | undefined {
  if (
    !arcObject?.variableType ||
    arcObject.isInhibitorArc ||
    !isPositiveInteger(arcObject.minWeight)
  ) {
    return undefined;
  }
  const { minWeight, maxWeight } = arcObject;
  if (maxWeight === undefined || maxWeight === null) {
    return { min: minWeight };
  }
  if (!isPositiveInteger(maxWeight) || maxWeight < minWeight) {
    return undefined;
  }
  return { min: minWeight, max: maxWeight };
}

/**
 * Formats a range as on the arc label: `3` for a fixed weight, otherwise `2..5` or `2..*`.
 */
export function formatWeightRange({ min, max }: WeightRange): string {
  return min === max ? `${min}` : `${min}..${max ?? "*"}`;
}

/**
 * Returns the values that lie in all given ranges, or `undefined` if there are none.
 */
function intersectWeightRanges(ranges: WeightRange[]): WeightRange | undefined {
  const min = Math.max(...ranges.map((range) => range.min));
  const maxima = ranges
    .map((range) => range.max)
    .filter((max): max is number => max !== undefined);
  const max = maxima.length > 0 ? Math.min(...maxima) : undefined;
  if (max !== undefined && max < min) {
    return undefined;
  }
  return { min, max };
}

/**
 * Collects how each list variable is synchronized on the given incoming arcs of a
 * transition, keyed by its data class key (`id:variableName:true`).
 * Inhibitor arcs and arcs without a variable type are ignored.
 */
function getSynchronizationsPerVariable(incomingArcs: Arc[]): {
  [dataClassKey: string]: VariableSynchronization[];
} {
  const synchronizations: {
    [dataClassKey: string]: VariableSynchronization[];
  } = {};

  for (const arc of incomingArcs) {
    const arcObject = arc.businessObject;
    const variableType = arcObject.variableType;
    if (!variableType || arcObject.isInhibitorArc) continue;

    const inscriptionElements: InscriptionElement[] =
      arcObject.inscription?.inscriptionElements ?? [];
    const listElement = inscriptionElements.find(
      (element) => element.dataClass?.id === variableType.id,
    );
    // Like the binding computation, ignore elements without a variable name
    if (!listElement?.variableName) continue;

    const dataClassKey = getDataClassKey(
      variableType.id,
      listElement.variableName,
      true,
    );
    const range = getArcWeightRange(arcObject);
    const synchronization: VariableSynchronization =
      range !== undefined
        ? { variableName: listElement.variableName, type: "weight", range }
        : {
            variableName: listElement.variableName,
            type: arcObject.isExactSynchronization ? "exact" : "subset",
          };

    if (!synchronizations[dataClassKey]) {
      synchronizations[dataClassKey] = [];
    }
    synchronizations[dataClassKey].push(synchronization);
  }

  return synchronizations;
}

/**
 * Returns the distinct arc weight ranges of a variable, sorted by lower, then upper bound.
 */
function getDistinctWeightRanges(
  synchronizations: VariableSynchronization[],
): WeightRange[] {
  const rangesByLabel = new Map<string, WeightRange>();
  for (const { range } of synchronizations) {
    if (range) {
      rangesByLabel.set(formatWeightRange(range), range);
    }
  }
  return Array.from(rangesByLabel.values()).sort(
    (a, b) => a.min - b.min || (a.max ?? Infinity) - (b.max ?? Infinity),
  );
}

/**
 * Returns the combined arc weight range of each list variable whose ranges on the
 * incoming arcs overlap, keyed by its data class key (`id:variableName:true`).
 */
export function getArcWeightRangePerVariable(incomingArcs: Arc[]): {
  [dataClassKey: string]: WeightRange;
} {
  const rangePerVariable: { [dataClassKey: string]: WeightRange } = {};
  for (const [dataClassKey, synchronizations] of Object.entries(
    getSynchronizationsPerVariable(incomingArcs),
  )) {
    const ranges = getDistinctWeightRanges(synchronizations);
    const combinedRange =
      ranges.length > 0 ? intersectWeightRanges(ranges) : undefined;
    if (combinedRange) {
      rangePerVariable[dataClassKey] = combinedRange;
    }
  }
  return rangePerVariable;
}

/**
 * Returns the list variables whose arc weight ranges on the incoming arcs have no value
 * in common. No binding can satisfy them, so the transition can never fire.
 */
export function getDisjointArcWeightRanges(
  incomingArcs: Arc[],
): { variableName: string; ranges: string[] }[] {
  return Object.values(getSynchronizationsPerVariable(incomingArcs))
    .map((synchronizations) => ({
      variableName: synchronizations[0].variableName,
      ranges: getDistinctWeightRanges(synchronizations),
    }))
    .filter(
      ({ ranges }) =>
        ranges.length > 1 && intersectWeightRanges(ranges) === undefined,
    )
    .map(({ variableName, ranges }) => ({
      variableName,
      ranges: ranges.map(formatWeightRange),
    }));
}

/**
 * Returns warnings, or `undefined` if there are none, for list variables that
 * - have an arc weight on one incoming arc and exact or subset synchronization on another, or
 * - have different arc weight ranges that overlap, so only their combined range applies.
 * Such a transition can still fire.
 */
export function getSynchronizationWarning(
  incomingArcs: Arc[],
): string | undefined {
  const variables = Object.values(getSynchronizationsPerVariable(incomingArcs));
  const warnings: string[] = [];

  const mixedVariables = variables.filter(
    (synchronizations) =>
      synchronizations.some(({ type }) => type === "weight") &&
      synchronizations.some(({ type }) => type !== "weight"),
  );
  if (mixedVariables.length > 0) {
    const lines = mixedVariables.map((synchronizations) => {
      const ranges = getDistinctWeightRanges(synchronizations).map(
        (range) => `weight ${formatWeightRange(range)}`,
      );
      const otherTypes = Array.from(
        new Set(
          synchronizations
            .map(({ type }) => type)
            .filter((type) => type !== "weight"),
        ),
      );
      return `${synchronizations[0].variableName}[]: ${[...ranges, ...otherTypes].join(", ")}`;
    });
    warnings.push(
      "Warning: The same list variable is annotated with an arc weight and synchronization. " +
        "Subset sync is ignored for weighted variables. With exact sync, the transition is only enabled if the size of the exact group lies within the arc weight range.\n" +
        lines.join("\n"),
    );
  }

  const overlappingVariables = variables
    .map((synchronizations) => ({
      variableName: synchronizations[0].variableName,
      ranges: getDistinctWeightRanges(synchronizations),
    }))
    .filter(({ ranges }) => ranges.length > 1)
    .map(({ variableName, ranges }) => ({
      variableName,
      ranges,
      combinedRange: intersectWeightRanges(ranges),
    }))
    // Ranges without overlap are a structural error instead
    .filter(({ combinedRange }) => combinedRange !== undefined);
  if (overlappingVariables.length > 0) {
    const lines = overlappingVariables.map(
      ({ variableName, ranges, combinedRange }) =>
        `${variableName}[]: ${ranges.map(formatWeightRange).join(", ")} (combined: ${formatWeightRange(combinedRange as WeightRange)})`,
    );
    warnings.push(
      "Warning: The same list variable has different arc weight ranges on its incoming arcs. Only the combined range applies.\n" +
        lines.join("\n"),
    );
  }

  return warnings.length > 0 ? warnings.join("\n\n") : undefined;
}

/**
 * Strips the synchronization suffix (`:exact`, `:subset`) from a binding key.
 */
export function getVariableKey(bindingKey: string): string {
  return bindingKey.split(":").slice(0, 3).join(":");
}

/**
 * Keeps only the bindings that can satisfy the arc weights: each weighted list variable
 * needs at least as many distinct values as its lower bound. If the variable is also
 * exactly synchronized, all of its values are consumed, so their number must lie
 * within the range.
 *
 * @param bindings - Bindings after the exact synchronization step.
 * @param rangePerVariable - Ranges keyed by data class key, see {@link getArcWeightRangePerVariable}.
 */
export function filterBindingsByArcWeights(
  bindings: BindingPerDataClass[],
  rangePerVariable: { [dataClassKey: string]: WeightRange },
): BindingPerDataClass[] {
  const weightedVariables = Object.entries(rangePerVariable);
  if (weightedVariables.length === 0) {
    return bindings;
  }

  return bindings.filter((binding) =>
    weightedVariables.every(([dataClassKey, { min, max }]) => {
      const bindingKey = Object.keys(binding).find(
        (key) => getVariableKey(key) === dataClassKey,
      );
      if (!bindingKey) {
        return false;
      }
      const valueCount = new Set(binding[bindingKey]).size;
      if (bindingKey.endsWith(":exact")) {
        return valueCount >= min && (max === undefined || valueCount <= max);
      }
      return valueCount >= min;
    }),
  );
}
