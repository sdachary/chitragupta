// ponytail: single paise-exact distribution shared by the three settlement
// engines (_worker.js, approvals/routes.js, business/handlers/reports.js).
// NOTE: only this function is shared — the branch logic around it diverges
// deliberately per caller (reports.js skips non-silent revenue distribution),
// so do NOT merge the callers without a product decision. See TASKS.md.
export const distributeAmount = (total, mbrs, getWeight) => {
  const totalPaise = Math.round(total * 100);
  const weights = mbrs.map(getWeight);
  const weightSum = weights.reduce((a, b) => a + b, 0) || mbrs.length;
  let distributed = 0;
  const result = {};
  mbrs.forEach((m, i) => {
    const sharePaise = i < mbrs.length - 1 ? Math.floor(totalPaise * weights[i] / weightSum) : totalPaise - distributed;
    result[m.id] = sharePaise / 100;
    distributed += sharePaise;
  });
  return result;
};
