import CommandInterceptor from "diagram-js/lib/command/CommandInterceptor";
import { is } from "../../util/Util";
import { MODELER_PREFIX } from "../../util/constants";
import { deduplicateMarking } from "../../util/MarkingUtil";

/**
 * A marking is a set of tuples. Whenever a command sets the marking of a place,
 * drop tokens whose tuple already occurs in it, so no caller can store duplicates.
 *
 * Firing and token editing avoid duplicates themselves; this is a safety net,
 * e.g. for applications that set markings through the modeler's API.
 */
export default class MarkingBehavior extends CommandInterceptor {
  constructor(eventBus) {
    super(eventBus);

    this.preExecute("element.updateProperties", function (event) {
      const { context } = event;
      const { element, properties } = context;

      if (
        !is(element, `${MODELER_PREFIX}:Place`) ||
        !properties ||
        !("marking" in properties)
      ) {
        return;
      }

      const { marking, duplicates } = deduplicateMarking(properties.marking);
      if (!duplicates.length) {
        return;
      }

      console.warn(
        `Dropped ${duplicates.length} duplicate token(s) from place ${element.id}: a marking is a set of tuples.`,
      );
      context.properties = { ...properties, marking };
    });
  }
}

MarkingBehavior.$inject = ["eventBus"];
