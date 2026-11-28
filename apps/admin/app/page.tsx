'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

type Listing = {
  id: string;
  asset_class: string;
  subtype: string;
  title: string;
  city: string;
  state: string;
  asking_price_cents: number;
  market_value_cents: number | null;
  discount_percent: number | null;
  pricing_tier: string | null;
  status: string;
  valuation_method: string | null;
  valuation_status: string;
  proof_status: string;
  proof_documents: Array<{ category: string; name: string; path: string }>;
  valuation_disputed: boolean;
  dispute_evidence_type: string | null;
  dispute_documents: Array<{ category: string; name: string; path: string }>;
  dispute_note: string | null;
  dispute_claimed_value_cents: number | null;
  dispute_decision: string | null;
  dispute_decision_note: string | null;
  asset_details: Record<string, unknown>;
  created_at: string;
};

type DisputeForm = { value: string; note: string };

// Server-computed only (see the property-data edge function's `submit`
// action) -- kept in sync with apps/mobile/lib/pricing.ts's TIER_LABELS.
const TIER_LABELS: Record<string, string> = {
  '5_percent': '5% Below — Marketplace Entry',
  '10_percent': '10% Below — VaultKey Deal',
  '15_percent': '15% Below — Strong Deal',
  '20_percent': '20% Below — Hot Deal',
  custom: 'More than 20% Below — Exceptional Deal',
  pending_valuation: 'Pending valuation',
  disputed_valuation: 'Value disputed by seller',
  staff_adjusted: 'Value adjusted after review',
};

const DISPUTE_EVIDENCE_LABELS: Record<string, string> = {
  three_comps: 'Three comparable sales',
  certified_appraisal: 'Certified appraisal',
  sold_comps: 'Four sold comparables',
  appraisal: 'Appraisal',
  other_documents: 'Other supporting documents',
};

const money = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
    .format(Number(cents) / 100);

const defaultDisputeForm = (item: Listing): DisputeForm => ({
  value: item.dispute_claimed_value_cents ? String(Math.round(item.dispute_claimed_value_cents / 100)) : '',
  note: '',
});

