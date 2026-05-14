export const toPaise = (amount) => {
  return Math.round(Number(amount) * 100);
};

export const fromPaise = (paise) => {
  return (Number(paise) / 100).toFixed(2);
};
