/**
 * What a pack's rating line should read right after the reader rates it. The real numbers are recounted by a Cloud
 * Function a moment later (functions/packRatings.js); until that lands, the page shows this estimate so the reader
 * sees their rating counted. Same rounding as the recount (one decimal place).
 */
export function estimateRatingAfter(
  pack: { ratingCount?: number; ratingAverage?: number },
  previousStars: number | null,
  stars: number,
): { ratingCount: number; ratingAverage: number } {
  const count = Math.max(0, Number(pack.ratingCount) || 0);
  const average = Number(pack.ratingAverage) || 0;
  const hadRating = previousStars != null && count > 0;
  const sum = average * count - (hadRating ? previousStars : 0) + stars;
  const nextCount = hadRating ? count : count + 1;
  return {
    ratingCount: nextCount,
    ratingAverage: nextCount > 0 ? Math.round((sum / nextCount) * 10) / 10 : 0,
  };
}
