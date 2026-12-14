/**
 * 0.8.351 (B-RULES2, owed 27 — "role checks outside feats and paths"): ONE reading of a role prerequisite, for every
 * place the prerequisite reader meets one.
 *
 * The data writes a role three ways: "Defender role" (feats, paragon paths, epic destinies, Unyielding Sentinel's
 * features), "Any defender class" (Ceaseless Guardian and its features — a class whose role is defender), and as an
 * OR branch ("Drow, any martial class or defender role" — Melee-Magthere Champion). Before, only the first form at
 * the top level was read; "Any defender class" fell through to the class-name reader and an OR branch with a role was
 * never checkable. All three now read `ctx.classRole`, which the client sends as every granted role and the server
 * widens with the roles of the classes a multiclass feat makes the character a member of (foldMulticlassRoles —
 * the Player's Strategy Guide Multiclass and Hybrid FAQ, 0.8.349).
 */

export type RoleVerdict = 'met' | 'unmet' | 'unknown';

const ROLE_CLAUSE = /^(?:an?\s+)?(defender|leader|striker|controller)\s+role$/;
const ROLE_CLASS_CLAUSE = /^(?:any|an?)\s+(defender|leader|striker|controller)\s+class$/;

/** The role a clause names, or null when the clause is not a role prerequisite. `clause` is lowercased + trimmed. */
export function roleNamedBy(clause: string): string | null {
  const m = ROLE_CLAUSE.exec(clause) ?? ROLE_CLASS_CLAUSE.exec(clause);
  return m ? m[1] : null;
}

/**
 * Judge a role clause against the build's roles (comma-joined, as `BuildContext.classRole`). null = not a role
 * clause; 'unknown' = no role was sent (the clause stays advisory).
 */
export function judgeRoleClause(clause: string, classRole: string | null | undefined): RoleVerdict | null {
  const role = roleNamedBy(clause.trim().toLowerCase());
  if (!role) return null;
  if (!classRole || !classRole.trim()) return 'unknown';
  const roles = classRole.toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return roles.includes(role) ? 'met' : 'unmet';
}
