<script setup lang="ts">
/**
 * The coin purse on the sheet — add or take gold, silver and copper without
 * entering edit mode.
 *
 * (tracker jGBVebglwiJNd88tKH9h): "the only way to change gold is
 * Edit → starting gold, and it fights the computed spent figure." So this
 * never touches starting gold: it writes a ledger entry, and the purse is
 * starting − spent + ledger (utils/coinLedger). Silver and copper only show
 * when they are not zero, which is what low levels want and what everyone
 * else never has to look at.
 *
 * 0.8.325 (Discord): all five 4e coins — platinum pieces and astral
 * diamonds beside gold, silver and copper — and "Change coins", which trades
 * gold for platinum or diamonds (and back) as one ledger entry, so an epic
 * hero's million gold can be carried as 100 ad.
 *
 * 0.8.351 (B-RULES2, decision 12): every coin weighs the same (fifty to the pound, RC p.263), so the relief for a heavy
 * purse is the STASH — coins the character owns but doesn't carry (at home, in a bank, on the mule). "To stash" and
 * "From stash" write a stash ledger entry; the purse shows carried and stashed apart, and only carried coins weigh.
 */
import { ref, computed } from 'vue';
import { useBuilderV3Store } from '../../stores/builder-v3.js';
import { exchangeDelta, formatCoins, toCopper, type CoinDelta, type CoinDenom } from '../../utils/coinLedger.js';

const store = useBuilderV3Store();

const open = ref(false);
const amount = ref<number | null>(null);
const denom = ref<CoinDenom>('gp');
const note = ref('');

const purse = computed(() => store.purse);
const purseLine = computed(() => formatCoins(purse.value));
const stashLine = computed(() => formatCoins(purse.value.stash ?? { gp: 0, sp: 0, cp: 0 }, { zero: '' }));
const ledgerLine = computed(() => {
  const l = purse.value.ledger;
  if (!l.gp && !l.sp && !l.cp && !l.pp && !l.ad) return '';
  const sign = [l.ad, l.pp, l.gp, l.sp, l.cp].some(v => (v ?? 0) < 0) ? '' : '+';
  return `${sign}${formatCoins(l)} from play`;
});

// ── Change coins (0.8.325) ─────────────────────────────────────────────────
// Only gold, platinum and diamonds: gold, silver and copper are one normalised pool on the sheet already, so trading
// among them would change nothing anyone can see.
const EXCHANGE_COINS: readonly CoinDenom[] = ['gp', 'pp', 'ad'];
const exAmount = ref<number | null>(null);
const exFrom = ref<CoinDenom>('gp');
const exTo = ref<CoinDenom>('pp');
/** What the purse holds of one of the exchangeable coins right now. */
function held(d: CoinDenom): number {
  const p = purse.value;
  return d === 'ad' ? (p.ad ?? 0) : d === 'pp' ? (p.pp ?? 0) : p.gp;
}
const exchange = computed(() => exchangeDelta(Number(exAmount.value) || 0, exFrom.value, exTo.value));
const exchangeWhyNot = computed(() => {
  const n = Math.trunc(Number(exAmount.value) || 0);
  if (n <= 0) return '';
  if (exFrom.value === exTo.value) return 'Pick two different coins.';
  const x = exchange.value;
  if (!x) return exFrom.value === 'gp' && exTo.value === 'ad' ? '10,000 gp make 1 ad.' : exTo.value === 'ad' ? '100 pp make 1 ad.' : '100 gp make 1 pp.';
  const used = -Number((x as Record<string, number>)[exFrom.value] ?? 0);
  if (used > held(exFrom.value)) return `You carry ${held(exFrom.value).toLocaleString()} ${exFrom.value}.`;
  return '';
});
const exchangePreview = computed(() => {
  const x = exchange.value;
  if (!x || exchangeWhyNot.value) return '';
  const used = -Number((x as Record<string, number>)[exFrom.value] ?? 0);
  const got = Number((x as Record<string, number>)[exTo.value] ?? 0);
  return `${used.toLocaleString()} ${exFrom.value} → ${got.toLocaleString()} ${exTo.value}`;
});
function applyExchange() {
  const x = exchange.value;
  if (!x || exchangeWhyNot.value) return;
  store.addCoinTxn(x as Partial<CoinDelta>, `Changed ${exchangePreview.value}`);
  exAmount.value = null;
}

/** Newest first, carrying each entry's POSITION in the ledger — two entries
 *  made in the same millisecond share a `ts`, and removing by timestamp took
 *  both of them. */
const recent = computed(() =>
  store.coinLedger
    .map((e, index) => ({ e, index }))
    .reverse()
    .slice(0, 8));

