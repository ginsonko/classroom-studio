'use strict';
/** 总时限兜底；空闲时限从发请求开始，每个网络块（含推理心跳）续期。 */
function requestDeadline(controller, total, idle = 180000, signal) {
  let reason = '', idleTimer;
  const stop = (why) => { reason = why; controller.abort(); };
  const hardTimer = setTimeout(() => stop('total'), total);
  const pauseIdle = () => clearTimeout(idleTimer);
  const touch = () => { pauseIdle(); if (idle > 0) idleTimer = setTimeout(() => stop('idle'), idle); };
  const cancel = () => stop('cancel');
  signal?.addEventListener?.('abort', cancel, { once: true });
  if (signal?.aborted) cancel(); else touch();
  return { touch, pauseIdle, reason: () => reason, clear() { clearTimeout(hardTimer); clearTimeout(idleTimer); signal?.removeEventListener?.('abort', cancel); } };
}
module.exports = { requestDeadline };
