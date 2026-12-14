/**
 * The cost lines on the admin Overview's usage card.
 *
 * The request count is measured (util/requestCountFilter.ts), and what those requests cost beyond the free allowance
 * is worked out from Cloud Run's published request price. What a site pays every month whatever its traffic (its
 * database, an instance kept warm) is nothing the server can see, and it differs from one site to the next. So it is
 * a setting of the site, and no figure for it is written in the code:
 *
 *   USAGE_FIXED_COSTS   `label=amount` entries separated by semicolons, in US dollars a month, for example
 *                       USAGE_FIXED_COSTS=Database=9.40; Idle instance=12.00
 *                       Unset: the card shows no fixed lines, and its note says so.
 *
 * The amount is what follows the last `=` of an entry: digits, with up to two decimals. An entry of any other form
 * is left out and counted, so the card can say that a line was not read.
 */
export interface FixedCost {
  label: string;
  monthly: number;
}

export interface FixedCosts {
  lines: FixedCost[];
  /** Entries of the setting that were not `label=amount`, or came after the last line the card takes. */
  skipped: number;
}

const MAX_LINES = 12;
const MAX_LABEL_LENGTH = 60;

export function fixedCosts(env: Record<string, string | undefined>): FixedCosts {
  const lines: FixedCost[] = [];
  let skipped = 0;
  for (const part of (env.USAGE_FIXED_COSTS ?? '').split(';')) {
    const entry = part.trim();
    if (!entry) continue;
    const cut = entry.lastIndexOf('=');
    const label = cut > 0 ? entry.slice(0, cut).trim() : '';
    const amount = cut > 0 ? entry.slice(cut + 1).trim() : '';
    const readable = label.length > 0 && label.length <= MAX_LABEL_LENGTH && /^\d{1,7}(\.\d{1,2})?$/.test(amount);
    if (!readable || lines.length >= MAX_LINES) {
      skipped++;
      continue;
    }
    lines.push({ label, monthly: Number(amount) });
  }
  return { lines, skipped };
}

/** Cloud Run's published price for requests: a monthly free allowance, then a price for each million (2026-07 price
 *  check). The estimate assumes the service is billed by request. */
export const REQUEST_PRICE = {
  freeRequestsPerMonth: 2_000_000,
  perMillionRequests: 0.40,
};

export interface CostEstimate {
  fixed: FixedCost[];
  freeRequestsPerMonth: number;
  perMillionRequests: number;
  marginalMonthly: number;
  estimatedMonthly: number;
  note: string;
}

/** The card's cost block for a month at `projectedMonthlyRequests`: the site's fixed lines plus the requests beyond
 *  the free allowance. */
export function costEstimate(projectedMonthlyRequests: number, fixed: FixedCosts): CostEstimate {
  const marginal = Math.max(0, projectedMonthlyRequests - REQUEST_PRICE.freeRequestsPerMonth)
    * (REQUEST_PRICE.perMillionRequests / 1_000_000);
  const fixedTotal = fixed.lines.reduce((sum, line) => sum + line.monthly, 0);
  const note = [
    fixed.lines.length > 0
      ? 'An estimate: this site\'s own fixed lines (USAGE_FIXED_COSTS) plus requests at Cloud Run\'s published price.'
      : 'An estimate of requests only, at Cloud Run\'s published price: no fixed monthly costs are set for this site (USAGE_FIXED_COSTS).',
    ...(fixed.skipped > 0
      ? [`${fixed.skipped} ${fixed.skipped === 1 ? 'entry' : 'entries'} of USAGE_FIXED_COSTS could not be read.`]
      : []),
    'Other services are not counted. The billing console is authoritative.',
  ].join(' ');
  return {
    fixed: fixed.lines,
    freeRequestsPerMonth: REQUEST_PRICE.freeRequestsPerMonth,
    perMillionRequests: REQUEST_PRICE.perMillionRequests,
    marginalMonthly: Number(marginal.toFixed(2)),
    estimatedMonthly: Number((fixedTotal + marginal).toFixed(2)),
    note,
  };
}
