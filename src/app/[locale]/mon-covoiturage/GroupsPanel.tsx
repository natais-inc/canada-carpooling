'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { UsersRound, Check, X, Loader2, Car, Crown, Mail } from 'lucide-react';

export type GroupMember = { membershipId: string; name: string; status: string; isCreator: boolean };
export type Group = { id: string; name: string; myMembershipId: string; myStatus: string; members: GroupMember[] };

export const MAX_GROUP_MEMBERS = 4;

/** The caller's groups for one membership — shared by the match list and the groups panel. */
export function useMyGroups(membershipId: string) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const reload = useCallback(async () => {
    try {
      const res = await fetch('/api/employee/groups');
      const b = await res.json().catch(() => ({ groups: [] }));
      setGroups((b.groups || []).filter((g: Group) => g.myMembershipId === membershipId));
    } catch {
      setGroups([]);
    }
  }, [membershipId]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { groups, reload };
}

/**
 * Where a one-click invitation goes: the first group the member is ACTIVE in that
 * still has room. `hasActive` tells "no group yet" (→ create one) from "all full".
 */
export function inviteTarget(groups: Group[] | null) {
  const active = (groups || []).filter((g) => g.myStatus === 'ACTIVE');
  return {
    hasActive: active.length > 0,
    target: active.find((g) => g.members.length < MAX_GROUP_MEMBERS) || null,
    active,
  };
}

/**
 * Invite a colleague (by membership id or, as a fallback, by email) into the
 * member's group — creating the group on the first invitation.
 * Returns null on success, 'already' when the colleague was already invited
 * (no new e-mail is sent), or an error code from the API.
 */
export async function inviteColleague(
  membershipId: string,
  groups: Group[] | null,
  invitee: { membershipId?: string; email?: string },
  locale: string,
): Promise<string | null> {
  const { hasActive, target } = inviteTarget(groups);
  if (hasActive && !target) return 'group_full';
  try {
    const res = target
      ? await fetch('/api/employee/groups', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            groupId: target.id,
            membershipId,
            action: 'invite',
            inviteeMembershipId: invitee.membershipId,
            inviteeEmail: invitee.email,
          }),
        })
      : await fetch('/api/employee/groups', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            membershipId,
            locale,
            memberIds: invitee.membershipId ? [invitee.membershipId] : [],
            memberEmails: invitee.email ? [invitee.email] : [],
          }),
        });
    const b = await res.json().catch(() => ({}));
    if (res.ok) return b.already ? 'already' : null;
    return typeof b.error === 'string' ? b.error : 'error';
  } catch {
    return 'error';
  }
}

export function inviteErrorText(code: string, t: any) {
  if (code === 'colleague_not_found') return t('inviteNotFound');
  if (code === 'group_full') return t('groupFull');
  return t('inviteError');
}

