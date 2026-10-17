// Fictional repositories used ONLY by demo mode. None of these exist.
const iso = '2025-06-01T00:00:00Z';
const mk = (id, full_name, description, topics, language, stars) => ({
  id, full_name, name: full_name.split('/')[1], owner: { login: 'demo-org' }, html_url: `https://github.com/${full_name}`,
  description, language, topics, stargazers_count: stars, forks_count: Math.round(stars / 6), open_issues_count: 4, license: { spdx_id: 'MIT' },
  archived: false, fork: false, created_at: iso, updated_at: iso, pushed_at: iso, default_branch: 'main',
});
const REPOS = [
  mk(9001, 'demo-org/leafscan', 'Detect crop diseases from leaf photos with a lightweight CNN', ['agriculture', 'plant-disease', 'computer-vision'], 'Python', 1840),
  mk(9002, 'demo-org/farm-weather-alerts', 'Weather based risk alerts and spray timing for small farms', ['agriculture', 'weather', 'alerts'], 'TypeScript', 412),
  mk(9003, 'demo-org/agri-chatbot', 'Chatbot answering general farming questions', ['agriculture', 'chatbot'], 'Python', 230),
  mk(9004, 'demo-org/soil-notes', 'Notebook for logging soil test results', ['agriculture', 'soil'], 'JavaScript', 58),
  mk(9005, 'demo-org/plant-id-dataset', 'Curated image dataset of plant species', ['dataset', 'plants'], 'Jupyter Notebook', 970),
  mk(9006, 'demo-org/market-prices', 'Daily crop market price tracker', ['agriculture', 'prices'], 'Go', 120),
];
const READMES = {
  'demo-org/leafscan': `# LeafScan\n\nLeafScan detects crop diseases from leaf photos using a lightweight convolutional network.\n\n## Features\n\n- Leaf image disease classification for 14 crops\n- Confidence scores with the top three likely diseases\n- Exports results as CSV for extension workers\n\n## Roadmap\n\n- TODO: offline inference on low-end phones\n- Planned: treatment suggestions\n`,
  'demo-org/farm-weather-alerts': `# Farm Weather Alerts\n\nSends weather based risk alerts to farmers by SMS when humidity and temperature favour fungal disease.\n\n## Features\n\n- Weather based risk alerts by SMS\n- Spray timing windows for the next five days\n- Works with any public forecast API\n`,
  'demo-org/agri-chatbot': `# Agri Chatbot\n\nA chatbot that answers general farming questions using a language model.\n\n- Answers questions about planting calendars\n- Multi-language replies\n`,
  'demo-org/soil-notes': `# Soil Notes\n\nA small notebook app to record soil test results over time.\n\n- Store pH and nutrient readings\n- Plot trends per field\n`,
  'demo-org/plant-id-dataset': `# Plant ID Dataset\n\nA curated, labelled image dataset of common plant species for training classifiers.\n\n- 40,000 images across 120 species\n- Train/validation splits included\n`,
  'demo-org/market-prices': `# Market Prices\n\nTracks daily crop prices from public market feeds.\n\n- Price history charts\n- Email digest\n`,
};
const rate = (resource, limit, remaining) => ({ 'x-ratelimit-limit': String(limit), 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600), 'x-ratelimit-resource': resource });

/** A fetch that behaves like the GitHub API for the fictional repos above. */
export function fakeGithubFetch() {
  return async (url) => {
    const u = new URL(String(url));
    const json = (body, headers = {}, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
    if (u.pathname === '/search/repositories') return json({ total_count: REPOS.length, incomplete_results: false, items: REPOS }, rate('search', 30, 29));
    const readme = /^\/repos\/(demo-org\/[^/]+)\/readme$/.exec(u.pathname);
    if (readme) return READMES[readme[1]] ? new Response(READMES[readme[1]], { status: 200, headers: rate('core', 5000, 4999) }) : json({ message: 'Not Found' }, rate('core', 5000, 4999), 404);
    const repo = /^\/repos\/(demo-org\/[^/]+)$/.exec(u.pathname);
    if (repo) { const r = REPOS.find((x) => x.full_name === repo[1]); return r ? json(r, rate('core', 5000, 4998)) : json({ message: 'Not Found' }, rate('core', 5000, 4998), 404); }
    if (u.pathname === '/rate_limit') return json({ resources: { core: { limit: 5000, remaining: 4999, reset: Math.floor(Date.now() / 1000) + 3600 }, search: { limit: 30, remaining: 29, reset: Math.floor(Date.now() / 1000) + 60 } } });
    return json({ message: 'Not Found' }, rate('core', 5000, 4998), 404);
  };
}
