export function filesLeft(total, viewed) {
  return Math.max(0, total - viewed)
}
