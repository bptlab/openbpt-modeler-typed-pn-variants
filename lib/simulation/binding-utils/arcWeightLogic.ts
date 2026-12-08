import { getDataClassKey } from "./helpers";

/**
 * Arc weights: instead of subset or exact synchronization, a variable arc from a place
 * to a transition can require a fixed number of distinct values for its list variable.
 * As a marking is a set of tuples, this is the number of tokens the arc consumes.
 */

type SynchronizationType = "subset" | "exact" | "weight";

interface VariableSynchronization {
  variableName: string;
  type: SynchronizationType;
  weight?: number;
}

/**
 * Returns the arc weight of a variable, non-inhibitor arc, or `undefined` if it has none.
 * Whether the arc reads from a place is up to the caller.
 */
export function getArcWeight(
  arcObject: Arc["businessObject"],
): number | undefined {
  const weight = arcObject?.weight;
  if (
    !arcObject?.variableType ||
    arcObject.isInhibitorArc ||
    typeof weight !== "number" ||
    !Number.isInteger(weight) ||
    weight < 1
  ) {
    return undefined;
  }
  return weight;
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
    const weight = getArcWeight(arcObject);
    const synchronization: VariableSynchronization =
      weight !== undefined
        ? { variableName: listElement.variableName, type: "weight", weight }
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

function getDistinctWeights(
  synchronizations: VariableSynchronization[],
): number[] {
  return Array.from(
    new Set(
      synchronizations
        .filter((synchronization) => synchronization.type === "weight")
        .map((synchronization) => synchronization.weight as number),
    ),
  ).sort((a, b) => a - b);
}

/**
 * Returns the arc weight of each list variable that has one consistent weight on the
 * incoming arcs, keyed by its data class key (`id:variableName:true`).
 */
export function getArcWeightPerVariable(incomingArcs: Arc[]): {
  [dataClassKey: string]: number;
} {
  const weightPerVariable: { [dataClassKey: string]: number } = {};
  for (const [dataClassKey, synchronizations] of Object.entries(
    getSynchronizationsPerVariable(incomingArcs),
  )) {
    const weights = getDistinctWeights(synchronizations);
    if (weights.length === 1) {
      weightPerVariable[dataClassKey] = weights[0];
    }
  }
  return weightPerVariable;
}

/**
 * Returns the list variables that have different arc weights on the incoming arcs.
 * No binding can satisfy them, so the transition can never fire.
 */
export function getConflictingArcWeights(
  incomingArcs: Arc[],
): { variableName: string; weights: number[] }[] {
  return Object.values(getSynchronizationsPerVariable(incomingArcs))
    .map((synchronizations) => ({
      variableName: synchronizations[0].variableName,
      weights: getDistinctWeights(synchronizations),
    }))
    .filter(({ weights }) => weights.length > 1);
}

/**
 * Returns a warning if a list variable has an arc weight on one incoming arc and exact
 * or subset synchronization on another, or `undefined` if there is no such variable.
 * Such a transition can still fire: the weight then applies to all of these arcs.
 */
export function getSynchronizationWarning(
  incomingArcs: Arc[],
): string | undefined {
  const mixedVariables = Object.values(
    getSynchronizationsPerVariable(incomingArcs),
  ).filter(
    (synchronizations) =>
      synchronizations.some(({ type }) => type === "weight") &&
      synchronizations.some(({ type }) => type !== "weight"),
  );

  if (mixedVariables.length === 0) {
    return undefined;
  }

  const lines = mixedVariables.map((synchronizations) => {
    const weights = getDistinctWeights(synchronizations).map(
      (weight) => `weight ${weight}`,
    );
    const otherTypes = Array.from(
      new Set(
        synchronizations
          .map(({ type }) => type)
          .filter((type) => type !== "weight"),
      ),
    );
    return `${synchronizations[0].variableName}[]: ${[...weights, ...otherTypes].join(", ")}`;
  });

  return (
    "Warning: The same list variable is annotated with an arc weight and synchronization. " +
    "Subset sync is ignored for weighted variables. With exact sync, the transition is only enabled if the exact group has exactly that many tokens.\n" +
    lines.join("\n")
  );
}

/**
 * Strips the synchronization suffix (`:exact`, `:subset`) from a binding key.
 */
export function getVariableKey(bindingKey: string): string {
  return bindingKey.split(":").slice(0, 3).join(":");
}

/**
 * Keeps only the bindings that can satisfy the arc weights: each weighted list variable
 * needs at least as many distinct values as its weight. If the variable is also exactly
 * synchronized, all of its values are consumed, so it needs exactly that many.
 *
 * @param bindings - Bindings after the exact synchronization step.
 * @param weightPerVariable - Arc weights keyed by data class key, see {@link getArcWeightPerVariable}.
 */
export function filterBindingsByArcWeights(
  bindings: BindingPerDataClass[],
  weightPerVariable: { [dataClassKey: string]: number },
): BindingPerDataClass[] {
  const weightedVariables = Object.entries(weightPerVariable);
  if (weightedVariables.length === 0) {
    return bindings;
  }

  return bindings.filter((binding) =>
    weightedVariables.every(([dataClassKey, weight]) => {
      const bindingKey = Object.keys(binding).find(
        (key) => getVariableKey(key) === dataClassKey,
      );
      if (!bindingKey) {
        return false;
      }
      const valueCount = new Set(binding[bindingKey]).size;
      return bindingKey.endsWith(":exact")
        ? valueCount === weight
        : valueCount >= weight;
    }),
  );
}
