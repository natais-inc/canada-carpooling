/**
 * CarpoolWork — carpool groups (2–4 colleagues who alternate as driver).
 * A group belongs to a company; members are ACTIVE memberships of that company.
 *   GET   → the caller's groups (invited + active) with members
 *   POST  { membershipId, memberIds?[], memberEmails?[], name?, locale? } → create a group.
 *         memberIds are membership ids taken from the caller's matches (one-click invite);
 *         memberEmails is the fallback for a colleague who isn't in the matches.
 *         When invitees are given but none is a valid colleague, nothing is created.
 *   PATCH { groupId, membershipId, action:'accept'|'decline'|'leave' }
 *   PATCH { groupId, membershipId, action:'invite', inviteeMembershipId | inviteeEmail }
 *         → an ACTIVE member adds a colleague to a group that isn't full.
 * Every new invitation e-mails the invitee (French and English in one message).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { sendEmail, groupInviteEmail, appBaseUrl, emailConfigured } from '@/lib/email';

export const dynamic = 'force-dynamic';

const MAX_MEMBERS = 4;

async function callerUserId(): Promise<string | null> {
  const session = await getServerSession(authOptions);
  return ((session?.user as { id?: string } | undefined)?.id) ?? null;
}

/** The caller's own membership by id, or null if it isn't theirs. */
async function ownMembership(userId: string, membershipId: string) {
  const m = await prisma.companyMembership.findUnique({
    where: { id: membershipId },
    select: { id: true, userId: true, companyId: true, status: true },
  });
  if (!m || m.userId !== userId) return null;
  return m;
}

/**
 * Turn requested invitees (membership ids and/or emails) into membership ids of
 * ACTIVE colleagues in the same company — never the caller, no duplicates, at
 * most MAX_MEMBERS - 1. Unknown ids/emails are silently dropped.
 */
async function resolveInvitees(companyId: string, selfId: string, ids: string[], emails: string[]) {
  const out: string[] = [];
  const add = (id: string) => {
    if (id !== selfId && !out.includes(id) && out.length < MAX_MEMBERS - 1) out.push(id);
  };
  if (ids.length > 0) {
    const rows: { id: string }[] = await prisma.companyMembership.findMany({
      where: { id: { in: ids.slice(0, 10) }, companyId, status: 'ACTIVE' },
      select: { id: true },
    });
    for (const id of ids) if (rows.some((r: { id: string }) => r.id === id)) add(id);
  }
  for (const email of emails.slice(0, 10)) {
    const c = await prisma.companyMembership.findFirst({
      where: { companyId, status: 'ACTIVE', user: { email } },
      select: { id: true },
    });
    if (c) add(c.id);
  }
  return out;
}

/** Default name for a group created in one click, from the creator's first name. */
async function defaultGroupName(membershipId: string, locale: string) {
  const m = await prisma.companyMembership.findUnique({
    where: { id: membershipId },
    select: { user: { select: { firstName: true } } },
  });
  const first = String(m?.user?.firstName || '').trim().slice(0, 40);
  if (locale === 'en') return first ? `${first}'s carpool` : 'Carpool group';
  if (!first) return 'Groupe de covoiturage';
  // French elision: « Covoiturage d'Alice », « Covoiturage de Bruno ».
  return /^[aeiouyàâäéèêëîïôöùûüœæ]/i.test(first) ? `Covoiturage d'${first}` : `Covoiturage de ${first}`;
}

function cleanList(v: unknown, lower = false): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x: unknown) => String(x || '').trim())
    .map((x: string) => (lower ? x.toLowerCase() : x))
    .filter(Boolean);
}

/**
 * E-mail each newly invited colleague so the invitation doesn't wait for their
 * next visit. Best-effort: a failed or skipped e-mail never fails the request
 * (the invitation is already saved and visible in their space).
 */