/** 0.8.351: why a stash move can't go (more than is carried / stashed), or ''. */
const stashWhyNot = computed(() => {
  const n = Math.trunc(Number(amount.value) || 0);
  if (n <= 0) return '';
  const want = toCopper({ [denom.value]: n } as Partial<CoinDelta>);
  return want > toCopper(purse.value) ? 'You carry less than that.' : '';
});
const unstashWhyNot = computed(() => {
  const n = Math.trunc(Number(amount.value) || 0);
  if (n <= 0) return '';
  const want = toCopper({ [denom.value]: n } as Partial<CoinDelta>);
  return want > toCopper(purse.value.stash) ? 'The stash holds less than that.' : '';
});
function moveStash(sign: 1 | -1) {
  const n = Math.trunc(Number(amount.value) || 0);
  if (n <= 0 || (sign === 1 ? stashWhyNot.value : unstashWhyNot.value)) return;
  store.addCoinTxn({ [denom.value]: sign * n } as Partial<CoinDelta>, note.value || (sign === 1 ? 'Put in the stash' : 'Taken from the stash'), { stash: true });
  amount.value = null;
  note.value = '';
}

function apply(sign: 1 | -1) {
  const n = Math.trunc(Number(amount.value) || 0);
  if (n <= 0) return;
  store.addCoinTxn({ [denom.value]: sign * n } as Partial<CoinDelta>, note.value);
  amount.value = null;
  note.value = '';
}

function negate(d: CoinDelta): CoinDelta {
  return { gp: -d.gp, sp: -d.sp, cp: -d.cp, ...(d.pp ? { pp: -d.pp } : {}), ...(d.ad ? { ad: -d.ad } : {}) };
}

function when(ts: number): string {
  if (!ts) return '';
  try { return new Date(ts).toLocaleDateString(); } catch { return ''; }
}
</script>

<template>
  <div class="coin-purse">
    <button class="cp-summary" type="button" @click="open = !open"
      :title="'Coins you carry: starting gold minus what gear cost, plus what play has added'">
      <span class="cp-amount">{{ purseLine }}</span>
      <span class="cp-label">carried</span>
      <span class="cp-caret" aria-hidden="true">{{ open ? '▴' : '▾' }}</span>
    </button>
    <span v-if="stashLine" class="cp-ledger-note cp-stash-note" data-test="purse-stash" title="Coins you own but don't carry — they weigh nothing on the sheet">stash {{ stashLine }} (not carried)</span>
    <span v-if="ledgerLine" class="cp-ledger-note">{{ ledgerLine }}</span>

    <div v-if="open" class="cp-panel">
      <div class="cp-row">
        <input
          v-model.number="amount" type="number" min="0" step="1" inputmode="numeric"
          class="cp-input" placeholder="0" aria-label="Amount"
        />
        <select v-model="denom" class="cp-select" aria-label="Coin">
          <option value="ad" title="Astral diamonds (1 ad = 100 pp)">ad</option>
          <option value="pp" title="Platinum pieces (1 pp = 100 gp)">pp</option>
          <option value="gp">gp</option>
          <option value="sp">sp</option>
          <option value="cp">cp</option>
        </select>
        <input v-model="note" type="text" class="cp-note" placeholder="What for? (optional)" aria-label="Note" />
      </div>
      <div class="cp-row cp-actions">
        <button type="button" class="cp-btn cp-btn--add" :disabled="!amount" @click="apply(1)">+ Gained</button>
        <button type="button" class="cp-btn cp-btn--sub" :disabled="!amount" @click="apply(-1)">− Spent</button>
        <button type="button" class="cp-btn" data-test="purse-to-stash" :disabled="!amount || !!stashWhyNot" title="Put these coins away: still yours, no longer carried (no weight)" @click="moveStash(1)">To stash</button>
        <button type="button" class="cp-btn" :disabled="!amount || !!unstashWhyNot" title="Take these coins back out of the stash and carry them" @click="moveStash(-1)">From stash</button>
      </div>
      <p v-if="amount && (stashWhyNot || unstashWhyNot)" class="cp-hint">{{ [stashWhyNot && `To stash: ${stashWhyNot}`, unstashWhyNot && `From stash: ${unstashWhyNot}`].filter(Boolean).join(' ') }}</p>
      <div class="cp-row cp-exchange">
        <span class="cp-ex-label">Change</span>
        <input
          v-model.number="exAmount" type="number" min="0" step="1" inputmode="numeric"
          class="cp-input" placeholder="0" aria-label="Coins to change"
        />
        <select v-model="exFrom" class="cp-select" aria-label="Change from">
          <option v-for="d in EXCHANGE_COINS" :key="d" :value="d">{{ d }}</option>
        </select>
        <span class="cp-ex-arrow" aria-hidden="true">→</span>
        <select v-model="exTo" class="cp-select" aria-label="Change into">
          <option v-for="d in EXCHANGE_COINS" :key="d" :value="d">{{ d }}</option>
        </select>
        <button type="button" class="cp-btn" :disabled="!exchangePreview" @click="applyExchange">Change</button>
      </div>
      <p v-if="exchangeWhyNot || exchangePreview" class="cp-hint" :class="{ 'cp-hint--warn': !!exchangeWhyNot }">
        {{ exchangeWhyNot || exchangePreview }}
      </p>
      <p class="cp-hint">
        Starting gold stays what the builder's Equipment step decided — this is the ledger beside it.
        1 ad = 100 pp = 10,000 gp; 1 gp = 10 sp = 100 cp. Coins weigh 50 to the pound (diamonds 500) — only carried
        coins count toward your load; the stash doesn't.
      </p>
      <ul v-if="recent.length" class="cp-list">
        <li v-for="row in recent" :key="row.index" class="cp-item">
          <span class="cp-item-amt" :class="{ neg: !row.e.stash && toCopper(row.e.delta) < 0 }">
            <template v-if="row.e.stash">{{ toCopper(row.e.delta) < 0 ? 'from stash ' : 'to stash ' }}{{ formatCoins(toCopper(row.e.delta) < 0 ? negate(row.e.delta) : row.e.delta) }}</template>
            <template v-else>{{ formatCoins(row.e.delta) }}</template>
          </span>
          <span class="cp-item-note">{{ row.e.note || '—' }}</span>
          <span class="cp-item-when">{{ when(row.e.ts) }}</span>
          <button type="button" class="cp-undo" title="Remove this entry" @click="store.removeCoinTxn(row.index)">×</button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.coin-purse { display: inline-flex; flex-direction: column; align-items: flex-end; position: relative; margin-left: auto; }
