/**
 * Homebrew pack ratings: whenever a reader rates a pack, changes or removes their rating
 * (homebrewPacks/{packId}/ratings/{uid}), the pack's ratingCount and ratingAverage are recounted from all of its
 * ratings and written with the Admin SDK. Clients used to write these two numbers themselves; the rules no longer
 * let them, so a page cannot show a rating nobody gave. The counting is in packRatingsCore.js (pure, unit-tested).
 *
 * The recount runs in a transaction that reads the pack and its ratings, so two ratings landing together cannot
 * leave the older count on the pack. A pack that has been deleted is left alone (never recreated).
 *
 * The admin app is initialised by index.js; this module takes its Firestore handle inside the handler.
 */
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getFirestore } from 'firebase-admin/firestore';
import { ratingFieldsToWrite, summarizeRatings } from './packRatingsCore.js';

export const onPackRatingWritten = onDocumentWritten(
  'homebrewPacks/{packId}/ratings/{uid}',
  async (event) => {
    const db = getFirestore();
    const packRef = db.collection('homebrewPacks').doc(event.params.packId);
    await db.runTransaction(async (tx) => {
      const pack = await tx.get(packRef);
      if (!pack.exists) return;
      const ratings = await tx.get(packRef.collection('ratings').select('stars'));
      const summary = summarizeRatings(ratings.docs.map((d) => d.data()));
      const fields = ratingFieldsToWrite(pack.data(), summary);
      if (fields) tx.update(packRef, fields);
    });
  },
);
