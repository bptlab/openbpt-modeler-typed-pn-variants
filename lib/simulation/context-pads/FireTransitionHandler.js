import CommandInterceptor from "diagram-js/lib/command/CommandInterceptor";
import {
  FIRE_TRANSITION_EVENT,
  TRANSITION_FIRED_EVENT,
  TOGGLE_MODE_EVENT,
} from "../EventHelper";
import { getChildById } from "../Utils";
import { getValidInputBindings } from "../binding-utils/bindingUtils";
import { event as domEvent, domify } from "min-dom";
import {
  buildAddTokenCommand,
  buildRemoveTokenCommand,
} from "../../declarations-panel/provider/properties/Util";
import { MODELER_PREFIX } from "../../util/constants";
import { deduplicateMarking } from "../../util/MarkingUtil";
import createBindingForm from "./FormJsAdapter";
import { without } from "min-dash";
import {
  cartesianProduct,
  findMatchingToken,
  generateValuesForBinding,
  getTokenValueMapFromBinding,
  deduplicate,
  pickRandomValuesInRange,
} from "./FireTransitionUtils";
import {
  getArcWeightRangePerVariable,
  getVariableKey,
} from "../binding-utils/arcWeightLogic";

export class FireTransitionHandler extends CommandInterceptor {
  constructor(
    eventBus,
    elementRegistry,
    overlays,
    commandStack,
    customElementFactory,
    identifierService,
  ) {
    super(eventBus);
    this._eventBus = eventBus;
    this._elementRegistry = elementRegistry;
    this._overlays = overlays;
    this.identifierService = identifierService;
    this.commandStack = commandStack;
    this.customElementFactory = customElementFactory;

    eventBus.on(FIRE_TRANSITION_EVENT, (context) => {
      this.fireTransition(context);
    });
  }

