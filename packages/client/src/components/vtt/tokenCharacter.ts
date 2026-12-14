/**
 * A campaign character as the table lists it (the Party panel, the "Add to the map" dialog, the delve lobby).
 * Moved here from AddTokenModal.vue when Update 2 replaced that form (W1-ADD).
 */
export interface TokenCharacter {
  id: string;       // Firestore character doc id
  ownerUid: string;
  name: string;
  level: number;
  raceName: string | null;
  className: string | null;
  /** Uploaded character image — becomes the token art when present. */
  portraitUrl?: string | null;
  /** Builder-stamped initiative bonus (or Dex + half-level estimate) —
   *  stamped onto the PC token so self-roll and tracker adds carry it. */
  initiativeModifier?: number | null;
  /** S12: the clone's stamped homebrew packs and the homebrew ids on its sheet — the delve lobby reads the
   *  run's board off these before Start. */
  usedHomebrewPacks?: Array<{ id: string; name: string }> | null;
  homebrewIds?: string[];
  /** 0.8.353 (B-HYB3): the build's assassin poisons (cachedStats.poisonUse) and the saved choice (`preparedPoisons`),
   *  for the delve lobby's "which poisons did you prepare?" prompt. */
  poisonUse?: import('../../utils/poisonUseStamp.js').PoisonUseStamp | null;
  preparedPoisons?: string[] | null;
  /** The character a run clone was copied from (the prompt saves the choice there too). */
  sourceCharId?: string | null;
}
