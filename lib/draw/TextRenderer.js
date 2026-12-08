import { assign } from "min-dash";
import TextUtil from "diagram-js/lib/util/Text";

export const DEFAULT_TEXT_SIZE = 16;
export const LINE_HEIGHT_RATIO = 1.2;

// External labels wrap at this width, unless they are kept on a single line
const EXTERNAL_LABEL_WRAP_WIDTH = 90;

/**
 * Returns the width at which an external label wraps.
 *
 * @param {boolean} singleLine - Whether the label is kept on a single line.
 */
export function getExternalLabelWidth(singleLine) {
  return singleLine ? Number.MAX_SAFE_INTEGER : EXTERNAL_LABEL_WRAP_WIDTH;
}

export default class TextRenderer {
  constructor(config) {
    this._defaultStyle = assign(
      {
        fontFamily: "IBM Plex, sans-serif",
        fontSize: DEFAULT_TEXT_SIZE,
        fontWeight: "normal",
        lineHeight: LINE_HEIGHT_RATIO,
      },
      (config && config.defaultStyle) || {},
    );

    const fontSize = parseInt(this._defaultStyle.fontSize, 10);

    this._externalStyle = assign(
      {},
      this._defaultStyle,
      {
        fontSize: fontSize,
      },
      (config && config.externalStyle) || {},
    );

    this._textUtil = new TextUtil({
      style: this._defaultStyle,
    });
  }

  // Get the new bounds of an externally rendered, layouted label; see
  // isSingleLineLabel for the labels that are kept on a single line
  getExternalLabelBounds = function (
    bounds,
    text,
    { singleLine = false } = {},
  ) {
    const layoutedDimensions = this._textUtil.getDimensions(text, {
      box: {
        width: getExternalLabelWidth(singleLine),
        height: 30,
        x: bounds.width / 2 + bounds.x,
        y: bounds.height / 2 + bounds.y,
      },
      style: this._externalStyle,
    });

    // Resize label shape to fit label text
    return {
      x: Math.round(bounds.x + bounds.width / 2 - layoutedDimensions.width / 2),
      y: Math.round(bounds.y),
      width: Math.ceil(layoutedDimensions.width),
      height: Math.ceil(layoutedDimensions.height),
    };
  };

  // Get the width of a single line of text in the external label style
  getExternalTextWidth = function (text) {
    return this._textUtil.getDimensions(text, {
      box: { width: getExternalLabelWidth(true) },
      style: this._externalStyle,
    }).width;
  };

  // Create layouted text element as SVGElement
  createText = function (text, options) {
    return this._textUtil.createText(text, options || {});
  };

  getDefaultStyle = function () {
    return this._defaultStyle;
  };

  getExternalStyle = function () {
    return this._externalStyle;
  };
}

TextRenderer.$inject = ["config.textRenderer"];
