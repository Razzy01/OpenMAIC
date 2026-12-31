'use client';

/**
 * The credits admin page, for Studyzi staff only (the server refuses anyone
 * without the admin role; the rail shows it only to admins). Prices and
 * settings, bonus codes, the plans and packs on sale with recent payments, and
 * students: find one, see their plan, payments and history, add or remove
 * credits with a reason.
 *
 * English only on purpose: it is an internal tool, not part of the product a
 * student sees.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Loader2, Search } from 'lucide-react';

import {
  adminCredits,
  type AdminBonusCode,
  type AdminCreditState,
  type AdminPayment,
  type AdminProduct,
  type AdminStore,
  type AdminStudent,
  type AdminStudentDetail,
} from '@/lib/credits/admin-client';
import { announceCreditsChanged, type CreditAction } from '@/lib/credits/client';
import { cn } from '@/lib/utils';

/** The page's id in the rail, and in `/workspace?view=`. */
export const WORKSPACE_CREDITS_ADMIN_VIEW = 'credits-admin';

const ACTION_LABELS: Record<CreditAction, string> = {
  classroom: 'Make a classroom',
  'visualise-video': 'Make a Visualise video',
  'visualise-lesson': 'Visualise whiteboard lesson',
};

const INPUT =
  'h-[38px] min-w-0 rounded-[11px] border border-[color:var(--ws-line)] bg-white px-3 text-[13.5px] text-[color:var(--ws-ink)] outline-none focus:border-[color:var(--ws-accent-thread)] dark:bg-white/5';

const CARD = 'rounded-xl border border-[color:var(--ws-line)] bg-[var(--ws-surface)] p-4 sm:p-5';

function wholeNumber(value: string): number | null {
  if (!/^-?\d+$/.test(value.trim())) return null;
  return Number(value.trim());
}

