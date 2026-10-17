import { ValidationError } from '../errors.js';

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Accept only public GitHub repository URLs (https://github.com/owner/repo[.git][/tree/...]).
 * Rejects other hosts, credentials, ports, and path tricks. Never fetches anything itself.
 */
export function parseGitHubRepoUrl(input) {
  if (typeof input !== 'string' || !input.trim()) throw new ValidationError('Repository URL is empty.');
  const raw = input.trim();
  if (raw.length > 300) throw new ValidationError('Repository URL is too long.');

  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new ValidationError('That does not look like a valid URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ValidationError('Only http(s) GitHub URLs are supported.');
  if (url.username || url.password) throw new ValidationError('URLs with credentials are not allowed.');
  if (url.port) throw new ValidationError('URLs with a custom port are not allowed.');
  const host = url.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    throw new ValidationError('Only public github.com repository URLs are supported.');
  }

  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length < 2) throw new ValidationError('Use the form https://github.com/owner/repository.');
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || repo === '.' || repo === '..') {
    throw new ValidationError('Owner or repository name contains unsupported characters.');
  }
  return { owner, repo, fullName: `${owner}/${repo}`, canonicalUrl: `https://github.com/${owner}/${repo}` };
}
