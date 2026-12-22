import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DatePicker,
  Em,
  Heading,
  Inline,
  Label,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import { rovo } from '@forge/bridge';
import {
  ALERT_LABEL,
  call,
  errorText,
  inDays,
  REASON_LABEL,
  slackText,
  STATUS_APPEARANCE,
  STATUS_LABEL,
} from './api';

/* ---------- Types mirroring the getPanel resolver ---------- */

interface EvaluationView {
  status: keyof typeof STATUS_APPEARANCE;
  forecast?: string | null;
  slackDays?: number | null;
  reasons?: string[];
  maturity?: { total: number; scheduled: number; estimated: number; done: number };
}
interface DependencyView {
  id: string;
  mine: boolean;
  scopeLabel: string;
  needBy: string;
  need: string;
  program: string | null;
  evaluation: EvaluationView | null;
}
interface AlertView {
  id: string;
  type: string;
  createdAt: string;
  summary: string;
  reason?: string | null;
  quote?: string | null;
  upstreamKey: string | null;
  feedback: 'up' | 'down' | null;
}
interface DependentView {
  dependencyId: string;
  downstreamKey: string;
  needBy: string;
  need: string;
  status: keyof typeof STATUS_APPEARANCE;
  slackDays: number | null;
}
interface Panel {
  issueKey: string;
  aiConnected: boolean;
  agent: { key: string; name: string };
  dependencies: DependencyView[];
  alerts: AlertView[];
  dependents: DependentView[];
  restrictedDependents: number;
}
interface Candidate {
  key: string;
  summary: string;
  score: number;
  signals: string[];
}

const SCOPE_OPTIONS = [
  { label: 'Epic and its children', value: 'epic' },
  { label: 'Single work item', value: 'issue' },
  { label: 'JQL filter', value: 'jql' },
];

/* ---------- Follow form ---------- */

interface FollowDraft {
  scopeType: string;
  scopeValue: string;
  needBy: string;
  need: string;
  program: string;
  /** Set when the draft came from a suggestion: confirming also creates a Jira link. */
  linkKind?: 'relates' | 'blockedBy';
  /** The suggested item's summary, shown in the dialog so the user knows what they picked. */
  summary?: string;
}

const emptyDraft = (): FollowDraft => ({ scopeType: 'epic', scopeValue: '', needBy: inDays(30), need: '', program: '' });

const LINK_TEXT = { relates: 'relates to', blockedBy: 'is blocked by' } as const;

/**
 * Shown as a modal, not inline: it opens from the suggestion list at the bottom of the
 * panel, and an inline form at the top was off screen when the list was long.
 */
