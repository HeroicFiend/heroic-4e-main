/**
 * 0.8.353 (T-FOG): a CLOSE pill never takes a tap meant for your own hero.
 *
 * The door's OPEN/CLOSE pill outranks a PARTY token under it (0.8.296, a one-wide corridor with both sides taken,
 * where the north door could otherwise be opened only from the panel). In a party run from one seat, the pill follows
 * the active hero, so at the start of each hero's turn it can float over a hero standing beside a double door. The first
 * thing a player does is tap that hero, and the tap closed the door. The room beyond went dark, which looks exactly like
 * "I lost vision of most of the room". A user's run QVAdTFMA shows two such closes (round 3 and later in the run, each
 * reopened by hand a minute or more later), and the fog probe closed the side room's double door the same way on the user's
 * other seed.
 *
 * So: over a party token, the pill wins only to OPEN a door (a user's case). Closing over your own hero is the door
 * button on the hero card, or a tap on the pill where it floats clear of tokens. A pill over empty floor is unchanged.
 */
export function pillTakesTap(opts: { inDelve: boolean; doorState: string | null | undefined; overPartyToken: boolean }): boolean {
  if (!opts.inDelve || !opts.overPartyToken) return true;
  return opts.doorState !== 'open';
}
