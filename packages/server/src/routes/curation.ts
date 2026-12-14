/**
 * Curation review queue API — read-only endpoints for
 * inspecting curation patches and pattern status.
 */

import type { FastifyInstance } from 'fastify';
import { getPool } from '../db.js';

export async function curationRoutes(app: FastifyInstance): Promise<void> {

  // Summary: patch counts by status and pattern
  app.get('/api/curation/summary', async () => {
    const pool = getPool();
    const [statusRows, patternRows] = await Promise.all([
      pool.query('SELECT status, COUNT(*)::int as count FROM curation_patches GROUP BY status ORDER BY status'),
      pool.query('SELECT id, description, affected_field, confidence, entry_count FROM curation_patterns ORDER BY entry_count DESC'),
    ]);
    return {
      patchesByStatus: Object.fromEntries(statusRows.rows.map(r => [r.status, r.count])),
      patterns: patternRows.rows,
    };
  });

  // List patches, optionally filtered
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/curation/patches',
    async (req) => {
      const q = req.query;
      const conds: string[] = [];
      const vals: unknown[] = [];
      let idx = 1;

      if (q.status) { conds.push(`p.status = $${idx}`); vals.push(q.status); idx++; }
      if (q.pattern_id) { conds.push(`p.pattern_id = $${idx}`); vals.push(q.pattern_id); idx++; }
      if (q.category) { conds.push(`p.category = $${idx}`); vals.push(q.category); idx++; }
      if (q.field) { conds.push(`p.field = $${idx}`); vals.push(q.field); idx++; }

      const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
      const limit = Math.min(parseInt(q.limit || '50', 10), 200);

      const { rows } = await getPool().query(
        `SELECT p.id, p.entry_id, p.internal_id, p.category, p.field,
           p.original_value, p.patched_value, p.reason, p.confidence,
           p.patch_type, p.pattern_id, p.source_system, p.status,
           p.created_at, p.applied_at,
           e.name as entry_name
         FROM curation_patches p
         LEFT JOIN entries e ON e.id = p.entry_id
         ${where}
         ORDER BY p.created_at DESC
         LIMIT $${idx}`,
        [...vals, limit],
      );
      return { patches: rows, count: rows.length };
    },
  );

  // List flagged entries by pattern (entries matching a pattern but not yet patched)
  app.get<{ Params: { patternId: string } }>(
    '/api/curation/pattern/:patternId',
    async (req) => {
      const { patternId } = req.params;

      // Get the pattern
      const { rows: patternRows } = await getPool().query(
        'SELECT * FROM curation_patterns WHERE id = $1', [patternId],
      );
      if (patternRows.length === 0) return { error: 'Pattern not found' };

      // Get patches for this pattern
      const { rows: patches } = await getPool().query(
        `SELECT p.id, p.entry_id, p.internal_id, p.field, p.original_value,
           p.patched_value, p.reason, p.status, e.name as entry_name
         FROM curation_patches p
         LEFT JOIN entries e ON e.id = p.entry_id
         WHERE p.pattern_id = $1
         ORDER BY e.name
         LIMIT 100`,
        [patternId],
      );

      return {
        pattern: patternRows[0],
        patches,
        count: patches.length,
      };
    },
  );

  // Inspect a single entry's curation state
  app.get<{ Params: { id: string } }>(
    '/api/curation/entry/:id',
    async (req) => {
      const { id } = req.params;
      const { rows: patches } = await getPool().query(
        `SELECT id, field, original_value, patched_value, reason, confidence,
           patch_type, pattern_id, status, created_at, applied_at
         FROM curation_patches WHERE entry_id = $1
         ORDER BY field, created_at`,
        [id],
      );
      return { entryId: id, patches };
    },
  );
}
