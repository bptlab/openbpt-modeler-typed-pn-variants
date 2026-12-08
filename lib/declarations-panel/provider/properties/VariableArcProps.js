import { MODELER_PREFIX } from "../../../util/constants";
import { is } from "../../../util/Util";
import { useService } from "../../hooks";
import { getInscriptionElement } from "./ArcProps";
import ReferenceSelect from "./ReferenceSelect";
import {
  sortByName,
  getDataClassById,
  getArcColor,
  isWritingArc,
} from "./Util";
import { SelectEntry, TextFieldEntry } from "@bpmn-io/properties-panel";
import {
  useCallback,
  useEffect,
  useState,
} from "@bpmn-io/properties-panel/preact/hooks";
import { getArcWeightRange } from "../../../simulation/binding-utils/arcWeightLogic";

export function VariableArcProps(props) {
  const { element } = props;

  if (!is(element, `${MODELER_PREFIX}:Arc`)) {
    return [];
  }

  const entries = [
    {
      id: "variableType",
      component: VariableTypeProperty,
    },
  ];

  if (element.businessObject.variableType && !isWritingArc(element)) {
    entries.push({
      id: "synchronization",
      component: SynchronizationProperty,
    });

    if (getArcWeightRange(element.businessObject) !== undefined) {
      entries.push(
        {
          id: "minWeight",
          component: MinWeightProperty,
        },
        {
          id: "maxWeight",
          component: MaxWeightProperty,
        },
      );
    }
  }

  return entries;
}

function VariableTypeProperty(props) {
  const { element } = props;

  const commandStack = useService("commandStack");
  const translate = useService("translate");
  const elementRegistry = useService("elementRegistry");
  const readOnly = useService("simulationModeService").isActive();

  const getValue = (element) => {
    const variableType = element.businessObject.variableType;
    return variableType ? variableType.id : "";
  };

  const setValue = (value) => {
    const dataClass = getDataClassById(elementRegistry, value);
    const inscriptionElement = getInscriptionElement(element, dataClass);
    if (inscriptionElement && inscriptionElement.isGenerated) {
      commandStack.execute("element.updateModdleProperties", {
        element,
        moddleElement: inscriptionElement,
        properties: {
          isGenerated: false,
        },
      });
    }
    commandStack.execute("element.updateProperties", {
      element,
      properties: {
        variableType: dataClass,
        isExactSynchronization: false,
        minWeight: undefined,
        maxWeight: undefined,
      },
    });
  };

  const getOptions = () => {
    const options = [{ value: "", label: translate("<none>") }];

    const arcColor = getArcColor(element);

    if (arcColor && arcColor.length) {
      sortByName(arcColor).forEach((dataClass) => {
        options.push({
          value: dataClass.id,
          label: dataClass.name,
        });
      });
    }

    return options;
  };

  return ReferenceSelect({
    element,
    id: "variableType",
    label: translate("Variable Type"),
    getValue,
    setValue,
    getOptions,
    disabled: readOnly,
  });
}

// A new arc weight is a fixed 1
const DEFAULT_ARC_WEIGHT_RANGE = { min: 1, max: 1 };

// Shown and entered for no upper bound
const UNBOUNDED = "*";

// Subset, exact synchronization and an arc weight exclude each other
function SynchronizationProperty(props) {
  const { element } = props;

  const commandStack = useService("commandStack");
  const translate = useService("translate");
  const readOnly = useService("simulationModeService").isActive();

  const getValue = (element) => {
    if (getArcWeightRange(element.businessObject) !== undefined) {
      return "weight";
    }
    return element.businessObject.isExactSynchronization ? "exact" : "subset";
  };

  const setValue = (value) => {
    const range =
      value === "weight"
        ? (getArcWeightRange(element.businessObject) ??
          DEFAULT_ARC_WEIGHT_RANGE)
        : undefined;
    commandStack.execute("element.updateProperties", {
      element,
      properties: {
        isExactSynchronization: value === "exact",
        minWeight: range?.min,
        maxWeight: range?.max,
      },
    });
  };

  const getOptions = () => [
    { value: "subset", label: translate("Subset (⊆)") },
    { value: "exact", label: translate("Exact (=)") },
    { value: "weight", label: translate("Arc weight") },
  ];

  return SelectEntry({
    element,
    id: "synchronization",
    label: translate("Synchronization"),
    getValue,
    setValue,
    getOptions,
    disabled: readOnly,
  });
}

/**
 * Field state for a bound whose validity depends on the other bound. A rejected input
 * stays in the field and is checked again whenever the other bound changes; once it is
 * valid, it is saved (the same approach as for the token value fields).
 *
 * @param {Object} options
 * @param {*} options.storedValue - The stored value, in the field's format.
 * @param {Function} options.validate - Memoized validation that depends on `otherBound`.
 * @param {Function} options.save - Saves a valid value.
 * @param {*} options.otherBound - The stored other bound.
 * @param {boolean} options.readOnly - Whether the panel is read-only (simulation mode).
 */
