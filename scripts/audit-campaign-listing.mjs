/**
 * Campaign recruitment listing audit (roadmap C4, shipped 0.8.032).
 *
 * Two signed-in browser contexts against the dev client (REAL prod
 * Firestore + deployed rules; ONE clearly labeled campaign, deleted
 * afterward). Exercises the whole recruiting loop the way real users hit
 * it: DM publishes a listing → it appears in the public browse query →
 * a second account requests a seat → the DM sees the request and accepts
 * → the invite code lands in the requester's OWN request doc → close +
 * unpublish clean up (request docs do NOT cascade — the DM removes the
 * request explicitly before the listing goes).
 *
 * Run with the dev client up:  node scripts/audit-campaign-listing.mjs
 */
import { chromium } from 'playwright';

import { testerAccount } from './lib/tester-accounts.mjs';
const DM = { email: testerAccount().email, pass: testerAccount().password };
const PLAYER = { email: testerAccount(2).email, pass: testerAccount(2).password };
const BASE = process.env.AUDIT_BASE ?? 'http://localhost:5173';

const browser = await chromium.launch();
const errors = [];
async function makePage() {
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', e => errors.push(String(e).slice(0, 140)));
  await page.goto(BASE, { waitUntil: 'load' });
  // Firebase initializes from main.ts — give the app a beat before using
  // its modules (the audit-vtt-sync lesson).
  await page.waitForTimeout(3000);
  return page;
}
async function signIn(page, who) {
  return page.evaluate(async ({ email, pass }) => {
    const { signInWithEmail, useFirebaseAuth } = await import('/src/firebase.ts');
    await signInWithEmail(email, pass);
    return useFirebaseAuth().currentUser.value?.uid;
  }, who);
}

