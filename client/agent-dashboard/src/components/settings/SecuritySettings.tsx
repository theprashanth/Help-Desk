import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Circle, LogOut, Mic, Paperclip, Send } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { BACKEND_URL, SettingsPageHeader, SettingsFormSection } from './shared';
import MessengerSettings, { MessengerTab } from './MessengerSettings';

export type SecurityTab = 'workspace' | 'messenger' | 'attachments' | 'health';
const TABS: { id: SecurityTab; label: string }[] = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'messenger', label: 'Messenger' },
  { id: 'attachments', label: 'Attachments' },
  { id: 'health', label: 'Health check' },
];

type Security = {
  require2fa: boolean; contactEmail: string;
  ipAllowlist: { enabled: boolean; ranges: string[] };
  sessionHours: number | null; google: { enabled: boolean; domains: string[] };
  yourIp: string; youHave2fa: boolean; teammatesWith2fa: number; teammates: number; googleConfigured: boolean;
};
type Attachments = { customerUploads: boolean; extraTypes: string[]; inputs: { files: boolean; mic: boolean; gifs?: boolean }; standard: string[]; forbidden: string[]; gifSearch?: boolean };
type Draft = { require2fa: boolean; contactEmail: string; ipEnabled: boolean; ranges: string; sessionOn: boolean; sessionHours: number; googleEnabled: boolean; domains: string };

const SESSION_CHOICES = [
  { hours: 1, label: '1 hour' }, { hours: 4, label: '4 hours' }, { hours: 8, label: '8 hours' }, { hours: 12, label: '12 hours' },
  { hours: 24, label: '1 day' }, { hours: 72, label: '3 days' }, { hours: 168, label: '7 days' }, { hours: 720, label: '30 days' },
];

