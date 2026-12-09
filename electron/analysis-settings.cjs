'use strict';
/** 空值表示跟随全局；拒绝控制字符和超长模型名，兼容旧设置缺省字段。 */
function analysisSettings(value = {}) {
  const out = {};
  for (const k of ['analysisVisionModel', 'analysisTextModel']) {
    if (typeof value[k] === 'string' && value[k].length <= 120 && !/[\x00-\x1f\x7f]/.test(value[k])) out[k] = value[k].trim();
  }
  return out;
}
module.exports = { analysisSettings };
