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
import { NumberFieldEntry, SelectEntry } from "@bpmn-io/properties-panel";
import { useCallback } from "@bpmn-io/properties-panel/preact/hooks";
import { getArcWeight } from "../../../simulation/binding-utils/arcWeightLogic";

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

    if (getArcWeight(element.businessObject) !== undefined) {
      entries.push({
        id: "arcWeight",
        component: ArcWeightProperty,
      });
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
        weight: undefined,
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

const DEFAULT_ARC_WEIGHT = 1;

// Subset, exact synchronization and an arc weight exclude each other
function SynchronizationProperty(props) {
  const { element } = props;

  const commandStack = useService("commandStack");
  const translate = useService("translate");
  const readOnly = useService("simulationModeService").isActive();

  const getValue = (element) => {
    if (getArcWeight(element.businessObject) !== undefined) {
      return "weight";
    }
    return element.businessObject.isExactSynchronization ? "exact" : "subset";
  };

  const setValue = (value) => {
    commandStack.execute("element.updateProperties", {
      element,
      properties: {
        isExactSynchronization: value === "exact",
        weight:
          value === "weight"
            ? (getArcWeight(element.businessObject) ?? DEFAULT_ARC_WEIGHT)
            : undefined,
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

function ArcWeightProperty(props) {
  const { element } = props;

  const commandStack = useService("commandStack");
  const translate = useService("translate");
  const debounce = useService("debounceInput");
  const readOnly = useService("simulationModeService").isActive();

  const getValue = (element) => {
    return element.businessObject.weight;
  };

  // Memoized because the entry re-validates the stored value whenever `validate` changes
  const validate = useCallback(
    (value) => {
      if (!Number.isInteger(value) || value < 1) {
        return translate(
          "The arc weight must be a whole number of at least 1.",
        );
      }
    },
    [translate],
  );

  const setValue = (value, error) => {
    // The properties panel also calls setValue for invalid input; keep the model unchanged then
    if (error) {
      return;
    }
    commandStack.execute("element.updateProperties", {
      element,
      properties: {
        weight: value,
      },
    });
  };

  // No min or step: the field passes on only input the browser considers valid,
  // and would silently drop e.g. 0 or 1.5 instead of showing the validation error
  return NumberFieldEntry({
    element,
    id: "arcWeight",
    label: translate("Arc Weight"),
    getValue,
    setValue,
    validate,
    step: "any",
    debounce,
    disabled: readOnly,
  });
}
