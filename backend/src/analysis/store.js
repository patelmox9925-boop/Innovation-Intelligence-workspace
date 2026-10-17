import crypto from 'node:crypto';

export const STAGES = ['discovery', 'ranking', 'comparison', 'assessment', 'gaps'];

/** Analyses are persisted after every stage so a refresh, crash or restart never loses finished work. */
export class AnalysisStore {
  constructor(db, { now = () => Date.now() } = {}) {
    this.now = now;
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS analyses (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_analyses_project ON analyses(project_id, created_at)');
    db.exec(`CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, analysis_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, meta TEXT, created_at INTEGER NOT NULL)`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_chat_analysis ON chat_messages(analysis_id, id)');
    this.chatIns = db.prepare('INSERT INTO chat_messages (analysis_id, role, content, meta, created_at) VALUES (?,?,?,?,?)');
    this.chatSel = db.prepare('SELECT id, role, content, meta, created_at FROM chat_messages WHERE analysis_id = ? ORDER BY id ASC LIMIT 200');
    this.ins = db.prepare('INSERT INTO analyses (id, project_id, status, data, created_at, updated_at) VALUES (?,?,?,?,?,?)');
    this.upd = db.prepare('UPDATE analyses SET status = ?, data = ?, updated_at = ? WHERE id = ?');
    this.sel = db.prepare('SELECT * FROM analyses WHERE id = ?');
    this.list = db.prepare('SELECT id, project_id, status, created_at, updated_at FROM analyses WHERE project_id = ? ORDER BY created_at DESC LIMIT 20');
  }

  create(projectId, options) {
    const id = crypto.randomUUID();
    const t = this.now();
    const data = { options, stages: STAGES.map((s) => ({ id: s, status: 'pending' })), error: null };
    this.ins.run(id, projectId, 'running', JSON.stringify(data), t, t);
    return id;
  }

  get(id) {
    const r = this.sel.get(id);
    if (!r) return null;
    return { id: r.id, projectId: r.project_id, status: r.status, createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(), ...JSON.parse(r.data) };
  }

  /** Merge a patch into the stored document and optionally change status. */
  patch(id, patch, status) {
    const cur = this.get(id);
    if (!cur) return null;
    const { id: _i, projectId: _p, status: oldStatus, createdAt: _c, updatedAt: _u, ...data } = cur;
    const next = { ...data, ...patch };
    this.upd.run(status ?? oldStatus, JSON.stringify(next), this.now(), id);
    return this.get(id);
  }

  setStage(id, stageId, update) {
    const cur = this.get(id);
    if (!cur) return;
    const stages = cur.stages.map((s) => (s.id === stageId ? { ...s, ...update } : s));
    this.patch(id, { stages });
  }

  addChat(analysisId, role, content, meta) {
    this.chatIns.run(analysisId, role, content, meta ? JSON.stringify(meta) : null, this.now());
  }

  chat(analysisId) {
    return this.chatSel.all(analysisId).map((r) => ({ id: r.id, role: r.role, content: r.content, meta: r.meta ? JSON.parse(r.meta) : null, createdAt: new Date(r.created_at).toISOString() }));
  }

  forProject(projectId) {
    return this.list.all(projectId).map((r) => ({ id: r.id, status: r.status, createdAt: new Date(r.created_at).toISOString() }));
  }

  /** On startup, anything still "running" belongs to a process that no longer exists. */
  markInterrupted() {
    const rows = this.db.prepare("SELECT id FROM analyses WHERE status = 'running'").all();
    for (const { id } of rows) this.patch(id, { error: { code: 'interrupted', message: 'The server restarted while this analysis was running. Start it again; cached results make this cheap.' } }, 'failed');
    return rows.length;
  }
}
