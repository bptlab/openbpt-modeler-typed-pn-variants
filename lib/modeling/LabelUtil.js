import { getBusinessObject, is, isAny } from "../util/Util";
import { assign } from "min-dash";
import { MODELER_PREFIX } from "../util/constants";
import { isWritingArc } from "../declarations-panel/provider/properties/Util";
import {
  formatWeightRange,
  getArcWeightRange,
} from "../simulation/binding-utils/arcWeightLogic";

export function getArcInscriptionText(arcBusinessObject) {
  const inscription = arcBusinessObject.inscription;

  if (
    !inscription ||
    !inscription.inscriptionElements ||
    !inscription.inscriptionElements.length
  ) {
    return "";
  }

  const variableType = arcBusinessObject.variableType;
  const isExactSynchronization = arcBusinessObject.isExactSynchronization;

  const inscriptionText = inscription.inscriptionElements
    .map((inscriptionElement) => {
      const generationPrefix = inscriptionElement.isGenerated
        ? "\u{1D708}_"
        : "";
      const variableName =
        inscriptionElement.variableName || inscriptionElement.dataClass.alias;
      let variableTypeSuffix = "";
      if (variableType && variableType.id === inscriptionElement.dataClass.id) {
        variableTypeSuffix = "[]";
        if (!isWritingArc(arcBusinessObject)) {
          const range = getArcWeightRange(arcBusinessObject);
          if (range !== undefined) {
            variableTypeSuffix += formatWeightRange(range);
          } else {
            variableTypeSuffix += isExactSynchronization ? "=" : "⊆";
          }
        }
      }
      return `${generationPrefix}${variableName}${variableTypeSuffix}`;
    })
    .join(", ");

  return inscription.inscriptionElements.length > 1
    ? `(${inscriptionText})`
    : inscriptionText;
}

/**
 * Splits (a line of) an arc inscription label into plain text and the annotations of
 * its list variables: ⊆, = or an arc weight, which directly follow the brackets,
 * e.g. `i[]⊆` or `i[]2..5`, and end at the next separator.
 *
 * @param {string} text - Label text as created by {@link getArcInscriptionText}.
 * @returns {{ text: string, isAnnotation: boolean }[]} The segments in order.
 */
export function splitArcInscriptionAnnotations(text) {
  const segments = [];
  let start = 0;
  for (const match of text.matchAll(/\[\]([^,)\s]+)/g)) {
    const annotationStart = match.index + "[]".length;
    segments.push({
      text: text.slice(start, annotationStart),
      isAnnotation: false,
    });
    segments.push({ text: match[1], isAnnotation: true });
    start = annotationStart + match[1].length;
  }
  if (start < text.length) {
    segments.push({ text: text.slice(start), isAnnotation: false });
  }
  return segments;
}

export function getLabel(element) {
  const businessObject = getBusinessObject(element);
  if (businessObject.$type === `${MODELER_PREFIX}:Arc`) {
    return getArcInscriptionText(businessObject);
  }
  const attr = getLabelAttribute(element);
  if (attr) {
    return businessObject[attr] || "";
  }
}

// CustomModelerTodo: Usually, the label attribute should be 'name' for standard elements.
// However, if you want a different attribute to serve as the label, specify that here.
export function getLabelAttribute(element) {
  const businessObject = getBusinessObject(element);
  if (
    isAny(businessObject, [
      `${MODELER_PREFIX}:Place`,
      `${MODELER_PREFIX}:Transition`,
    ])
  ) {
    return "name";
  }
  // else if (isAny(businessObject, [`${MODELER_PREFIX}:Arc`])) {
  //   return 'inscription';
  // }
}

export function setLabel(element, text) {
  const businessObject = element.businessObject;
  const attr = getLabelAttribute(element);
  if (attr) {
    businessObject[attr] = text;
  }
  return element;
}

export function isLabel(element) {
  return element && !!element.labelTarget;
}

// Returns true if the external label of the given element (or the label itself) is
// kept on a single line: arc inscriptions never wrap, other labels do
export function isSingleLineLabel(element) {
  return is(element, `${MODELER_PREFIX}:Arc`);
}

// Returns true if there exists an external label for the given element
export function existsExternalLabel(element) {
  return isLabel(element.label);
}

// Returns true if labels for that type of element are external
// CustomModelerTodo: Modify this function to return true for elements that
// require external labels.
export function requiresExternalLabel(element) {
  const businessObject = getBusinessObject(element);
  return isAny(businessObject, [
    `${MODELER_PREFIX}:Place`,
    `${MODELER_PREFIX}:Arc`,
  ]);
}

export const DEFAULT_LABEL_SIZE = {
  width: 90,
  height: 20,
};

const FLOW_LABEL_INDENT = 15;

export function getExternalLabelMid(element) {
  if (element.waypoints) {
    return getFlowLabelPosition(element.waypoints);
  } else {
    return {
      x: element.x + element.width / 2,
      y: element.y + element.height + DEFAULT_LABEL_SIZE.height / 2,
    };
  }
}

export function getExternalLabelBounds(businessObject, element) {
  let mid;
  let size;
  let bounds;

  const di = businessObject.di;
  const label = di["label"];

  if (label && label.bounds) {
    bounds = label.bounds;

    size = {
      width: Math.max(DEFAULT_LABEL_SIZE.width, bounds.width),
      height: bounds.height,
    };

    mid = {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    };
  } else {
    mid = getExternalLabelMid(element);

    size = DEFAULT_LABEL_SIZE;
  }

  return assign(
    {
      x: mid.x - size.width / 2,
      y: mid.y - size.height / 2,
    },
    size,
  );
}

function getFlowLabelPosition(waypoints) {
  // get the waypoints mid
  const mid = waypoints.length / 2 - 1;

  const first = waypoints[Math.floor(mid)];
  const second = waypoints[Math.ceil(mid + 0.01)];

  // get position
  const position = getWaypointsMid(waypoints);

  // calculate angle
  const angle = Math.atan((second.y - first.y) / (second.x - first.x));

  let x = position.x;
  let y = position.y;

  if (Math.abs(angle) < Math.PI / 2) {
    y -= FLOW_LABEL_INDENT;
  } else {
    x += FLOW_LABEL_INDENT;
  }

  return { x: x, y: y };
}

function getWaypointsMid(waypoints) {
  const mid = waypoints.length / 2 - 1;

  const first = waypoints[Math.floor(mid)];
  const second = waypoints[Math.ceil(mid + 0.01)];

  return {
    x: first.x + (second.x - first.x) / 2,
    y: first.y + (second.y - first.y) / 2,
  };
}
