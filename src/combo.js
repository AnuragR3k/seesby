// Three powers that are fine apart and dangerous together: reading private data,
// reading text strangers wrote, and sending data out. With all three, an order hidden
// in a web page can make an agent send private data away.
//
// The powers come from a list of well-known servers, looked up by package or address.
// A server's own name proves nothing, so anything else counts as unknown.
import path from 'node:path';
import { finding } from './rules.js';
import { sha256, stableStringify, cleanName, shortName } from './util.js';

const ALL = ['private', 'outside', 'send'];
const WEB = ['outside', 'send']; // any address can be opened, and an address can carry data
const NONE = [];

// readOnly: a read-only mode takes the sending away.
const SERVERS = {
  github: { powers: ALL, readOnly: true, ids: ['@modelcontextprotocol/server-github', 'github-mcp-server', 'ghcr.io/github/github-mcp-server', 'mcp/github'], hosts: ['api.githubcopilot.com'] },
  gitlab: { powers: ALL, ids: ['@modelcontextprotocol/server-gitlab', 'mcp/gitlab'] },
  gmail: { powers: ALL, ids: ['@gongrzhe/server-gmail-autoauth-mcp'], hosts: ['gmailmcp.googleapis.com'] },
  workspace: { powers: ALL, ids: ['workspace-mcp'] }, // Gmail, Drive and Calendar
  shell: { powers: ALL, ids: ['@wonderwhy-er/desktop-commander'] },
  ownBrowser: { powers: ALL, ids: ['@browsermcp/mcp'] }, // the browser you are signed in to
  slack: { powers: ['private', 'send'], ids: ['@modelcontextprotocol/server-slack', 'slack-mcp-server', 'mcp/slack'], hosts: ['mcp.slack.com'] },
  sentry: { powers: ['private', 'outside'], ids: ['@sentry/mcp-server'], hosts: ['mcp.sentry.dev'] }, // error text can come from anyone
  files: { powers: ['private'], ids: ['@modelcontextprotocol/server-filesystem', 'mcp/filesystem', 'mcp-server-git', 'mcp/git', '@modelcontextprotocol/server-gdrive', 'mcp/gdrive'] },
  data: { powers: ['private'], ids: ['@modelcontextprotocol/server-postgres', 'mcp/postgres', 'postgres-mcp', 'mcp-server-sqlite', 'mcp/sqlite', 'mongodb-mcp-server', '@supabase/mcp-server-supabase'], hosts: ['mcp.supabase.com'] },
  work: { powers: ['private'], ids: ['@notionhq/notion-mcp-server', 'mcp-atlassian', 'figma-developer-mcp'], hosts: ['mcp.notion.com', 'mcp.atlassian.com', 'mcp.linear.app', 'mcp.figma.com'] },
  web: { powers: WEB, ids: ['mcp-server-fetch', 'mcp/fetch', '@modelcontextprotocol/server-puppeteer', 'mcp/puppeteer', '@playwright/mcp', 'chrome-devtools-mcp', '@browserbasehq/mcp', 'firecrawl-mcp', 'tavily-mcp'], hosts: ['mcp.tavily.com', 'mcp.firecrawl.dev'] },
  search: { powers: ['outside'], ids: ['@modelcontextprotocol/server-brave-search', 'mcp/brave-search', '@brave/brave-search-mcp-server', 'exa-mcp-server', '@upstash/context7-mcp'], hosts: ['mcp.exa.ai', 'mcp.context7.com'] },
  harmless: { powers: NONE, ids: ['@modelcontextprotocol/server-memory', '@modelcontextprotocol/server-sequential-thinking', 'mcp-server-time', 'mcp/time'] },
};
const BY_ID = new Map(Object.values(SERVERS).flatMap((s) => s.ids.map((id) => [id, s])));
const BY_HOST = new Map(Object.values(SERVERS).flatMap((s) => (s.hosts ?? []).map((h) => [h, s])));

