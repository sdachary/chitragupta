// ponytail: single paise-exact distribution shared by the three settlement
// engines (_worker.js, approvals/routes.js, business/handlers/reports.js).
// NOTE: only this function is shared — the branch logic around it diverges
// deliberately per caller (reports.js skips non-silent revenue distribution),
// so do NOT merge the callers without a product decision. See TASKS.md.
export const distributeAmount = (total, mbrs, getWeight) => {
  const totalPaise = Math.round(total * 100);
  // All-zero weights means every member is being called equally — fall back to an
  // even split. It has to fall back on the WEIGHTS, not on the divisor: the old
  // code did `weightSum || mbrs.length` and left the weights at zero, so it
  // divided the total by the member count and then multiplied by 0 for every
  // member. The result was the entire amount landing on the last member.
  // Unreachable from today's three callers (all guard on activeOwnershipTotal > 0),
  // but a silent total-loss for one partner is not the kind of bug to leave in a
  // money function waiting for the fourth caller.
  let weights = mbrs.map(getWeight);
  let weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum === 0) {
    weights = weights.map(() => 1);
    weightSum = mbrs.length;
  }
  let distributed = 0;
  const result = {};
  mbrs.forEach((m, i) => {
    const sharePaise = i < mbrs.length - 1 ? Math.floor(totalPaise * weights[i] / weightSum) : totalPaise - distributed;
    result[m.id] = sharePaise / 100;
    distributed += sharePaise;
  });
  return result;
};
