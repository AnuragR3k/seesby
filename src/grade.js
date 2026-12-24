// The grade of a scan, from A to F. It only sums up the findings, so it knows no more than they do.
import { groupByRule } from './report.js';

// What a kind of problem costs: the first place it is found, each other place, and at most.
const COST = { critical: [60, 10, 100], high: [20, 5, 35], medium: [6, 1, 10], low: [1, 0.25, 2] };
// The best score that is left with a problem of this level: F, C and B. An A has none of them.
const BEST = { critical: 40, high: 79, medium: 89 };
const LETTERS = [['A', 90], ['B', 80], ['C', 70], ['D', 60], ['F', 0]];

const cost = ({ severity, list }) => {
  const [first, more, most] = COST[severity] ?? [0, 0, 0];
  return Math.min(first + more * (list.length - 1), most);
};

function rate(groups) {
  // An F is for something serious, however long the list of smaller things is.
  const least = groups.some((g) => g.severity === 'critical' || g.severity === 'high') ? 0 : 60;
  const left = 100 - groups.reduce((n, g) => n + cost(g), 0);
  const score = Math.max(least, Math.floor(Math.min(left, ...groups.map((g) => BEST[g.severity] ?? 100))));
  return { letter: LETTERS.find(([, from]) => score >= from)[0], score };
}

export const aLetter = (l) => `${l === 'A' ? 'an' : 'a'} ${l}`; // no F: a next grade is never one

/**
 * Returns { letter, score, next: { letter, fix: titles } } or null when there is nothing to grade.
 * next is the shortest way to a better letter, the worst problem first, and null for an A.
 */
export function gradeOf({ items, findings }) {
  if (!items.length && !findings.length) return null;
  const now = rate(groupByRule(findings));
  let rest = groupByRule(findings).filter((g) => cost(g));
  const fix = [];
  while (now.letter !== 'A' && rest.length) {
    // groupByRule has the worst level first. Within it, what costs most brings most.
    const worst = rest.filter((g) => g.severity === rest[0].severity).reduce((a, b) => (cost(b) > cost(a) ? b : a));
    rest = rest.filter((g) => g !== worst);
    fix.push(worst.title);
    const { letter } = rate(rest);
    if (letter !== now.letter) return { ...now, next: { letter, fix } };
  }
  return { ...now, next: null };
}
