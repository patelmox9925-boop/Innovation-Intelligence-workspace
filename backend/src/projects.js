import crypto from 'node:crypto';
import { z } from 'zod';

const text = (max) => z.string().trim().max(max).optional();
const list = (maxItems, maxLen) =>
  z
    .union([z.array(z.string().trim().max(maxLen)).max(maxItems), z.string().trim().max(maxItems * maxLen)])
    .optional()
    .transform((v) => {
      if (v === undefined) return [];
      const items = Array.isArray(v) ? v : v.split(/\r?\n|;/);
      return items.map((s) => s.trim()).filter(Boolean).slice(0, maxItems);
    });

/** The user's project idea. Only a loose minimum is enforced: free-form text is welcome. */
export const ProjectInputSchema = z
  .object({
    name: text(200),
    description: text(8000),
    problem: text(3000),
    targetUsers: text(1000),
    features: list(30, 300),
    techStack: list(20, 80),
    repoUrl: text(300),
  })
  .refine(
    (p) => [p.name, p.description, p.problem, ...p.features].filter(Boolean).join(' ').length >= 20,
    { message: 'Describe your idea in at least a sentence or two (20+ characters across name, description, problem or features).' },
  );

export class ProjectStore {
  constructor(db, { now = () => Date.now() } = {}) {
    this.now = now;
    this.insert = db.prepare('INSERT INTO projects (id, name, input, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
    this.update = db.prepare('UPDATE projects SET name = ?, input = ?, updated_at = ? WHERE id = ?');
    this.select = db.prepare('SELECT id, name, input, created_at, updated_at FROM projects WHERE id = ?');
  }

  /** Persist the user's input BEFORE any external call, so a failure never loses it. */
  save(input, id) {
    const t = this.now();
    if (id && this.select.get(id)) {
      this.update.run(input.name ?? null, JSON.stringify(input), t, id);
      return id;
    }
    const newId = crypto.randomUUID();
    this.insert.run(newId, input.name ?? null, JSON.stringify(input), t, t);
    return newId;
  }

  get(id) {
    const row = this.select.get(id);
    if (!row) return null;
    return { id: row.id, name: row.name, input: JSON.parse(row.input), createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString() };
  }
}