function useBoundField({ storedValue, validate, save, otherBound, readOnly }) {
  // Input rejected by validation, as { value }; the model keeps the stored value meanwhile
  const [rejectedInput, setRejectedInput] = useState(null);

  // While an input is rejected, report it as the field's value, so that the entry
  // validates the input shown instead of the stored value
  const getValue = () => (rejectedInput ? rejectedInput.value : storedValue);

  const setValue = (value, error) => {
    // The properties panel also calls setValue for invalid input; keep the model unchanged then
    if (error) {
      setRejectedInput({ value });
      return;
    }
    setRejectedInput(null);
    if (value !== storedValue) {
      save(value);
    }
  };

  // Save a rejected input once a change of the other bound made it valid
  useEffect(() => {
    if (readOnly || !rejectedInput || validate(rejectedInput.value)) {
      return;
    }
    setValue(rejectedInput.value, null);
  }, [otherBound]);

  return { getValue, setValue };
}

function MinWeightProperty(props) {
  const { element } = props;

  const commandStack = useService("commandStack");
  const translate = useService("translate");
  const debounce = useService("debounceInput");
  const readOnly = useService("simulationModeService").isActive();

  const { minWeight, maxWeight } = element.businessObject;
  const upperBound = typeof maxWeight === "number" ? maxWeight : undefined;
  const storedValue = typeof minWeight === "number" ? String(minWeight) : "";

  // Memoized because the entry re-validates its value whenever `validate` changes;
  // depending on the upper bound re-validates a rejected input when that changes
  const validate = useCallback(
    (value) => {
      const input = String(value ?? "").trim();
      if (!/^\d+$/.test(input) || Number(input) < 1) {
        return translate(
          "The lower bound must be a whole number of at least 1.",
        );
      }
      if (upperBound !== undefined && Number(input) > upperBound) {
        return translate(
          "The lower bound must not exceed the upper bound ({upperBound}).",
          { upperBound },
        );
      }
    },
    [translate, upperBound],
  );

  const { getValue, setValue } = useBoundField({
    storedValue,
    validate,
    save: (value) => {
      const newMinWeight = Number(value.trim());
      if (newMinWeight === minWeight) {
        return;
      }
      commandStack.execute("element.updateProperties", {
        element,
        properties: {
          minWeight: newMinWeight,
        },
      });
    },
    otherBound: upperBound,
    readOnly,
  });

  // A text field rather than a number field: a number field passes on only input the
  // browser considers a number, and would silently drop e.g. letters instead of
  // showing the validation error
  return TextFieldEntry({
    element,
    id: "minWeight",
    label: translate("Lower Bound"),
    getValue,
    setValue,
    validate,
    debounce,
    disabled: readOnly,
  });
}

function MaxWeightProperty(props) {
  const { element } = props;

  const commandStack = useService("commandStack");
  const translate = useService("translate");
  const debounce = useService("debounceInput");
  const readOnly = useService("simulationModeService").isActive();

  const { minWeight, maxWeight } = element.businessObject;
  const lowerBound = typeof minWeight === "number" ? minWeight : undefined;
  const storedValue =
    typeof maxWeight === "number" ? String(maxWeight) : UNBOUNDED;

  // Memoized because the entry re-validates its value whenever `validate` changes;
  // depending on the lower bound re-validates a rejected input when that changes
  const validate = useCallback(
    (value) => {
      const input = String(value ?? "").trim();
      if (input === UNBOUNDED) {
        return;
      }
      if (!/^\d+$/.test(input) || Number(input) < 1) {
        return translate(
          "The upper bound must be a whole number of at least 1, or * for no upper bound.",
        );
      }
      if (lowerBound !== undefined && Number(input) < lowerBound) {
        return translate(
          "The upper bound must not be below the lower bound ({lowerBound}).",
          { lowerBound },
        );
      }
    },
    [translate, lowerBound],
  );

  const { getValue, setValue } = useBoundField({
    storedValue,
    validate,
    save: (value) => {
      const input = value.trim();
      const newMaxWeight = input === UNBOUNDED ? undefined : Number(input);
      if (newMaxWeight === maxWeight) {
        return;
      }
      commandStack.execute("element.updateProperties", {
        element,
        properties: {
          maxWeight: newMaxWeight,
        },
      });
    },
    otherBound: lowerBound,
    readOnly,
  });

  return TextFieldEntry({
    element,
    id: "maxWeight",
    label: translate("Upper Bound"),
    description: translate("A whole number, or * for no upper bound"),
    getValue,
    setValue,
    validate,
    debounce,
    disabled: readOnly,
  });
}