async function notifyInvitees(groupId: string, inviterMembershipId: string, inviteeIds: string[]) {
  if (inviteeIds.length === 0 || !emailConfigured()) return;
  try {
    const [group, inviter, invitees] = await Promise.all([
      prisma.carpoolGroup.findUnique({
        where: { id: groupId },
        select: { name: true, company: { select: { name: true } } },
      }),
      prisma.companyMembership.findUnique({
        where: { id: inviterMembershipId },
        select: { user: { select: { firstName: true, lastName: true } } },
      }),
      prisma.companyMembership.findMany({
        where: { id: { in: inviteeIds } },
        select: { user: { select: { email: true, preferredLanguage: true } } },
      }),
    ]);
    if (!group || !inviter) return;
    const inviterName =
      [inviter.user.firstName, inviter.user.lastName].filter(Boolean).join(' ').trim() || 'CarpoolWork';
    const base = appBaseUrl();
    const urls = { fr: `${base}/fr/mon-covoiturage`, en: `${base}/en/mon-covoiturage` };
    for (const m of invitees as { user: { email: string; preferredLanguage: string } }[]) {
      if (!m.user?.email) continue;
      const lang = m.user.preferredLanguage === 'en' ? 'en' : 'fr';
      const tpl = groupInviteEmail(lang, { inviter: inviterName, group: group.name, company: group.company.name }, urls);
      await sendEmail({ to: m.user.email, subject: tpl.subject, html: tpl.html, text: tpl.text });
    }
  } catch (e) {
    console.error('[groups] invitation e-mail failed', (e as Error)?.message || e);
  }
}

type MemberOut = { membershipId: string; name: string; status: string; isCreator: boolean };

async function shapeGroup(groupId: string) {
  const g = await prisma.carpoolGroup.findUnique({
    where: { id: groupId },
    select: {
      id: true, name: true, createdByMembershipId: true,
      members: {
        where: { status: { in: ['INVITED', 'ACTIVE'] } },
        select: {
          membershipId: true,
          status: true,
          membership: { select: { user: { select: { firstName: true, lastName: true } } } },
        },
      },
    },
  });
  if (!g) return null;
  type RawMember = { membershipId: string; status: string; membership: { user: { firstName: string | null; lastName: string | null } } };
  const members: MemberOut[] = (g.members as RawMember[]).map((mm) => ({
    membershipId: mm.membershipId,
    name: [mm.membership.user.firstName, mm.membership.user.lastName].filter(Boolean).join(' ').trim() || '—',
    status: mm.status,
    isCreator: mm.membershipId === g.createdByMembershipId,
  }));
  return { id: g.id, name: g.name, createdByMembershipId: g.createdByMembershipId, members };
}

export async function GET() {
  const userId = await callerUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const mine = await prisma.carpoolGroupMember.findMany({
      where: { status: { in: ['INVITED', 'ACTIVE'] }, membership: { userId } },
      select: { groupId: true, status: true, membershipId: true },
    });
    const groups = [];
    for (const row of mine) {
      const shaped = await shapeGroup(row.groupId);
      if (shaped) groups.push({ ...shaped, myMembershipId: row.membershipId, myStatus: row.status });
    }
    return NextResponse.json({ groups });
  } catch {
    // Table may not exist pre-migration — degrade gracefully.
    return NextResponse.json({ groups: [] });
  }
}

