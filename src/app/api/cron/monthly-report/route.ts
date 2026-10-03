/**
 * CarpoolWork — monthly employer report (Vercel Cron, 1st of each month).
 * E-mails every ACTIVE employer admin the figures of the last completed month
 * for each company that has at least one active member. Auth via CRON_SECRET.
 * No-op if e-mail isn't configured.
 *
 * Optional `?period=YYYY-MM` re-sends a past month (completed months only).
 * Note: there is no "already sent" record, so a duplicate cron delivery would
 * send the report twice. Accepted for now: harmless, and avoids a schema change.
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { sendEmail, monthlyReportEmail, appBaseUrl, emailConfigured } from '@/lib/email';
import { buildMonthlyReport, parsePeriod, previousMonth } from '@/lib/monthly-report';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rawPeriod = req.nextUrl.searchParams.get('period');
  const override = parsePeriod(rawPeriod);
  if (rawPeriod && !override) {
    return NextResponse.json({ error: 'invalid_period', hint: 'YYYY-MM, completed months only' }, { status: 400 });
  }
  const { year, month } = override ?? previousMonth();
  const period = `${year}-${String(month).padStart(2, '0')}`;

  if (!emailConfigured()) {
    return NextResponse.json({ ok: true, period, skipped: 'email_not_configured', sent: 0 });
  }

  // Companies with at least one active member; a company nobody has joined gets no report.
  const companies = await prisma.company.findMany({
    where: { memberships: { some: { status: 'ACTIVE' } } },
    select: { id: true, name: true, avgCommuteKm: true },
    orderBy: { createdAt: 'asc' },
  });

  let sent = 0;
  let failed = 0;
  let noAdmin = 0;
  const details: { company: string; carpools: number; activeParticipants: number; recipients: number }[] = [];

  for (const c of companies) {
    const admins = await prisma.companyMembership.findMany({
      where: { companyId: c.id, role: 'EMPLOYER_ADMIN', status: 'ACTIVE' },
      select: { user: { select: { email: true, preferredLanguage: true } } },
    });
    const recipients = new Map<string, 'fr' | 'en'>();
    for (const a of admins) {
      if (a.user?.email) recipients.set(a.user.email.toLowerCase(), a.user.preferredLanguage === 'en' ? 'en' : 'fr');
    }
    if (recipients.size === 0) {
      noAdmin += 1;
      continue;
    }

    const report = await buildMonthlyReport(c, year, month);
    for (const [email, lang] of recipients) {
      const tpl = monthlyReportEmail(lang, report, `${appBaseUrl()}/${lang}/employer`);
      const r = await sendEmail({ to: email, subject: tpl.subject, html: tpl.html, text: tpl.text });
      if (r.ok) sent += 1;
      else failed += 1;
    }
    details.push({
      company: c.name,
      carpools: report.carpools,
      activeParticipants: report.activeParticipants,
      recipients: recipients.size,
    });
  }

  return NextResponse.json({ ok: true, period, companies: companies.length, sent, failed, noAdmin, details });
}