export default function GroupsPanel({
  membershipId, t, locale, groups, reload,
}: {
  membershipId: string; t: any; locale: string; groups: Group[] | null; reload: () => Promise<void>;
}) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [showEmail, setShowEmail] = useState(false);
  const [sending, setSending] = useState(false);
  const [emailMsg, setEmailMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmMsg, setConfirmMsg] = useState<Record<string, string>>({});

  async function inviteByEmail() {
    const value = email.trim();
    if (sending || !value) return;
    setSending(true);
    setEmailMsg(null);
    const err = await inviteColleague(membershipId, groups, { email: value }, locale);
    if (err === 'already') {
      setEmail('');
      setEmailMsg({ ok: true, text: t('invitePending') });
    } else if (err) {
      setEmailMsg({ ok: false, text: inviteErrorText(err, t) });
    } else {
      setEmail('');
      setEmailMsg({ ok: true, text: t('inviteDone') });
      await reload();
    }
    setSending(false);
  }

  async function respond(groupId: string, action: 'accept' | 'decline' | 'leave') {
    setBusy(groupId + action);
    try {
      await fetch('/api/employee/groups', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId, membershipId, action }),
      });
      await reload();
    } finally {
      setBusy(null);
    }
  }

  async function confirmTrip(groupId: string) {
    setBusy(groupId + 'trip');
    try {
      const res = await fetch('/api/employee/group-trip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId, membershipId }),
      });
      const b = await res.json().catch(() => ({}));
      if (res.ok) {
        setConfirmMsg((prev) => ({ ...prev, [groupId]: t('groupConfirmed', { count: b.logged ?? 0 }) }));
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  const field =
    'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none bg-white';

  return (
    <div className="mt-6 border-t border-gray-100 pt-5">
      <div className="flex items-center gap-2 mb-1">
        <UsersRound className="h-4 w-4 text-brand-600" />
        <h4 className="text-base font-semibold text-gray-900">{t('groupsTitle')}</h4>
      </div>
      <p className="text-sm text-gray-500 mb-3">{t('groupsIntro')}</p>

      {groups === null ? (
        <p className="text-sm text-gray-400 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> …</p>
      ) : (
        <div className="flex flex-col gap-3">
          {groups.length === 0 ? (
            <p className="text-sm text-gray-500">{t('groupsEmpty')}</p>
          ) : (
            groups.map((g) => (
              <div key={g.id} className="rounded-lg border border-gray-200 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-gray-900">{g.name}</span>
                  {g.myStatus === 'INVITED' ? (
                    <span className="text-xs bg-orange-100 text-orange-700 rounded-full px-2 py-0.5">{t('groupPending')}</span>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-2 mt-2">
                  {g.members.map((mm) => (
                    <span
                      key={mm.membershipId}
                      className={`inline-flex items-center gap-1 text-xs rounded-full px-2 py-0.5 ${
                        mm.status === 'ACTIVE' ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {mm.isCreator ? <Crown className="h-3 w-3" /> : null}
                      {mm.name}
                      {mm.status === 'INVITED' ? ` · ${t('groupPending')}` : ''}
                    </span>
                  ))}
                </div>

                {g.myStatus === 'INVITED' ? (
                  <div className="flex gap-2 mt-3">
                    <button
                      onClick={() => respond(g.id, 'accept')}
                      disabled={!!busy}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 text-white text-sm font-medium px-3 py-1.5 hover:bg-brand-700 disabled:opacity-50"
                    >
                      {busy === g.id + 'accept' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      {t('groupAccept')}
                    </button>
                    <button
                      onClick={() => respond(g.id, 'decline')}
                      disabled={!!busy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 text-gray-600 text-sm font-medium px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50"
                    >
                      <X className="h-4 w-4" /> {t('groupDecline')}
                    </button>
                  </div>
                ) : (
                  <div className="mt-3">
                    <button
                      onClick={() => confirmTrip(g.id)}
                      disabled={!!busy}
                      className="inline-flex items-center gap-2 rounded-lg bg-green-600 text-white text-sm font-medium px-4 py-2 hover:bg-green-700 disabled:opacity-50"
                    >
                      {busy === g.id + 'trip' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Car className="h-4 w-4" />}
                      {t('groupConfirmToday')}
                    </button>
                    {confirmMsg[g.id] ? <span className="ml-3 text-sm text-green-700">{confirmMsg[g.id]}</span> : null}
                    <p className="text-xs text-gray-400 mt-2">{t('groupDriverHint')}</p>
                    <button
                      onClick={() => respond(g.id, 'leave')}
                      disabled={!!busy}
                      className="text-xs text-gray-400 hover:text-gray-600 mt-1"
                    >
                      {t('groupLeave')}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}

          {!showEmail ? (
            <button
              onClick={() => { setShowEmail(true); setEmailMsg(null); }}
              className="inline-flex items-center gap-1.5 self-start text-xs text-gray-500 hover:text-brand-700"
            >
              <Mail className="h-3.5 w-3.5" /> {t('inviteByEmailLink')}
            </button>
          ) : (
            <div className="rounded-lg border border-gray-200 p-4 flex flex-col gap-3">
              <input
                className={field}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('inviteEmailPh')}
                maxLength={255}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={inviteByEmail}
                  disabled={sending || !email.trim()}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand-600 text-white text-sm font-medium px-4 py-2 hover:bg-brand-700 disabled:opacity-50"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {t('inviteSend')}
                </button>
                <button
                  onClick={() => { setShowEmail(false); setEmail(''); setEmailMsg(null); }}
                  className="rounded-lg border border-gray-300 text-gray-600 text-sm font-medium px-4 py-2 hover:bg-gray-50"
                >
                  {t('groupCancel')}
                </button>
                {emailMsg ? (
                  <span className={`text-sm ${emailMsg.ok ? 'text-green-700' : 'text-red-600'}`}>{emailMsg.text}</span>
                ) : null}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
