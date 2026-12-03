const numberFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });
const significantFormat = new Intl.NumberFormat("ko-KR", { maximumSignificantDigits: 5 });

export function format(value) {
  if (value === 0) return "0";
  return Math.abs(value) < 0.01 || Math.abs(value) >= 1e15 ? value.toExponential(2) : numberFormat.format(value);
}

export function boundary(value) {
  return Math.abs(value) >= 1e7 || (value !== 0 && Math.abs(value) < 0.001)
    ? value.toExponential(3)
    : significantFormat.format(value);
}

export function intervalLabel({ lower, upper }) {
  return lower === upper ? boundary(lower) : `${boundary(lower)} ~ ${boundary(upper)}`;
}