export async function POST(req: NextRequest) {
  const userId = await callerUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid_body' }, { status: 400 }); }

  const membershipId = String(body?.membershipId || '');
  const locale = body?.locale === 'en' ? 'en' : 'fr';
  const ids = cleanList(body?.memberIds);
  const emails = cleanList(body?.memberEmails, true);
  if (!membershipId) return NextResponse.json({ error: 'invalid_args' }, { status: 400 });

  const me = await ownMembership(userId, membershipId);
  if (!me) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (me.status !== 'ACTIVE') return NextResponse.json({ error: 'not_active' }, { status: 409 });

  // Resolve invitees first so a group is never created around an invalid invitation.
  const invitees = await resolveInvitees(me.companyId, membershipId, ids, emails);
  if (ids.length + emails.length > 0 && invitees.length === 0) {
    return NextResponse.json({ error: 'colleague_not_found' }, { status: 404 });
  }

  const name = String(body?.name || '').trim().slice(0, 80) || (await defaultGroupName(membershipId, locale));

  // One write: the creator (active) and the invitees are created with the group.
  const group = await prisma.carpoolGroup.create({
    data: {
      companyId: me.companyId,
      name,
      createdByMembershipId: membershipId,
      members: {
        create: [
          { membershipId, status: 'ACTIVE' },
          ...invitees.map((id: string) => ({ membershipId: id, status: 'INVITED' as const })),
        ],
      },
    },
    select: { id: true },
  });

  await notifyInvitees(group.id, membershipId, invitees);

  const shaped = await shapeGroup(group.id);
  return NextResponse.json({ ok: true, group: shaped, invited: invitees.length });
}

export async function PATCH(req: NextRequest) {
  const userId = await callerUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid_body' }, { status: 400 }); }

  const groupId = String(body?.groupId || '');
  const membershipId = String(body?.membershipId || '');
  const action = String(body?.action || '');
  if (!groupId || !membershipId || !['accept', 'decline', 'leave', 'invite'].includes(action)) {
    return NextResponse.json({ error: 'invalid_args' }, { status: 400 });
  }

  const me = await ownMembership(userId, membershipId);
  if (!me) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  if (action === 'invite') {
    if (me.status !== 'ACTIVE') return NextResponse.json({ error: 'not_active' }, { status: 409 });
    // Only an active member of the group can invite into it.
    const mine = await prisma.carpoolGroupMember.findUnique({
      where: { groupId_membershipId: { groupId, membershipId } },
      select: { status: true, group: { select: { companyId: true } } },
    });
    if (!mine || mine.status !== 'ACTIVE' || mine.group.companyId !== me.companyId) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }

    const inviteeIds = cleanList([body?.inviteeMembershipId]);
    const inviteeEmails = cleanList([body?.inviteeEmail], true);
    if (inviteeIds.length + inviteeEmails.length === 0) {
      return NextResponse.json({ error: 'invalid_args' }, { status: 400 });
    }
    const [inviteeId] = await resolveInvitees(me.companyId, membershipId, inviteeIds, inviteeEmails);
    if (!inviteeId) return NextResponse.json({ error: 'colleague_not_found' }, { status: 404 });

    const existing = await prisma.carpoolGroupMember.findUnique({
      where: { groupId_membershipId: { groupId, membershipId: inviteeId } },
      select: { id: true, status: true },
    });
    if (existing && (existing.status === 'ACTIVE' || existing.status === 'INVITED')) {
      return NextResponse.json({ ok: true, already: true, group: await shapeGroup(groupId) });
    }

    const size = await prisma.carpoolGroupMember.count({
      where: { groupId, status: { in: ['INVITED', 'ACTIVE'] } },
    });
    if (size >= MAX_MEMBERS) return NextResponse.json({ error: 'group_full' }, { status: 409 });

    // A colleague who declined or left earlier can be invited again.
    if (existing) {
      await prisma.carpoolGroupMember.update({ where: { id: existing.id }, data: { status: 'INVITED' } });
    } else {
      await prisma.carpoolGroupMember.create({ data: { groupId, membershipId: inviteeId, status: 'INVITED' } });
    }
    await notifyInvitees(groupId, membershipId, [inviteeId]);
    return NextResponse.json({ ok: true, group: await shapeGroup(groupId) });
  }

  const gm = await prisma.carpoolGroupMember.findUnique({
    where: { groupId_membershipId: { groupId, membershipId } },
    select: { id: true },
  });
  if (!gm) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const status = action === 'accept' ? 'ACTIVE' : action === 'decline' ? 'DECLINED' : 'REMOVED';
  await prisma.carpoolGroupMember.update({ where: { id: gm.id }, data: { status } });
  return NextResponse.json({ ok: true });
}