function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${checked ? 'bg-accent' : 'bg-ink/15'}`}>
      <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
    </button>
  );
}

const draftOf = (s: Security): Draft => ({
  require2fa: s.require2fa, contactEmail: s.contactEmail,
  ipEnabled: s.ipAllowlist.enabled, ranges: s.ipAllowlist.ranges.join(', '),
  sessionOn: !!s.sessionHours, sessionHours: s.sessionHours || 8,
  googleEnabled: s.google.enabled, domains: s.google.domains.join(', '),
});

/** Settings › Security: sign-in rules, the Messenger's identity verification, attachments, health check. */
export default function SecuritySettings({ onBack, tab, onTabChange, onOpenProfile, onOpenMessenger }: {
  onBack: () => void; tab: SecurityTab; onTabChange: (t: SecurityTab) => void;
  onOpenProfile: () => void; onOpenMessenger: (t: MessengerTab) => void;
}) {
  const token = useStore(s => s.token);
  const me = useStore(s => s.agent);
  const isAdmin = me?.role === 'admin';
  const headers = useMemo(() => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }), [token]);
  const api = async (path: string, init?: RequestInit) => {
    const r = await fetch(`${BACKEND_URL}/api${path}`, { ...init, headers });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong'), { code: d.code });
    return d;
  };

  const [sec, setSec] = useState<Security | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [att, setAtt] = useState<Attachments | null>(null);
  const [attDraft, setAttDraft] = useState<{ customerUploads: boolean; extra: string; files: boolean; mic: boolean; gifs: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [health, setHealth] = useState<{ enforced: boolean; keys: number; domains: number } | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    api('/security').then((s: Security) => { setSec(s); setDraft(draftOf(s)); }).catch(e => setError(e.message));
    api('/security/attachments').then((a: Attachments) => { setAtt(a); setAttDraft({ customerUploads: a.customerUploads, extra: a.extraTypes.join(', '), files: a.inputs.files, mic: a.inputs.mic, gifs: a.inputs.gifs !== false }); }).catch(e => setError(e.message));
    api('/messenger/settings').then(m => setHealth({ enforced: !!m.identityVerification?.enforced, keys: m.identityVerification?.keys ?? (m.identityVerification?.secretConfigured ? 1 : 0), domains: (m.allowedDomains || []).length })).catch(() => {});
  }, [isAdmin, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const workspaceDirty = !!(sec && draft && JSON.stringify(draftOf(sec)) !== JSON.stringify(draft));
  const attachmentsDirty = !!(att && attDraft && (att.customerUploads !== attDraft.customerUploads || att.extraTypes.join(', ') !== attDraft.extra.trim() || att.inputs.files !== attDraft.files || att.inputs.mic !== attDraft.mic || (att.inputs.gifs !== false) !== attDraft.gifs));
  const dirty = tab === 'workspace' ? workspaceDirty : tab === 'attachments' ? attachmentsDirty : false;

  const flash = () => { setSaved(true); setTimeout(() => setSaved(false), 1800); };
  const save = async () => {
    setSaving(true); setError(null);
    try {
      if (tab === 'workspace' && draft) {
        const s: Security = await api('/security', { method: 'PUT', body: JSON.stringify({
          require2fa: draft.require2fa, contactEmail: draft.contactEmail,
          ipAllowlist: { enabled: draft.ipEnabled, ranges: draft.ranges },
          sessionHours: draft.sessionOn ? draft.sessionHours : null,
          google: { enabled: draft.googleEnabled, domains: draft.domains },
        }) });
        setSec(s); setDraft(draftOf(s));
      } else if (tab === 'attachments' && attDraft) {
        const a: Attachments = await api('/security/attachments', { method: 'PUT', body: JSON.stringify({
          customerUploads: attDraft.customerUploads, extraTypes: attDraft.extra, inputs: { files: attDraft.files, mic: attDraft.mic, gifs: attDraft.gifs },
        }) });
        setAtt(a); setAttDraft({ customerUploads: a.customerUploads, extra: a.extraTypes.join(', '), files: a.inputs.files, mic: a.inputs.mic, gifs: a.inputs.gifs !== false });
      }
      flash();
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };
  const signOutEveryone = async () => {
    setSaving(true);
    try { await api('/security/sign-out-everyone', { method: 'POST' }); } catch (e: any) { setError(e.message); setSaving(false); return; }
    // Everyone includes you: back to the sign-in page
    window.dispatchEvent(new CustomEvent('auth:blocked', { detail: { code: 'session_expired', error: 'You signed everyone out, including yourself. Please sign in again.' } }));
  };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => (d ? { ...d, [k]: v } : d));

  // ── Workspace ──
  const renderWorkspace = () => sec && draft && (
    <div className="flex flex-col gap-4 max-w-5xl">
      <SettingsFormSection title="Authentication methods" description="How teammates sign in. Require two-factor authentication or sign-in with your Google domain.">
        <div className="flex items-start gap-3">
          <Toggle checked label="Email and password" disabled onChange={() => {}} />
          <div className="flex flex-col gap-2 min-w-0">
            <p className="text-[14px] font-medium text-ink">Email and password</p>
            <label className={`flex items-start gap-2 text-[14px] ${sec.youHave2fa || draft.require2fa ? 'cursor-pointer text-ink' : 'text-muted'}`}>
              <input type="checkbox" className="mt-1" checked={draft.require2fa} disabled={!sec.youHave2fa && !draft.require2fa} onChange={e => set('require2fa', e.target.checked)} />
              <span>Require teammates to set up two-factor authentication (2FA)
                <span className="block text-[13px] text-muted">{sec.teammatesWith2fa} of {sec.teammates} teammate{sec.teammates === 1 ? '' : 's'} use 2FA. Teammates without it are asked to set it up before they can continue.</span>
              </span>
            </label>
            {!sec.youHave2fa && (
              <p className="text-[13px] text-ink">You must turn on 2FA for your own account first. <button type="button" className="ic-link" onClick={onOpenProfile}>Set up 2FA</button></p>
            )}
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Toggle checked={draft.googleEnabled} label="Google sign in" disabled={!sec.googleConfigured && !draft.googleEnabled} onChange={v => set('googleEnabled', v)} />
          <div className="flex flex-col gap-2 min-w-0 flex-1">
            <div>
              <p className="text-[14px] font-medium text-ink">Google sign in</p>
              <p className="ic-help">Teammates sign in with their Google account. They still need to be invited first.</p>
            </div>
            {!sec.googleConfigured && <p className="text-[13px] text-amber-700 dark:text-amber-300">Needs a Google sign-in key on the server first: set <code className="font-mono">GOOGLE_CLIENT_ID</code> (see DEPLOY.md).</p>}
            {draft.googleEnabled && (
              <div>
                <label className="ic-label" htmlFor="sec-google-domains">Only these Google domains (optional)</label>
                <input id="sec-google-domains" className="ic-input" placeholder="yourcompany.com" value={draft.domains} onChange={e => set('domains', e.target.value)} />
                <p className="ic-help">Comma-separated. Empty = any Google account whose email matches an invited teammate.</p>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-start gap-3 opacity-70">
          <Toggle checked={false} label="SAML SSO" disabled onChange={() => {}} />
          <div>
            <p className="text-[14px] font-medium text-ink flex items-center gap-2">SAML SSO <span className="ic-badge">Soon</span></p>
            <p className="ic-help">Let your team sign in with your identity provider (Okta, Azure AD, Google Workspace).</p>
          </div>
        </div>
      </SettingsFormSection>

      <SettingsFormSection title="Security contact" description="An email address we alert when security settings change, a teammate turns off 2FA, or everyone is signed out.">
        <div>
          <label className="ic-label" htmlFor="sec-contact">Email</label>
          <input id="sec-contact" type="email" className="ic-input" placeholder="e.g. security@company.com" value={draft.contactEmail} onChange={e => set('contactEmail', e.target.value)} />
          <p className="ic-help">We recommend a group address several people can read. Alerts are sent with your email settings (Settings › Channels › Email).</p>
        </div>
      </SettingsFormSection>

      <SettingsFormSection title="Workspace access restrictions" description="Only allow access to your workspace (dashboard, sign-in and live updates) from specific IP addresses.">
        <div className="flex items-center gap-3">
          <Toggle checked={draft.ipEnabled} label="Enable IP allowlist" onChange={v => set('ipEnabled', v)} />
          <p className="text-[14px] font-medium text-ink">Enable IP allowlist</p>
        </div>
        <div>
          <label className="ic-label" htmlFor="sec-ips">Allowed IPs</label>
          <textarea id="sec-ips" rows={3} className="ic-input h-auto py-2 font-mono text-[13px]" placeholder="Leaving this blank will allow access from any IP address." value={draft.ranges} onChange={e => set('ranges', e.target.value)} />
          <p className="ic-help">Comma-separated IPs and/or ranges, e.g. 192.168.0.1 (single IP) or 192.168.0.1/25 (range). Your current IP is <code className="font-mono text-ink">{sec.yourIp}</code>{' '}
            <button type="button" className="ic-link" onClick={() => set('ranges', [draft.ranges.trim(), sec.yourIp].filter(Boolean).join(', '))}>Add it</button>.
          </p>
        </div>
      </SettingsFormSection>

      <SettingsFormSection title="Custom session length" description="Force teammates to sign in again after a set period of time.">
        <div className="flex items-center gap-3 flex-wrap">
          <Toggle checked={draft.sessionOn} label="Force teammates to re-authenticate" onChange={v => set('sessionOn', v)} />
          <p className="text-[14px] font-medium text-ink">Force teammates to re-authenticate after</p>
          <select className="ic-select w-auto" disabled={!draft.sessionOn} value={draft.sessionHours} onChange={e => set('sessionHours', Number(e.target.value))}>
            {SESSION_CHOICES.map(c => <option key={c.hours} value={c.hours}>{c.label}</option>)}
          </select>
        </div>
        <p className="ic-help">By default, teammates stay signed in for 7 days.</p>
        <div className="pt-2 border-t border-line flex flex-col gap-2">
          <p className="text-[14px] font-medium text-ink">Sign everyone out</p>
          <p className="ic-help">Ends every teammate’s session right away, including yours. Use it if a laptop is lost or a password may have leaked.</p>
          {confirmSignOut ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[13.5px] text-red-700 dark:text-red-300">Everyone, including you, will need to sign in again.</span>
              <button type="button" className="ic-btn-secondary" onClick={() => setConfirmSignOut(false)}>Cancel</button>
              <button type="button" className="ic-btn-danger" disabled={saving} onClick={signOutEveryone}>Sign everyone out</button>
            </div>
          ) : (
            <button type="button" className="ic-btn-outline self-start" onClick={() => setConfirmSignOut(true)}><LogOut className="w-4 h-4" /> Sign everyone out…</button>
          )}
        </div>
      </SettingsFormSection>
    </div>
  );

  // ── Attachments ──
  const renderAttachments = () => att && attDraft && (
    <div className="flex flex-col gap-4 max-w-5xl">
      <SettingsFormSection title="Allow attachments" description={<>Customers can attach and send {att.standard.join(', ')} files.</>}>
        <div className="flex items-center gap-3">
          <Toggle checked={attDraft.customerUploads} label="Allow customers to send attachments" onChange={v => setAttDraft({ ...attDraft, customerUploads: v })} />
          <p className="text-[14px] font-medium text-ink">Allow customers to send attachments</p>
        </div>
        <p className="ic-help">Teammates can always attach files to replies.</p>
      </SettingsFormSection>
      <SettingsFormSection title="Other file types" description="Allow customers and teammates to send other file types by listing the extension for each type. To protect your account, some types are never allowed.">
        <div>
          <label className="ic-label" htmlFor="sec-extra">Extra file types</label>
          <input id="sec-extra" className="ic-input font-mono text-[13px]" placeholder=".psd, .dwg, .sketch" value={attDraft.extra} onChange={e => setAttDraft({ ...attDraft, extra: e.target.value })} />
          <p className="ic-help">Never allowed: {att.forbidden.slice(0, 14).join(', ')} and other programs or web pages.</p>
        </div>
      </SettingsFormSection>
      <SettingsFormSection title="Messenger input types" description="Control which buttons customers have in the Messenger’s message box.">
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-5 items-start">
          <div className="flex flex-col gap-3">
            <label className={`flex items-center gap-2 text-[14px] ${attDraft.customerUploads ? 'text-ink cursor-pointer' : 'text-muted'}`}>
              <input type="checkbox" checked={attDraft.files && attDraft.customerUploads} disabled={!attDraft.customerUploads} onChange={e => setAttDraft({ ...attDraft, files: e.target.checked })} />
              Files and images (paperclip)
            </label>
            <label className="flex items-center gap-2 text-[14px] text-ink cursor-pointer">
              <input type="checkbox" checked={attDraft.mic} onChange={e => setAttDraft({ ...attDraft, mic: e.target.checked })} />
              Mic (speech to text)
            </label>
            <label className="flex items-center gap-2 text-[14px] text-ink cursor-pointer">
              <input type="checkbox" checked={attDraft.gifs} onChange={e => setAttDraft({ ...attDraft, gifs: e.target.checked })} />
              GIFs (search GIPHY)
            </label>
            {attDraft.gifs && att?.gifSearch === false && <p className="ic-help">GIF search needs a free GIPHY key (Settings › Integrations › GIPHY); until then the GIF button stays hidden.</p>}
            {!attDraft.customerUploads && <p className="ic-help">The paperclip is hidden while customers can’t send attachments.</p>}
          </div>
          <div className="rounded-xl border border-line bg-surface p-3.5" aria-label="Preview">
            <p className="text-[14px] text-faint mb-3">Message…</p>
            <div className="flex items-center gap-3 text-muted">
              {attDraft.files && attDraft.customerUploads && <Paperclip className="w-[18px] h-[18px]" />}
              {attDraft.mic && <Mic className="w-[18px] h-[18px]" />}
              {attDraft.gifs && <span className="text-[11px] font-bold border border-current rounded px-1 leading-4">GIF</span>}
              <span className="flex-1" />
              <Send className="w-[18px] h-[18px]" />
            </div>
          </div>
        </div>
      </SettingsFormSection>
    </div>
  );

  // ── Health check ──
  const checks = sec && att && health ? [
    { ok: health.keys > 0, title: 'Identity verification key', text: health.keys ? `${health.keys} key${health.keys === 1 ? '' : 's'} set up.` : 'Create a key so your server can sign signed-in users’ user_hash.', fix: () => onTabChange('messenger') },
    { ok: health.enforced, title: 'Identity verification enforced', text: health.enforced ? 'Signed-in users must come with a valid user_hash.' : 'Anyone who knows a user id could open that person’s chats.', fix: () => onTabChange('messenger') },
    { ok: health.domains > 0, title: 'Allowed domains', text: health.domains ? `The Messenger only loads on ${health.domains} domain${health.domains === 1 ? '' : 's'}.` : 'The Messenger can be loaded on any website.', fix: () => onTabChange('messenger') },
    { ok: sec.require2fa, title: 'Two-factor authentication required', text: sec.require2fa ? 'Every teammate signs in with a code from their phone.' : `${sec.teammatesWith2fa} of ${sec.teammates} teammates use 2FA. A stolen password is enough to get in.`, fix: () => onTabChange('workspace') },
    { ok: !!sec.sessionHours, title: 'Session length', text: sec.sessionHours ? `Teammates sign in again every ${SESSION_CHOICES.find(c => c.hours === sec.sessionHours)?.label || `${sec.sessionHours} hours`}.` : 'Teammates stay signed in for 7 days.', fix: () => onTabChange('workspace') },
    { ok: !!sec.contactEmail, title: 'Security contact', text: sec.contactEmail ? `Alerts go to ${sec.contactEmail}.` : 'Nobody is alerted when security settings change.', fix: () => onTabChange('workspace') },
    { ok: sec.ipAllowlist.enabled && sec.ipAllowlist.ranges.length > 0, optional: true, title: 'IP allowlist', text: sec.ipAllowlist.enabled ? `Access is limited to ${sec.ipAllowlist.ranges.length} address${sec.ipAllowlist.ranges.length === 1 ? '' : 'es'}/range${sec.ipAllowlist.ranges.length === 1 ? '' : 's'}.` : 'Optional: limit the dashboard to your office or VPN addresses.', fix: () => onTabChange('workspace') },
  ] : null;
  const renderHealth = () => checks && (
    <div className="flex flex-col gap-4 max-w-4xl">
      <div className="ic-card p-6 flex items-center gap-4">
        <div className="text-[32px] font-semibold text-ink tabular-nums">{checks.filter(c => c.ok).length}/{checks.length}</div>
        <div>
          <p className="text-[15px] font-semibold text-ink">{checks.filter(c => !c.ok && !c.optional).length === 0 ? 'Your workspace follows the recommended settings' : 'Some recommended settings are off'}</p>
          <p className="text-[13.5px] text-muted">Checks for how teammates sign in and how the Messenger verifies signed-in users.</p>
        </div>
      </div>
      <div className="ic-card divide-y divide-line">
        {checks.map(c => (
          <div key={c.title} className="flex items-start gap-3 p-4">
            {c.ok ? <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" /> : c.optional ? <Circle className="w-5 h-5 text-faint shrink-0 mt-0.5" /> : <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />}
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-medium text-ink">{c.title}{c.optional ? <span className="text-faint font-normal"> · optional</span> : null}</p>
              <p className="text-[13.5px] text-muted">{c.text}</p>
            </div>
            {!c.ok && <button type="button" className="ic-btn-outline ic-btn-sm shrink-0" onClick={c.fix}>Fix</button>}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <SettingsPageHeader title="Security" onBack={onBack}>
        {saved && <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300"><Check className="w-4 h-4" /> Saved</span>}
        {(tab === 'workspace' || tab === 'attachments') && isAdmin && (
          <button type="button" className="ic-btn-primary disabled:opacity-40 disabled:pointer-events-none" disabled={!dirty || saving} onClick={save}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        )}
      </SettingsPageHeader>
      <div className="ic-tabs pt-4 px-8 shrink-0">
        {TABS.map(t => (
          <button key={t.id} type="button" onClick={() => { setError(null); onTabChange(t.id); }} className={`ic-tab ${tab === t.id ? 'ic-tab-active' : ''}`}>
            {t.label}{t.id === tab && dirty ? ' •' : ''}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-8">
        {!isAdmin && tab !== 'messenger' ? (
          <p className="text-[14px] text-muted">Only admins can see and change security settings. You can turn on two-factor authentication for your own account in <button type="button" className="ic-link" onClick={onOpenProfile}>Profile</button>.</p>
        ) : (
          <>
            {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 dark:border-red-500/30 dark:bg-red-500/10 px-4 py-3 text-[14px] text-red-800 dark:text-red-200">{error}</div>}
            {tab === 'workspace' && (renderWorkspace() || <p className="text-[14px] text-muted">Loading…</p>)}
            {tab === 'messenger' && (
              <MessengerSettings embedded tab="overview" onBack={onBack}
                onTabChange={t => (t === 'security' ? undefined : onOpenMessenger(t))} />
            )}
            {tab === 'attachments' && (renderAttachments() || <p className="text-[14px] text-muted">Loading…</p>)}
            {tab === 'health' && (renderHealth() || <p className="text-[14px] text-muted">Loading…</p>)}
          </>
        )}
      </div>
    </>
  );
}