function FollowForm(props: { draft: FollowDraft; onCancel: () => void; onSaved: (draft: FollowDraft) => void }) {
  const [draft, setDraft] = useState(props.draft);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<FollowDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      if (draft.linkKind) {
        await call('confirmSuggestion', {
          upstreamKey: draft.scopeValue,
          kind: draft.linkKind,
          needBy: draft.needBy,
          need: draft.need,
        });
      } else {
        await call('follow', { ...draft });
      }
      props.onSaved(draft);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal onClose={props.onCancel}>
      <ModalHeader>
        <ModalTitle>{draft.linkKind ? `Follow ${draft.scopeValue}` : 'Follow upstream work'}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.100">
          {draft.linkKind && (
            <Text>
              {draft.summary && (
                <>
                  <Strong>{draft.scopeValue}</Strong> {draft.summary}.{' '}
                </>
              )}
              Creates a Jira link (this item {LINK_TEXT[draft.linkKind]} {draft.scopeValue}) and alerts you when {draft.scopeValue} changes.
            </Text>
          )}
          {!draft.linkKind && (
            <>
              <Label labelFor="scopeType">What to follow</Label>
              <Select
                inputId="scopeType"
                options={SCOPE_OPTIONS}
                value={SCOPE_OPTIONS.find((o) => o.value === draft.scopeType)}
                onChange={(o: { value: string }) => set({ scopeType: o.value })}
              />
              <Label labelFor="scopeValue">{draft.scopeType === 'jql' ? 'JQL' : 'Work item key'}</Label>
              <Textfield
                id="scopeValue"
                placeholder={draft.scopeType === 'jql' ? 'project = FUL AND labels = statements' : 'FUL-1'}
                value={draft.scopeValue}
                onChange={(e) => set({ scopeValue: e.target.value })}
              />
            </>
          )}
          <Label labelFor="needBy">Need it by</Label>
          <DatePicker id="needBy" value={draft.needBy} onChange={(v: string) => set({ needBy: v })} />
          <Label labelFor="need">What I need from them (one sentence)</Label>
          <Textfield
            id="need"
            placeholder="Final export file format: fields and encoding"
            value={draft.need}
            onChange={(e) => set({ need: e.target.value })}
          />
          {!draft.linkKind && (
            <>
              <Label labelFor="program">Program (optional)</Label>
              <Textfield id="program" placeholder="Northwind" value={draft.program} onChange={(e) => set({ program: e.target.value })} />
            </>
          )}
          {error && (
            <SectionMessage appearance="error">
              <Text>{error}</Text>
            </SectionMessage>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button appearance="primary" isDisabled={saving} onClick={submit}>
          {saving ? 'Following…' : draft.linkKind ? 'Link and follow' : 'Follow'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/* ---------- Sections ---------- */

const rowStyle = xcss({ borderBottomWidth: 'border.width', borderBottomStyle: 'solid', borderBottomColor: 'color.border' });

function DependencyRow(props: { dep: DependencyView; onChanged: () => void; onError: (m: string) => void }) {
  const { dep } = props;
  const e = dep.evaluation;
  const act = async (name: string) => {
    try {
      await call(name, { id: dep.id });
      props.onChanged();
    } catch (err) {
      props.onError(errorText(err));
    }
  };
  return (
    <Box padding="space.100" xcss={rowStyle}>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={STATUS_APPEARANCE[e?.status ?? 'unknown']}>{STATUS_LABEL[e?.status ?? 'unknown']}</Lozenge>
          <Strong>{dep.scopeLabel}</Strong>
        </Inline>
        <Text>
          Need by {dep.needBy}
          {e?.forecast !== undefined && ` · forecast ${e.forecast ?? 'none'} · ${slackText(e.slackDays)}`}
        </Text>
        {dep.need && <Text>Needs: {dep.need}</Text>}
        {e?.reasons && e.reasons.length > 0 && (
          <Text>
            <Em>Why: {e.reasons.map((r) => REASON_LABEL[r] ?? r).join(', ')}</Em>
          </Text>
        )}
        {e?.maturity && (
          <Text>
            {e.maturity.total} item{e.maturity.total === 1 ? '' : 's'} · {e.maturity.scheduled} scheduled · {e.maturity.estimated} estimated ·{' '}
            {e.maturity.done} done
          </Text>
        )}
        <ButtonGroup>
          <Button spacing="compact" appearance="subtle" onClick={() => act('refresh')}>
            Refresh
          </Button>
          {dep.mine && (
            <Button spacing="compact" appearance="subtle" onClick={() => act('unfollow')}>
              Stop following
            </Button>
          )}
        </ButtonGroup>
      </Stack>
    </Box>
  );
}

function AlertRow(props: {
  alert: AlertView;
  onFeedback: (id: string, v: 'up' | 'down') => void;
  /** Opens Rovo to judge a keyword match: AI with no setup (docs/architecture.md §6.3). */
  onAsk: (alert: AlertView) => void;
}) {
  const { alert } = props;
  const canAsk = alert.type === 'possibleImpact' && alert.upstreamKey !== null;
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={alert.type === 'impact' || alert.type === 'slip' || alert.type === 'blocked' ? 'removed' : 'default'}>
          {ALERT_LABEL[alert.type] ?? alert.type}
        </Lozenge>
        <Text>{alert.createdAt.slice(0, 10)}</Text>
      </Inline>
      <Text>{alert.summary}</Text>
      {alert.quote && (
        <Text>
          <Em>“{alert.quote}”</Em>
        </Text>
      )}
      <ButtonGroup>
        {canAsk && (
          <Button spacing="compact" appearance="discovery" onClick={() => props.onAsk(alert)}>
            Ask Ripple to check
          </Button>
        )}
        <Button spacing="compact" appearance={alert.feedback === 'up' ? 'primary' : 'subtle'} onClick={() => props.onFeedback(alert.id, 'up')}>
          👍 Useful
        </Button>
        <Button spacing="compact" appearance={alert.feedback === 'down' ? 'primary' : 'subtle'} onClick={() => props.onFeedback(alert.id, 'down')}>
          👎 Noise
        </Button>
      </ButtonGroup>
    </Stack>
  );
}

function Suggestions(props: { followed: string[]; onFollow: (draft: FollowDraft) => void }) {
  const [projects, setProjects] = useState('');
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async () => {
    setBusy(true);
    setError(null);
    try {
      setItems(await call<Candidate[]>('suggest', { projectKeys: projects }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const dismiss = async (key: string) => {
    await call('dismissSuggestion', { upstreamKey: key }).catch(() => undefined);
    setItems((list) => (list ?? []).filter((c) => c.key !== key));
  };

  return (
    <Stack space="space.100">
      <Heading size="xsmall">Related work in other projects</Heading>
      <Inline space="space.100" alignBlock="end">
        <Textfield placeholder="Projects to search, e.g. FUL, OPS (optional)" value={projects} onChange={(e) => setProjects(e.target.value)} />
        <Button onClick={search} isDisabled={busy}>
          {busy ? 'Searching…' : 'Find related work'}
        </Button>
      </Inline>
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {items && items.length === 0 && <Text>No likely related work found.</Text>}
      {items?.map((c) => (
        <Stack key={c.key} space="space.050">
          <Text>
            <Strong>{c.key}</Strong> {c.summary}
          </Text>
          <Text>
            <Em>{c.signals.join(' · ')}</Em>
          </Text>
          {props.followed.includes(c.key) ? (
            <Inline>
              <Lozenge appearance="success">Following</Lozenge>
            </Inline>
          ) : (
            <ButtonGroup>
              <Button
                spacing="compact"
                onClick={() =>
                  props.onFollow({ ...emptyDraft(), scopeType: 'issue', scopeValue: c.key, linkKind: 'relates', summary: c.summary })
                }
              >
                Follow (relates to)
              </Button>
              <Button
                spacing="compact"
                onClick={() =>
                  props.onFollow({ ...emptyDraft(), scopeType: 'issue', scopeValue: c.key, linkKind: 'blockedBy', summary: c.summary })
                }
              >
                Follow (blocked by)
              </Button>
              <Button spacing="compact" appearance="subtle" onClick={() => dismiss(c.key)}>
                Not related
              </Button>
            </ButtonGroup>
          )}
        </Stack>
      ))}
    </Stack>
  );
}

/* ---------- App ---------- */

const App = () => {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FollowDraft | null>(null);
  /** Suggestions followed in this session, marked in the list once the dialog closes. */
  const [followed, setFollowed] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      setPanel(await call<Panel>('getPanel'));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const feedback = async (alertId: string, value: 'up' | 'down') => {
    try {
      await call('feedback', { alertId, value });
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const openRovo = async (prompt: string) => {
    if (!panel) return;
    try {
      await rovo.open({ type: 'forge', agentName: panel.agent.name, agentKey: panel.agent.key, prompt });
    } catch (e) {
      setError(`Couldn't open Rovo: ${errorText(e)}`);
    }
  };

  const askRipple = () =>
    openRovo(`What does ${panel?.issueKey} depend on, what is at risk, and what changed upstream recently?`);

  const askAboutAlert = (alert: AlertView) => {
    if (!panel || !alert.upstreamKey) return;
    const change = alert.quote ? `"${alert.quote}"` : 'something';
    void openRovo(
      `${alert.upstreamKey} changed: ${change}. Does this affect what ${panel.issueKey} needs from it? ` +
        `Use get-dependents for ${alert.upstreamKey} and answer in two sentences.`,
    );
  };

  if (!panel && !error) return <Spinner label="Loading Ripple" />;

  return (
    <Stack space="space.200">
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {panel && (
        <>
          <Inline space="space.100" alignBlock="center" spread="space-between">
            <Text>
              {panel.aiConnected
                ? 'Ripple checks upstream changes with AI automatically.'
                : 'Possible impacts are found by keyword. Use "Ask Ripple to check" on one for an AI opinion, or ask a Jira admin to turn on automatic AI checks.'}
            </Text>
            <Button appearance="discovery" onClick={askRipple}>
              Ask Ripple
            </Button>
          </Inline>

          <Stack space="space.100">
            <Heading size="small">This item depends on</Heading>
            {panel.dependencies.length === 0 && <Text>Nothing yet. Follow another team's epic, work item, or JQL filter.</Text>}
            {panel.dependencies.map((d) => (
              <DependencyRow key={d.id} dep={d} onChanged={load} onError={setError} />
            ))}
            <Button onClick={() => setForm(emptyDraft())}>Follow upstream work</Button>
          </Stack>

          {panel.alerts.length > 0 && (
            <Stack space="space.150">
              <Heading size="small">Recent upstream changes</Heading>
              {panel.alerts.map((a) => (
                <AlertRow key={a.id} alert={a} onFeedback={feedback} onAsk={askAboutAlert} />
              ))}
            </Stack>
          )}

          {(panel.dependents.length > 0 || panel.restrictedDependents > 0) && (
            <Stack space="space.100">
              <Heading size="small">Depends on this item</Heading>
              {panel.dependents.map((d) => (
                <Inline key={d.dependencyId} space="space.100" alignBlock="center">
                  <Lozenge appearance={STATUS_APPEARANCE[d.status] ?? 'default'}>{STATUS_LABEL[d.status] ?? d.status}</Lozenge>
                  <Text>
                    <Strong>{d.downstreamKey}</Strong> needs this by {d.needBy} ({slackText(d.slackDays)}){d.need ? `: ${d.need}` : ''}
                  </Text>
                </Inline>
              ))}
              {panel.restrictedDependents > 0 && (
                <Text>
                  <Em>
                    {panel.restrictedDependents} restricted item{panel.restrictedDependents === 1 ? '' : 's'} you can't view also depend on this.
                  </Em>
                </Text>
              )}
            </Stack>
          )}

          <Suggestions followed={followed} onFollow={(draft) => setForm(draft)} />

          <ModalTransition>
            {form && (
              <FollowForm
                draft={form}
                onCancel={() => setForm(null)}
                onSaved={(saved) => {
                  if (saved.linkKind) setFollowed((keys) => [...keys, saved.scopeValue]);
                  setForm(null);
                  void load();
                }}
              />
            )}
          </ModalTransition>
        </>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