export default function AdminHome() {
  const [session, setSession] = useState<Session | null>(null);
  const [listings, setListings] = useState<Listing[]>([]);
  const [role, setRole] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [disputeForms, setDisputeForms] = useState<Record<string, DisputeForm>>({});

  const loadQueue = useCallback(async (nextSession: Session | null) => {
    const client = supabase;
    if (!client || !nextSession) {
      setListings([]);
      setRole('');
      setLoading(false);
      return;
    }

    setLoading(true);
    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('role')
      .eq('id', nextSession.user.id)
      .single();

    if (profileError || !['admin', 'analyst'].includes(profile?.role)) {
      setRole(profile?.role ?? 'unauthorized');
      setListings([]);
      setLoading(false);
      return;
    }

    setRole(profile.role);
    const { data, error } = await client
      .from('listings')
      .select('id,asset_class,subtype,title,city,state,asking_price_cents,market_value_cents,discount_percent,pricing_tier,status,valuation_method,valuation_status,proof_status,proof_documents,valuation_disputed,dispute_evidence_type,dispute_documents,dispute_note,dispute_claimed_value_cents,dispute_decision,dispute_decision_note,asset_details,created_at')
      .in('status', ['submitted', 'under_review', 'changes_required', 'approved', 'rejected'])
      .order('created_at', { ascending: true });

    setListings((data ?? []) as Listing[]);
    setMessage(error ? error.message : '');
    setLoading(false);
  }, []);

  useEffect(() => {
    const client = supabase;
    if (!client) {
      setMessage('Supabase environment variables are missing.');
      setLoading(false);
      return;
    }

    client.auth.getSession().then(({ data }) => {
      setSession(data.session);
      loadQueue(data.session);
    });

    const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      loadQueue(nextSession);
    });

    return () => data.subscription.unsubscribe();
  }, [loadQueue]);

  const stats = useMemo<Array<[string, number]>>(() => [
    ['Submitted', listings.filter((item) => item.status === 'submitted').length],
    ['Under review', listings.filter((item) => item.status === 'under_review').length],
    ['Changes required', listings.filter((item) => item.status === 'changes_required').length],
    ['Approved', listings.filter((item) => item.status === 'approved').length],
    ['Disputed values', listings.filter((item) => item.valuation_disputed).length],
  ], [listings]);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    const client = supabase;
    if (!client) return;
    setMessage('');
    setLoading(true);
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setMessage(error.message);
      setLoading(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    const client = supabase;
    if (!client) return;
    setBusyId(id);
    setMessage('');
    const { error } = await client.from('listings').update({
      status,
      updated_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) setMessage(error.message);
    await loadQueue(session);
    setBusyId('');
  };

  const openProof = async (path: string) => {
    const client = supabase;
    if (!client) return;
    const { data, error } = await client.storage.from('listing-proofs').createSignedUrl(path, 300);
    if (error || !data?.signedUrl) {
      setMessage(error?.message ?? 'Could not open this proof document.');
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  };

  const verifyDocumentsAndValuation = async (id: string) => {
    const client = supabase;
    if (!client) return;
    setBusyId(id);
    setMessage('');
    const { error } = await client.from('listings').update({
      proof_status: 'verified',
      valuation_status: 'verified',
      updated_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) setMessage(error.message);
    await loadQueue(session);
    setBusyId('');
  };

  const setDisputeField = (item: Listing, field: keyof DisputeForm, text: string) => {
    setDisputeForms((current) => {
      const existing = current[item.id] ?? defaultDisputeForm(item);
      return { ...current, [item.id]: { ...existing, [field]: text } };
    });
  };

  // Resolves a seller's value dispute through the resolve_valuation_dispute
  // database function. Only admin/analyst accounts are allowed, a written
  // reason is required, and every decision is saved to a permanent log.
  const resolveDispute = async (item: Listing, decision: 'override' | 'uphold') => {
    const client = supabase;
    if (!client) return;

    const form = disputeForms[item.id] ?? defaultDisputeForm(item);
    const note = form.note.trim();
    if (!note) {
      setMessage('Write a short reason for your decision first.');
      return;
    }

    let newValueCents: number | null = null;
    if (decision === 'override') {
      const dollars = Number(form.value.replace(/[^0-9.]/g, ''));
      if (!(dollars > 0)) {
        setMessage('Enter the corrected value first.');
        return;
      }
      newValueCents = Math.round(dollars * 100);
      const confirmed = window.confirm(
        `Replace the estimated value (${item.market_value_cents == null ? 'none' : money(item.market_value_cents)}) with ${money(newValueCents)}? This is recorded permanently.`,
      );
      if (!confirmed) return;
    } else {
      const confirmed = window.confirm('Keep the estimated value and send this listing back to the seller to reprice?');
      if (!confirmed) return;
    }

    setBusyId(item.id);
    setMessage('');
    const { error } = await client.rpc('resolve_valuation_dispute', {
      p_listing_id: item.id,
      p_decision: decision,
      p_new_value_cents: newValueCents,
      p_note: note,
    });
    if (error) {
      setMessage(error.message);
    } else {
      setDisputeForms((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
    }
    await loadQueue(session);
    setBusyId('');
  };

  if (!session) {
    return <main className="authPage">
      <section className="loginCard">
        <div className="mark">VK</div>
        <h1>VaultKey Operations</h1>
        <p>Authorized reviewers only.</p>
        <form onSubmit={signIn}>
          <label>Email<input value={email} onChange={(event) => setEmail(event.target.value)} type="email" required /></label>
          <label>Password<input value={password} onChange={(event) => setPassword(event.target.value)} type="password" required /></label>
          {message ? <div className="error">{message}</div> : null}
          <button disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </section>
    </main>;
  }

  if (!loading && !['admin', 'analyst'].includes(role)) {
    return <main className="authPage"><section className="loginCard">
      <div className="mark">VK</div>
      <h1>Access restricted</h1>
      <p>This account is not assigned to the VaultKey review team.</p>
      <button onClick={() => supabase?.auth.signOut()}>Sign out</button>
    </section></main>;
  }

  return (
    <main>
      <header>
        <div className="mark">VK</div>
        <div><h1>Review Operations</h1><p>Live listing moderation and publishing</p></div>
        <button className="signOut" onClick={() => supabase?.auth.signOut()}>Sign out</button>
      </header>

      <section className="stats">{stats.map(([label, value]) =>
        <article key={String(label)}><strong>{value}</strong><span>{label}</span></article>
      )}</section>

      <section className="panel">
        <div className="panelHeading">
          <div><h2>Priority review queue</h2><p>Oldest submissions appear first.</p></div>
          <button onClick={() => loadQueue(session)}>Refresh</button>
        </div>

        {message ? <div className="error">{message}</div> : null}
        {loading ? <div className="empty">Loading live submissions…</div> : null}
        {!loading && listings.length === 0 ? <div className="empty">No listings are waiting for review.</div> : null}

        {listings.map((item) => {
          const form = disputeForms[item.id] ?? defaultDisputeForm(item);
          return <article className="queueRow" key={item.id}>
            <div className="listingCopy">
              <div className="eyebrow">{item.asset_class} · {item.subtype}</div>
              <h3>{item.title}</h3>
              <p>{item.city}, {item.state} · {money(item.asking_price_cents)} · <b>{item.status.replaceAll('_', ' ')}</b></p>
              <p className="pricing">
                {item.pricing_tier === 'disputed_valuation'
                  ? `Seller disputes the ${item.market_value_cents == null ? 'automated' : money(item.market_value_cents)} estimated value · asking ${money(item.asking_price_cents)}`
                  : item.pricing_tier === 'staff_adjusted'
                    ? `${item.market_value_cents == null ? '' : money(item.market_value_cents)} adjusted value · ${Number(item.discount_percent).toFixed(1)}% below · ${TIER_LABELS.staff_adjusted}`
                    : item.asset_class === 'residential'
                      ? (item.pricing_tier === 'pending_valuation' || item.market_value_cents == null
                          ? 'Estimated value unavailable — pending manual review'
                          : `${money(item.market_value_cents)} estimated value · ${Number(item.discount_percent).toFixed(1)}% below the estimate · ${TIER_LABELS[item.pricing_tier ?? ''] ?? item.pricing_tier}`)
                      : `${item.market_value_cents == null ? 'No provisional value' : money(item.market_value_cents)} · ${String(item.valuation_method ?? 'manual').replaceAll('_', ' ')} · valuation ${item.valuation_status}`}
              </p>

              {item.valuation_disputed ? <div style={{ border: '1px solid #c9a227', borderRadius: 8, padding: 12, marginTop: 10 }}>
                <p className="pricing"><b>Dispute review</b> · {DISPUTE_EVIDENCE_LABELS[item.dispute_evidence_type ?? ''] ?? item.dispute_evidence_type}</p>
                <p className="pricing">
                  Estimated value: {item.market_value_cents == null ? 'none' : money(item.market_value_cents)} · Asking: {money(item.asking_price_cents)} · Seller says it is worth: <b>{item.dispute_claimed_value_cents ? money(item.dispute_claimed_value_cents) : 'not stated'}</b>
                </p>
                {item.dispute_documents?.length ? <div className="actions">
                  {item.dispute_documents.map((document) => <button className="outline" key={document.path} onClick={() => openProof(document.path)}>
                    Open {document.category.replaceAll('_', ' ')}
                  </button>)}
                </div> : <p className="error">No evidence files were attached.</p>}
                {item.dispute_note ? <p className="pricing">Seller's note: "{item.dispute_note}"</p> : null}
                <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                  <label>Corrected value ($)
                    <input
                      style={{ width: '100%', marginTop: 4 }}
                      inputMode="numeric"
                      value={form.value}
                      onChange={(event) => setDisputeField(item, 'value', event.target.value)}
                      placeholder="e.g. 520000"
                    />
                  </label>
                  <label>Reason for your decision (required, saved permanently)
                    <textarea
                      style={{ width: '100%', marginTop: 4 }}
                      rows={3}
                      value={form.note}
                      onChange={(event) => setDisputeField(item, 'note', event.target.value)}
                      placeholder="e.g. Four sold comps within one mile support a higher value"
                    />
                  </label>
                </div>
                <div className="actions">
                  <button disabled={busyId === item.id} onClick={() => resolveDispute(item, 'override')}>Override value</button>
                  <button className="outline" disabled={busyId === item.id} onClick={() => resolveDispute(item, 'uphold')}>Keep estimate (send back to seller)</button>
                </div>
              </div> : null}

              {!item.valuation_disputed && item.dispute_decision ? <p className="pricing">
                Dispute decision: <b>{item.dispute_decision === 'override' ? 'Value adjusted' : 'Estimate kept'}</b>
                {item.dispute_decision_note ? ` · "${item.dispute_decision_note}"` : ''}
              </p> : null}

              <p className="pricing">Proof: <b>{item.proof_status}</b></p>
              {item.proof_documents?.length ? <div className="actions">
                {item.proof_documents.map((document) => <button className="outline" key={document.path} onClick={() => openProof(document.path)}>
                  Open {document.category.replaceAll('_', ' ')}
                </button>)}
              </div> : item.asset_class !== 'residential' ? <p className="error">Required proof documents are missing.</p> : null}
            </div>
            <div className="actions">
              {item.status === 'submitted' ? <button disabled={busyId === item.id} onClick={() => updateStatus(item.id, 'under_review')}>Start review</button> : null}
              {item.status === 'under_review' ? <>
                <button className="outline" disabled={busyId === item.id} onClick={() => updateStatus(item.id, 'changes_required')}>Request changes</button>
                {!item.valuation_disputed && (item.valuation_status !== 'verified' || item.proof_status !== 'verified') ? <button className="outline" disabled={busyId === item.id || (item.asset_class !== 'residential' && !item.proof_documents?.length)} onClick={() => verifyDocumentsAndValuation(item.id)}>Verify documents & value</button> : null}
                <button disabled={busyId === item.id || item.valuation_status !== 'verified' || item.proof_status !== 'verified'} onClick={() => updateStatus(item.id, 'approved')}>Approve</button>
              </> : null}
              {item.status === 'approved' ? <button disabled={busyId === item.id} onClick={() => updateStatus(item.id, 'published')}>Publish</button> : null}
              {item.status === 'changes_required' ? <button disabled={busyId === item.id} onClick={() => updateStatus(item.id, 'under_review')}>Review again</button> : null}
            </div>
          </article>;
        })}
      </section>
    </main>
  );
}
