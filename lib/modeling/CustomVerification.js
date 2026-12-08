import CommandInterceptor from "diagram-js/lib/command/CommandInterceptor";
import { domify, event as domEvent } from "min-dom";
import { is, ifModelElement } from "../util/Util";
import { MODELER_PREFIX } from "../util/constants";
import { isStructurallyIncorrect } from "../simulation/binding-utils/earlyReturnLogic";
import { getSynchronizationWarning } from "../simulation/binding-utils/arcWeightLogic";

export default class CustomVerification extends CommandInterceptor {
  constructor(eventBus, overlays, elementRegistry) {
    super(eventBus);

    this._overlays = overlays;
    this._elementRegistry = elementRegistry;
    this._overlayMap = new Map();
    // Transition -> text of its dismissed warning. Not saved: a reload creates new
    // transition objects, so all warnings show again.
    this._dismissedWarnings = new WeakMap();
    const self = this;

    function verifyInitially(e) {
      const allTransitions = [];
      const elements = self._elementRegistry?._elements;
      if (!elements) return;

      Object.values(elements).forEach((id) => {
        if (is(id.element, `${MODELER_PREFIX}:Transition`)) {
          allTransitions.push(id.element);
        }
      });
      for (const transition of allTransitions) {
        self.verifyStructuralCorrectness(self, transition);
      }
    }

    eventBus.on("import.done", verifyInitially);

    function getTransition(contextArc) {
      const sourceIsTransition =
        contextArc.source?.type === `${MODELER_PREFIX}:Transition`;
      const targetIsTransition =
        contextArc.target?.type === `${MODELER_PREFIX}:Transition`;
      if (!sourceIsTransition && !targetIsTransition) return;
      const transition = sourceIsTransition
        ? contextArc.source
        : contextArc.target;
      return transition;
    }

    function verifyAfterConnectionUpdate(e) {
      let contextArc = e.context;

      let attempts = 0;
      while (
        attempts < 2 &&
        contextArc.source?.type !== `${MODELER_PREFIX}:Transition` &&
        contextArc.target?.type !== `${MODELER_PREFIX}:Transition`
      ) {
        contextArc = contextArc.connection;
        attempts++;
        if (!contextArc) return;
      }

      const transition = getTransition(contextArc);
      if (!transition) return;

      self.verifyStructuralCorrectness(self, transition);
    }

    self.executed(
      ["connection.create", "connection.delete"],
      ifModelElement(verifyAfterConnectionUpdate),
    );
    self.reverted(
      ["connection.create", "connection.delete"],
      ifModelElement(verifyAfterConnectionUpdate),
    );

    function verifyAfterElementUpdate(e) {
      let contextArc = e.context.element;
      if (!contextArc?.type || contextArc.type !== `${MODELER_PREFIX}:Arc`)
        return;

      const transition = getTransition(contextArc);
      if (!transition) return;

      self.verifyStructuralCorrectness(self, transition);
    }

    self.executed(
      [
        "element.updateModdleProperties",
        "element.updateProperties",
        "element.updateLabel",
      ],
      verifyAfterElementUpdate,
    );
    self.reverted(
      [
        "element.updateModdleProperties",
        "element.updateProperties",
        "element.updateLabel",
      ],
      verifyAfterElementUpdate,
    );
  }

  verifyStructuralCorrectness = function (self, transition) {
    const [isIncorrect, errorMessage] = isStructurallyIncorrect(
      transition.incoming,
      transition.outgoing,
    );
    // Warnings do not prevent firing, but share the overlay with errors.
    // A dismissed warning stays hidden until its text changes or the diagram is reloaded.
    const currentWarning = getSynchronizationWarning(transition.incoming);
    const dismissedWarning = self._dismissedWarnings.get(transition);
    if (dismissedWarning !== undefined && dismissedWarning !== currentWarning) {
      self._dismissedWarnings.delete(transition);
    }
    const warningMessage =
      currentWarning !== dismissedWarning ? currentWarning : undefined;

    if (self._overlayMap.has(transition)) {
      self._overlays.remove(self._overlayMap.get(transition));
      self._overlayMap.delete(transition);
    }

    if (isIncorrect || warningMessage) {
      const message = [
        isIncorrect ? errorMessage : null,
        warningMessage
          ? `${warningMessage}\n\nClick to dismiss all \"Warning:\" messages.`
          : null,
      ]
        .filter(Boolean)
        .join("\n\n");
      const escapedMessage = message
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
      const html = domify(
        `
					<div class="structurally-incorrect-overlay" style="cursor: pointer; overflow: visible; font-size: 25;">
						<div class="structurally-incorrect-tooltip">${escapedMessage}</div>
					<svg width="24px" height="24px" viewBox="0 0 20 20" style="overflow: visible;">
						<circle cx="10" cy="10" r="10" fill="#fff3cd" stroke="#856404" stroke-width="0.15em"/>
						<text x="10" y="14" text-anchor="middle" font-size="16" fill="#856404" font-family="Arial">⚠</text>
					</svg>
					</div>
				`.trim(),
      );

      // Clicking the icon dismisses the warning; an error stays
      if (warningMessage) {
        domEvent.bind(html, "click", () => {
          self._dismissedWarnings.set(transition, warningMessage);
          self.verifyStructuralCorrectness(self, transition);
        });
      }

      const overlayId = self._overlays.add(transition, {
        position: {
          bottom: -2,
          right: -2,
        },
        html,
      });
      self._overlayMap.set(transition, overlayId);
    }
  };
}

CustomVerification.$inject = ["eventBus", "overlays", "elementRegistry"];