let failed = false;
const ok = (label) => console.log(` ok  ${label}`);
const fail = (label, detail) => { failed = true; console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`); };

let dmPage = null;
let campaignId = null;
try {
  dmPage = await makePage();
  const dmUid = await signIn(dmPage, DM);
  if (!dmUid) throw new Error('DM sign-in failed');
  ok(`DM signed in (${dmUid.slice(0, 6)}…)`);

  // DM: campaign + listing
  const pub = await dmPage.evaluate(async ({ dmUid }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    const campaignId = await fc.createCampaign(dmUid, 'tester', {
      name: '[CLAUDE-AUDIT] recruiting', description: 'automated audit — safe to delete',
    });
    await fc.publishListing(campaignId, {
      campaignId, dmUid, dmUsername: 'tester',
      name: '[CLAUDE-AUDIT] recruiting', pitch: 'Probe pitch — ignore.',
      schedule: 'never', seatsOpen: 2, status: 'open',
    });
    const listing = await fc.getListing(campaignId);
    const browse = await fc.listOpenListings(60);
    return {
      campaignId,
      readBack: listing?.pitch === 'Probe pitch — ignore.',
      inBrowse: browse.some(l => l.campaignId === campaignId),
    };
  }, { dmUid });
  campaignId = pub.campaignId;
  if (pub.readBack && pub.inBrowse) ok('listing published + public browse finds it');
  else fail('publish/browse', JSON.stringify(pub));

  // Player: request a seat, read own request
  const playerPage = await makePage();
  const playerUid = await signIn(playerPage, PLAYER);
  if (!playerUid) throw new Error('player sign-in failed');
  const req = await playerPage.evaluate(async ({ campaignId, playerUid }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.requestSeat(campaignId, playerUid, 'tester2', 'Probe request — ignore.');
    const mine = await fc.getMySeatRequest(campaignId, playerUid);
    return { status: mine?.status, message: mine?.message };
  }, { campaignId, playerUid });
  if (req.status === 'new') ok('seat request created (status new)');
  else fail('seat request', JSON.stringify(req));

  // DM: sees the request, accepts with the invite code
  const answer = await dmPage.evaluate(async ({ campaignId, playerUid }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    const requests = await fc.listSeatRequests(campaignId);
    const mine = requests.find(r => r.uid === playerUid);
    if (!mine) return { seen: false };
    await fc.answerSeatRequest(campaignId, playerUid, 'accepted', 'AUDIT-CODE');
    return { seen: true };
  }, { campaignId, playerUid });

  // Player: the answer (and code) appear in their own request doc
  const got = answer.seen
    ? await playerPage.evaluate(async ({ campaignId, playerUid }) => {
        const fc = await import('/src/firebaseCampaigns.ts');
        const mine = await fc.getMySeatRequest(campaignId, playerUid);
        return { status: mine?.status, code: mine?.inviteCode };
      }, { campaignId, playerUid })
    : null;
  if (got && got.status === 'accepted' && got.code === 'AUDIT-CODE') ok('accept delivers invite code to the requester');
  else fail('accept loop', JSON.stringify({ answer, got }));

  // DM: close, remove the request doc (no cascade), then unpublish
  const closed = await dmPage.evaluate(async ({ campaignId, playerUid }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.setListingStatus(campaignId, 'closed');
    const notOpen = !(await fc.listOpenListings(60)).some(l => l.campaignId === campaignId);
    await fc.withdrawSeatRequest(campaignId, playerUid);
    await fc.deleteListing(campaignId);
    const gone = (await fc.getListing(campaignId)) === null;
    return { notOpen, gone };
  }, { campaignId, playerUid });
  if (closed.notOpen && closed.gone) ok('close hides from browse; unpublish removes the listing');
  else fail('close/unpublish', JSON.stringify(closed));

  // LFG board (C1): player posts to the board, it lists publicly, edit
  // renews, delete removes. Same player context, one post per user.
  const lfg = await playerPage.evaluate(async ({ playerUid }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.saveLfgPost(playerUid, {
      username: 'tester2', note: '[CLAUDE-AUDIT] probe post — ignore.',
      contact: 'probe#0000', timezone: 'UTC', format: 'vtt', experience: 'veteran',
    });
    const listed = (await fc.listLfgPosts(60)).find(p => p.uid === playerUid);
    await fc.saveLfgPost(playerUid, {
      username: 'tester2', note: '[CLAUDE-AUDIT] probe post v2.',
      contact: '', timezone: 'UTC', format: 'any', experience: 'new',
    });
    const edited = await fc.getMyLfgPost(playerUid);
    await fc.deleteLfgPost(playerUid);
    const gone = !(await fc.listLfgPosts(60)).some(p => p.uid === playerUid);
    return {
      listed: listed?.note?.includes('probe post') === true,
      edited: edited?.format === 'any' && edited?.note?.includes('v2'),
      createdKept: !!edited?.createdAt,
      gone,
    };
  }, { playerUid });
  if (lfg.listed && lfg.edited && lfg.createdKept && lfg.gone) ok('LFG: post → list → edit (createdAt kept) → delete');
  else fail('LFG board', JSON.stringify(lfg));

  // Endorsements (C3): owner makes a public pack; ANOTHER account endorses
  // ("worked at my table"), count nudges, unendorse walks it back.
  const packId = await dmPage.evaluate(async ({ dmUid }) => {
    const fh = await import('/src/firebaseHomebrew.ts');
    return fh.createHomebrewPack(dmUid, 'tester', {
      name: '[CLAUDE-AUDIT] endorse probe', description: 'safe to delete', visibility: 'public', tags: [],
    });
  }, { dmUid });
  try {
    const endorse = await playerPage.evaluate(async ({ packId, playerUid }) => {
      const fr = await import('/src/firebaseRatings.ts');
      const fh = await import('/src/firebaseHomebrew.ts');
      await fr.endorsePack(packId, playerUid, 'tester2');
      const mine = await fr.getUserEndorsement(packId, playerUid);
      const count1 = (await fh.getHomebrewPack(packId))?.endorseCount ?? 0;
      await fr.unendorsePack(packId, playerUid);
      const count0 = (await fh.getHomebrewPack(packId))?.endorseCount ?? -1;
      return { mine, count1, count0 };
    }, { packId, playerUid });
    if (endorse.mine && endorse.count1 === 1 && endorse.count0 === 0) ok('endorsement: endorse → count 1 → unendorse → count 0');
    else fail('endorsement', JSON.stringify(endorse));

    // Wishlists (A3): player stars an item; the DM (a DIFFERENT signed-in
    // user) reads the aggregated party lists; unstar cleans up.
    const wish = await playerPage.evaluate(async ({ playerUid }) => {
      const wl = await import('/src/firebaseWishlist.ts');
      await wl.addWishlistItem(playerUid, {
        id: 'claude-audit-item', internalId: 'ID_AUDIT', name: '[CLAUDE-AUDIT] Vorpal Probe +6',
        category: 'magic-item', level: 30, goldCost: 3125000,
      });
      return wl.isWishlisted(playerUid, 'claude-audit-item');
    }, { playerUid });
    const dmSees = await dmPage.evaluate(async ({ playerUid }) => {
      const wl = await import('/src/firebaseWishlist.ts');
      const lists = await wl.getPartyWishlists([playerUid]);
      return (lists[playerUid] ?? []).some(i => i.id === 'claude-audit-item');
    }, { playerUid });
    const wishGone = await playerPage.evaluate(async ({ playerUid }) => {
      const wl = await import('/src/firebaseWishlist.ts');
      await wl.removeWishlistItem(playerUid, 'claude-audit-item');
      return !(await wl.isWishlisted(playerUid, 'claude-audit-item'));
    }, { playerUid });
    if (wish && dmSees && wishGone) ok('wishlist: star → DM aggregation sees it → unstar');
    else fail('wishlist', JSON.stringify({ wish, dmSees, wishGone }));

    // Build guide (C2-full): owner writes guideText, it round-trips, and
    // clearing sets null. Temp character doc, deleted after.
    const guide = await playerPage.evaluate(async ({ playerUid }) => {
      const fb = await import('/src/firebase.ts');
      const charId = await fb.saveCharacter(playerUid, null, {
        name: '[CLAUDE-AUDIT] guide probe', level: 1, raceName: null, className: null, payload: { probe: true },
      });
      try {
        await fb.setCharacterGuide(charId, 'Take Toughness. Always.');
        const withGuide = (await fb.loadCharacter(charId))?.guideText;
        await fb.setCharacterGuide(charId, '');
        const cleared = (await fb.loadCharacter(charId))?.guideText;
        return { withGuide, cleared };
      } finally {
        await fb.deleteCharacter(charId);
      }
    }, { playerUid });
    if (guide.withGuide === 'Take Toughness. Always.' && guide.cleared === null) ok('build guide: write → read → clear');
    else fail('build guide', JSON.stringify(guide));
  } finally {
    await dmPage.evaluate(async ({ packId }) => {
      const fh = await import('/src/firebaseHomebrew.ts');
      await fh.deleteHomebrewPack(packId);
    }, { packId });
  }
} catch (err) {
  fail('audit run', String(err).slice(0, 250));
} finally {
  if (dmPage && campaignId) {
    try {
      await dmPage.evaluate(async ({ campaignId }) => {
        const fc = await import('/src/firebaseCampaigns.ts');
        try { await fc.deleteListing(campaignId); } catch { /* may already be gone */ }
        await fc.deleteCampaign(campaignId);
      }, { campaignId });
      ok('cleanup: campaign deleted');
    } catch (err) {
      fail('cleanup', String(err).slice(0, 150));
    }
  }
  await browser.close();
}

if (errors.length) { console.log('JS errors:', errors); failed = true; }
else console.log('no JS errors');
process.exit(failed ? 1 : 0);