  async fireTransition(contextOrElement) {
    const context = contextOrElement || {};
    const transition = context.element || contextOrElement;
    const randomRequest = context.random === true;

    let validBindings = getValidInputBindings(transition);
    if (validBindings.length === 0) {
      console.error(
        `Transition ${transition.id} has no valid bindings, cannot fire`,
      );
      return;
    }

    // Arc weight ranges { min, max? } of list variables; binding keys may carry a
    // synchronization suffix
    const arcWeightRangePerVariable = getArcWeightRangePerVariable(
      transition.incoming,
    );
    const getWeightRange = (bindingKey) =>
      arcWeightRangePerVariable[getVariableKey(bindingKey)];

    let cleanup; // placeholder

    /**
     * Execute the given binding: remove tokens from input places and add tokens to output places.
     *
     * @param {Object[]} binding - An array of binding objects mapping dataClassKey -> value.
     */
    const executeBinding = (binding) => {
      const { incoming: incomingArcs, outgoing: outgoingArcs } = transition;
      const placeMarkingUpdates = new Map();

      // Phase 1: Remove tokens from input places
      if (incomingArcs) {
        for (const i of incomingArcs) {
          if (i.businessObject.isInhibitorArc) continue;

          const inscriptionElements =
            i.businessObject.inscription?.inscriptionElements || [];
          const sourcePlaceId = i.businessObject.source.id;
          if (!sourcePlaceId) continue;

          const sourcePlace = getChildById(transition.parent, sourcePlaceId);
          if (!sourcePlace) continue;

          const variableType = i.businessObject?.variableType;

          // Find tokens whose values match the binding constraints for this arc
          const tokensToRemove = findMatchingToken(
            sourcePlace,
            inscriptionElements,
            variableType,
            binding,
          );

          if (tokensToRemove?.length) {
            // Get current marking from updates map or original marking
            const currentMarking =
              placeMarkingUpdates.get(sourcePlace.id) ||
              sourcePlace.businessObject.marking ||
              [];

            // Remove all matching tokens in one pass
            const removeSet = new Set(tokensToRemove);
            const newMarking = currentMarking.filter((t) => !removeSet.has(t));

            placeMarkingUpdates.set(sourcePlaceId, newMarking);
          }
        }
      }

      // Phase 2: Generate new identifier values
      const { generatedBinding, reservations } = generateValuesForBinding(
        outgoingArcs || [],
        this.identifierService,
      );

      // Phase 3: Add tokens to output places
      if (outgoingArcs) {
        for (const o of outgoingArcs) {
          if (o.businessObject.isInhibitorArc) continue;

          const inscriptionElements =
            o.businessObject.inscription?.inscriptionElements || [];
          const targetPlaceId = o.businessObject.target.id;
          if (!targetPlaceId) continue;

          const targetPlace = getChildById(transition.parent, targetPlaceId);
          if (!targetPlace) continue;

          const variableType = o.businessObject?.variableType;

          // Collect the values for each color/data class. These are plain
          // attributes, not TokenValue objects: a value can occur in several
          // tokens, and each token needs TokenValue objects of its own.
          const valuesPerColor = (targetPlace.businessObject.color || []).map(
            (color) => {
              let mappedValues =
                getTokenValueMapFromBinding(
                  targetPlace,
                  inscriptionElements,
                  variableType,
                  color,
                  binding,
                  generatedBinding,
                ) || [];
              mappedValues = deduplicate(mappedValues);
              return mappedValues.map((mappedValue) => [
                { dataClass: color, value: mappedValue[color.id] },
              ]); // Wrap in array for cartesian product
            },
          );

          // Create tokens from cartesian product of color values
          // (combines one value from each color into multi-color tokens)
          const tokenCombinations = cartesianProduct(valuesPerColor);
          const tokensToAdd = [];

          tokenCombinations.forEach((colorCombination) => {
            colorCombination.forEach((valueCombination) => {
              const tokenValues = valueCombination.map((attrs) =>
                this.customElementFactory.create(
                  `${MODELER_PREFIX}:TokenValue`,
                  attrs,
                ),
              );
              const token = this.customElementFactory.create(
                `${MODELER_PREFIX}:Token`,
                {
                  values: tokenValues,
                },
              );
              tokenValues.forEach((tv) => (tv.$parent = token));
              token.$parent = targetPlace;

              tokensToAdd.push(token);
            });
          });

          if (tokensToAdd.length > 0) {
            const currentMarking =
              placeMarkingUpdates.get(targetPlaceId) ||
              targetPlace.businessObject.marking ||
              [];
            // A marking is a set of tuples: a produced tuple that the place
            // already holds (after consumption) merges with the existing token
            const { marking: newMarking } = deduplicateMarking([
              ...currentMarking,
              ...tokensToAdd,
            ]);

            placeMarkingUpdates.set(targetPlaceId, newMarking);
          }
        }
      }

      // Phase 4: Build and execute commands
      const commands = [];

      // Convert place marking updates to commands
      for (const [placeId, newMarking] of placeMarkingUpdates) {
        const place = getChildById(transition.parent, placeId);
        if (!place) {
          console.warn(`Place ${placeId} not found, skipping marking update`);
          continue;
        }

        commands.push({
          cmd: "element.updateProperties",
          context: {
            element: place,
            properties: { marking: newMarking },
          },
        });
      }

      if (reservations?.length > 0) {
        commands.push({
          cmd: "identifier.commit-reservations",
          context: {
            reservations,
            identifierService: this.identifierService,
          },
        });
      }

      // Execute all commands as a single transaction
      try {
        if (commands.length > 0) {
          this.commandStack.execute(
            "properties-panel.multi-command-executor",
            commands,
          );
          this._eventBus.fire(TRANSITION_FIRED_EVENT, {
            transition,
          });
        }
      } catch (e) {
        console.warn("Failed executing fire transition commands", e);
        throw e;
      }

      // Cleanup overlay if not random firing
      if (!randomRequest) cleanup();
    };

    // If a random firing was requested, pick a random valid binding and execute immediately
    if (randomRequest) {
      if (validBindings && validBindings.length > 0) {
        const idx = Math.floor(Math.random() * validBindings.length);
        const binding = validBindings[idx]; // validBindings are BindingPerDataClass[] -> binding is { [DataClassKey: string]: string[] }
        const chosen = [];
        let lastDataClassKey = null;
        for (const [dataClassKey, values] of Object.entries(binding)) {
          const currently_chosen = [];

          const [dataClassId, dataClassVariable, isVariable, synchroType] =
            dataClassKey.split(":");
          const dataClassKeyWithoutSynchro = `${dataClassId}:${dataClassVariable}:${isVariable}`;

          // Non-variable arc/dataclass
          if (isVariable === "false") {
            const value = values[Math.floor(Math.random() * values.length)];
            currently_chosen.push({ [dataClassKeyWithoutSynchro]: value });
          } else if (
            synchroType !== "exact" &&
            getWeightRange(dataClassKey) !== undefined
          ) {
            // Arc weight: a uniformly random number of values within the range,
            // then a uniformly random choice of that many values
            const { min, max } = getWeightRange(dataClassKey);
            pickRandomValuesInRange(values, min, max).forEach((value) => {
              currently_chosen.push({ [dataClassKeyWithoutSynchro]: value });
            });
          } else {
            values.forEach((value, index) => {
              if (Math.random() > 0.5 || synchroType === "exact") {
                currently_chosen.push({ [dataClassKeyWithoutSynchro]: value });
              }
              if (
                currently_chosen.length === 0 &&
                index === values.length - 1 &&
                lastDataClassKey !== dataClassKeyWithoutSynchro
              ) {
                currently_chosen.push({ [dataClassKeyWithoutSynchro]: value });
              }
            });
          }
          chosen.push(...currently_chosen);

          lastDataClassKey = dataClassKeyWithoutSynchro;
        }
        executeBinding(chosen);
      }
      return;
    } else {
      // Build a small form: one dropdown or select per DataClassKey for (non-)variable arcs, respectively.
      const declarations = transition.parent.businessObject.declarations || [];
      const variableNames = new Set();
      const varsToDataClassKey = {};
      validBindings.forEach((b) =>
        Object.keys(b).forEach((k) => {
          const [dataClassId, dataClassVariable, isVariable, synchroType] =
            k.split(":");
          let name = dataClassVariable;
          for (const decl of declarations) {
            if (decl.id === dataClassId) {
              name = decl.name || dataClassVariable;
              break;
            }
          }
          name += " (" + dataClassVariable;
          name += isVariable === "true" ? "[])" : ")";
          variableNames.add(name);
          varsToDataClassKey[name] = k;
        }),
      );
      const vars = Array.from(variableNames);

      const html = domify(`
        <div id="bts-fire-overlay" class="bts-fire-overlay">
          <div class="bts-fire-content">
            <div class="bts-fire-title">Select binding values</div>
            <div class="bts-fire-fields"></div>
            <div class="bts-fire-footer">
              <button class="bts-fire-cancel">Cancel</button>
              <button class="bts-fire-confirm">Fire</button>
            </div>
          </div>
        </div>
      `);

      const fieldsContainer = html.querySelector(".bts-fire-fields");

      // collect possible values per variable from available bindings
      const valueOptions = new Map();
      vars.forEach((v) => valueOptions.set(v, new Set()));
      validBindings.forEach((b) => {
        vars.forEach((v) => {
          const currentBinding = b[varsToDataClassKey[v]];
          const values = Array.isArray(currentBinding)
            ? currentBinding
            : [currentBinding];
          if (values !== undefined) {
            // For variable arcs with multiple values, add all items individually
            if (values.length > 1) {
              for (const val of values) {
                valueOptions.get(v).add(String(val));
              }
            } else {
              valueOptions.get(v).add(String(values[0]));
            }
          }
        });
      });

      // Tell the user how many values a list variable with an arc weight needs.
      // Not with exact synchronization: then all values of the group must be selected
      const hints = new Map();
      vars.forEach((v) => {
        if (varsToDataClassKey[v].endsWith(":exact")) return;
        const range = getWeightRange(varsToDataClassKey[v]);
        if (range === undefined) return;
        if (range.max === range.min) {
          hints.set(v, `select exactly ${range.min}`);
        } else if (range.max === undefined) {
          hints.set(v, `select at least ${range.min}`);
        } else {
          hints.set(v, `select ${range.min} to ${range.max}`);
        }
      });

      const form = await createBindingForm(
        fieldsContainer,
        vars,
        valueOptions,
        hints,
      );

      // attach overlay now so we can measure label widths
      const overlayId = this._overlays.add(transition, "bts-fire-overlay", {
        position: { top: 0, left: 0 },
        html,
        show: { minZoom: 0.3 },
      });

      // close overlay when simulation mode is toggled off or user clicks outside
      const outsideClickHandler = (ev) => {
        if (!html.contains(ev.target)) {
          cleanup();
        }
      };

      const toggleModeHandler = (evt) => {
        if (!evt.active) cleanup();
      };

      // attach listeners
      document.addEventListener("click", outsideClickHandler);
      try {
        this._eventBus.on &&
          this._eventBus.on(TOGGLE_MODE_EVENT, toggleModeHandler);
      } catch (e) {
        // ignore if event type not used
      }

      cleanup = () => {
        try {
          if (overlayId) this._overlays.remove(overlayId);
        } catch (e) {
          console.warn("Failed removing overlay", e);
        }
        // remove listeners
        document.removeEventListener("keydown", keyHandler);
        document.removeEventListener("click", outsideClickHandler);
        try {
          this._eventBus.off &&
            this._eventBus.off(TOGGLE_MODE_EVENT, toggleModeHandler);
        } catch (e) {
          // ignore
        }
      };

      // keyboard handling
      // placeholder for confirm button reference and updater
      let confirmBtn = null;
      let updateConfirmEnabled = () => {};

      const keyHandler = (ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          cleanup();
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          // Don't confirm if the button exists and is disabled
          if (confirmBtn && confirmBtn.disabled) return;
          confirm();
        }
      };

      const fields = Array.from(
        fieldsContainer.querySelectorAll("select, .bts-fire-checkbox-list"),
      );

      fields.forEach((s) => {
        // Skip multi-select
        if (s.classList.contains("bts-fire-checkbox-list")) return;

        // ensure each select has a (none) option at top and preselect if only one option available
        // prevent duplicate none option
        if (!Array.from(s.options).some((o) => o.value === "")) {
          const none = document.createElement("option");
          none.value = "";
          none.text = "(none)";
          s.insertBefore(none, s.firstChild);
        }
        // Preselect logic: if only one non-empty option, preselect it; else, preselect none
        const nonEmptyOpts = Array.from(s.options).filter(
          (o) => o.value !== "",
        );
        if (nonEmptyOpts.length === 1) {
          s.value = nonEmptyOpts[0].value;
        } else {
          s.value = "";
        }
      });

      // Check whether a binding is compatible with the current choices
      function isCompatible(choiceMap, candidateBinding) {
        for (const [k, v] of Object.entries(choiceMap)) {
          const dataClassKey = varsToDataClassKey[k];
          if (v.length === 1 && (v[0] === "" || v[0] == null)) continue;

          if (
            candidateBinding == null ||
            candidateBinding[dataClassKey] == null
          )
            return false;

          const bindingValues = Array.isArray(candidateBinding[dataClassKey])
            ? candidateBinding[dataClassKey]
            : [candidateBinding[dataClassKey]];

          const vv = Array.isArray(v)
            ? v.filter((x) => x !== "" && x != null)
            : [String(v).trim()];

          // skip if nothing meaningful is selected
          if (vv.length === 0 || (vv.length === 1 && vv[0] === "")) continue;

          // Check if the selected value(s) match the binding
          let matches = false;
          if (vv.length === 1) {
            matches = bindingValues.some((bv) => String(bv).trim() === vv[0]);
          } else {
            // Multi-select: every chosen value must be present in the binding
            matches = vv.every((chosen) =>
              bindingValues.some((bv) => String(bv).trim() === chosen),
            );
          }

          if (!matches) return false;
        }
        return true;
      }

      const updateFilters = (changedSelect) => {
        const currentChoices = {};
        fields.forEach((s) => {
          const name = s.getAttribute("data-var");
          if (!currentChoices[name]) currentChoices[name] = [];

          if (s.classList.contains("bts-fire-checkbox-list")) {
            const selected = Array.from(
              s.querySelectorAll("input[type='checkbox']:checked"),
            ).map((o) => o.value);
            currentChoices[name] = selected;
          } else {
            currentChoices[name] = [s.value];
          }
        });

        // for each field, compute allowed values based on current choices excluding itself
        fields.forEach((s) => {
          const name = s.getAttribute("data-var");
          const allowed = new Set();

          validBindings.forEach((b) => {
            // check compatibility with all other fields (excluding this field)
            const otherChoices = { ...currentChoices };
            delete otherChoices[name];
            if (isCompatible(otherChoices, b)) {
              if (b[varsToDataClassKey[name]] !== undefined) {
                const values = Array.isArray(b[varsToDataClassKey[name]])
                  ? b[varsToDataClassKey[name]]
                  : [b[varsToDataClassKey[name]]];
                values.forEach((val) => allowed.add(String(val)));
              }
            }
          });

          if (s.classList.contains("bts-fire-checkbox-list")) {
            // Handle Checkbox list dynamic rebuilding
            const curChecked = Array.from(
              s.querySelectorAll("input[type='checkbox']:checked"),
            ).map((o) => o.value);
            const sortedAllowed = Array.from(allowed)
              .filter((val) => val !== "")
              .sort();
            s.innerHTML = "";

            if (sortedAllowed.length === 0) {
              const noOptionNotice = document.createElement("div");
              noOptionNotice.textContent = "no viable option";
              noOptionNotice.style.color = "#ff4d4f";
              noOptionNotice.style.fontStyle = "italic";
              noOptionNotice.style.fontSize = "12px";
              noOptionNotice.style.padding = "4px 2px";
              noOptionNotice.style.width = "100%";
              noOptionNotice.style.boxSizing = "border-box";
              s.appendChild(noOptionNotice);
            } else {
              sortedAllowed.forEach((val) => {
                const itemWrapper = document.createElement("div");
                itemWrapper.style.display = "flex";
                itemWrapper.style.alignItems = "center";
                itemWrapper.style.gap = "6px";
                itemWrapper.style.marginBottom = "4px";

                const chk = document.createElement("input");
                chk.type = "checkbox";
                chk.value = val;
                chk.id = `chk-${name}-${val}`;
                if (curChecked.includes(val)) {
                  chk.checked = true;
                }

                const chkLabel = document.createElement("label");
                chkLabel.htmlFor = chk.id;
                chkLabel.textContent = val;
                chkLabel.style.cursor = "pointer";

                itemWrapper.appendChild(chk);
                itemWrapper.appendChild(chkLabel);
                s.appendChild(itemWrapper);
              });

              // Arc weight: once the upper bound is checked, the others cannot be checked
              const range = getWeightRange(varsToDataClassKey[name]);
              if (range !== undefined && range.max !== undefined) {
                const checkboxes = Array.from(
                  s.querySelectorAll("input[type='checkbox']"),
                );
                const isFull =
                  checkboxes.filter((o) => o.checked).length >= range.max;
                checkboxes.forEach((o) => {
                  o.disabled = isFull && !o.checked;
                });
              }
            }
          } else {
            // Original select dropdown rebuilding logic
            const cur = [s.value];
            // remove all non-(none) options
            Array.from(s.options).forEach((opt) => {
              if (opt.value === "") return; // keep none
              opt.remove();
            });

            Array.from(allowed)
              .sort()
              .forEach((val) => {
                const o = document.createElement("option");
                o.value = val;
                o.text = val;
                s.appendChild(o);
              });

            // restore selection if possible
            if (
              cur[0] &&
              Array.from(s.options).some((o) => o.value === cur[0])
            ) {
              s.value = cur[0];
            } else {
              s.value = "";
            }
          }
        });

        // update confirm button state after filters changed
        try {
          updateConfirmEnabled();
        } catch (e) {
          console.warn("Failed to update confirm button state", e);
        }
      };

      // Update filters on each field change event (bubbles natively for checkboxes)
      fields.forEach((s) => {
        domEvent.bind(s, "change", () => updateFilters(s));
      });

      // Focus first input/select for accessibility
      const firstControl = html.querySelector("select, input");
      if (firstControl) firstControl.focus();

      // Wire buttons
      confirmBtn = html.querySelector(".bts-fire-confirm");
      const cancelBtn = html.querySelector(".bts-fire-cancel");
      domEvent.bind(cancelBtn, "click", (ev) => {
        ev.preventDefault();
        cleanup();
      });

      // Enable confirm button when all interactive elements have a valid bound value selection
      updateConfirmEnabled = () => {
        if (!confirmBtn) return;
        const allBound = fields.every((s) => {
          const name = s.getAttribute("data-var");
          if (s.classList.contains("bts-fire-checkbox-list")) {
            const checkboxes = Array.from(
              s.querySelectorAll("input[type='checkbox']"),
            );
            if (varsToDataClassKey[name].endsWith(":exact")) {
              return (
                checkboxes.length > 0 && checkboxes.every((o) => o.checked)
              );
            }
            const range = getWeightRange(varsToDataClassKey[name]);
            if (range !== undefined) {
              const checkedCount = checkboxes.filter((o) => o.checked).length;
              return (
                checkedCount >= range.min &&
                (range.max === undefined || checkedCount <= range.max)
              );
            }
            return checkboxes.some((o) => o.checked);
          }
          return String(s.value) !== "";
        });
        confirmBtn.disabled = !allBound;
      };

      // Initialize confirm button state
      updateConfirmEnabled();

      const confirm = () => {
        const chosenValues = form.getValues();
        const chosenBinding = [];
        for (const [key, value] of Object.entries(chosenValues)) {
          const [dataClassId, dataClassVariable, isVariable, synchroType] =
            varsToDataClassKey[key].split(":");
          const dataClassKeyWithoutSynchro = `${dataClassId}:${dataClassVariable}:${isVariable}`;
          const valueArray = Array.isArray(value) ? value : [value];
          valueArray.forEach((v) => {
            chosenBinding.push({ [dataClassKeyWithoutSynchro]: v });
          });
        }
        executeBinding(chosenBinding);
      };

      domEvent.bind(confirmBtn, "click", (ev) => {
        ev.preventDefault();
        confirm();
      });

      // if exactly one binding existed and fields were prefilled, focus confirm for quick fire
      try {
        if (validBindings.length === 1 && confirmBtn) confirmBtn.focus();
      } catch (e) {
        // ignore
      }
      // register key handler after buttons wired to avoid race conditions
      document.addEventListener("keydown", keyHandler);
    }
  }
}

FireTransitionHandler.$inject = [
  "eventBus",
  "elementRegistry",
  "overlays",
  "commandStack",
  "customElementFactory",
  "identifierService",
];
