import { MODELER_PREFIX } from "./constants";

/**
 * A marking is a set of object tuples: a place never holds two tokens that
 * have the same value for every data class. The same tuple may still be in
 * several places at once.
 *
 * Values are compared as exact strings.
 */

/**
 * Returns the values of a token, keyed by data class id.
 *
 * @param {Object} token - A `Token` business object.
 * @returns {Object<string, string>}
 */
export function getTupleValues(token) {
  const values = {};
  (token?.values || []).forEach((tokenValue) => {
    values[tokenValue?.dataClass?.id] = tokenValue?.value;
  });
  return values;
}

/**
 * Returns a key that identifies a tuple, independent of the order of its data classes.
 *
 * @param {Object<string, string>} values - Values keyed by data class id.
 * @returns {string}
 */
export function getTupleKey(values) {
  return JSON.stringify(
    Object.keys(values)
      .sort()
      .map((dataClassId) => [dataClassId, values[dataClassId]]),
  );
}

/**
 * Checks whether a marking contains a token with the given tuple.
 *
 * @param {Object[]} marking - The tokens of a place.
 * @param {Object<string, string>} values - Values keyed by data class id.
 * @param {Object} [exceptToken] - A token to leave out of the comparison, e.g. the one being edited.
 * @returns {boolean}
 */
export function hasTuple(marking, values, exceptToken) {
  const key = getTupleKey(values);
  return (marking || []).some(
    (token) =>
      token !== exceptToken && getTupleKey(getTupleValues(token)) === key,
  );
}

/**
 * Removes tokens whose tuple already occurs earlier in the marking.
 *
 * @param {Object[]} marking - The tokens of a place.
 * @returns {{ marking: Object[], duplicates: Object[] }} The marking without
 *   duplicates (first occurrences kept, order preserved) and the removed tokens.
 */
export function deduplicateMarking(marking) {
  const seenKeys = new Set();
  const unique = [];
  const duplicates = [];

  for (const token of marking || []) {
    const key = getTupleKey(getTupleValues(token));
    if (seenKeys.has(key)) {
      duplicates.push(token);
    } else {
      seenKeys.add(key);
      unique.push(token);
    }
  }

  return { marking: unique, duplicates };
}

/**
 * Removes duplicate tokens from the marking of every place in parsed definitions,
 * e.g. from files saved before markings were treated as sets.
 *
 * @param {Object} definitions - The parsed `Definitions` root element.
 * @returns {Object[]} One warning `{ message, element, duplicates }` per place that had duplicates.
 */
export function removeDuplicateTokens(definitions) {
  const warnings = [];
  const modelElements = definitions?.model?.modelElements || [];

  for (const element of modelElements) {
    if (!element.$instanceOf(`${MODELER_PREFIX}:Place`) || !element.marking) {
      continue;
    }

    const { marking, duplicates } = deduplicateMarking(element.marking);
    if (!duplicates.length) {
      continue;
    }

    element.set("marking", marking);
    const singular = duplicates.length === 1;
    warnings.push({
      message: `Place ${element.name || element.id} contained ${duplicates.length} duplicate token${singular ? "" : "s"}, which ${singular ? "was" : "were"} merged.`,
      element,
      duplicates,
    });
  }

  return warnings;
}