.cp-summary {
  display: inline-flex; align-items: baseline; gap: var(--space-1);
  background: none; border: none; cursor: pointer; padding: 0;
  color: var(--accent-gold); font-size: var(--text-2xs); font-weight: 600;
}
.cp-label { color: var(--text-muted); font-weight: 400; }
.cp-caret { color: var(--text-muted); font-size: var(--text-3xs); }
.cp-ledger-note { font-size: var(--text-3xs); color: var(--text-muted); }
.cp-stash-note { color: var(--text-secondary); }
.cp-actions { flex-wrap: wrap; }
.cp-panel {
  position: absolute; top: 100%; right: 0; z-index: 30; min-width: 280px;
  margin-top: var(--space-1); padding: var(--space-2);
  background: var(--bg-surface); border: 1px solid var(--border-color, #3a3a42);
  border-radius: var(--border-radius); box-shadow: 0 6px 20px rgba(0,0,0,0.4);
}
.cp-row { display: flex; gap: var(--space-1); align-items: center; margin-bottom: var(--space-1); }
.cp-input { width: 5rem; }
.cp-select { width: 4rem; }
.cp-note { flex: 1; min-width: 6rem; }
.cp-input, .cp-select, .cp-note {
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-color, #3a3a42); border-radius: var(--border-radius-sm); padding: 2px 6px; font-size: var(--text-xs);
}
.cp-actions { justify-content: flex-start; }
.cp-btn {
  border: 1px solid var(--border-color, #3a3a42); border-radius: var(--border-radius-sm); padding: 3px 10px;
  background: var(--bg-secondary); color: var(--text-primary); cursor: pointer; font-size: var(--text-xs);
}
.cp-btn:disabled { opacity: 0.45; cursor: default; }
.cp-btn--add { color: var(--accent-gold); }
.cp-hint { margin: var(--space-1) 0 0; font-size: var(--text-3xs); color: var(--text-muted); }
.cp-hint--warn { color: var(--accent-red, #c0554f); }
.cp-exchange { margin-top: var(--space-2); flex-wrap: wrap; }
.cp-ex-label { font-size: var(--text-2xs); color: var(--text-secondary); }
.cp-ex-arrow { color: var(--text-muted); font-size: var(--text-xs); }
.cp-list { list-style: none; margin: var(--space-2) 0 0; padding: 0; max-height: 9rem; overflow-y: auto; }
.cp-item { display: flex; gap: var(--space-1); align-items: baseline; font-size: var(--text-2xs); padding: 2px 0; }
.cp-item-amt { color: var(--accent-gold); min-width: 5.5rem; }
.cp-item-amt.neg { color: var(--accent-red, #c0554f); }
.cp-item-note { flex: 1; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-item-when { color: var(--text-muted); font-size: var(--text-3xs); }
.cp-undo { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-sm); line-height: 1; }
</style>
