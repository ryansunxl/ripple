/** Wires the production adapters, plus the verdict secret, web trigger URL and rule download. */

import { getAppContext, webTrigger } from '@forge/api';
import { kvs } from '@forge/kvs';
import type { Services } from '../services/ports';
import { ForgeJira } from './jira';
import { KvsStore } from './store';

export const VERDICT_WEBTRIGGER_KEY = 'ripple-verdict';
const SECRET_KEY = 'verdict-secret';
const RULE_DOWNLOAD_KEY = 'rule-download';
/** How long a rule download link works. */
export const RULE_DOWNLOAD_MINUTES = 10;

export function appServices(): Services {
  return {
    jira: new ForgeJira('app'),
    store: new KvsStore(),
    clock: { now: () => new Date() },
    ids: { next: () => globalThis.crypto.randomUUID() },
    log: (message, extra) => console.log(`[ripple] ${message}`, extra === undefined ? '' : JSON.stringify(extra)),
  };
}

export function userJira(): ForgeJira {
  return new ForgeJira('user');
}

function randomSecret(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function getVerdictSecret(): Promise<string | undefined> {
  return kvs.getSecret<string>(SECRET_KEY);
}

export async function getOrCreateVerdictSecret(): Promise<string> {
  const existing = await getVerdictSecret();
  if (existing) return existing;
  const secret = randomSecret();
  await kvs.setSecret(SECRET_KEY, secret);
  return secret;
}

export async function rotateVerdictSecret(): Promise<string> {
  const secret = randomSecret();
  await kvs.setSecret(SECRET_KEY, secret);
  return secret;
}

export async function verdictUrl(): Promise<string> {
  return webTrigger.getUrl(VERDICT_WEBTRIGGER_KEY);
}

/** Constant-time string comparison for the shared secret. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The ids Forge ARIs are built from, for filling the rule template. */
export function appIdentity(): { appId: string; environmentId: string; installationId: string } {
  const ctx = getAppContext();
  return {
    appId: ctx.appAri.appId,
    environmentId: ctx.environmentAri.environmentId,
    installationId: ctx.installationAri.installationId,
  };
}

interface RuleDownload {
  token: string;
  json: string;
  expiresAt: number;
}

/**
 * Keeps one filled-in rule file (it holds the verdict secret) behind a random
 * token for RULE_DOWNLOAD_MINUTES. A new download replaces the previous one.
 */
export async function saveRuleDownload(json: string, now: number): Promise<string> {
  const token = randomSecret();
  await kvs.setSecret<RuleDownload>(RULE_DOWNLOAD_KEY, { token, json, expiresAt: now + RULE_DOWNLOAD_MINUTES * 60_000 });
  return token;
}

/** The rule file for a download token, or undefined if the token is wrong or expired. */
export async function getRuleDownload(token: string, now: number): Promise<string | undefined> {
  const saved = await kvs.getSecret<RuleDownload>(RULE_DOWNLOAD_KEY);
  if (!saved || !token || !safeEqual(token, saved.token)) return undefined;
  if (now > saved.expiresAt) {
    await kvs.deleteSecret(RULE_DOWNLOAD_KEY);
    return undefined;
  }
  return saved.json;
}
