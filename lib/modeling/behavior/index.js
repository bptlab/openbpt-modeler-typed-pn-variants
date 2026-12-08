import AdaptiveLabelPositioningBehavior from "./AdaptiveLabelPositioningBehavior";
import LabelBehavior from "./LabelBehavior";
import MarkingBehavior from "./MarkingBehavior";
import SilentTransitionBehavior from "./SilentTransitionBehavior";

export default {
  __init__: [
    "adaptiveLabelPositioningBehavior",
    "labelBehavior",
    "markingBehavior",
    "silentTransitionBehavior",
  ],
  adaptiveLabelPositioningBehavior: ["type", AdaptiveLabelPositioningBehavior],
  labelBehavior: ["type", LabelBehavior],
  markingBehavior: ["type", MarkingBehavior],
  silentTransitionBehavior: ["type", SilentTransitionBehavior],
};
