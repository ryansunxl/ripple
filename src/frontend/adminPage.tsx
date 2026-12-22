import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  ButtonGroup,
  Code,
  CodeBlock,
  Heading,
  Inline,
  Label,
  LinkButton,
  List,
  ListItem,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { router } from '@forge/bridge';
import { call, errorText } from './api';

interface SettingsView {
  slackWarnDays: number;
  staleDays: number;
  notScheduledDays: number;
  commentDetail: 'minimal' | 'full';
  acceptanceCriteriaFieldId?: string;
}
interface AdminView {
  settings: SettingsView;
  dependencyCount: number;
  ai: {
    connectedAt: string | null;
    url: string;
    /** The agent the rule uses (no actions). */
    ruleAgentName: string;
    /** The first web request's URL: fetches the dependents for the prompt. */
    contextUrl: string;
    secretHeader: string;
    secret: string;
    followedJql: string;
    prompt: string;
    steps: string[];
    /** Whether a rule template was captured, so the rule can be downloaded and imported. */
    ruleFileReady: boolean;
    ruleName: string;
    automationPath: string;
  };
}
interface SampleResult {
  upstreamEpic: string;
  downstream: string;
  needBy: string;
  notes: string[];
  script: string[];
}

const DETAIL_OPTIONS = [
  { label: 'Minimal: upstream key and kind of change (recommended)', value: 'minimal' },
  { label: 'Full: include dates and summaries', value: 'full' },
];

function SettingsForm(props: { settings: SettingsView; onSaved: () => void }) {
  const [s, setS] = useState({
    slackWarnDays: String(props.settings.slackWarnDays),
    staleDays: String(props.settings.staleDays),
    notScheduledDays: String(props.settings.notScheduledDays),
    commentDetail: props.settings.commentDetail,
    acceptanceCriteriaFieldId: props.settings.acceptanceCriteriaFieldId ?? '',
  });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    try {
      await call('saveSettings', s);
      setMessage({ ok: true, text: 'Saved.' });
      props.onSaved();
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) });
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="small">Alert thresholds</Heading>
      <Label labelFor="slackWarnDays">Warn when slack drops below (days)</Label>
      <Textfield id="slackWarnDays" type="number" value={s.slackWarnDays} onChange={(e) => setS({ ...s, slackWarnDays: e.target.value })} />
      <Label labelFor="staleDays">Upstream work is quiet after (days without updates)</Label>
      <Textfield id="staleDays" type="number" value={s.staleDays} onChange={(e) => setS({ ...s, staleDays: e.target.value })} />
      <Label labelFor="notScheduledDays">Flag unscheduled work when the need-by date is within (days)</Label>
      <Textfield
        id="notScheduledDays"
        type="number"
        value={s.notScheduledDays}
        onChange={(e) => setS({ ...s, notScheduledDays: e.target.value })}
      />
      <Label labelFor="commentDetail">Alert comments on work items</Label>
      <Select
        inputId="commentDetail"
        options={DETAIL_OPTIONS}
        value={DETAIL_OPTIONS.find((o) => o.value === s.commentDetail)}
        onChange={(o: { value: 'minimal' | 'full' }) => setS({ ...s, commentDetail: o.value })}
      />
      <Text>
        Comments can be read by people who can't see the upstream project. Minimal comments only name the upstream item; details stay in the
        Ripple panel, which checks each viewer's permissions.
      </Text>
      <Label labelFor="ac">Acceptance criteria field id (optional, e.g. customfield_10050)</Label>
      <Textfield id="ac" value={s.acceptanceCriteriaFieldId} onChange={(e) => setS({ ...s, acceptanceCriteriaFieldId: e.target.value })} />
      {message && (
        <SectionMessage appearance={message.ok ? 'success' : 'error'}>
          <Text>{message.text}</Text>
        </SectionMessage>
      )}
      <Button appearance="primary" onClick={save}>
        Save settings
      </Button>
    </Stack>
  );
}

/** How long the page keeps checking for the first verdict after a download. */
const WAIT_MS = 5 * 60_000;
const POLL_MS = 10_000;

function ManualSteps(props: { ai: AdminView['ai'] }) {
  const { ai } = props;
  return (
    <Stack space="space.100">
      <List type="ordered">
        {ai.steps.map((step) => (
          <ListItem key={step}>{step}</ListItem>
        ))}
      </List>
      <Text>First web request (GET), URL:</Text>
      <Code>{ai.contextUrl}</Code>
      <Text>Last web request (POST), URL:</Text>
      <Code>{ai.url}</Code>
      <Text>Header {ai.secretHeader}:</Text>
      <Code>{ai.secret}</Code>
      <Text>Agent prompt:</Text>
      <CodeBlock language="text" text={ai.prompt} />
    </Stack>
  );
}

const clockTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function AiConnect(props: { ai: AdminView['ai']; onChanged: () => void; onRefresh: () => Promise<AdminView | null> }) {
  const { ai, onRefresh } = props;
  const connected = Boolean(ai.connectedAt);
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<number | null>(null);
  /** Set when 5 minutes of checking found no verdict. */
  const [gaveUp, setGaveUp] = useState(false);
  /** Set once this page has watched for a verdict, so it can say when one arrives. */
  const [watched, setWatched] = useState(false);
  const [showManual, setShowManual] = useState(false);

  const startWaiting = () => {
    setWaitingSince(Date.now());
    setGaveUp(false);
    setWatched(true);
  };

  // After a download or a check, watch for the first verdict so the status updates by itself.
  useEffect(() => {
    if (connected || waitingSince === null) return;
    const timer = setInterval(() => {
      if (Date.now() - waitingSince > WAIT_MS) {
        setWaitingSince(null);
        setGaveUp(true);
        return;
      }
      void onRefresh().then(() => setLastChecked(Date.now()));
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [connected, waitingSince, onRefresh]);

  const checkNow = async () => {
    setChecking(true);
    setError(null);
    const fresh = await onRefresh();
    setChecking(false);
    setLastChecked(Date.now());
    if (!fresh) {
      setError("Couldn't reach Ripple to check. Try again.");
      return;
    }
    if (!fresh.ai.connectedAt) startWaiting();
    else setWatched(true);
  };

  const act = async (name: string) => {
    setError(null);
    try {
      await call(name);
      props.onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const downloadRule = async () => {
    setPreparing(true);
    setError(null);
    try {
      const { url } = await call<{ url: string }>('prepareRuleDownload');
      setDownloadUrl(url);
      startWaiting();
      await router.open(url).catch(() => undefined);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPreparing(false);
    }
  };

  const status = connected
    ? { appearance: 'success' as const, text: 'Connected' }
    : waitingSince !== null
      ? { appearance: 'inprogress' as const, text: 'Waiting for the first verdict' }
      : { appearance: 'default' as const, text: 'Not connected' };

  const quickSetup = (
    <Stack space="space.100">
      <List type="ordered">
        <ListItem>
          <Stack space="space.050">
            <Text>Download the flow. Ripple fills in this site&apos;s details.</Text>
            <Inline space="space.100" alignBlock="center">
              <Button appearance="primary" isDisabled={preparing} onClick={downloadRule}>
                {preparing ? 'Preparing…' : 'Download flow'}
              </Button>
              {downloadUrl && (
                <LinkButton appearance="subtle-link" href={downloadUrl} target="_blank">
                  Download didn&apos;t start? Click here
                </LinkButton>
              )}
            </Inline>
          </Stack>
        </ListItem>
        <ListItem>
          <Stack space="space.050">
            <Text>In Global automation, choose ⋯ → Import flows, and pick the file.</Text>
            <Inline>
              <LinkButton href={ai.automationPath} target="_blank">
                Open Global automation
              </LinkButton>
            </Inline>
          </Stack>
        </ListItem>
        <ListItem>
          <Stack space="space.100">
            <Text>
              Open &quot;{ai.ruleName}&quot;. In its &quot;Use Rovo agent&quot; step, choose &quot;{ai.ruleAgentName}&quot; as the agent, and re-authenticate the connection when Jira asks (imported connections always need this). Save the rule and turn it on: imported rules start off.
            </Text>
            <SectionMessage appearance="warning" title={`Important: choose "${ai.ruleAgentName}" again`}>
              <Text>
                Jira says &quot;The agent selected for this rule is no longer available.&quot; That&apos;s expected: Rovo gives the agent a different ID on each site, so the imported rule can&apos;t keep it. The rule can&apos;t run until you choose the agent again.
              </Text>
            </SectionMessage>
          </Stack>
        </ListItem>
      </List>
      <Text>Then add a comment to any followed work item to try it. This page updates by itself.</Text>
    </Stack>
  );

  const manualSetup = <ManualSteps ai={ai} />;

  // Feedback sits next to the button: the status lozenge at the top is often scrolled out of view.
  const connectionCheck = (
    <Stack space="space.100">
      {connected && watched && (
        <SectionMessage appearance="success" title="Connected">
          <Text>The first verdict arrived{ai.connectedAt ? ` at ${clockTime(Date.parse(ai.connectedAt))}` : ''}. AI impact detection is on.</Text>
        </SectionMessage>
      )}
      {!connected && waitingSince !== null && (
        <SectionMessage appearance="information" title="No verdict yet">
          <Text>
            Ripple checks again every 10 seconds until {clockTime(waitingSince + WAIT_MS)}
            {lastChecked ? ` (last checked ${clockTime(lastChecked)})` : ''}. To start the rule, add a comment to a followed work item.
            A verdict usually arrives within a minute or two.
          </Text>
        </SectionMessage>
      )}
      {!connected && gaveUp && (
        <SectionMessage appearance="warning" title="No verdict in 5 minutes">
          <Text>
            Open the rule in Automation and check its audit log: did the rule run, did &quot;Use Rovo agent&quot; reply, and what did &quot;Send
            web request&quot; get back? Then click Check connection again.
          </Text>
        </SectionMessage>
      )}
      {!connected && (
        <Inline>
          <Button isDisabled={checking} onClick={checkNow}>
            {checking ? 'Checking…' : 'Check connection'}
          </Button>
        </Inline>
      )}
    </Stack>
  );

  const setup = ai.ruleFileReady ? (
    <Stack space="space.100">
      {quickSetup}
      <Inline>
        <Button appearance="subtle" onClick={() => setShowManual(!showManual)}>
          {showManual ? 'Hide manual steps' : 'Set it up by hand instead'}
        </Button>
      </Inline>
      {showManual && manualSetup}
    </Stack>
  ) : (
    manualSetup
  );

  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Heading size="small">AI impact detection (Rovo)</Heading>
        <Lozenge appearance={status.appearance}>{status.text}</Lozenge>
      </Inline>
      <Text>
        The {ai.ruleAgentName} agent checks every comment on followed work against what the downstream team said it needs, and alerts them
        when it matters. Forge apps can&apos;t create Automation rules, so a Jira admin adds one{ai.ruleFileReady ? ' in three steps' : ''}.
        Without it, Ripple still sends schedule, blocked and quiet alerts, and flags possible impacts by keyword.
      </Text>
      {connected && (
        <Text>
          A verdict has arrived{ai.connectedAt ? ` (first on ${new Date(Date.parse(ai.connectedAt)).toLocaleDateString()})` : ''}, so a rule was
          set up. Ripple can&apos;t see Automation rules, so if the rule has since been turned off or deleted, set it up again below.
        </Text>
      )}
      {setup}
      {connectionCheck}
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      <Text>
        Rotating the secret disconnects the rule, and Ripple goes back to keyword matching. Download and import the rule again (or update its
        header), and delete the old one.
      </Text>
      <ButtonGroup>
        <Button onClick={() => act('rotateSecret')}>Rotate secret</Button>
        {connected && <Button onClick={() => act('resetAiConnection')}>Mark as not connected</Button>}
      </ButtonGroup>
    </Stack>
  );
}

/** Optional, so it sits last on the page. */
function SampleLoader() {
  const [down, setDown] = useState('');
  const [up, setUp] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SampleResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await call<SampleResult>('loadSample', { downstreamProjectKey: down, upstreamProjectKey: up }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="small">Load sample program (optional)</Heading>
      <Text>Creates a small demo in two projects: an upstream discovery epic with two tasks, and a downstream task that follows it.</Text>
      <Label labelFor="down">Downstream project key (your team)</Label>
      <Textfield id="down" placeholder="NW" value={down} onChange={(e) => setDown(e.target.value)} />
      <Label labelFor="up">Upstream project key (the other team)</Label>
      <Textfield id="up" placeholder="FUL" value={up} onChange={(e) => setUp(e.target.value)} />
      <Button appearance="primary" isDisabled={busy} onClick={load}>
        {busy ? 'Creating…' : 'Load sample program'}
      </Button>
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {result && (
        <SectionMessage appearance="success" title="Sample program created">
          <List type="ordered">
            {result.script.map((step) => (
              <ListItem key={step}>{step}</ListItem>
            ))}
          </List>
          {result.notes.map((n) => (
            <Text key={n}>{n}</Text>
          ))}
        </SectionMessage>
      )}
    </Stack>
  );
}

const App = () => {
  const [view, setView] = useState<AdminView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await call<AdminView>('getAdmin'));
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  // Status checks: a failed check shouldn't replace the page with an error. Resolves to null on failure.
  const refresh = useCallback(async (): Promise<AdminView | null> => {
    try {
      const fresh = await call<AdminView>('getAdmin');
      setView(fresh);
      return fresh;
    } catch {
      return null;
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <SectionMessage appearance="error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!view) return <Spinner label="Loading Ripple settings" />;

  return (
    <Stack space="space.400">
      <Text>Ripple is following {view.dependencyCount} dependenc{view.dependencyCount === 1 ? 'y' : 'ies'} on this site.</Text>
      <AiConnect ai={view.ai} onChanged={load} onRefresh={refresh} />
      <SettingsForm settings={view.settings} onSaved={load} />
      <SampleLoader />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
