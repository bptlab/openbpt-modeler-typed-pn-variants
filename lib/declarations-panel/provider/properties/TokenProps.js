import { MODELER_PREFIX } from "../../../util/constants";
import { is } from "../../../util/Util";
import { useService } from "../../hooks";
import { without } from "min-dash";
import { TextFieldEntry } from "@bpmn-io/properties-panel";
import {
  useCallback,
  useEffect,
  useState,
} from "@bpmn-io/properties-panel/preact/hooks";
import { createToken, getTokenValuesString } from "./Util";
import {
  getTupleKey,
  getTupleValues,
  hasTuple,
} from "../../../util/MarkingUtil";

export function TokenProps(props) {
  const { element, injector } = props;

  if (
    !is(element, `${MODELER_PREFIX}:Place`) ||
    !element.businessObject.color ||
    !element.businessObject.color.length
  ) {
    return null;
  }

  const commandStack = injector.get("commandStack");
  const customElementFactory = injector.get("customElementFactory");
  const readOnly = injector.get("simulationModeService").isActive();

  const currentMarking = element.businessObject.marking || [];
  const listItems = currentMarking.map((token) => {
    const tokenListItem = {
      id: token.id + "-field",
      label: getTokenValuesString(token),
      entries: token.values.map((tokenValue) => ({
        id: token.id + "-" + tokenValue.dataClass.id,
        component: TokenValueProperty,
        token,
        tokenValue,
      })),
    };

    // Disable removing elements in simulation mode
    if (!readOnly) {
      tokenListItem.remove = removeFactory({ element, token, commandStack });
    }
    return tokenListItem;
  });

  // Disable adding new elements in simulation mode
  if (readOnly) {
    return {
      items: listItems,
    };
  }

  return {
    items: listItems,
    add: addFactory({ element, commandStack, customElementFactory, injector }),
  };
}

function TokenValueProperty(props) {
  const { element, token, tokenValue } = props;
  const commandStack = useService("commandStack");
  const translate = useService("translate");
  const debounce = useService("debounceInput");
  const readOnly = useService("simulationModeService").isActive();

  // Input rejected as a duplicate, as { value }, until it is replaced or becomes valid.
  // The model keeps the old value meanwhile, but the field keeps showing the input.
  const [rejectedInput, setRejectedInput] = useState(null);

  // Changes whenever a token of the place changes, which can make a rejected input valid
  const markingKey = JSON.stringify(
    (element.businessObject.marking || []).map((otherToken) =>
      getTupleKey(getTupleValues(otherToken)),
    ),
  );

  // While an input is rejected, report it as the field's value, so that the entry
  // validates the input shown instead of the stored value
  const getValue = (tokenValue) => {
    return rejectedInput ? rejectedInput.value : tokenValue.value;
  };

  // A marking is a set of tuples: the edited token must differ from the other tokens of the place.
  // Memoized because the entry re-validates its value whenever `validate` changes.
  // Depending on markingKey re-validates a rejected input when the place's tokens change.
  const validate = useCallback(
    (value) => {
      const values = {
        ...getTupleValues(token),
        [tokenValue.dataClass.id]: value,
      };
      if (hasTuple(element.businessObject.marking, values, token)) {
        const tuple = token.values
          .map((otherValue) =>
            otherValue === tokenValue ? value : otherValue.value,
          )
          .join(", ");
        return translate("Token ({tuple}) already exists in this place.", {
          tuple,
        });
      }
    },
    [element, token, tokenValue, translate, markingKey],
  );

  const setValue = (value, error) => {
    // The properties panel also calls setValue for invalid input; keep the model unchanged then
    if (error) {
      setRejectedInput({ value });
      return;
    }

    setRejectedInput(null);
    if (value === tokenValue.value) {
      // e.g. the input was changed back to the stored value
      return;
    }

    commandStack.execute("element.updateModdleProperties", {
      element,
      moddleElement: tokenValue,
      properties: {
        value,
      },
    });

    // This only triggers a re-render, no actual change
    commandStack.execute("element.updateProperties", {
      element,
      properties: {
        marking: element.businessObject.marking,
      },
    });
  };

  // Save a rejected input once other tokens changed so that it is no longer a duplicate,
  // so the field and the model show the same tuple again
  useEffect(() => {
    if (readOnly || !rejectedInput || validate(rejectedInput.value)) {
      return;
    }
    setValue(rejectedInput.value, null);
  }, [markingKey]);

  return TextFieldEntry({
    element: tokenValue,
    id: tokenValue.id + "-value",
    label: tokenValue.dataClass.name,
    getValue,
    setValue,
    validate,
    debounce,
    disabled: readOnly,
  });
}

// TODO: Rename element to place
function removeFactory({ element, token, commandStack }) {
  return function (event) {
    event.stopPropagation();

    commandStack.execute("element.updateProperties", {
      element,
      properties: {
        marking: without(element.businessObject.marking, token),
      },
    });
  };
}

// TODO: Rename element to place
function addFactory({ element, commandStack, customElementFactory, injector }) {
  return function (event) {
    event.stopPropagation();

    // Get identifier service from injector (available when provider registered)
    let identifierService = null;
    try {
      identifierService = injector.get("identifierService");
    } catch (e) {
      identifierService = null;
    }

    const values = {};
    element.businessObject.color.forEach((dataClass) => {
      if (
        identifierService &&
        typeof identifierService.generateUniqueId === "function"
      ) {
        values[dataClass.id] = identifierService.generateUniqueId(dataClass);
      } else {
        throw new Error("IdentifierService not available in injector");
      }
    });

    createToken(element, values, customElementFactory, commandStack);
  };
}