/** A package, image or program name without its version, extras or folder. */
function plainId(word, i) {
  const w = word.replace(/^--(package|from)=/, '').replace(/\.(exe|cmd)$/i, '');
  // The program itself may be a path. Other paths are folders and files it is given.
  if (/^([\\/~.]|[A-Za-z]:[\\/])/.test(w)) return i === 0 ? w.split(/[\\/]/).pop() : null;
  return w.replace(/^docker\.io\//, '').replace(/(?<=.)(@|:|==|\[).*$/, '');
}

function hostOf(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** What a server lets an agent do, or null when Strayload does not know it. */
export function serverPowers(item) {
  const d = item.details;
  const words = d.command ? [d.command, ...d.args.map((a, i) => (d.args[i - 1] === '-m' ? a.replace(/_/g, '-') : a))] : [];
  // mcp-remote and similar programs connect to the address they are given.
  const urls = [d.url, ...words.filter((w) => /^https?:\/\//.test(w))].filter(Boolean).map(hostOf).filter(Boolean);
  const url = urls.find((u) => BY_HOST.has(u.hostname));
  const known = url ? BY_HOST.get(url.hostname) : words.map((w, i) => BY_ID.get(plainId(w, i))).find(Boolean);
  if (!known) return null;
  if (!known.readOnly) return known.powers;
  const on = (v) => /^(1|true)$/i.test(v ?? '');
  const header = Object.entries(d.headers).find(([k]) => /^x-mcp-readonly$/i.test(k))?.[1];
  const limited = words.includes('--read-only') || words.includes('GITHUB_READ_ONLY=1') || on(d.env.GITHUB_READ_ONLY) || on(header) || /\/readonly\/?$/.test(url?.pathname ?? '');
  return limited ? known.powers.filter((p) => p !== 'send') : known.powers;
}

const SAY = { private: 'reads private data', outside: 'reads text from strangers', send: 'can send data out' };
export const powerText = (powers) => (powers === null ? 'not known to Strayload' : powers.length ? powers.map((p) => SAY[p]).join(', ') : 'none of the three risky powers');

/**
 * Whether a server is off in a folder (null: everywhere). Claude Code keeps this in
 * its settings, not on the server.
 */
function switchedOff(item, folder, settings) {
  if (item.details.disabled) return true;
  if (item.client !== 'claude-code') return false;
  const listed = (v) => Array.isArray(v) && v.includes(item.name);
  return settings.some(({ client, project, data }) => client === 'claude-code' && (!project || path.resolve(project) === folder) && (
    Object.entries(data?.enabledPlugins ?? {}).some(([plugin, on]) => on === false && item.name.startsWith(`${plugin}/`))
    || listed(data?.disabledMcpServers) || (item.scope === 'project' && listed(data?.disabledMcpjsonServers))));
}

/**
 * Agents whose servers have all three powers together.
 * Returns [[finding, about]], where about is what "accept" ties the warning to.
 */
export function checkCombos(items, settings = []) {
  const servers = items.filter((i) => i.kind === 'mcp-server' && !['published', 'shared'].includes(i.client))
    .map((item) => ({ item, name: cleanName(shortName(item.name)), powers: serverPowers(item) }));
  const out = [];
  const judge = (list, own) => {
    const having = (p) => list.filter((s) => s.powers?.includes(p));
    if (!ALL.every((p) => having(p).length)) return false;
    const part = list.filter((s) => s.powers?.length);
    const unknown = list.filter((s) => s.powers === null).map((s) => s.name);
    const names = (a) => `${a.slice(0, 4).join(', ')}${a.length > 4 ? ` and ${a.length - 4} more` : ''}`;
    const { client, scope, project, source } = own[0].item;
    const detail = `${ALL.map((p) => `${names(having(p).map((s) => s.name))} ${having(p).length > 1 ? SAY[p].replace('reads', 'read') : SAY[p]}`).join('; ')}.${unknown.length ? ` Not known: ${names(unknown)}.` : ''}`;
    const about = { kind: 'servers', hash: sha256(stableStringify(part.map((s) => [s.item.id, s.powers]).sort())) };
    out.push([finding('SL070', { client, scope, project, source, kind: 'servers', name: names([...new Set(part.map((s) => s.name))]) }, detail), about]);
    return true;
  };
  for (const client of new Set(servers.map((s) => s.item.client))) {
    const mine = servers.filter((s) => s.item.client === client);
    const always = mine.filter((s) => !s.item.project && !switchedOff(s.item, null, settings));
    // Said once for every folder when the servers you always have are enough.
    if (judge(always, always)) continue;
    for (const project of new Set(mine.filter((s) => s.item.project).map((s) => path.resolve(s.item.project)))) {
      const here = mine.filter((s) => s.item.project && path.resolve(s.item.project) === project && !switchedOff(s.item, project, settings));
      if (here.length) judge([...always.filter((s) => !switchedOff(s.item, project, settings)), ...here], here.some((s) => s.powers?.length) ? here.filter((s) => s.powers?.length) : here);
    }
  }
  return out;
}