function day(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

function Notice({ tone, children }: { tone: 'ok' | 'error'; children: ReactNode }) {
  return (
    <p
      role="status"
      className={cn(
        'text-[13px]',
        tone === 'ok' ? 'text-[#0ea28e]' : 'text-red-600 dark:text-red-400',
      )}
    >
      {children}
    </p>
  );
}

function Label({ text, children }: { text: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[12px] font-medium text-[color:var(--ws-ink-mute)]">
      {text}
      {children}
    </label>
  );
}

// ---- Prices and settings ------------------------------------------------------

function PricesSection({
  state,
  onSaved,
}: {
  state: AdminCreditState;
  onSaved: (next: AdminCreditState) => void;
}) {
  const [prices, setPrices] = useState<Record<CreditAction, string>>(() => ({
    classroom: String(state.prices.classroom),
    'visualise-video': String(state.prices['visualise-video']),
    'visualise-lesson': String(state.prices['visualise-lesson']),
  }));
  const [starter, setStarter] = useState(String(state.settings.starterCredits));
  const [validDays, setValidDays] = useState(String(state.settings.topupValidDays));
  const [maxPages, setMaxPages] = useState(String(state.settings.maxPagesPerClassroom));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = Object.fromEntries(
      Object.entries(prices).map(([action, value]) => [action, wholeNumber(value)]),
    ) as Record<CreditAction, number | null>;
    const starterCredits = wholeNumber(starter);
    const topupValidDays = wholeNumber(validDays);
    const maxPagesPerClassroom = wholeNumber(maxPages);
    if (
      Object.values(parsed).some((value) => value === null || value < 0) ||
      starterCredits === null ||
      starterCredits < 0 ||
      topupValidDays === null ||
      topupValidDays < 1 ||
      maxPagesPerClassroom === null ||
      maxPagesPerClassroom < 0
    ) {
      setNotice({
        tone: 'error',
        text: 'Use whole numbers: prices and starter 0 or more, days 1 or more.',
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const next = await adminCredits.save({
        prices: parsed as Record<CreditAction, number>,
        settings: { starterCredits, topupValidDays, maxPagesPerClassroom },
      });
      onSaved(next);
      announceCreditsChanged();
      setNotice({ tone: 'ok', text: 'Saved. New prices apply to work started from now on.' });
    } catch (error) {
      setNotice({ tone: 'error', text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="ws-section-title">Prices and settings</h2>
      <form onSubmit={save} className={cn(CARD, 'flex flex-col gap-4')} data-testid="admin-prices">
        <div className="grid gap-3 sm:grid-cols-3">
          {(Object.keys(ACTION_LABELS) as CreditAction[]).map((action) => (
            <Label key={action} text={`${ACTION_LABELS[action]} (credits)`}>
              <input
                inputMode="numeric"
                value={prices[action]}
                onChange={(event) =>
                  setPrices((current) => ({ ...current, [action]: event.target.value }))
                }
                className={INPUT}
                data-testid={`admin-price-${action}`}
              />
            </Label>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Label text="Starter credits for new accounts">
            <input
              inputMode="numeric"
              value={starter}
              onChange={(event) => setStarter(event.target.value)}
              className={INPUT}
              data-testid="admin-starter"
            />
          </Label>
          <Label text="Top-up credits last (days)">
            <input
              inputMode="numeric"
              value={validDays}
              onChange={(event) => setValidDays(event.target.value)}
              className={INPUT}
            />
          </Label>
          <Label text="Most pages in one classroom (0: no limit)">
            <input
              inputMode="numeric"
              value={maxPages}
              onChange={(event) => setMaxPages(event.target.value)}
              className={INPUT}
              data-testid="admin-max-pages"
            />
          </Label>
        </div>
        <p className="text-[12px] text-[color:var(--ws-ink-mute)]">
          0 means free. A classroom made in the chat is charged once it has its first page, and
          refunded if it gets none. Starter credits are given once, the first time a new student
          opens the app; changing the amount does not affect students who already have an account.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className="ws-page-btn ws-page-btn-primary">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            Save
          </button>
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        </div>
      </form>
    </section>
  );
}

// ---- Bonus codes ----------------------------------------------------------------

function CodesSection({
  codes,
  onCodes,
}: {
  codes: AdminBonusCode[];
  onCodes: (codes: AdminBonusCode[]) => void;
}) {
  const [code, setCode] = useState('');
  const [credits, setCredits] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [expires, setExpires] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const amount = wholeNumber(credits);
    const uses = maxUses.trim() ? wholeNumber(maxUses) : null;
    if (
      !code.trim() ||
      amount === null ||
      amount <= 0 ||
      (maxUses.trim() && (uses === null || uses <= 0))
    ) {
      setNotice({
        tone: 'error',
        text: 'Enter a code, credits above 0, and a use limit above 0 or none.',
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { codes: next } = await adminCredits.createCode({
        code,
        credits: amount,
        maxUses: uses,
        // The end of the chosen day, in the admin's time zone.
        expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
        validDays: null,
        note: note.trim() || null,
      });
      onCodes(next);
      setNotice({ tone: 'ok', text: `Code ${code.trim().toUpperCase()} created.` });
      setCode('');
      setCredits('');
      setMaxUses('');
      setExpires('');
      setNote('');
    } catch (error) {
      setNotice({ tone: 'error', text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (target: AdminBonusCode) => {
    try {
      const { codes: next } = await adminCredits.setCodeActive(target.code, !target.active);
      onCodes(next);
    } catch (error) {
      setNotice({ tone: 'error', text: (error as Error).message });
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="ws-section-title">Bonus codes</h2>
      <form onSubmit={create} className={cn(CARD, 'flex flex-col gap-4')} data-testid="admin-codes">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Label text="Code">
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="STUDYZI-JOIN"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={40}
              className={cn(INPUT, 'uppercase')}
              data-testid="admin-code"
            />
          </Label>
          <Label text="Credits it gives">
            <input
              inputMode="numeric"
              value={credits}
              onChange={(event) => setCredits(event.target.value)}
              className={INPUT}
              data-testid="admin-code-credits"
            />
          </Label>
          <Label text="Use limit (empty: no limit)">
            <input
              inputMode="numeric"
              value={maxUses}
              onChange={(event) => setMaxUses(event.target.value)}
              className={INPUT}
            />
          </Label>
          <Label text="Last day to use (optional)">
            <input
              type="date"
              value={expires}
              onChange={(event) => setExpires(event.target.value)}
              className={INPUT}
            />
          </Label>
        </div>
        <Label text="Note for yourself (optional)">
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="WhatsApp community, December"
            maxLength={200}
            className={INPUT}
          />
        </Label>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className="ws-page-btn ws-page-btn-primary">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            Create code
          </button>
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        </div>
      </form>

      {codes.length > 0 && (
        <ul className="divide-y divide-[color:var(--ws-line)] rounded-xl border border-[color:var(--ws-line)] bg-[var(--ws-surface)]">
          {codes.map((item) => (
            <li
              key={item.code}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-[13px]"
            >
              <span
                className={cn(
                  'font-mono font-semibold',
                  item.active
                    ? 'text-[color:var(--ws-ink)]'
                    : 'text-[color:var(--ws-ink-mute)] line-through',
                )}
              >
                {item.code}
              </span>
              <span className="text-[color:var(--ws-ink)]">+{item.credits}</span>
              <span className="text-[color:var(--ws-ink-mute)]">
                used {item.uses}
                {item.maxUses !== null ? ` of ${item.maxUses}` : ''}
              </span>
              <span className="text-[color:var(--ws-ink-mute)]">
                {item.expiresAt ? `until ${day(item.expiresAt)}` : 'no end date'}
              </span>
              {item.note && (
                <span className="order-last basis-full truncate text-[12px] text-[color:var(--ws-ink-mute)]">
                  {item.note}
                </span>
              )}
              <button
                type="button"
                onClick={() => void toggle(item)}
                className="ws-page-btn ml-auto h-8 px-3 text-[12.5px]"
              >
                {item.active ? 'Switch off' : 'Switch on'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---- Plans, packs and payments ----------------------------------------------------

function money(cents: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** "4.99" -> 499 cents; null when it is not a price. */
function priceCents(value: string): number | null {
  const text = value.trim().replace(/^\$/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents > 0 ? cents : null;
}

const PAYMENT_TONES: Record<AdminPayment['status'], string> = {
  paid: 'bg-[#12b8a1]/15 text-[#0ea28e]',
  failed: 'bg-[#ee4623]/10 text-[#ee4623]',
  expired: 'bg-[#ee4623]/10 text-[#ee4623]',
  pending: 'bg-[var(--ws-accent-wash)] text-[color:var(--ws-ink-mute)]',
  created: 'bg-[var(--ws-accent-wash)] text-[color:var(--ws-ink-mute)]',
};

function PaymentRows({ payments, showOwner }: { payments: AdminPayment[]; showOwner: boolean }) {
  return (
    <ul className="divide-y divide-[color:var(--ws-line)] rounded-lg border border-[color:var(--ws-line)]">
      {payments.map((payment) => (
        <li
          key={payment.id}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[12.5px]"
        >
          <span className="min-w-0 flex-1 truncate text-[color:var(--ws-ink)]">
            {payment.productName}
            {showOwner ? ` · ${payment.ownerEmail || payment.ownerId}` : ''}
          </span>
          <span
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
              PAYMENT_TONES[payment.status],
            )}
          >
            {payment.status}
            {payment.providerStatus ? ` (${payment.providerStatus})` : ''}
          </span>
          <span className="shrink-0 text-[color:var(--ws-ink-mute)]">{day(payment.createdAt)}</span>
          <span className="w-16 shrink-0 text-right font-medium tabular-nums text-[color:var(--ws-ink)]">
            {money(payment.priceCents, payment.currency)}
          </span>
          {(payment.failure || payment.providerRef) && (
            <span className="basis-full truncate text-[11.5px] text-[color:var(--ws-ink-mute)]">
              {[payment.providerRef ? `Pesepay ref ${payment.providerRef}` : null, payment.failure]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

const EMPTY_PRODUCT = {
  kind: 'plan' as 'plan' | 'pack',
  name: '',
  credits: '',
  price: '',
  days: '30',
  description: '',
  sort: '0',
};

function StoreSection() {
  const [store, setStore] = useState<AdminStore | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_PRODUCT);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(() => {
    adminCredits
      .store()
      .then(setStore)
      .catch((failure) => setError((failure as Error).message));
  }, []);
  useEffect(load, [load]);

  const edit = (product: AdminProduct) => {
    setEditing(product.id);
    setNotice(null);
    setForm({
      kind: product.kind,
      name: product.name,
      credits: String(product.credits),
      price: (product.priceCents / 100).toFixed(2),
      days: String(product.periodDays ?? 30),
      description: product.description ?? '',
      sort: String(product.sort),
    });
  };

  const reset = () => {
    setEditing(null);
    setForm(EMPTY_PRODUCT);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const credits = wholeNumber(form.credits);
    const cents = priceCents(form.price);
    const days = wholeNumber(form.days);
    const sort = wholeNumber(form.sort) ?? 0;
    if (!form.name.trim() || credits === null || credits <= 0 || cents === null) {
      setNotice({ tone: 'error', text: 'Enter a name, credits above 0 and a price like 4.99.' });
      return;
    }
    if (form.kind === 'plan' && (days === null || days < 1 || days > 366)) {
      setNotice({ tone: 'error', text: 'A plan lasts 1 to 366 days.' });
      return;
    }
    const input = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      credits,
      priceCents: cents,
      sort,
      ...(form.kind === 'plan' ? { periodDays: days! } : {}),
    };
    setBusy(true);
    setNotice(null);
    try {
      if (editing) await adminCredits.updateProduct(editing, input);
      else await adminCredits.createProduct({ ...input, kind: form.kind });
      setNotice({ tone: 'ok', text: editing ? `${input.name} saved.` : `${input.name} added.` });
      reset();
      load();
    } catch (failure) {
      setNotice({ tone: 'error', text: (failure as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (product: AdminProduct) => {
    try {
      await adminCredits.updateProduct(product.id, { active: !product.active });
      load();
    } catch (failure) {
      setNotice({ tone: 'error', text: (failure as Error).message });
    }
  };

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!store) return null;

  return (
    <section className="flex flex-col gap-3" data-testid="admin-store">
      <h2 className="ws-section-title">Plans and top-up packs</h2>
      <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]" data-testid="admin-pesepay">
        {store.pesepay.configured
          ? `Pesepay is connected (${store.pesepay.live ? 'LIVE: real money' : 'sandbox: test payments only'}). Students see the products switched on below.`
          : 'Pesepay is not connected yet: add PESEPAY_INTEGRATION_KEY and PESEPAY_ENCRYPTION_KEY to the server. Until then students see no plans or packs.'}
      </p>
      <form
        onSubmit={save}
        className={cn(CARD, 'flex flex-col gap-4')}
        data-testid="admin-product-form"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Label text="Type">
            <select
              value={form.kind}
              disabled={!!editing}
              onChange={(event) =>
                setForm({ ...form, kind: event.target.value as 'plan' | 'pack' })
              }
              className={INPUT}
              data-testid="admin-product-kind"
            >
              <option value="plan">Monthly plan</option>
              <option value="pack">Top-up pack</option>
            </select>
          </Label>
          <Label text="Name">
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder={form.kind === 'plan' ? 'Student' : 'Extra 50'}
              maxLength={60}
              className={INPUT}
              data-testid="admin-product-name"
            />
          </Label>
          <Label text="Credits">
            <input
              inputMode="numeric"
              value={form.credits}
              onChange={(event) => setForm({ ...form, credits: event.target.value })}
              className={INPUT}
              data-testid="admin-product-credits"
            />
          </Label>
          <Label text="Price (USD)">
            <input
              inputMode="decimal"
              value={form.price}
              onChange={(event) => setForm({ ...form, price: event.target.value })}
              placeholder="4.99"
              className={INPUT}
              data-testid="admin-product-price"
            />
          </Label>
          {form.kind === 'plan' && (
            <Label text="Days per period">
              <input
                inputMode="numeric"
                value={form.days}
                onChange={(event) => setForm({ ...form, days: event.target.value })}
                className={INPUT}
              />
            </Label>
          )}
          <Label text="Order (lower shows first)">
            <input
              inputMode="numeric"
              value={form.sort}
              onChange={(event) => setForm({ ...form, sort: event.target.value })}
              className={INPUT}
            />
          </Label>
          <div className="sm:col-span-2">
            <Label text="Short description (optional, students see it)">
              <input
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
                placeholder="About 6 classrooms a month"
                maxLength={200}
                className={INPUT}
              />
            </Label>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className="ws-page-btn ws-page-btn-primary">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {editing ? 'Save changes' : form.kind === 'plan' ? 'Add plan' : 'Add pack'}
          </button>
          {editing && (
            <button type="button" onClick={reset} className="ws-page-btn">
              Cancel
            </button>
          )}
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        </div>
        <p className="text-[12px] text-[color:var(--ws-ink-mute)]">
          Changing a product never changes past payments. Switch a product off to stop selling it.
        </p>
      </form>

      {store.products.length > 0 && (
        <ul className="divide-y divide-[color:var(--ws-line)] rounded-xl border border-[color:var(--ws-line)] bg-[var(--ws-surface)]">
          {store.products.map((product) => (
            <li
              key={product.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-[13px]"
              data-testid="admin-product"
            >
              <span
                className={cn(
                  'font-semibold',
                  product.active
                    ? 'text-[color:var(--ws-ink)]'
                    : 'text-[color:var(--ws-ink-mute)] line-through',
                )}
              >
                {product.name}
              </span>
              <span className="text-[color:var(--ws-ink-mute)]">
                {product.kind === 'plan' ? `plan, ${product.periodDays} days` : 'top-up pack'}
              </span>
              <span className="text-[color:var(--ws-ink)]">{product.credits} credits</span>
              <span className="font-medium tabular-nums text-[color:var(--ws-ink)]">
                {money(product.priceCents, product.currency)}
              </span>
              <span className="ml-auto flex gap-2">
                <button
                  type="button"
                  onClick={() => edit(product)}
                  className="ws-page-btn h-8 px-3 text-[12.5px]"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void toggle(product)}
                  className="ws-page-btn h-8 px-3 text-[12.5px]"
                >
                  {product.active ? 'Switch off' : 'Switch on'}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-2 text-[13px] font-semibold text-[color:var(--ws-ink)]">Recent payments</h3>
      {store.payments.length ? (
        <PaymentRows payments={store.payments} showOwner />
      ) : (
        <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]">No payments yet.</p>
      )}
    </section>
  );
}

// ---- Students -------------------------------------------------------------------

function historyText(item: AdminStudentDetail['history'][number]): string {
  if (item.entry === 'hold') return `Used: ${item.action ?? 'work'}`;
  if (item.entry === 'release') return `Refunded: ${item.action ?? 'work'}`;
  if (item.source === 'starter') return 'Welcome credits';
  if (item.source === 'bonus') return `Bonus code ${item.code ?? ''}`.trim();
  if (item.source === 'purchase') return 'Bought';
  if (item.source === 'plan') return 'Plan credits';
  return item.note ? `Admin: ${item.note}` : 'Adjusted';
}

function StudentDetail({ ownerId, onChanged }: { ownerId: string; onChanged: () => void }) {
  const [detail, setDetail] = useState<AdminStudentDetail | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    setDetail(null);
    adminCredits
      .student(ownerId)
      .then((next) => live && setDetail(next))
      .catch((error) => live && setNotice({ tone: 'error', text: (error as Error).message }));
    return () => {
      live = false;
    };
  }, [ownerId]);

  const adjust = async (event: FormEvent) => {
    event.preventDefault();
    const value = wholeNumber(amount);
    if (value === null || value === 0 || !reason.trim()) {
      setNotice({ tone: 'error', text: 'Enter a whole number (negative to remove) and a reason.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const next = await adminCredits.adjust(ownerId, value, reason.trim());
      setDetail((current) => (current ? { ...current, ...next } : current));
      setNotice({
        tone: 'ok',
        text: `${value > 0 ? 'Added' : 'Removed'} ${Math.abs(value)} credits.`,
      });
      setAmount('');
      setReason('');
      onChanged();
      // The admin may have changed their own balance: refresh the account block.
      announceCreditsChanged();
    } catch (error) {
      setNotice({ tone: 'error', text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (!detail) {
    return notice ? (
      <Notice tone={notice.tone}>{notice.text}</Notice>
    ) : (
      <Loader2 className="size-5 animate-spin text-[color:var(--ws-ink-mute)]" aria-hidden="true" />
    );
  }

  return (
    <div className={cn(CARD, 'flex flex-col gap-4')} data-testid="admin-student">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold text-[color:var(--ws-ink)]">
            {detail.student.name || detail.student.email || detail.student.ownerId}
          </p>
          <p className="truncate text-[12.5px] text-[color:var(--ws-ink-mute)]">
            {[detail.student.email, detail.student.level].filter(Boolean).join(' · ')} · joined{' '}
            {day(detail.student.joinedAt)}
          </p>
        </div>
        <p className="text-[22px] font-bold tabular-nums text-[color:var(--ws-ink)]">
          {detail.balance.total}
          <span className="ml-1 text-[13px] font-normal text-[color:var(--ws-ink-mute)]">
            credits
          </span>
        </p>
      </div>

      <form onSubmit={adjust} className="flex flex-wrap items-end gap-2">
        <Label text="Add (or remove with -)">
          <input
            inputMode="numeric"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="10 or -10"
            className={cn(INPUT, 'w-32')}
            data-testid="admin-adjust-amount"
          />
        </Label>
        <div className="min-w-[200px] flex-1">
          <Label text="Reason (the student sees it)">
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="EcoCash payment, ref 12345"
              maxLength={200}
              className={INPUT}
              data-testid="admin-adjust-reason"
            />
          </Label>
        </div>
        <button type="submit" disabled={busy} className="ws-page-btn ws-page-btn-primary">
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          Apply
        </button>
      </form>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      {detail.plan.current ? (
        <p className="text-[12.5px] text-[color:var(--ws-ink)]" data-testid="admin-student-plan">
          Plan: {detail.plan.current.name}, until {day(detail.plan.current.endsAt)}
        </p>
      ) : detail.plan.ended ? (
        <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]">
          Plan {detail.plan.ended.name} ended {day(detail.plan.ended.endedAt)}
        </p>
      ) : null}
      {detail.payments.length > 0 && <PaymentRows payments={detail.payments} showOwner={false} />}

      {detail.history.length > 0 ? (
        <ul className="divide-y divide-[color:var(--ws-line)] rounded-lg border border-[color:var(--ws-line)]">
          {detail.history.map((item) => (
            <li key={item.id} className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
              <span className="min-w-0 flex-1 truncate text-[color:var(--ws-ink)]">
                {historyText(item)}
                {item.subject ? ` · ${item.subject}` : ''}
                {item.pending ? ' (pending)' : ''}
              </span>
              <span className="shrink-0 text-[color:var(--ws-ink-mute)]">{day(item.at)}</span>
              <span
                className={cn(
                  'w-12 shrink-0 text-right font-medium tabular-nums',
                  item.delta >= 0 ? 'text-[#0ea28e]' : 'text-[color:var(--ws-ink)]',
                )}
              >
                {item.delta > 0 ? `+${item.delta}` : item.delta}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12.5px] text-[color:var(--ws-ink-mute)]">No activity yet.</p>
      )}
    </div>
  );
}

function StudentsSection() {
  const [query, setQuery] = useState('');
  const [students, setStudents] = useState<AdminStudent[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(async (q: string) => {
    setError(null);
    try {
      setStudents((await adminCredits.students(q)).students);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void search(query), 250);
    return () => clearTimeout(timer);
  }, [query, search]);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="ws-section-title">Students</h2>
      <label className="ws-page-search" style={{ width: '100%' }}>
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by email or name"
          aria-label="Search by email or name"
          className="min-w-0 flex-1 bg-transparent outline-none"
          data-testid="admin-student-search"
        />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      {students && students.length === 0 && (
        <p className="text-[13px] text-[color:var(--ws-ink-mute)]">No students found.</p>
      )}
      {students && students.length > 0 && (
        <ul className="divide-y divide-[color:var(--ws-line)] rounded-xl border border-[color:var(--ws-line)] bg-[var(--ws-surface)]">
          {students.map((item) => (
            <li key={item.ownerId}>
              <button
                type="button"
                onClick={() => setSelected(selected === item.ownerId ? null : item.ownerId)}
                className={cn(
                  'flex w-full items-center gap-3 px-4 py-3 text-left text-[13px] hover:bg-[var(--ws-accent-wash)]',
                  selected === item.ownerId && 'bg-[var(--ws-accent-wash)]',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium text-[color:var(--ws-ink)]">
                    {item.name || item.email || item.ownerId}
                  </span>
                  <span className="truncate text-[12px] text-[color:var(--ws-ink-mute)]">
                    {[item.email, item.level].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 text-[12px] text-[color:var(--ws-ink-mute)]">
                  seen {day(item.lastSeenAt)}
                </span>
                <span className="w-14 shrink-0 text-right font-semibold tabular-nums text-[color:var(--ws-ink)]">
                  {item.balance}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && <StudentDetail ownerId={selected} onChanged={() => void search(query)} />}
    </section>
  );
}

// ---- The page ---------------------------------------------------------------------

export function WorkspaceCreditsAdminPage() {
  const [state, setState] = useState<AdminCreditState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminCredits
      .state()
      .then(setState)
      .catch((failure) => setError((failure as Error).message));
  }, []);

  return (
    <main
      data-testid="workspace-credits-admin-page"
      aria-label="Credits admin"
      className="ws-canvas ws-page relative flex min-w-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto w-full max-w-[960px] px-4 pb-16 pt-4 sm:px-6 md:pt-10 lg:px-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="ws-page-title min-w-0">Credits admin</h1>
        </header>
        {error ? (
          <div className="mt-6">
            <Notice tone="error">{error}</Notice>
          </div>
        ) : !state ? (
          <div className="ws-page-empty">
            <Loader2 className="mx-auto size-5 animate-spin" aria-hidden="true" />
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-8">
            <PricesSection state={state} onSaved={setState} />
            <CodesSection
              codes={state.codes}
              onCodes={(codes) =>
                setState((current) => (current ? { ...current, codes } : current))
              }
            />
            <StoreSection />
            <StudentsSection />
          </div>
        )}
      </div>
    </main>
  );
}
