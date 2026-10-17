// DEMO MODE (DEMO_MODE=true): the whole app runs without network access or API keys.
// GitHub and the language models are replaced by canned, clearly fictional data and the UI labels every result "demo data".
// It exists so the interface can be shown and tested offline. It makes no claim about any real repository.
import { fakeGithubFetch } from './demoData.js';

const STOP = new Set('with from that this have their which into when your using used also more than each other about they them these those will would could should'.split(' '));
const words = (t) => (String(t).toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((w) => !STOP.has(w));
const LEVEL_BY_REPO = { 'demo-org/leafscan': 'high', 'demo-org/farm-weather-alerts': 'moderate' };

function parseEvidence(user) {
  const out = [];
  for (const m of user.matchAll(/<untrusted_data id="(E\d+)"[^>]*>\n([\s\S]*?)\n<\/untrusted_data>/g)) out.push({ id: m[1], text: m[2] });
  return out;
}
const sentenceWith = (text, w) => {
  const parts = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.replace(/^[-*#\s]+/, '').trim()).filter((s) => s.length >= 12);
  return parts.find((s) => s.toLowerCase().includes(w)) ?? null;
};

function demoComparison(user) {
  const repo = /Existing repository: (\S+)/.exec(user)?.[1] ?? '';
  const ev = parseEvidence(user);
  const readme = ev.find((e) => e.id !== 'E0') ?? ev[0];
  const level = LEVEL_BY_REPO[repo] ?? 'low';
  const feats = [...user.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]);
  const quote = readme ? (sentenceWith(readme.text, words(readme.text)[0] ?? '') ?? readme.text.slice(0, 100)).slice(0, 140) : '';
  const ref = readme ? [{ id: readme.id, quote }] : [];
  const dim = (l, reason) => ({ level: l, reason, evidence: l === 'low' ? [] : ref });
  const features = feats.map((feature) => {
    for (const w of words(feature)) {
      for (const e of ev) {
        const s = sentenceWith(e.text, w);
        if (s && level !== 'low') return { feature, status: 'both', implementation: /^(todo|planned|roadmap)/i.test(s) ? 'planned' : 'documented', note: `Matched on "${w}".`, evidence: [{ id: e.id, quote: s.slice(0, 140) }] };
      }
    }
    return { feature, status: 'only_mine', implementation: 'unknown', note: 'Not shown in the evidence retrieved.', evidence: [] };
  });
  const bullet = readme?.text.split('\n').map((l) => l.trim()).filter((l) => /^[-*] /.test(l)).map((l) => l.replace(/^[-*] /, ''))[1];
  return {
    dimensions: {
      problem: dim(level, 'Addresses a closely related problem (demo).'),
      targetUsers: dim(level === 'high' ? 'moderate' : level, 'Audience overlaps (demo).'),
      features: dim(level, 'Some listed capabilities overlap (demo).'),
      technicalApproach: dim(level === 'low' ? 'low' : 'moderate', 'Similar kind of technique (demo).'),
      overall: dim(level, 'Overall similarity (demo).'),
    },
    features,
    theirFeatures: bullet && readme ? [{ feature: bullet.slice(0, 120), implementation: 'documented', evidence: [{ id: readme.id, quote: bullet.slice(0, 140) }] }] : [],
    summary: `Demo summary for ${repo}: ${level} overall similarity.`,
  };
}

function demoGaps(user) {
  const ids = [...user.matchAll(/^(g\d+) \[/gm)].map((m) => m[1]);
  return {
    gaps: ids.map((id, i) => ({
      id,
      whyItMatters: 'Demo rationale: closing this gap would make the project easier to explain and harder to confuse with existing tools.',
      improvement: 'Demo proposal: build this as a small, testable module first and validate it with two or three real users.',
      impact: [4, 3, 5, 2, 3][i % 5], effort: [2, 3, 4, 1, 2][i % 5], feasibility: [5, 4, 3, 5, 4][i % 5], risks: ['Needs real user feedback to confirm demand (demo).'],
    })),
    newGaps: [],
  };
}

function demoBlueprint(user) {
  const name = /Name: (.+)/.exec(user)?.[1] ?? 'the project';
  return {
    refinedProblem: `Demo: a sharper problem statement for ${name}, focused on the underserved case the comparison highlighted.`,
    targetAudience: 'Demo: one specific audience segment rather than "everyone".',
    valueProposition: 'Demo: does the one thing existing tools skip, with evidence the user can inspect.',
    differentiators: ['Open-space capability from the gap map', 'Explains its own evidence'],
    mvpScope: ['Input form', 'One end-to-end flow', 'Evidence view'],
    architecture: { components: ['Web UI', 'API', 'Local database'], notes: 'Keep everything runnable on one laptop.' },
    dataSources: ['Public GitHub metadata and READMEs'],
    milestones: [{ name: 'Walking skeleton', deliverable: 'End-to-end happy path' }, { name: 'Differentiator', deliverable: 'The top-ranked gap, demonstrable' }, { name: 'Polish and demo', deliverable: 'Rehearsed 3-minute demo' }],
    risks: ['Scope creep', 'Free-tier limits'], successMetrics: ['A new user completes an analysis in under 3 minutes'], postponed: ['Accounts and sharing'],
  };
}

export function createDemoRouter(realRouter) {
  return {
    describe: () => realRouter.describe(),
    ping: (...a) => realRouter.ping(...a),
    async run(req) {
      const base = { provider: 'demo', model: 'canned', cached: false, fallbackUsed: false, paid: false };
      const user = req.user ?? '';
      switch (req.task) {
        case 'query_planning': return { ...base, data: { queries: [] } };
        case 'repo_comparison': return { ...base, data: demoComparison(user) };
        case 'validation': {
          const repo = /Existing repository: (\S+)/.exec(user)?.[1] ?? '';
          const first = LEVEL_BY_REPO[repo] ?? 'low';
          const second = repo === 'demo-org/leafscan' ? 'moderate' : first; // one deliberate disagreement so the UI path is exercised
          return { ...base, provider: 'demo-validator', data: { dimensions: { problem: first, targetUsers: first, features: first, technicalApproach: first, overall: second } } };
        }
        case 'final_report': return { ...base, data: req.system.includes('"newGaps"') ? demoGaps(user) : demoBlueprint(user) };
        case 'chat': {
          // Markdown-rich on purpose, so the answer renderer (headings, nested lists, table, code) can be checked offline.
          const content = [
            '**Demo answer** (simulated reply): build the top-ranked gap on the Innovation gaps tab first, and narrow the audience to one segment.',
            '',
            '### Evidence and reasoning',
            '- **Verified:** `demo-org/leafscan` already documents leaf image classification.',
            '  - Its README quote is shown on the Evidence tab.',
            '  - The overlap matrix marks that feature as *shared*.',
            '- **Inference:** competing on classification alone would be hard.',
            '- **Recommendation:** lead with the open-space capability instead.',
            '',
            '### Implementation steps',
            '1. Add a local cache so results work offline.',
            '2. Expose it behind one endpoint, for example `GET /api/alerts`.',
            '3. Test with two or three real users before adding more.',
            '',
            '| Option | Impact | Effort |',
            '|---|---|---|',
            '| Top gap first | 4 | 2 |',
            '| Classification accuracy | 3 | 4 |',
            '',
            '```js',
            "const cacheKey = `alerts:${region}`;",
            '```',
            '',
            '**Success criteria:** a new user gets a useful alert with no network in under a minute.',
          ].join('\n');
          if (req.onDelta) {
            // Stream word by word so the streaming UI can be shown offline.
            for (const piece of content.match(/\S+\s*/g)) {
              if (req.signal?.aborted) break;
              req.onDelta(piece);
              await new Promise((r) => setTimeout(r, 25));
            }
          }
          return { ...base, content };
        }
        default: return { ...base, data: {} };
      }
    },
  };
}

export { fakeGithubFetch };
export const DEMO_EXAMPLE = {
  name: 'CropGuard',
  description: 'A mobile-friendly tool that detects crop diseases from leaf photos and recommends local treatments for farmers.',
  problem: 'Smallholder farmers often identify plant diseases too late, losing yield.',
  targetUsers: 'Smallholder farmers and agricultural extension workers',
  features: ['Leaf image disease classification', 'Weather based risk alerts', 'Offline mode for low connectivity', 'Local treatment recommendations'],
  techStack: ['python', 'react'],
};
